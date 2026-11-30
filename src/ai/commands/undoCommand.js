/**
 * undoCommand.js  —  jaimeet undo
 * Restore files from the most recent AI backup.
 */

import inquirer from "inquirer";
import chalk from "chalk";
import { hasExistingSession } from "../core/projectMemory.js";
import { listBackups, restoreLatestBackup } from "../core/backupManager.js";
import { aiLog } from "../utils/aiLogger.js";

export async function runUndoCommand() {
  const projectPath = process.cwd();

  if (!hasExistingSession(projectPath)) {
    aiLog.warn("No Jaimeet AI session found in this directory.");
    aiLog.info("Run 'jaimeet ai' first to start a session.");
    return;
  }

  const backups = listBackups(projectPath);

  if (backups.length === 0) {
    aiLog.info("No backups found. AI has not modified any files in this session yet.");
    return;
  }

  const latest = backups[0];

  console.log(chalk.bold.cyan("\n↩️  Jaimeet AI — Undo Last Change\n"));
  console.log(chalk.gray(`Latest backup: ${latest.timestamp}`));
  console.log(chalk.gray(`Files backed up:\n`));
  for (const f of latest.files) {
    console.log(`  ${chalk.yellowBright(f)}`);
  }
  console.log();

  const { confirm } = await inquirer.prompt([
    {
      type: "confirm",
      name: "confirm",
      message: chalk.yellowBright(`Restore ${latest.files.length} file(s) from this backup?`),
      default: true,
    },
  ]);

  if (!confirm) {
    aiLog.info("Undo cancelled.");
    return;
  }

  const restored = restoreLatestBackup(projectPath);

  if (!restored || restored.length === 0) {
    aiLog.warn("Nothing was restored. Backup may be empty.");
    return;
  }

  aiLog.success(`Restored ${restored.length} file(s):`);
  for (const f of restored) {
    console.log(`  ${chalk.greenBright("✓")} ${f}`);
  }
  console.log();
}
