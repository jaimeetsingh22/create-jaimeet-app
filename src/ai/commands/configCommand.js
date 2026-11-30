/**
 * configCommand.js  —  jaimeet config
 * Manage AI permission modes, rules, and reset memory.
 */

import inquirer from "inquirer";
import chalk from "chalk";
import { loadRules, saveRules, updateRules, resetMemory, loadContext, hasExistingSession } from "../core/projectMemory.js";
import { getPermissionMode, setPermissionMode } from "../core/permissionGuard.js";
import { scanProject } from "../core/projectScanner.js";
import { aiLog } from "../utils/aiLogger.js";

export async function runConfigCommand() {
  const projectPath = process.cwd();

  if (!hasExistingSession(projectPath)) {
    aiLog.warn("No Jaimeet AI session found in this directory.");
    aiLog.info("Run 'jaimeet ai' first to initialise the project.");
    return;
  }

  const rules = loadRules(projectPath);
  const context = loadContext(projectPath);
  const mode = getPermissionMode(projectPath);

  console.log(chalk.bold.cyan("\n⚙️  Jaimeet AI Settings\n"));
  console.log(chalk.gray(`Project         : ${context.projectName} (${context.framework})`));
  console.log(chalk.gray(`Permission Mode : `) + chalk.yellowBright(mode.toUpperCase()) + "\n");
  printRules(rules);

  const { action } = await inquirer.prompt([
    {
      type: "list",
      name: "action",
      message: "What would you like to configure?",
      choices: [
        { name: `0. Change Permission Mode (currently: ${mode.toUpperCase()})`, value: "change_mode" },
        { name: `1. Toggle file modification  (currently: ${onOff(rules.allowFileChanges)})`, value: "toggle_files" },
        { name: `2. Toggle command execution  (currently: ${onOff(rules.allowCommandExecution)})`, value: "toggle_commands" },
        { name: `3. Toggle dependency install (currently: ${onOff(rules.allowDependencyInstall)})`, value: "toggle_install" },
        { name: `4. Toggle always-ask mode    (currently: ${onOff(rules.alwaysAskPermission)})`, value: "toggle_ask" },
        { name: `5. Toggle file deletion      (currently: ${onOff(rules.allowDeleteFiles)})`, value: "toggle_delete" },
        { name: "6. Reset to safe defaults", value: "reset_rules" },
        { name: "7. Reset AI memory (history + memory.json)", value: "reset_memory" },
        { name: "8. View full rules", value: "view" },
        { name: "9. Exit", value: "exit" },
      ],
    },
  ]);

  switch (action) {
    case "change_mode": {
      const { newMode } = await inquirer.prompt([
        {
          type: "list",
          name: "newMode",
          message: "Select default permission mode:",
          choices: [
            { name: "ASK  — Prompt before file edits & commands (Recommended)", value: "ask" },
            { name: "AUTO — Auto-approve safe edits & commands (Agentic)", value: "auto" },
            { name: "PLAN — Read-only analysis and planning", value: "plan" },
          ],
          default: mode,
        },
      ]);
      setPermissionMode(projectPath, newMode);
      aiLog.success(`Permission mode set to: ${newMode.toUpperCase()}`);
      break;
    }

    case "toggle_files":
      updateRules(projectPath, { allowFileChanges: !rules.allowFileChanges });
      aiLog.success(`File modification: ${onOff(!rules.allowFileChanges)}`);
      break;

    case "toggle_commands":
      updateRules(projectPath, { allowCommandExecution: !rules.allowCommandExecution });
      aiLog.success(`Command execution: ${onOff(!rules.allowCommandExecution)}`);
      break;

    case "toggle_install":
      updateRules(projectPath, { allowDependencyInstall: !rules.allowDependencyInstall });
      aiLog.success(`Dependency install: ${onOff(!rules.allowDependencyInstall)}`);
      break;

    case "toggle_ask":
      updateRules(projectPath, { alwaysAskPermission: !rules.alwaysAskPermission });
      aiLog.success(`Always ask: ${onOff(!rules.alwaysAskPermission)}`);
      break;

    case "toggle_delete":
      updateRules(projectPath, { allowDeleteFiles: !rules.allowDeleteFiles });
      aiLog.success(`File deletion: ${onOff(!rules.allowDeleteFiles)}`);
      break;

    case "reset_rules": {
      const { confirm } = await inquirer.prompt([
        { type: "confirm", name: "confirm", message: "Reset all rules to safe defaults?", default: false },
      ]);
      if (confirm) {
        saveRules(projectPath, {
          mode: "safe",
          permissionMode: "ask",
          allowCommandExecution: false,
          allowFileChanges: false,
          allowDependencyInstall: false,
          allowDeleteFiles: false,
          alwaysAskPermission: true,
        });
        aiLog.success("Rules reset to safe defaults.");
      }
      break;
    }

    case "reset_memory": {
      console.log(chalk.yellowBright("\n⚠️  This will permanently delete:\n  • AI chat history\n  • Long-term memory\n  • Project context\n  • Rules\n"));
      const { confirm } = await inquirer.prompt([
        { type: "confirm", name: "confirm", message: "Are you sure?", default: false },
      ]);
      if (confirm) {
        const newContext = scanProject(projectPath);
        resetMemory(projectPath, newContext);
        aiLog.success("AI memory reset. Fresh session started.");
      }
      break;
    }

    case "view":
      printRules(loadRules(projectPath));
      break;

    case "exit":
      break;
  }
}

function onOff(val) {
  return val ? chalk.greenBright("ON") : chalk.redBright("OFF");
}

function printRules(rules) {
  console.log(chalk.gray("Current rules:"));
  console.log(`  File modification   : ${onOff(rules.allowFileChanges)}`);
  console.log(`  Command execution   : ${onOff(rules.allowCommandExecution)}`);
  console.log(`  Dependency install  : ${onOff(rules.allowDependencyInstall)}`);
  console.log(`  File deletion       : ${onOff(rules.allowDeleteFiles)}`);
  console.log(`  Always ask first    : ${onOff(rules.alwaysAskPermission)}`);
  console.log();
}
