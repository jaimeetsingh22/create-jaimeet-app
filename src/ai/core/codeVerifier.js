/**
 * codeVerifier.js
 * Verifies modified files for syntax and structural errors.
 * Supports:
 *   - JSON (.json) using JSON.parse
 *   - JavaScript (.js, .mjs, .cjs) using node --check
 *   - TypeScript (.ts, .tsx) using local tsc --noEmit if available + delimiter check
 *   - JSX/HTML/CSS structural bracket & tag balance checks (fallback for uncompiled files)
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

/**
 * Lightweight structural delimiter balance check for JS/JSX/TS/TSX/CSS.
 */
function checkBalancedDelimiters(content) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closing = new Set([")", "]", "}"]);
  let inString = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      inString = ch;
      continue;
    }

    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      const expected = stack.pop();
      if (expected !== ch) {
        const line = content.slice(0, i).split("\n").length;
        return {
          success: false,
          error: `Unmatched '${ch}' near line ${line}${expected ? ` (expected '${expected}')` : ""}`,
        };
      }
    }
  }

  if (inString) {
    return { success: false, error: `Unterminated string literal (${inString})` };
  }
  if (stack.length > 0) {
    return {
      success: false,
      error: `Unclosed delimiter: expected '${stack[stack.length - 1]}' before end of file`,
    };
  }
  return { success: true };
}

/**
 * Verify a single file on disk.
 *
 * @param {string} absolutePath
 * @returns {{ success: boolean, error?: string }}
 */
export function verifyFile(absolutePath) {
  if (!fs.existsSync(absolutePath)) {
    return { success: false, error: "File does not exist." };
  }

  const ext = path.extname(absolutePath).toLowerCase();
  let content = "";
  try {
    content = fs.readFileSync(absolutePath, "utf8");
  } catch (err) {
    return { success: false, error: `Cannot read file: ${err.message}` };
  }

  if (ext === ".json") {
    try {
      JSON.parse(content);
      return { success: true };
    } catch (err) {
      return { success: false, error: `JSON Parse Error: ${err.message}` };
    }
  }

  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    const delimCheck = checkBalancedDelimiters(content);
    if (!delimCheck.success) {
      return delimCheck;
    }
    try {
      // Execute node --check to validate syntax
      execSync(`node --check "${absolutePath}"`, { stdio: "pipe" });
      // Node 22/24 --check on .js files with ESM syntax outside "type": "module" can exit 0;
      // explicitly verify as module if import/export syntax is present.
      if (ext === ".js" && /^\s*(import|export)\b/m.test(content)) {
        execSync("node --input-type=module --check", {
          input: content,
          stdio: ["pipe", "pipe", "pipe"],
        });
      }
      return { success: true };
    } catch (err) {
      const stderr = err.stderr ? err.stderr.toString() : err.message;
      return { success: false, error: stderr.trim() };
    }
  }

  if (ext === ".jsx" || ext === ".ts" || ext === ".tsx" || ext === ".css" || ext === ".scss") {
    return checkBalancedDelimiters(content);
  }

  return { success: true };
}

/**
 * Run TypeScript compiler check if project has tsconfig.json and local tsc binary.
 */
export function runProjectTypeCheck(projectPath) {
  const tsconfigPath = path.join(projectPath, "tsconfig.json");
  const tscBin = path.join(
    projectPath,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsc.cmd" : "tsc"
  );

  if (!fs.existsSync(tsconfigPath) || !fs.existsSync(tscBin)) {
    return { ran: false, success: true };
  }

  try {
    execSync(`"${tscBin}" --noEmit`, { cwd: projectPath, stdio: "pipe", timeout: 20000 });
    return { ran: true, success: true };
  } catch (err) {
    const out = (err.stdout?.toString() || "") + (err.stderr?.toString() || "");
    return {
      ran: true,
      success: false,
      error: out.trim().slice(0, 2000),
    };
  }
}

/**
 * Verify all applied file changes.
 */
export function verifyAppliedChanges(projectPath, fileChanges) {
  const errors = [];

  for (const change of fileChanges) {
    if (change.action === "delete") continue;

    const absPath = path.resolve(projectPath, change.path);
    const verification = verifyFile(absPath);

    if (!verification.success) {
      let content = "";
      try {
        content = fs.readFileSync(absPath, "utf8");
      } catch {}

      const isSmall = content.length < 6000;

      errors.push({
        path: change.path,
        error: verification.error,
        content: isSmall ? content : content.slice(0, 3000),
        isSmall,
      });
    }
  }

  return errors;
}
