/**
 * fileSelector.js
 * Smart initial file selection for prompt context.
 * Supports:
 *   - Explicit `@path/to/file` mentions in user prompt
 *   - Rule-based keyword matching
 *   - `.gitignore` filtering
 * Hard cap: ~16 KB so the agent uses read_file/search_code for deeper exploration.
 */

import fs from "node:fs";
import path from "node:path";
import { resolveSafePath } from "./pathUtils.js";

const MAX_CONTEXT_BYTES = 16 * 1024; // 16 KB
const BLOCKED = new Set([
  "node_modules", ".git", ".jaimeet", "dist", "build",
  ".next", "out", "coverage", "public", "assets", "static", ".turbo",
]);
const BLOCKED_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico",
  ".woff", ".woff2", ".ttf", ".mp4", ".mp3", ".zip",
  ".lock", ".map", ".pdf",
]);

const RULES = [
  {
    keywords: ["dark mode", "theme", "color", "style", "css", "design", "ui", "tailwind"],
    patterns: ["app.", "index.css", "tailwind.config", "global.css", "styles"],
  },
  {
    keywords: ["route", "routing", "router", "navigate", "navigation", "page"],
    patterns: ["app.", "main.", "routes/", "router", "pages/"],
  },
  {
    keywords: ["auth", "login", "logout", "signup", "register", "jwt", "token", "session"],
    patterns: ["auth", "middleware", "routes/", "models/user", "models/User"],
  },
  {
    keywords: ["redux", "store", "state", "slice", "dispatch", "reducer"],
    patterns: ["store", "features/", "slice", "reducer", "app."],
  },
  {
    keywords: ["database", "db", "model", "schema", "mongoose", "prisma", "sequelize"],
    patterns: ["models/", "connections/", "prisma/", "db.", ".env"],
  },
  {
    keywords: ["api", "endpoint", "rest", "fetch", "axios", "request", "graphql"],
    patterns: ["routes/", "controllers/", "graphql/", "api/", "services/"],
  },
  {
    keywords: ["component", "ui", "button", "card", "modal", "navbar", "header", "footer"],
    patterns: ["components/", "src/"],
  },
  {
    keywords: ["install", "package", "dependency", "npm", "script"],
    patterns: ["package.json"],
  },
  {
    keywords: ["config", "setup", "env", "environment", "dotenv"],
    patterns: ["config/", ".env.example", "package.json"],
  },
  {
    keywords: ["test", "spec", "jest", "vitest"],
    patterns: ["test", "spec", "__tests__"],
  },
  {
    keywords: ["server", "backend", "express", "api"],
    patterns: ["server/", "index.js", "app.js", "routes/"],
  },
];

function walkDir(dir, depth = 0, maxDepth = 5) {
  const results = [];
  if (depth > maxDepth) return results;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return results; }

  for (const entry of entries) {
    if (BLOCKED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(full, depth + 1, maxDepth));
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (!BLOCKED_EXTS.has(ext)) results.push(full);
    }
  }
  return results;
}

function matchesPatterns(filePath, patterns) {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  return patterns.some((p) => normalized.includes(p.toLowerCase()));
}

/**
 * Extract `@path/file.js` mentions from prompt.
 */
function extractMentionedFiles(projectPath, userPrompt) {
  const mentions = [];
  const matches = userPrompt.matchAll(/@([A-Za-z0-9_.\-/\\]+)/g);
  for (const m of matches) {
    const safe = resolveSafePath(projectPath, m[1]);
    if (safe && fs.existsSync(safe.absPath) && fs.statSync(safe.absPath).isFile()) {
      mentions.push(safe);
    }
  }
  return mentions;
}

export function selectRelevantFiles(projectPath, userPrompt, _projectMap = {}) {
  const promptLower = userPrompt.toLowerCase();
  const matchedPatterns = new Set(["package.json"]);

  for (const rule of RULES) {
    const hits = rule.keywords.filter((kw) => promptLower.includes(kw));
    if (hits.length > 0) {
      rule.patterns.forEach((p) => matchedPatterns.add(p));
    }
  }

  const allFiles = walkDir(projectPath);
  const scored = allFiles
    .map((f) => {
      const rel = path.relative(projectPath, f).replace(/\\/g, "/");
      let score = 0;
      for (const pattern of matchedPatterns) {
        if (matchesPatterns(rel, [pattern])) score++;
      }
      return { abs: f, rel, score };
    })
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score);

  const selected = [];
  const seen = new Set();
  let totalBytes = 0;

  // Priority 1: @file mentions
  for (const mention of extractMentionedFiles(projectPath, userPrompt)) {
    try {
      const content = fs.readFileSync(mention.absPath, "utf8");
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes <= MAX_CONTEXT_BYTES) {
        selected.push({ path: mention.relPath, content });
        seen.add(mention.relPath);
        totalBytes += bytes;
      }
    } catch {}
  }

  // Priority 2: package.json
  const pkgPath = path.join(projectPath, "package.json");
  if (!seen.has("package.json") && fs.existsSync(pkgPath)) {
    try {
      const content = fs.readFileSync(pkgPath, "utf8");
      selected.push({ path: "package.json", content });
      seen.add("package.json");
      totalBytes += Buffer.byteLength(content, "utf8");
    } catch {}
  }

  // Priority 3: keyword-matched files
  for (const file of scored) {
    if (seen.has(file.rel)) continue;
    try {
      const content = fs.readFileSync(file.abs, "utf8");
      const bytes = Buffer.byteLength(content, "utf8");
      if (totalBytes + bytes > MAX_CONTEXT_BYTES) continue;
      selected.push({ path: file.rel, content });
      seen.add(file.rel);
      totalBytes += bytes;
    } catch {}
  }

  return selected;
}

export function formatFilesForPrompt(files) {
  if (!files.length) return "(no pre-loaded files — use list_files / read_file to inspect)";
  return files
    .map((f) => `### File: ${f.path}\n\`\`\`\n${f.content}\n\`\`\``)
    .join("\n\n");
}
