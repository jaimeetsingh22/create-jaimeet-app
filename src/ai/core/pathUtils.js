/**
 * pathUtils.js
 * Safe workspace path resolution preventing sibling-prefix traversal.
 */

import path from "node:path";

/**
 * Resolve targetPath inside projectPath safely.
 * Returns null if targetPath escapes projectPath.
 *
 * @param {string} projectPath
 * @param {string} targetPath
 * @returns {{ absPath: string, relPath: string } | null}
 */
export function resolveSafePath(projectPath, targetPath) {
  if (!targetPath || typeof targetPath !== "string") return null;
  const root = path.resolve(projectPath);
  const abs = path.resolve(root, targetPath);
  const rel = path.relative(root, abs);

  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }

  return {
    absPath: abs,
    relPath: rel ? rel.replace(/\\/g, "/") : ".",
  };
}
