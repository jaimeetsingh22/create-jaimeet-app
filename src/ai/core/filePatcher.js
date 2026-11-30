/**
 * filePatcher.js
 * Applies AI-requested file changes after backup and user confirmation.
 * Supports: create, replace, append, delete
 */

import fs from "node:fs";
import path from "node:path";
import { createBackup } from "./backupManager.js";
import { showDiff, showNewFile, showDeleteWarning } from "./diffPreview.js";
import { resolveSafePath } from "./pathUtils.js";

import chalk from "chalk";

/**
 * Preview all file changes and ask the user for confirmation.
 * Then apply the approved changes.
 *
 * @param {string}   projectPath
 * @param {Array<{ path, action, content }>} fileChanges
 * @param {Function} confirmFn   async (message) => boolean
 * @returns {string[]}           list of applied file paths
 */
export async function applyFileChanges(projectPath, fileChanges, confirmFn) {
  if (!fileChanges || fileChanges.length === 0) return [];

  // ── Strict Path Traversal Verification ────────────────────────────────────
  const safeChanges = fileChanges.filter((change) => {
    const safe = resolveSafePath(projectPath, change.path);
    const isSafe = Boolean(safe && safe.relPath !== ".");
    if (!isSafe) {
      console.log(
        chalk.bold.redBright(
          `\n🚫 SECURITY BLOCK: Attempted file action outside project directory was blocked:\n   Path: ${change.path}\n   Action: ${change.action}\n`
        )
      );
    }
    return isSafe;
  });

  if (safeChanges.length === 0) return [];

  // ── Preview ────────────────────────────────────────────────────────────────
  for (const change of safeChanges) {
    const absPath = path.join(projectPath, change.path);
    const exists = fs.existsSync(absPath);

    switch (change.action) {
      case "replace":
      case "append": {
        const oldContent = exists ? fs.readFileSync(absPath, "utf8") : "";
        const newContent =
          change.action === "append"
            ? oldContent + "\n" + (change.content || "")
            : change.content || "";
        showDiff(change.path, oldContent, newContent);
        break;
      }
      case "create": {
        if (exists) {
          // Treat as replace if file already exists
          const oldContent = fs.readFileSync(absPath, "utf8");
          showDiff(change.path, oldContent, change.content || "");
        } else {
          showNewFile(change.path);
        }
        break;
      }
      case "delete": {
        showDeleteWarning(change.path);
        break;
      }
    }
  }

  // ── Permission check ──────────────────────────────────────────────────────
  const filePaths = safeChanges.map((f) => f.path);
  const approved = await confirmFn(
    `Apply the above changes to ${safeChanges.length} file(s)?`
  );

  if (!approved) {
    return [];
  }

  // ── Backup BEFORE writing ─────────────────────────────────────────────────
  createBackup(projectPath, filePaths);

  // ── Apply ─────────────────────────────────────────────────────────────────
  const applied = [];

  for (const change of safeChanges) {
    const absPath = path.join(projectPath, change.path);

    try {
      switch (change.action) {
        case "create":
        case "replace": {
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, change.content || "", "utf8");
          applied.push(change.path);
          break;
        }
        case "append": {
          const existing = fs.existsSync(absPath)
            ? fs.readFileSync(absPath, "utf8")
            : "";
          fs.writeFileSync(absPath, existing + "\n" + (change.content || ""), "utf8");
          applied.push(change.path);
          break;
        }
        case "delete": {
          // Extra safety: only delete if it exists
          if (fs.existsSync(absPath)) {
            fs.rmSync(absPath, { force: true });
            applied.push(change.path);
          }
          break;
        }
      }
    } catch (err) {
      console.error(`Failed to apply change to ${change.path}: ${err.message}`);
    }
  }

  return applied;
}
