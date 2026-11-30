/**
 * resetCommand.js  —  jaimeet reset
 * Reset project AI memory, history and rules.
 */

import inquirer from "inquirer";
import chalk from "chalk";
import { hasExistingSession, resetMemory } from "../core/projectMemory.js";
import { scanProject } from "../core/projectScanner.js";
import { aiLog } from "../utils/aiLogger.js";

export async function runResetCommand() {
  const projectPath = process.cwd();

  if (!hasExistingSession(projectPath)) {
    aiLog.warn("No Jaimeet AI session found in this directory.");
    return;
  }

  console.log(chalk.bold.yellowBright("\n⚠️  Jaimeet AI Memory Reset\n"));
  console.log(chalk.white("This will permanently delete:\n"));
  console.log(chalk.redBright("  • AI chat history"));
  console.log(chalk.redBright("  • Long-term memory (decisions)"));
  console.log(chalk.redBright("  • Project context"));
  console.log(chalk.redBright("  • Rules and settings"));
  console.log(chalk.gray("\n  (Your project files will NOT be affected)\n"));

  const { confirm } = await inquirer.prompt([
    {
      type: "confirm",
      name: "confirm",
      message: chalk.yellowBright("Are you sure you want to reset?"),
      default: false,
    },
  ]);

  if (!confirm) {
    aiLog.info("Reset cancelled.");
    return;
  }

  // Re-scan project to initialise fresh context
  const context = scanProject(projectPath);
  resetMemory(projectPath, context);

  aiLog.success("AI memory has been reset. Your project files are unchanged.");
  aiLog.info("Run 'jaimeet ai' to start a fresh session.");
}
