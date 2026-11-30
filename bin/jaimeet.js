#!/usr/bin/env node

import chalk from "chalk";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
const subcommand = args[0];

process.on("SIGINT", () => {
  console.log(chalk.redBright("\n✖️  Jaimeet AI terminated. Goodbye!\n"));
  process.exit(0);
});

function parseAiFlags(restArgs) {
  const opts = { prompt: "", auto: false };
  for (let i = 0; i < restArgs.length; i++) {
    const a = restArgs[i];
    if ((a === "-p" || a === "--prompt") && restArgs[i + 1]) {
      opts.prompt = restArgs[++i];
    } else if (a === "--auto") {
      opts.auto = true;
    }
  }
  return opts;
}

function getVersion() {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")
    );
    return pkg.version || "1.2.0";
  } catch {
    return "1.2.0";
  }
}

async function main() {
  switch (subcommand) {
    case "ai": {
      const { runAiCommand } = await import("../src/ai/commands/aiCommand.js");
      await runAiCommand(parseAiFlags(args.slice(1)));
      break;
    }
    case "scaffold":
    case "create": {
      const { default: runCLI } = await import("../src/main.js");
      await runCLI({ forceScaffold: true });
      break;
    }
    case "auth": {
      const { runAuthCommand } = await import("../src/ai/commands/authCommand.js");
      await runAuthCommand();
      break;
    }
    case "config": {
      const { runConfigCommand } = await import("../src/ai/commands/configCommand.js");
      await runConfigCommand();
      break;
    }
    case "reset": {
      const { runResetCommand } = await import("../src/ai/commands/resetCommand.js");
      await runResetCommand();
      break;
    }
    case "undo": {
      const { runUndoCommand } = await import("../src/ai/commands/undoCommand.js");
      await runUndoCommand();
      break;
    }
    case "-v":
    case "--version": {
      console.log(`create-jaimeet-app / jaimeet v${getVersion()}`);
      break;
    }
    default:
      showHelp();
  }
}

function showHelp() {
  console.log(chalk.bold.cyan("\n🤖 Jaimeet AI — Agentic Developer & Scaffolder CLI\n"));
  console.log(chalk.white("Usage: ") + chalk.yellow("jaimeet <command> [options]\n"));
  console.log(chalk.bold.white("Commands:"));
  console.log(`  ${chalk.yellow("ai")}                    Start interactive AI coding agent`);
  console.log(`  ${chalk.yellow("ai -p \"...\" [--auto]")}  Run one-shot headless agent task`);
  console.log(`  ${chalk.yellow("scaffold")}              Scaffold a new JS/TS/MERN/Next/Backend app`);
  console.log(`  ${chalk.yellow("auth")}                  Manage providers (Gemini, OpenAI, Claude, Groq, OpenRouter, LM Studio, Ollama, Custom)`);
  console.log(`  ${chalk.yellow("config")}                Manage permission modes & project rules`);
  console.log(`  ${chalk.yellow("undo")}                  Restore files from the last AI backup`);
  console.log(`  ${chalk.yellow("reset")}                 Reset project AI memory and history`);
  console.log(`  ${chalk.yellow("--version")}             Show CLI version\n`);
}

main().catch((err) => {
  console.error(chalk.redBright("❌ Fatal Error:"), err.message);
  process.exit(1);
});
