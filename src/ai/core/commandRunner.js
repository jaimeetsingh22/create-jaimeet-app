import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import chalk from "chalk";
import inquirer from "inquirer";
import { createSpinner } from "nanospinner";
import { askCommandPermission, askInstallPermission } from "./permissionGuard.js";
import { getTuiScreen, appendLog, appendChatMessage, showConfirmPrompt } from "./tuiManager.js";
import stripAnsi from "strip-ansi";

/**
 * Find the most appropriate project directory containing package.json.
 *
 * @param {string} projectPath
 * @param {Array<{path, action, content}>} fileChanges
 * @param {string} userMessage
 * @returns {Promise<string>}
 */
export async function getProjectCwd(projectPath, fileChanges = [], userMessage = "") {
  // 1. Try to find the directory of a modified package.json or any modified file
  if (fileChanges && fileChanges.length > 0) {
    for (const change of fileChanges) {
      const absPath = path.resolve(projectPath, change.path);
      let dir = path.dirname(absPath);
      
      while (dir.startsWith(projectPath)) {
        if (fs.existsSync(path.join(dir, "package.json"))) {
          return dir;
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
  }

  // 2. Scan for package.json files in subdirectories
  const candidates = [];
  
  function scanForPackageJsons(dir, depth = 0) {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    
    for (const entry of entries) {
      const name = entry.name;
      if (name === "node_modules" || name === ".git" || name === ".jaimeet" || name === "dist" || name === "build") {
        continue;
      }
      const fullPath = path.join(dir, name);
      if (entry.isDirectory()) {
        scanForPackageJsons(fullPath, depth + 1);
      } else if (name === "package.json") {
        candidates.push(dir);
      }
    }
  }

  scanForPackageJsons(projectPath);

  // Filter out the CLI itself (create-jaimeet-app) if there are other candidates.
  const nonCliCandidates = candidates.filter((c) => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(c, "package.json"), "utf8"));
      return pkg.name !== "create-jaimeet-app";
    } catch {
      return true;
    }
  });

  if (nonCliCandidates.length === 1) {
    return nonCliCandidates[0];
  }

  if (nonCliCandidates.length > 1) {
    // If the user's prompt mentions one of the candidate folder names, use that candidate
    if (userMessage) {
      const lowerMessage = userMessage.toLowerCase();
      for (const cand of nonCliCandidates) {
        const folderName = path.basename(cand).toLowerCase();
        if (lowerMessage.includes(folderName)) {
          return cand;
        }
      }
    }

    if (getTuiScreen()) {
      // Prompt the user to choose target project directory using TUI confirmation
      const choices = nonCliCandidates.map((c) => path.basename(c));
      appendLog("Terminal", "Multiple projects found. Please choose target folder on overlay dialog...", "warn");
      const chosenName = await showConfirmPrompt(`Multiple projects found. Choose folder to run command:`, choices);
      const matched = nonCliCandidates.find((c) => path.basename(c) === chosenName);
      return matched || projectPath;
    }

    // Prompt the user to choose target project directory
    console.log();
    const { selectedCwd } = await inquirer.prompt([
      {
        type: "list",
        name: "selectedCwd",
        message: chalk.yellowBright("Multiple project directories found. Select target directory to run command:"),
        choices: nonCliCandidates.map((c) => ({
          name: `${path.basename(c)} ${chalk.gray("(" + path.relative(projectPath, c) + ")")}`,
          value: c,
        })),
      },
    ]);
    console.log();
    return selectedCwd;
  }

  // Fallback to first non-CLI candidate, or first candidate, or projectPath
  return nonCliCandidates[0] || candidates[0] || projectPath;
}

/**
 * Execute command statefully while capturing stdout and stderr.
 *
 * @param {string} command
 * @param {string} cwd
 * @returns {Promise<{ status: string, output: string }>}
 */
