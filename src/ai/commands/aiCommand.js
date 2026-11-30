/**
 * aiCommand.js  —  jaimeet ai
 * Agentic developer CLI supporting:
 *   - Interactive TUI with live tool activity logs, diffs, slash commands, & permission control
 *   - Headless one-shot mode: `jaimeet ai -p "..." [--auto]`
 *   - Built-in high-speed project scaffolding (`/scaffold` or natural language)
 */

import inquirer from "inquirer";
import chalk from "chalk";
import path from "node:path";
import fs from "node:fs";
import { execSync } from "node:child_process";

import {
  getActiveProvider,
  setActiveProvider,
  getApiKey,
  saveApiKey,
  removeApiKey,
  getSavedProviders,
  getModelForProvider,
  setModelForProvider,
  getProviderEndpoint,
  isProviderConfigured,
  getThinkingLevel,
  setThinkingLevel,
} from "../core/globalConfig.js";
import { loadProvider, getSupportedProviders } from "../utils/providerLoader.js";
import { aiLog } from "../utils/aiLogger.js";
import { scanProject, buildProjectMap } from "../core/projectScanner.js";
import {
  hasExistingSession,
  initMemory,
  appendHistory,
  getRecentHistory,
  loadContext,
  saveContext,
  saveProjectMap,
  loadRules,
  listSessions,
  getActiveSessionId,
  setActiveSessionId,
  createSession,
  deleteSession,
  clearAllSessions,
  resetMemory,
  loadHistory,
  loadMemory,
} from "../core/projectMemory.js";
import { buildPromptContext } from "../core/contextBuilder.js";
import { runAgentLoop } from "../core/agentRunner.js";
import {
  getPermissionMode,
  setPermissionMode,
  resetSessionApprovals,
} from "../core/permissionGuard.js";
import { restoreLatestBackup } from "../core/backupManager.js";

import {
  initTui,
  appendChatMessage,
  appendLog,
  clearChatDisplay,
  setTimelineStep,
  resetTimeline,
  updateContextPanel,
  updateStatusBar,
  updateTuiHeader,
  renderDiffInChat,
  exitTui,
  getTuiScreen,
  startInputLoop,
  showConfirmPrompt,
  showInteractiveList,
  showTextModal,
  endModalLock,
} from "../core/tuiManager.js";

// ─── Internal generator intent detection ──────────────────────────────────────

const GENERATOR_INTENTS = [
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\bmern\b/i, generator: "MERN" },
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\breact\s*(\+|\s+with)?\s*(ts|typescript)\b/i, generator: "ReactTS" },
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\breact\b/i, generator: "ReactJS" },
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\bnext\.?js\b/i, generator: "NextJS" },
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\bbackend\s+with\s+ssr\b/i, generator: "BackendSSR" },
  { pattern: /\b(create|setup|bana\s+do|banao|scaffold)\b.*\bbackend\b/i, generator: "BackendAPI" },
];

function detectInternalGeneratorIntent(prompt) {
  for (const { pattern, generator } of GENERATOR_INTENTS) {
    if (pattern.test(prompt)) return generator;
  }
  return null;
}

async function runInternalGenerator(generatorName) {
  const map = {
    MERN:       () => import("../../templates/mern_stack/index.js"),
    ReactJS:    () => import("../../templates/react_js/index.js"),
    ReactTS:    () => import("../../templates/react_ts/index.js"),
    NextJS:     () => import("../../templates/nextjs/index.js"),
    BackendAPI: () => import("../../templates/backend_with_api/index.js"),
    BackendSSR: () => import("../../templates/backend_with_ssr/index.js"),
  };
  const fnNames = {
    MERN: "generateMERN",
    ReactJS: "generateReactJS",
    ReactTS: "generateReactTS",
    NextJS: "generateNextJS",
    BackendAPI: "generateBackendAPI",
    BackendSSR: "generateBackendSSR",
  };

  const mod = await map[generatorName]();
  const fn = mod[fnNames[generatorName]];
  if (!fn) throw new Error(`Generator function not found for ${generatorName}`);
  return fn;
}

function cleanStdinForBlessed() {
  process.stdin.removeAllListeners("data");
  process.stdin.removeAllListeners("keypress");
  if (process.stdin.isRaw) {
    try { process.stdin.setRawMode(false); } catch {}
  }
  process.stdin.resume();
}

