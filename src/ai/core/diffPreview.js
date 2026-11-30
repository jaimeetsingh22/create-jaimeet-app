/**
 * diffPreview.js
 * Shows a coloured terminal diff before any file is overwritten.
 * Uses the 'diff' npm package for line-level diffing.
 */

import { diffLines } from "diff";
import chalk from "chalk";

/**
 * Print a coloured unified diff between oldContent and newContent.
 *
 * @param {string} filePath     Displayed in the header
 * @param {string} oldContent   Existing file content (empty string if new)
 * @param {string} newContent   Proposed new content
 */
export function showDiff(filePath, oldContent, newContent) {
  const changes = diffLines(oldContent, newContent);

  console.log(
    chalk.bold.cyan(`\n📄 Diff: ${filePath}`)
  );
  console.log(chalk.gray("─".repeat(60)));

  let hasChanges = false;

  for (const part of changes) {
    if (part.added) {
      hasChanges = true;
      const lines = part.value.split("\n").filter((_, i, arr) =>
        i < arr.length - 1 || part.value.endsWith("\n") ? true : part.value.trim()
      );
      for (const line of lines) {
        if (line !== "" || !part.value.endsWith("\n"))
          process.stdout.write(chalk.greenBright(`+ ${line}\n`));
      }
    } else if (part.removed) {
      hasChanges = true;
      const lines = part.value.split("\n");
      for (const line of lines) {
        if (line !== "" || !part.value.endsWith("\n"))
          process.stdout.write(chalk.redBright(`- ${line}\n`));
      }
    } else {
      // Show up to 3 context lines around changes
      const lines = part.value.split("\n");
      const preview = lines.slice(0, 3);
      for (const line of preview) {
        process.stdout.write(chalk.gray(`  ${line}\n`));
      }
      if (lines.length > 3) {
        console.log(chalk.gray(`  ... (${lines.length - 3} unchanged lines)`));
      }
    }
  }

  if (!hasChanges) {
    console.log(chalk.gray("  (no changes)"));
  }

  console.log(chalk.gray("─".repeat(60)));
}

/**
 * Show a summary line for a new file (no diff, just announce it).
 */
export function showNewFile(filePath) {
  console.log(chalk.bold.greenBright(`\n✨ New file: ${filePath}`));
  console.log(chalk.gray("─".repeat(60)));
}

/**
 * Show a warning for a file deletion.
 */
export function showDeleteWarning(filePath) {
  console.log(chalk.bold.redBright(`\n🗑  Delete: ${filePath}`));
  console.log(chalk.gray("─".repeat(60)));
}

/**
 * Get unified diff as a string (no console logs, used by TUI).
 */
export function getDiffString(oldContent, newContent) {
  const changes = diffLines(oldContent, newContent);
  let diff = "";
  for (const part of changes) {
    if (part.added) {
      const lines = part.value.split("\n").filter((_, i, arr) =>
        i < arr.length - 1 || part.value.endsWith("\n") ? true : part.value.trim()
      );
      for (const line of lines) {
        if (line !== "" || !part.value.endsWith("\n"))
          diff += `+ ${line}\n`;
      }
    } else if (part.removed) {
      const lines = part.value.split("\n");
      for (const line of lines) {
        if (line !== "" || !part.value.endsWith("\n"))
          diff += `- ${line}\n`;
      }
    } else {
      const lines = part.value.split("\n");
      const preview = lines.slice(0, 3);
      for (const line of preview) {
        diff += `  ${line}\n`;
      }
      if (lines.length > 3) {
        diff += `  ... (${lines.length - 3} unchanged lines)\n`;
      }
    }
  }
  return diff;
}

