/**
 * backupManager.js
 * Creates timestamped backups of files BEFORE they are modified.
 * Backups live in: project/.jaimeet/backups/<ISO-timestamp>/
 *
 * Used by jaimeet undo and /undo to restore the last backup.
 */

import fs from "node:fs";
import path from "node:path";
import { getJaimeetPath } from "./projectMemory.js";
import { resolveSafePath } from "./pathUtils.js";

function getBackupsDir(projectPath) {
  return path.join(getJaimeetPath(projectPath), "backups");
}

/**
 * Create a new backup session for a list of files.
 * Returns the backup session directory path.
 *
 * @param {string}   projectPath
 * @param {string[]} filePaths   Relative paths (from project root)
 * @returns {string}             backup session directory
 */
export function createBackup(projectPath, filePaths) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const sessionDir = path.join(getBackupsDir(projectPath), timestamp);
  fs.mkdirSync(sessionDir, { recursive: true });

  const manifest = { timestamp, files: [], createdFiles: [] };

  for (const relPath of filePaths) {
    const safe = resolveSafePath(projectPath, relPath);
    if (!safe || safe.relPath === ".") continue;

    if (!fs.existsSync(safe.absPath)) {
      manifest.createdFiles.push(safe.relPath);
      continue;
    }

    const destPath = path.join(sessionDir, safe.relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });

    try {
      fs.copyFileSync(safe.absPath, destPath);
      manifest.files.push(safe.relPath);
    } catch {
      // skip unreadable files
    }
  }

  fs.writeFileSync(
    path.join(sessionDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8"
  );

  return sessionDir;
}

/**
 * List all backup sessions sorted newest-first.
 */
export function listBackups(projectPath) {
  const backupsDir = getBackupsDir(projectPath);
  if (!fs.existsSync(backupsDir)) return [];

  const sessions = fs
    .readdirSync(backupsDir)
    .filter((name) => {
      const p = path.join(backupsDir, name);
      return fs.statSync(p).isDirectory();
    })
    .sort()
    .reverse();

  return sessions.map((name) => {
    const dir = path.join(backupsDir, name);
    const manifestPath = path.join(dir, "manifest.json");
    let manifest = { timestamp: name, files: [], createdFiles: [] };
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      } catch {}
    }
    return { dir, ...manifest };
  });
}

/**
 * Restore the latest backup session.
 */
export function restoreLatestBackup(projectPath) {
  const backups = listBackups(projectPath);
  if (backups.length === 0) return null;

  const latest = backups[0];
  const restored = [];

  for (const relPath of latest.files || []) {
    const safe = resolveSafePath(projectPath, relPath);
    if (!safe || safe.relPath === ".") continue;

    const srcPath = path.join(latest.dir, safe.relPath);
    if (!fs.existsSync(srcPath)) continue;

    fs.mkdirSync(path.dirname(safe.absPath), { recursive: true });
    fs.copyFileSync(srcPath, safe.absPath);
    restored.push(safe.relPath);
  }

  for (const relPath of latest.createdFiles || []) {
    const safe = resolveSafePath(projectPath, relPath);
    if (!safe || safe.relPath === ".") continue;
    if (fs.existsSync(safe.absPath)) {
      try {
        fs.rmSync(safe.absPath, { force: true });
        restored.push(`${safe.relPath} (removed)`);
      } catch {}
    }
  }

  return restored;
}