function syncSidebar(projectPath, relevantFilesCount = 0) {
  const ctx = scanProject(projectPath);
  const projectMap = buildProjectMap(projectPath);
  saveContext(projectPath, ctx);
  saveProjectMap(projectPath, projectMap);

  const rules = loadRules(projectPath);
  const memory = loadMemory(projectPath);
  const filesCount = Object.values(projectMap).reduce((sum, list) => sum + list.length, 0);
  const recentHistory = getRecentHistory(projectPath, 20);

  updateContextPanel(
    ctx,
    memory,
    rules,
    {
      slidingWindow: recentHistory.length > 0,
      memoryJson: fs.existsSync(path.join(projectPath, ".jaimeet", "memory.json")),
      contextJson: fs.existsSync(path.join(projectPath, ".jaimeet", "context.json")),
      rulesJson: fs.existsSync(path.join(projectPath, ".jaimeet", "rules.json")),
      relevantFilesCount,
    },
    {
      messagesCount: recentHistory.length,
      filesCount,
      memoryLoaded: Object.keys(memory).length > 0,
    },
    recentHistory
  );
}

// ─── Provider Readiness Helper ────────────────────────────────────────────────

async function ensureProviderReady() {
  let providerName = getActiveProvider();
  if (!isProviderConfigured(providerName)) {
    aiLog.warn(`Provider "${chalk.yellowBright(providerName)}" is not configured yet.`);
    const { setupNow } = await inquirer.prompt([
      {
        type: "confirm",
        name: "setupNow",
        message: "Would you like to configure your AI provider / API key now?",
        default: true,
      },
    ]);
    if (!setupNow) return null;

    const { runAuthCommand } = await import("./authCommand.js");
    await runAuthCommand();

    providerName = getActiveProvider();
    if (!isProviderConfigured(providerName)) {
      aiLog.error("Setup completed but provider is still not configured.");
      return null;
    }
  }

  const provider = await loadProvider(providerName);
  const apiKey = getApiKey(providerName);
  const model = getModelForProvider(providerName);
  return { providerName, provider, apiKey, model };
}

// ─── Headless One-Shot Execution ──────────────────────────────────────────────

async function runHeadlessPrompt(projectPath, prompt, options = {}) {
  const ready = await ensureProviderReady();
  if (!ready) return;

  if (!hasExistingSession(projectPath)) {
    const ctx = scanProject(projectPath);
    const map = buildProjectMap(projectPath);
    initMemory(projectPath, ctx);
    createSession(projectPath, "Headless");
    saveContext(projectPath, ctx);
    saveProjectMap(projectPath, map);
  }

  if (options.auto) {
    setPermissionMode(projectPath, "auto");
  }

  const context = buildPromptContext(projectPath, prompt);
  console.log(chalk.cyanBright(`\n🤖 Jaimeet AI (${ready.providerName}/${ready.model}) — Running...\n`));

  const result = await runAgentLoop({
    projectPath,
    userMessage: prompt,
    provider: ready.provider,
    providerName: ready.providerName,
    apiKey: ready.apiKey,
    model: ready.model,
    context,
    callbacks: {
      onStep: (step, max, label) => {
        console.log(chalk.gray(`[Step ${step}/${max}] ${label}`));
      },
      onThought: (thought) => {
        console.log(chalk.magenta(`💭 ${thought}`));
      },
      onToolEvent: ({ category, message, status }) => {
        const color = status === "error" ? chalk.red : status === "warn" ? chalk.yellow : chalk.cyan;
        console.log(color(`  [${category}] ${message}`));
      },
      onDiff: (filePath, diffText) => {
        console.log(chalk.yellow(`\n📄 Diff: ${filePath}`));
        console.log(diffText);
      },
      onStdout: (_stream, text) => {
        process.stdout.write(chalk.gray(text));
      },
    },
  });

  if (result.error) {
    console.error(chalk.redBright(`\n❌ Error: ${result.error}\n`));
    process.exitCode = 1;
    return;
  }

  appendHistory(projectPath, { role: "user", content: prompt });
  appendHistory(projectPath, { role: "assistant", content: result.summary });

  console.log(chalk.greenBright("\n✨ Jaimeet AI:\n"));
  console.log(result.summary);
  console.log();
}

// ─── Main Export ──────────────────────────────────────────────────────────────

