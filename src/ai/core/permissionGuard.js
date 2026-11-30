/**
 * permissionGuard.js
 * Interactive permission control with 3 modes:
 *   - "ask"  (Default / Request Mode): prompts before file edits, commands, installs
 *   - "auto" (Agentic Auto Mode): auto-approves safe edits & commands (blocks dangerous ones)
 *   - "plan" (Read-Only Plan Mode): blocks all mutations & shell commands
 *
 * Also supports session-level approvals ("Allow this session") without mutating rules.json.
 */

import inquirer from "inquirer";
import chalk from "chalk";
import { loadRules, updateRules } from "./projectMemory.js";
import { getTuiScreen, showConfirmPrompt, appendLog } from "./tuiManager.js";

// Session-scoped approvals (reset when CLI exits)
const sessionApprovals = {
  files: false,
  commands: false,
  installs: false,
};

export function resetSessionApprovals() {
  sessionApprovals.files = false;
  sessionApprovals.commands = false;
  sessionApprovals.installs = false;
}

/**
 * Returns active permission mode: "ask" | "auto" | "plan"
 */
export function getPermissionMode(projectPath) {
  const rules = loadRules(projectPath);
  if (rules.permissionMode && ["ask", "auto", "plan"].includes(rules.permissionMode)) {
    return rules.permissionMode;
  }
  if (rules.allowFileChanges && rules.allowCommandExecution && !rules.alwaysAskPermission) {
    return "auto";
  }
  return "ask";
}

export function setPermissionMode(projectPath, mode) {
  if (!["ask", "auto", "plan"].includes(mode)) return;
  if (mode === "auto") {
    updateRules(projectPath, {
      permissionMode: "auto",
      mode: "auto",
      allowFileChanges: true,
      allowCommandExecution: true,
      allowDependencyInstall: true,
      alwaysAskPermission: false,
    });
  } else if (mode === "plan") {
    updateRules(projectPath, {
      permissionMode: "plan",
      mode: "plan",
    });
  } else {
    updateRules(projectPath, {
      permissionMode: "ask",
      mode: "safe",
      allowFileChanges: false,
      allowCommandExecution: false,
      allowDependencyInstall: false,
      alwaysAskPermission: true,
    });
  }
}

async function promptChoice(message, choices) {
  if (getTuiScreen()) {
    return await showConfirmPrompt(message, choices);
  }
  console.log();
  const { answer } = await inquirer.prompt([
    {
      type: "list",
      name: "answer",
      message: chalk.yellowBright(`🔒 ${message}`),
      choices,
    },
  ]);
  return answer;
}

/**
 * Ask user permission to create/modify/delete a file.
 */
export async function askFilePermission(projectPath, message, options = {}) {
  const { isDelete = false } = options;
  const mode = getPermissionMode(projectPath);
  const rules = loadRules(projectPath);

  if (mode === "plan") {
    return false;
  }

  if (isDelete) {
    if (rules.allowDeleteFiles && mode === "auto") return true;
    const choice = await promptChoice(message, ["Yes (once)", "No (skip)"]);
    return choice.startsWith("Yes");
  }

  if (mode === "auto" || sessionApprovals.files || (rules.allowFileChanges && !rules.alwaysAskPermission)) {
    return true;
  }

  const choice = await promptChoice(message, [
    "Yes (once)",
    "Allow for this session",
    "Always allow in project",
    "No (skip)",
  ]);

  if (choice === "Allow for this session") {
    sessionApprovals.files = true;
    return true;
  }
  if (choice === "Always allow in project") {
    updateRules(projectPath, { allowFileChanges: true, alwaysAskPermission: false });
    return true;
  }
  return choice.startsWith("Yes");
}

/**
 * Ask user permission to run a shell command.
 */
export async function askCommandPermission(projectPath, command) {
  const mode = getPermissionMode(projectPath);
  const rules = loadRules(projectPath);

  if (isDangerous(command)) {
    if (getTuiScreen()) {
      appendLog("Security", `BLOCKED dangerous command: ${command}`, "error");
      await showConfirmPrompt(`BLOCKED — Dangerous command detected:\n   ${command}`, ["Dismiss"]);
    } else {
      console.log(
        chalk.redBright(
          `\n🚫 BLOCKED — Dangerous command detected and will NOT be executed:\n   ${command}\n`
        )
      );
    }
    return false;
  }

  if (mode === "plan") {
    return false;
  }

  if (mode === "auto" || sessionApprovals.commands || (rules.allowCommandExecution && !rules.alwaysAskPermission)) {
    return true;
  }

  const choice = await promptChoice(`Agent wants to run command:\n   ${command}`, [
    "Yes (once)",
    "Allow commands this session",
    "Always allow in project",
    "No (skip)",
  ]);

  if (choice === "Allow commands this session") {
    sessionApprovals.commands = true;
    return true;
  }
  if (choice === "Always allow in project") {
    updateRules(projectPath, {
      allowCommandExecution: true,
      alwaysAskPermission: false,
    });
    return true;
  }
  return choice.startsWith("Yes");
}

/**
 * Ask user permission specifically for package installs.
 */
export async function askInstallPermission(projectPath, command) {
  const mode = getPermissionMode(projectPath);
  const rules = loadRules(projectPath);

  if (isDangerous(command)) return false;
  if (mode === "plan") return false;

  if (mode === "auto" || sessionApprovals.installs || (rules.allowDependencyInstall && !rules.alwaysAskPermission)) {
    return true;
  }

  const choice = await promptChoice(`Agent wants to install dependencies:\n   ${command}`, [
    "Yes (once)",
    "Allow installs this session",
    "Always allow in project",
    "No (skip)",
  ]);

  if (choice === "Allow installs this session") {
    sessionApprovals.installs = true;
    return true;
  }
  if (choice === "Always allow in project") {
    updateRules(projectPath, {
      allowDependencyInstall: true,
      alwaysAskPermission: false,
    });
    return true;
  }
  return choice.startsWith("Yes");
}

const DANGEROUS_PATTERNS = [
  /rm\s+-rf?\s+\/($|\s)/i,
  /rm\s+-rf?\b/i,
  /del\s+\/[fsq]/i,
  /rd\s+\/[sq]/i,
  /format\s+[a-z]:/i,
  /diskpart/i,
  /shutdown/i,
  /reboot/i,
  /mkfs/i,
  /dd\s+if=/i,
  /\|\s*sh\b/i,
  /curl\s.*\|\s*(bash|sh)/i,
  /wget\s.*\|\s*(bash|sh)/i,
  /sudo\s+rm/i,
  /chmod\s+777/i,
  />\s*\/dev\/sd/i,
  /(\.\.\/){3,}/,
  /sc\s+delete/i,
];

export function isDangerous(command) {
  return DANGEROUS_PATTERNS.some((pattern) => pattern.test(command));
}