function executeCommandAndCapture(command, cwd) {
  return new Promise((resolve) => {
    let output = "";
    const isTui = !!getTuiScreen();

    let spinner = null;
    if (isTui) {
      appendLog("Terminal", `Running: ${command}`, "running");
    } else {
      spinner = createSpinner(chalk.cyanBright("Running command...")).start();
    }

    const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const args = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command];

    const child = spawn(shell, args, {
      cwd,
      stdio: isTui ? ["ignore", "pipe", "pipe"] : ["inherit", "pipe", "pipe"],
      windowsVerbatimArguments: true,
    });

    child.stdout.on("data", (data) => {
      const str = data.toString();
      output += str;
      if (isTui) {
        const cleanStr = stripAnsi(str);
        if (cleanStr.trim()) {
          appendChatMessage("system", `[stdout] ${cleanStr}`);
        }
      } else {
        spinner.stop();
        process.stdout.write(str);
        spinner.start();
      }
    });

    child.stderr.on("data", (data) => {
      const str = data.toString();
      output += str;
      if (isTui) {
        const cleanStr = stripAnsi(str);
        if (cleanStr.trim()) {
          appendChatMessage("system", `[stderr] ${cleanStr}`);
        }
      } else {
        spinner.stop();
        process.stderr.write(str);
        spinner.start();
      }
    });

    child.on("close", (code) => {
      if (isTui) {
        if (code === 0) {
          appendLog("Terminal", `Completed: ${command}`, "success");
        } else {
          appendLog("Terminal", `Failed (code ${code}): ${command}`, "error");
        }
      } else {
        spinner.stop();
      }
      resolve({
        status: code === 0 ? "success" : "failed",
        output: output.trim(),
      });
    });

    child.on("error", (err) => {
      if (isTui) {
        appendLog("Terminal", `Error: ${err.message}`, "error");
      } else {
        spinner.stop();
      }
      resolve({
        status: "failed",
        output: err.message,
      });
    });
  });
}

/**
 * Run a list of AI-suggested commands with permission gates.
 *
 * @param {string}   projectPath   CWD for command execution (initial)
 * @param {string[]} commands      Commands from the AI response
 * @param {Array<{path, action, content}>} fileChanges
 * @param {string}   userMessage   The original user prompt
 * @returns {Promise<Array<{ command: string, status: string, output: string }>>}
 */
export async function runApprovedCommands(projectPath, commands, fileChanges = [], userMessage = "") {
  if (!commands || commands.length === 0) return [];

  const ran = [];
  const targetCwd = await getProjectCwd(projectPath, fileChanges, userMessage);

  for (const command of commands) {
    const trimmed = command.trim();
    
    // ── Check if it is a directory change (cd) command ─────────────────────
    const cdMatch = trimmed.match(/^cd\s+(.+)$/i);
    if (cdMatch) {
      const approved = await askCommandPermission(projectPath, command);
      if (!approved) {
        console.log(chalk.gray(`   Skipped: ${command}`));
        continue;
      }
      
      const target = cdMatch[1].trim().replace(/(^['"]|['"]$)/g, "");
      const resolved = path.resolve(targetCwd, target);
      
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        try {
          process.chdir(resolved);
          console.log(chalk.greenBright(`   ✅ Directory changed to: ${process.cwd()}`));
          ran.push({ command, status: "success", output: `Changed directory to: ${process.cwd()}` });
        } catch (err) {
          console.log(chalk.redBright(`   ❌ Failed to change directory: ${err.message}`));
          ran.push({ command, status: "failed", output: err.message });
        }
      } else {
        console.log(chalk.redBright(`   ❌ Directory does not exist: ${resolved}`));
        ran.push({ command, status: "failed", output: `Directory does not exist: ${resolved}` });
      }
      continue;
    }

    const isInstall = /^npm\s+install|^yarn\s+add|^pnpm\s+add/i.test(trimmed);

    // Choose appropriate permission prompt
    const approved = isInstall
      ? await askInstallPermission(projectPath, command)
      : await askCommandPermission(projectPath, command);

    if (!approved) {
      console.log(chalk.gray(`   Skipped: ${command}`));
      continue;
    }

    console.log(chalk.cyanBright(`\n▶  Running: ${command}`));
    if (targetCwd !== projectPath) {
      console.log(chalk.gray(`   Directory: ${path.relative(projectPath, targetCwd) || "."}`));
    }

    const result = await executeCommandAndCapture(command, targetCwd);
    
    ran.push({
      command,
      status: result.status,
      output: result.output,
    });

    if (result.status === "success") {
      console.log(chalk.greenBright(`   ✅ Done`));
    } else {
      console.log(chalk.redBright(`   ❌ Failed`));
    }
  }

  return ran;
}