export async function runAiCommand(cliOptions = {}) {
  let projectPath = process.cwd();

  if (cliOptions.prompt) {
    await runHeadlessPrompt(projectPath, cliOptions.prompt, cliOptions);
    return;
  }

  const ready = await ensureProviderReady();
  if (!ready) return;

  let { providerName, provider, apiKey, model } = ready;

  // Session resume prompt BEFORE starting TUI
  let shouldLoadHistory = false;
  if (hasExistingSession(projectPath)) {
    const { resumeChoice } = await inquirer.prompt([
      {
        type: "confirm",
        name: "resumeChoice",
        message: "An existing session was found. Resume previous session?",
        default: true,
      },
    ]);
    shouldLoadHistory = resumeChoice;
  }

  cleanStdinForBlessed();
  resetSessionApprovals();

  if (!hasExistingSession(projectPath)) {
    const ctx = scanProject(projectPath);
    const map = buildProjectMap(projectPath);
    initMemory(projectPath, ctx);
    createSession(projectPath, "New Chat");
    saveContext(projectPath, ctx);
    saveProjectMap(projectPath, map);
  } else if (!getActiveSessionId(projectPath)) {
    createSession(projectPath, "New Chat");
  }

  const sessions = listSessions(projectPath);
  const activeId = getActiveSessionId(projectPath);
  const activeSessionTitle = sessions.find((s) => s.id === activeId)?.title || "Active Session";

  const bootTui = () => {
    initTui({
      providerName,
      modelName: model,
      sessionName: activeSessionTitle.slice(0, 22),
      permissionMode: getPermissionMode(projectPath),
      thinkingLevel: getThinkingLevel(),
    });

    const screen = getTuiScreen();
    screen.on("refresh-context", () => {
      syncSidebar(projectPath, 0);
      appendLog("System", "Workspace re-scanned and context synced.", "success");
    });

    screen.on("save-session", () => {
      syncSidebar(projectPath, 0);
    });

    screen.on("cycle-mode", () => {
      const order = ["ask", "auto", "plan"];
      const current = getPermissionMode(projectPath);
      const next = order[(order.indexOf(current) + 1) % order.length];
      setPermissionMode(projectPath, next);
      updateTuiHeader({ permissionMode: next });
      appendLog("Mode", `Switched to ${next.toUpperCase()} mode`, "info");
    });

    screen.on("cycle-thinking", () => {
      const order = ["low", "medium", "high"];
      const current = getThinkingLevel();
      const next = order[(order.indexOf(current) + 1) % order.length];
      setThinkingLevel(next);
      updateTuiHeader({ thinkingLevel: next });
      appendLog("Thinking", `Thinking level: ${next.toUpperCase()}`, "info");
    });

    screen.on("switch-model", () => {
      openModelSwitcher()
        .catch(() => {})
        .finally(() => endModalLock());
    });
  };

  bootTui();
  appendLog("System", `Loaded ${providerName} (${model})`, "success");
  appendLog("Mode", `Permission mode: ${getPermissionMode(projectPath).toUpperCase()}`, "info");

  if (shouldLoadHistory) {
    const history = loadHistory(projectPath);
    if (history && history.length > 0) {
      history.forEach((msg) => appendChatMessage(msg.role, msg.content));
      appendLog("Session", `Restored ${history.length} message(s)`, "success");
    }
  }

  syncSidebar(projectPath, 0);

  // ── Helper: Scaffold runner inside TUI ───────────────────────────────────
  async function executeScaffolder(generatorChoice, userPromptText = "") {
    let finalGeneratorName = generatorChoice;

    if (!finalGeneratorName) {
      const picked = await showConfirmPrompt("Choose a project template to scaffold:", [
        "MERN",
        "NextJS",
        "ReactTS",
        "ReactJS",
        "BackendAPI",
        "BackendSSR",
        "Cancel",
      ]);
      if (picked === "Cancel") return;
      finalGeneratorName = picked;
    } else if (finalGeneratorName === "ReactJS") {
      const hasTS = /\b(ts|typescript)\b/i.test(userPromptText);
      const hasJS = /\b(js|javascript)\b/i.test(userPromptText);
      if (!hasTS && !hasJS) {
        const langChoice = await showConfirmPrompt("Choose language for React:", [
          "TypeScript (ReactTS)",
          "JavaScript (ReactJS)",
        ]);
        if (langChoice.startsWith("TypeScript")) finalGeneratorName = "ReactTS";
      }
    }

    appendLog("Scaffold", `Launching ${finalGeneratorName} generator...`, "running");
    exitTui();

    let scaffoldSuccess = false;
    let newProjectPath = "";
    try {
      const generatorFn = await runInternalGenerator(finalGeneratorName);
      console.log(chalk.cyanBright(`\n🚀 Scaffolding ${finalGeneratorName} template...\n`));

      const { projectName } = await inquirer.prompt([
        {
          type: "input",
          name: "projectName",
          message: "📁 Enter your project name:",
          default: "my-app",
        },
      ]);
      const normalized = projectName.trim().toLowerCase().replace(/\s+/g, "-");
      const { createProjectFolder } = await import("../../utils/copyTemplate.js");
      newProjectPath = await createProjectFolder(normalized);
      await generatorFn(newProjectPath, normalized);
      scaffoldSuccess = true;
    } catch (err) {
      console.error(chalk.redBright(`❌ Scaffolding failed: ${err.message}`));
    }

    if (scaffoldSuccess && newProjectPath) {
      process.chdir(newProjectPath);
      projectPath = process.cwd();
      const freshCtx = scanProject(projectPath);
      const freshMap = buildProjectMap(projectPath);
      initMemory(projectPath, freshCtx);
      createSession(projectPath, path.basename(newProjectPath));
      saveContext(projectPath, freshCtx);
      saveProjectMap(projectPath, freshMap);
    }

    cleanStdinForBlessed();
    bootTui();
    syncSidebar(projectPath, 0);
    appendLog("Scaffold", scaffoldSuccess ? `Ready in ${path.basename(projectPath)}` : "Scaffold aborted", scaffoldSuccess ? "success" : "warn");
    startInputLoop(handleUserInput);
  }

  // ── Helper: Interactive History / Sessions Browser ───────────────────────
  async function openHistoryBrowser(title = "Chat History & Sessions") {
    while (true) {
      const all = listSessions(projectPath).slice().reverse(); // newest first
      const curActiveId = getActiveSessionId(projectPath);

      const items = all.map((s) => {
        const mark = s.id === curActiveId ? "★ " : "  ";
        const dateStr = s.createdAt ? new Date(s.createdAt).toLocaleDateString() : "";
        return {
          label: `${mark}${s.title}  (${s.messageCount} msgs${dateStr ? " • " + dateStr : ""})`,
          value: { type: "session", session: s },
        };
      });

      items.push({ label: "+ Start New Chat Session", value: { type: "new" } });
      if (all.length > 0) {
        items.push({ label: "🗑  Clear ALL Chat History", value: { type: "clear_all" } });
      }

      const res = await showInteractiveList({
        title,
        items,
        allowDeleteKey: true,
        hint: "↑/↓ Highlight  •  Enter Open  •  d Delete  •  Esc Close",
      });

      if (res.action === "cancel" || !res.value) return;

      if (res.value.type === "new") {
        const newId = createSession(projectPath, "New Chat");
        setActiveSessionId(projectPath, newId);
        clearChatDisplay();
        updateTuiHeader({ sessionName: "New Chat" });
        syncSidebar(projectPath, 0);
        appendLog("Session", "Started a new chat session.", "success");
        return;
      }

      if (res.value.type === "clear_all") {
        const confirm = await showConfirmPrompt(
          `Delete ALL ${all.length} saved chat session(s)?`,
          ["Yes, delete all", "Cancel"]
        );
        if (confirm === "Yes, delete all") {
          clearAllSessions(projectPath);
          const freshId = createSession(projectPath, "New Chat");
          setActiveSessionId(projectPath, freshId);
          clearChatDisplay();
          updateTuiHeader({ sessionName: "New Chat" });
          syncSidebar(projectPath, 0);
          appendLog("History", "Cleared all chat history.", "success");
          appendChatMessage("system", "All chat history cleared. Fresh session started.");
          return;
        }
        continue;
      }

      if (res.value.type === "session") {
        const target = res.value.session;

        if (res.action === "delete") {
          const confirm = await showConfirmPrompt(
            `Delete chat "${target.title}"?`,
            ["Yes, delete", "Cancel"]
          );
          if (confirm === "Yes, delete") {
            deleteSession(projectPath, target.id);
            if (!getActiveSessionId(projectPath)) {
              createSession(projectPath, "New Chat");
            }
            const nextId = getActiveSessionId(projectPath);
            const nextSession = listSessions(projectPath).find((s) => s.id === nextId);
            clearChatDisplay();
            const hist = loadHistory(projectPath);
            hist.forEach((m) => appendChatMessage(m.role, m.content));
            updateTuiHeader({ sessionName: (nextSession?.title || "New Chat").slice(0, 22) });
            syncSidebar(projectPath, 0);
            appendLog("History", `Deleted "${target.title}"`, "success");
          }
          continue; // reopen updated list
        }

        // Open / switch to selected session
        setActiveSessionId(projectPath, target.id);
        clearChatDisplay();
        const hist = loadHistory(projectPath);
        hist.forEach((m) => appendChatMessage(m.role, m.content));
        updateTuiHeader({ sessionName: target.title.slice(0, 22) });
        syncSidebar(projectPath, 0);
        appendLog("Session", `Loaded "${target.title}" (${hist.length} msgs)`, "success");
        return;
      }
    }
  }

  // ── Helper: Interactive API Key Manager ──────────────────────────────────
  async function openApiKeyManager() {
    const saved = getSavedProviders();
    const res = await showInteractiveList({
      title: `API Key Manager (Saved: ${saved.join(", ") || "none"})`,
      items: [
        { label: "🔑 Set / Update an API Key", value: "set" },
        { label: "🗑  Reset / Remove a Saved API Key", value: "remove" },
        { label: "⚙  Open Full Provider Auth Wizard", value: "wizard" },
      ],
      hint: "↑/↓ Highlight  •  Enter Select  •  Esc Close",
    });

    if (res.action === "cancel") return;

    if (res.value === "set") {
      const provPick = await showInteractiveList({
        title: "Choose provider to update API key",
        items: ["gemini", "openai", "claude", "groq", "openrouter", "custom"],
      });
      if (provPick.action !== "select") return;
      const entered = await showTextModal({
        title: `Enter API Key for ${provPick.value}`,
        placeholder: "Paste API key and press Enter (masked)",
        censor: true,
      });
      if (entered) {
        saveApiKey(provPick.value, entered);
        if (provPick.value === providerName) apiKey = entered;
        appendLog("Auth", `API key saved for ${provPick.value}`, "success");
        appendChatMessage("system", `API key updated for ${provPick.value}.`);
      }
      return;
    }

    if (res.value === "remove") {
      const currentSaved = getSavedProviders();
      if (currentSaved.length === 0) {
        appendChatMessage("system", "No saved API keys found to reset.");
        return;
      }
      const keyPick = await showInteractiveList({
        title: "Select API key to remove / reset",
        items: currentSaved,
      });
      if (keyPick.action !== "select") return;
      const confirm = await showConfirmPrompt(
        `Remove saved API key for ${keyPick.value}?`,
        ["Yes, remove key", "Cancel"]
      );
      if (confirm === "Yes, remove key") {
        removeApiKey(keyPick.value);
        if (keyPick.value === providerName) apiKey = null;
        appendLog("Auth", `Removed API key for ${keyPick.value}`, "warn");
        appendChatMessage("system", `API key for "${keyPick.value}" has been reset/removed.`);
      }
      return;
    }

    if (res.value === "wizard") {
      exitTui();
      const { runAuthCommand } = await import("./authCommand.js");
      await runAuthCommand();
      cleanStdinForBlessed();
      providerName = getActiveProvider();
      provider = await loadProvider(providerName);
      apiKey = getApiKey(providerName);
      model = getModelForProvider(providerName);
      bootTui();
      syncSidebar(projectPath, 0);
      startInputLoop(handleUserInput);
    }
  }

  // ── Helper: Interactive Model Switcher (for /model & Ctrl+K) ─────────────
  async function openModelSwitcher() {
    let models = provider.getAvailableModels();
    if (typeof provider.fetchAvailableModels === "function") {
      appendLog("Provider", `Fetching models for ${providerName}...`, "running");
      const discovered = await provider.fetchAvailableModels({
        baseUrl: getProviderEndpoint(providerName),
        apiKey,
      });
      if (discovered.length > 0) {
        models = [...new Set([...discovered, ...models])];
      }
    }
    const CUSTOM_ID = "__CUSTOM__";
    const items = [
      ...models.slice(0, 25).map((m) => ({
        label: m === model ? `★ ${m} (current)` : `  ${m}`,
        value: m,
      })),
      { label: "✎ Enter custom model ID...", value: CUSTOM_ID },
    ];
    const res = await showInteractiveList({
      title: `Switch Model (${providerName} — current: ${model})`,
      items,
      hint: "↑/↓ Highlight  •  Enter Switch  •  Esc Cancel",
    });
    if (res.action !== "select") return;

    let chosenModel = res.value;
    if (chosenModel === CUSTOM_ID) {
      const typed = await showTextModal({
        title: `Custom Model ID (${providerName})`,
        placeholder: "e.g. gemini-2.5-flash or qwen2.5-coder:14b",
      });
      if (!typed) return;
      chosenModel = typed;
    }

    setModelForProvider(providerName, chosenModel);
    model = chosenModel;
    updateTuiHeader({ modelName: model });
    appendLog("Model", `Switched to ${model}`, "success");
    appendChatMessage("system", `Model switched to: ${model}`);
  }

  // ── Helper: Slash commands ───────────────────────────────────────────────
  async function handleSlashCommand(rawText) {
    const [cmd, ...rest] = rawText.trim().split(/\s+/);
    const arg = rest.join(" ").trim();

    switch (cmd.toLowerCase()) {
      case "/help": {
        appendChatMessage(
          "assistant",
          [
            "### Available Slash Commands & Shortcuts",
            "- `/history` — Browse past chats with **Up/Down** highlight, open or press `d` to delete",
            "- `/sessions` — Switch, create, or delete chat sessions",
            "- `/new` — Start a fresh chat session",
            "- `/mode [ask|auto|plan]` — Switch permission mode (`ask`, `auto`, `plan`) — Shortcut: `Ctrl+Y`",
            "- `/thinking [low|medium|high]` — Set reasoning depth (`low`, `medium`, `high`) — Shortcut: `Ctrl+E`",
            "- `/model` — Switch model from current provider's available models — Shortcut: `Ctrl+K`",
            "- `/provider` — Switch provider (Gemini, OpenAI, Claude, Groq, OpenRouter, LM Studio, Ollama, Custom)",
            "- `/apikey` or `/reset-key` — Update or remove/reset saved API keys",
            "- `/scaffold` — Launch the project template scaffolder",
            "- `/undo` — Restore files from the most recent AI backup",
            "- `/reset` — Reset project AI memory, history, and rules",
            "- `/clear` — Clear chat (`Ctrl+L`)  •  `Ctrl+B` Toggle logs  •  `Ctrl+G` Help",
            "- `/status` — Show stack context, permission rules & git status",
            "- `/exit` — Quit Jaimeet AI",
          ].join("\n")
        );
        return true;
      }

      case "/clear": {
        clearChatDisplay();
        appendLog("System", "Chat display cleared.", "info");
        return true;
      }

      case "/exit":
      case "/quit": {
        exitTui();
        process.exit(0);
      }

      case "/mode": {
        let target = arg.toLowerCase();
        if (!["ask", "auto", "plan"].includes(target)) {
          const res = await showInteractiveList({
            title: "Select Permission Mode",
            items: [
              { label: "ask  — Prompt before file edits & commands (Default)", value: "ask" },
              { label: "auto — Auto-approve safe edits & commands", value: "auto" },
              { label: "plan — Read-only analysis & planning", value: "plan" },
            ],
          });
          if (res.action !== "select") return true;
          target = res.value;
        }
        setPermissionMode(projectPath, target);
        updateTuiHeader({ permissionMode: target });
        appendLog("Mode", `Permission mode set to ${target.toUpperCase()}`, "success");
        appendChatMessage("system", `Permission mode switched to: ${target.toUpperCase()}`);
        return true;
      }

      case "/provider": {
        const res = await showInteractiveList({
          title: `Switch Provider (current: ${providerName})`,
          items: getSupportedProviders().map((p) => ({
            label: p === providerName ? `★ ${p} (active)` : `  ${p}`,
            value: p,
          })),
        });
        if (res.action !== "select") return true;
        const picked = res.value;

        if (!isProviderConfigured(picked)) {
          if (picked === "custom") {
            exitTui();
            const { runAuthCommand } = await import("./authCommand.js");
            setActiveProvider(picked);
            await runAuthCommand();
            cleanStdinForBlessed();
            providerName = getActiveProvider();
            provider = await loadProvider(providerName);
            apiKey = getApiKey(providerName);
            model = getModelForProvider(providerName);
            bootTui();
            syncSidebar(projectPath, 0);
            startInputLoop(handleUserInput);
            return true;
          } else {
            const entered = await showTextModal({
              title: `Enter API Key for ${picked}`,
              placeholder: "Paste API key and press Enter",
              censor: true,
            });
            if (!entered) return true;
            saveApiKey(picked, entered);
            setActiveProvider(picked);
          }
        } else {
          setActiveProvider(picked);
        }

        providerName = getActiveProvider();
        provider = await loadProvider(providerName);
        apiKey = getApiKey(providerName);
        model = getModelForProvider(providerName);
        updateTuiHeader({ providerName, modelName: model });
        appendLog("Provider", `Switched to ${providerName} (${model})`, "success");
        return true;
      }

      case "/thinking":
      case "/think": {
        let target = arg.toLowerCase();
        if (!["low", "medium", "high"].includes(target)) {
          const cur = getThinkingLevel();
          const res = await showInteractiveList({
            title: `Select Thinking Capability (current: ${cur.toUpperCase()})`,
            items: [
              { label: `${cur === "low" ? "★ " : "  "}low    — Fast replies, minimal reasoning (6 max steps)`, value: "low" },
              { label: `${cur === "medium" ? "★ " : "  "}medium — Balanced depth & speed (12 max steps)`, value: "medium" },
              { label: `${cur === "high" ? "★ " : "  "}high   — Deep analysis & thorough checks (20 max steps)`, value: "high" },
            ],
          });
          if (res.action !== "select") return true;
          target = res.value;
        }
        setThinkingLevel(target);
        updateTuiHeader({ thinkingLevel: target });
        appendLog("Thinking", `Thinking level set to ${target.toUpperCase()}`, "success");
        appendChatMessage("system", `Thinking capability set to: ${target.toUpperCase()}`);
        return true;
      }

      case "/model": {
        await openModelSwitcher();
        return true;
      }

      case "/apikey":
      case "/reset-key":
      case "/auth": {
        await openApiKeyManager();
        return true;
      }

      case "/scaffold": {
        await executeScaffolder(null, "");
        return true;
      }

      case "/undo": {
        const restored = restoreLatestBackup(projectPath);
        if (!restored || restored.length === 0) {
          appendChatMessage("system", "No backups available to undo.");
          appendLog("Undo", "No backups found.", "warn");
        } else {
          appendChatMessage("system", `Restored ${restored.length} file(s): ${restored.join(", ")}`);
          appendLog("Undo", `Restored ${restored.length} file(s)`, "success");
          syncSidebar(projectPath, 0);
        }
        return true;
      }

      case "/reset": {
        const confirm = await showConfirmPrompt(
          "Reset project AI memory, chat history, and rules?",
          ["Yes, reset project AI state", "Cancel"]
        );
        if (confirm === "Yes, reset project AI state") {
          const fresh = scanProject(projectPath);
          resetMemory(projectPath, fresh);
          createSession(projectPath, "New Chat");
          clearChatDisplay();
          updateTuiHeader({ sessionName: "New Chat", permissionMode: getPermissionMode(projectPath) });
          syncSidebar(projectPath, 0);
          appendLog("Reset", "Project AI memory and history reset.", "success");
        }
        return true;
      }

      case "/new": {
        const newId = createSession(projectPath, "New Chat");
        setActiveSessionId(projectPath, newId);
        clearChatDisplay();
        updateTuiHeader({ sessionName: "New Chat" });
        syncSidebar(projectPath, 0);
        appendLog("Session", "Started a new chat session.", "success");
        return true;
      }

      case "/history": {
        await openHistoryBrowser("Chat History (Select or Press 'd' to Delete)");
        return true;
      }

      case "/sessions": {
        await openHistoryBrowser("Saved Sessions");
        return true;
      }

      case "/status": {
        const ctx = loadContext(projectPath);
        const rules = loadRules(projectPath);
        let gitStat = "(not a git repo)";
        try {
          gitStat = execSync("git status --short", { cwd: projectPath, encoding: "utf8", stdio: "pipe" }).trim() || "clean";
        } catch {}
        appendChatMessage(
          "assistant",
          [
            `### Workspace Status`,
            `- **Directory:** \`${projectPath}\``,
            `- **Provider / Model:** \`${providerName}\` / \`${model}\``,
            `- **Permission Mode:** \`${getPermissionMode(projectPath).toUpperCase()}\``,
            `- **Stack:** framework=\`${ctx.framework}\`, backend=\`${ctx.backend || "none"}\`, db=\`${ctx.database || "none"}\``,
            `- **Rules:** files=\`${rules.allowFileChanges}\`, commands=\`${rules.allowCommandExecution}\`, installs=\`${rules.allowDependencyInstall}\``,
            `- **Git:**\n\`\`\`\n${gitStat}\n\`\`\``,
          ].join("\n")
        );
        return true;
      }

      default:
        appendChatMessage("system", `Unknown slash command "${cmd}". Type /help for options.`);
        return true;
    }
  }

  // ── Main Chat Input Handler ──────────────────────────────────────────────
  async function handleUserInput(userMessage) {
    projectPath = process.cwd();

    if (userMessage.startsWith("/")) {
      await handleSlashCommand(userMessage);
      return;
    }

    appendChatMessage("user", userMessage);
    resetTimeline();
    updateStatusBar("Working...", model);

    // 1. Scan
    setTimelineStep("scan", "running");
    appendLog("Scan", "Scanning workspace layout...", "running");
    const activeContext = scanProject(projectPath);
    const activeProjectMap = buildProjectMap(projectPath);
    saveContext(projectPath, activeContext);
    saveProjectMap(projectPath, activeProjectMap);
    setTimelineStep("scan", "success");

    // 2. Check internal generator intent ONLY if user explicitly asked to scaffold
    const generatorName = detectInternalGeneratorIntent(userMessage);
    if (generatorName && activeContext.framework === "unknown") {
      appendHistory(projectPath, { role: "user", content: userMessage });
      await executeScaffolder(generatorName, userMessage);
      return;
    }

    // 3. Context build
    setTimelineStep("context", "running");
    const context = buildPromptContext(projectPath, userMessage);
    syncSidebar(projectPath, context.relevantFilesCount || 0);
    setTimelineStep("context", "success");
    appendLog("Context", `Prepared context (${context.relevantFilesCount || 0} pre-loaded files)`, "success");

    // 4. Multi-step Agentic Loop
    setTimelineStep("think", "running");
    const result = await runAgentLoop({
      projectPath,
      userMessage,
      provider,
      providerName,
      apiKey,
      model,
      context,
      callbacks: {
        onStep: (step, max, label) => {
          updateStatusBar(`Step ${step}/${max}: ${label}`, model);
          if (label.startsWith("Tool:")) {
            setTimelineStep("think", "success");
            setTimelineStep("tools", "running");
          } else {
            setTimelineStep("think", "running");
          }
        },
        onThought: (thought) => {
          appendLog("Thought", thought, "info");
        },
        onToolEvent: ({ category, message, status }) => {
          appendLog(category, message, status);
        },
        onDiff: (filePath, diffText) => {
          renderDiffInChat(filePath, diffText);
        },
        onStdout: (stream, text) => {
          appendChatMessage("system", `[${stream}] ${text.trimEnd()}`);
        },
      },
    });

    if (result.error) {
      setTimelineStep("think", "error");
      appendChatMessage("system", `Error: ${result.error}`);
      updateStatusBar("Ready", model);
      return;
    }

    setTimelineStep("think", "success");
    setTimelineStep("tools", "success");
    setTimelineStep("verify", "running");

    // Persist conversation turns!
    appendHistory(projectPath, { role: "user", content: userMessage });
    appendHistory(projectPath, { role: "assistant", content: result.summary });

    appendChatMessage("assistant", result.summary);
    setTimelineStep("verify", "success");
    appendLog("Done", `Completed in ${result.stepsUsed} step(s)`, "success");

    syncSidebar(projectPath, 0);
    updateTuiHeader({
      sessionName:
        listSessions(projectPath).find((s) => s.id === getActiveSessionId(projectPath))?.title?.slice(0, 22) ||
        "Active Session",
    });
    updateStatusBar("Ready", model);
  }

  startInputLoop(handleUserInput);
}
