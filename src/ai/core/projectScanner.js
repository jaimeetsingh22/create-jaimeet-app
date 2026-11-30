/**
 * projectScanner.js
 * Scans the current project directory to detect stack, framework, and features.
 * Results are written to .jaimeet/context.json and .jaimeet/project-map.json
 */

import fs from "node:fs";
import path from "node:path";

/**
 * Recursively walk a directory, returning all file paths
 * (excluding blocked folders and files).
 */
const BLOCKED_DIRS = new Set([
  "node_modules", ".git", ".jaimeet", "dist", "build",
  ".next", "out", "coverage", ".cache", "tmp",
]);
const BLOCKED_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico",
  ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".mp3",
  ".zip", ".lock",
]);

function walkDir(dir, maxDepth = 5, depth = 0) {
  const results = [];
  if (depth > maxDepth) return results;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (BLOCKED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(full, maxDepth, depth + 1));
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (!BLOCKED_EXTS.has(ext)) results.push(full);
    }
  }
  return results;
}

/**
 * Detect framework and features from package.json + folder structure.
 *
 * @param {string} projectPath  Root of the project to scan
 * @returns {object}  context object (also written to .jaimeet/context.json)
 */
export function scanProject(projectPath) {
  const context = {
    projectName: path.basename(projectPath),
    framework: "unknown",
    backend: null,
    database: null,
    typescript: false,
    features: [],
    hasClient: false,
    hasServer: false,
  };

  // ── Read package.json ──────────────────────────────────────────────────────
  const pkgPath = path.join(projectPath, "package.json");
  let pkg = {};
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch {}
  }

  const deps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };

  context.projectName = pkg.name || context.projectName;

  // ── Framework detection ────────────────────────────────────────────────────
  if (deps["next"]) {
    context.framework = "nextjs";
  } else if (deps["react"] || deps["react-dom"]) {
    context.framework = "react";
  } else if (deps["vue"]) {
    context.framework = "vue";
  } else if (deps["svelte"]) {
    context.framework = "svelte";
  } else if (deps["express"] || deps["fastify"]) {
    context.framework = "node";
  }

  // ── Backend detection ──────────────────────────────────────────────────────
  if (deps["express"]) context.backend = "express";
  else if (deps["fastify"]) context.backend = "fastify";
  else if (deps["@apollo/server"]) context.backend = "graphql";

  // ── Database detection ─────────────────────────────────────────────────────
  if (deps["mongoose"]) context.database = "mongodb";
  else if (deps["sequelize"]) context.database = "postgresql/mysql";
  else if (deps["mysql2"]) context.database = "mysql";
  else if (deps["pg"]) context.database = "postgresql";
  else if (deps["prisma"] || deps["@prisma/client"]) context.database = "prisma";

  // ── TypeScript ─────────────────────────────────────────────────────────────
  context.typescript =
    !!deps["typescript"] ||
    fs.existsSync(path.join(projectPath, "tsconfig.json"));

  // ── Features ───────────────────────────────────────────────────────────────
  const features = [];
  if (deps["tailwindcss"]) features.push("tailwind");
  if (deps["react-router-dom"] || deps["react-router"]) features.push("router");
  if (deps["@reduxjs/toolkit"] || deps["redux"]) features.push("redux");
  if (deps["axios"]) features.push("axios");
  if (deps["socket.io"] || deps["socket.io-client"]) features.push("socketio");
  if (deps["jsonwebtoken"]) features.push("jwt");
  if (deps["zod"] || deps["yup"]) features.push("validation");
  context.features = features;

  // ── MERN-style structure ───────────────────────────────────────────────────
  context.hasClient =
    fs.existsSync(path.join(projectPath, "client")) ||
    fs.existsSync(path.join(projectPath, "src"));
  context.hasServer =
    fs.existsSync(path.join(projectPath, "server")) ||
    fs.existsSync(path.join(projectPath, "api"));

  return context;
}

/**
 * Build a project-map: categorise all source files into routes, components,
 * backend routes, etc.
 *
 * @param {string} projectPath
 * @returns {object}
 */
export function buildProjectMap(projectPath) {
  const allFiles = walkDir(projectPath);
  const rel = (f) => path.relative(projectPath, f).replace(/\\/g, "/");

  const map = {
    routes: [],
    components: [],
    backend: [],
    styles: [],
    config: [],
    other: [],
  };

  for (const f of allFiles) {
    const r = rel(f);
    const lower = r.toLowerCase();

    if (lower.includes("route") || lower.includes("router") || lower.includes("app.")) {
      map.routes.push(r);
    } else if (lower.includes("component") || lower.includes("components/")) {
      map.components.push(r);
    } else if (
      lower.startsWith("server/") ||
      lower.startsWith("api/") ||
      lower.includes("controller") ||
      lower.includes("middleware")
    ) {
      map.backend.push(r);
    } else if (
      lower.endsWith(".css") ||
      lower.endsWith(".scss") ||
      lower.includes("tailwind")
    ) {
      map.styles.push(r);
    } else if (
      lower.includes("config") ||
      lower.includes(".env") ||
      lower.endsWith(".json")
    ) {
      map.config.push(r);
    } else {
      map.other.push(r);
    }
  }

  return map;
}
