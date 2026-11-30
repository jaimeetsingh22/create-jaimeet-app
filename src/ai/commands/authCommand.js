/**
 * authCommand.js  —  jaimeet auth
 * Manage AI providers (cloud, local LM Studio/Ollama, OpenRouter, Custom) and credentials.
 */

import inquirer from "inquirer";
import chalk from "chalk";
import {
  saveApiKey,
  getApiKey,
  removeApiKey,
  getSavedProviders,
  getGlobalSettings,
  getActiveProvider,
  setActiveProvider,
  getModelForProvider,
  setModelForProvider,
  getProviderEndpoint,
  setProviderEndpoint,
  getCustomProviderConfig,
  setCustomProviderConfig,
  isProviderConfigured,
} from "../core/globalConfig.js";
import { loadProvider, getSupportedProviders } from "../utils/providerLoader.js";
import { makeAiSpinner, aiLog } from "../utils/aiLogger.js";

const PROVIDER_LABELS = {
  gemini:     "Gemini (Google) — Recommended Cloud",
  openai:     "OpenAI (GPT-4o / o-series)",
  claude:     "Claude (Anthropic)",
  groq:       "Groq (Ultra-fast Llama / Mixtral)",
  openrouter: "OpenRouter (Multi-model Gateway — 100+ models)",
  lmstudio:   "LM Studio (Local Server — Free, Private)",
  ollama:     "Ollama (Local Models — Free, Private)",
  custom:     "Custom Provider (Any OpenAI/Anthropic compatible URL)",
};

export async function runAuthCommand() {
  console.log(chalk.bold.cyan("\n🔑 Jaimeet AI — Provider & Model Configuration\n"));

  const activeProvider = getActiveProvider();
  const configured = isProviderConfigured(activeProvider);
  const currentModel = getModelForProvider(activeProvider);

  console.log(
    chalk.gray("Active provider : ") +
      chalk.yellowBright(activeProvider) +
      (configured ? chalk.green(" ✓ ready") : chalk.red(" ✗ needs setup"))
  );
  console.log(chalk.gray("Active model    : ") + chalk.white(currentModel));
  if (activeProvider === "lmstudio" || activeProvider === "ollama" || activeProvider === "custom") {
    console.log(
      chalk.gray("Endpoint URL    : ") + chalk.cyan(getProviderEndpoint(activeProvider) || "(not set)")
    );
  }
  console.log();

  const { action } = await inquirer.prompt([
    {
      type: "list",
      name: "action",
      message: "What would you like to do?",
      choices: [
        { name: "1. Change / setup active provider", value: "change_provider" },
        { name: "2. Change model (supports local auto-discovery & custom model ID)", value: "change_model" },
        { name: "3. Update API key", value: "update_key" },
        { name: "4. Configure endpoint / Custom provider settings", value: "configure_endpoint" },
        { name: "5. Test API / server connection", value: "test" },
        { name: "6. Remove saved key", value: "remove_key" },
        { name: "7. View current config", value: "view" },
        { name: "8. Exit", value: "exit" },
      ],
    },
  ]);

  switch (action) {
    case "change_provider":
      await changeProvider();
      break;
    case "change_model":
      await changeModel();
      break;
    case "update_key":
      await updateApiKey();
      break;
    case "configure_endpoint":
      await configureEndpoint();
      break;
    case "test":
      await testConnection();
      break;
    case "remove_key":
      await removeKey();
      break;
    case "view":
      viewConfig();
      break;
    case "exit":
      break;
  }
}

// ─── Actions ──────────────────────────────────────────────────────────────────

async function changeProvider() {
  const { provider } = await inquirer.prompt([
    {
      type: "list",
      name: "provider",
      message: "Choose your AI provider:",
      choices: getSupportedProviders().map((p) => ({
        name: PROVIDER_LABELS[p] || p,
        value: p,
      })),
    },
  ]);

  setActiveProvider(provider);
  aiLog.success(`Active provider set to: ${chalk.yellowBright(provider)}`);

  if (provider === "custom") {
    await setupCustomProviderInteractive();
    return;
  }

  if (provider === "lmstudio" || provider === "ollama") {
    await setupLocalProviderInteractive(provider);
    return;
  }

  const existing = getApiKey(provider);
  if (!existing) {
    aiLog.info("No API key found for this provider. Let's add one.");
    await updateApiKey(provider);
  }

  // Offer quick model pick for OpenRouter/cloud
  const { pickModel } = await inquirer.prompt([
    {
      type: "confirm",
      name: "pickModel",
      message: `Choose a model for ${provider} now? (current: ${getModelForProvider(provider)})`,
      default: provider === "openrouter",
    },
  ]);
  if (pickModel) {
    await changeModel(provider);
  }
}

async function setupLocalProviderInteractive(provider) {
  const defaultUrl = provider === "lmstudio" ? "http://localhost:1234/v1" : "http://localhost:11434";
  const currentUrl = getProviderEndpoint(provider) || defaultUrl;

  const { baseUrl } = await inquirer.prompt([
    {
      type: "input",
      name: "baseUrl",
      message: `Enter ${provider === "lmstudio" ? "LM Studio" : "Ollama"} server URL:`,
      default: currentUrl,
      validate: (v) => (v.trim().startsWith("http") ? true : "Enter a valid http(s) URL"),
    },
  ]);

  setProviderEndpoint(provider, baseUrl.trim());
  await changeModel(provider);
}

async function setupCustomProviderInteractive() {
  const current = getCustomProviderConfig();
  const existingKey = getApiKey("custom");

  const answers = await inquirer.prompt([
    {
      type: "input",
      name: "name",
      message: "Custom provider display name:",
      default: current.name || "My Custom Provider",
    },
    {
      type: "list",
      name: "apiType",
      message: "API compatibility format:",
      choices: [
        { name: "OpenAI-compatible (/v1/chat/completions — Together, DeepSeek, vLLM, Groq-like, etc.)", value: "openai" },
        { name: "Anthropic-compatible (/v1/messages)", value: "anthropic" },
      ],
      default: current.apiType || "openai",
    },
    {
      type: "input",
      name: "baseUrl",
      message: "Base URL (e.g. https://api.deepseek.com/v1 or http://localhost:8000/v1):",
      default: current.baseUrl || "",
      validate: (v) => (v.trim().startsWith("http") ? true : "Please enter a valid http(s) URL"),
    },
    {
      type: "input",
      name: "model",
      message: "Model ID / name:",
      default: current.model || "deepseek-chat",
      validate: (v) => (v.trim().length > 0 ? true : "Model ID cannot be empty"),
    },
    {
      type: "password",
      name: "apiKey",
      message: `API Key (leave blank if ${existingKey ? "keeping existing or " : ""}not required):`,
      mask: "*",
    },
  ]);

  setCustomProviderConfig({
    name: answers.name.trim(),
    apiType: answers.apiType,
    baseUrl: answers.baseUrl.trim(),
    model: answers.model.trim(),
  });

  if (answers.apiKey && answers.apiKey.trim()) {
    saveApiKey("custom", answers.apiKey.trim());
  }

  aiLog.success(`Custom provider "${answers.name.trim()}" saved!`);
}

async function configureEndpoint() {
  const provider = getActiveProvider();
  if (provider === "custom") {
    await setupCustomProviderInteractive();
    return;
  }
  if (provider === "lmstudio" || provider === "ollama") {
    await setupLocalProviderInteractive(provider);
    return;
  }

  const { target } = await inquirer.prompt([
    {
      type: "list",
      name: "target",
      message: "Which provider endpoint would you like to configure?",
      choices: [
        { name: "LM Studio (Local URL)", value: "lmstudio" },
        { name: "Ollama (Local URL)", value: "ollama" },
        { name: "Custom Provider (Full setup)", value: "custom" },
      ],
    },
  ]);

  if (target === "custom") {
    await setupCustomProviderInteractive();
  } else {
    await setupLocalProviderInteractive(target);
  }
}

async function updateApiKey(providerOverride) {
  const provider = providerOverride || getActiveProvider();

  console.log(
    chalk.gray(
      "\n🔒 Your API key is stored locally and encrypted with AES-256-GCM.\n   We never upload or transmit your key anywhere except the selected provider.\n"
    )
  );

  const { apiKey } = await inquirer.prompt([
    {
      type: "password",
      name: "apiKey",
      message: `Enter your ${chalk.yellowBright(provider)} API key:`,
      mask: "*",
      validate: (v) => (v.trim().length > 0 ? true : "API key cannot be empty."),
    },
  ]);

  saveApiKey(provider, apiKey.trim());
  aiLog.success("API key saved and encrypted successfully!");
}

async function removeKey() {
  const saved = getSavedProviders();
  if (saved.length === 0) {
    aiLog.warn("No saved API keys found.");
    return;
  }

  const { provider } = await inquirer.prompt([
    {
      type: "list",
      name: "provider",
      message: "Which provider's key would you like to remove?",
      choices: saved,
    },
  ]);

  const { confirm } = await inquirer.prompt([
    {
      type: "confirm",
      name: "confirm",
      message: chalk.yellowBright(`Remove API key for ${provider}?`),
      default: false,
    },
  ]);

  if (confirm) {
    removeApiKey(provider);
    aiLog.success(`API key for ${provider} removed.`);
  } else {
    aiLog.info("Cancelled.");
  }
}

async function testConnection() {
  const provider = getActiveProvider();
  const mod = await loadProvider(provider);
  const apiKey = getApiKey(provider);
  const needsKey = typeof mod.requiresApiKey === "function" ? mod.requiresApiKey() : true;

  if (needsKey && !apiKey) {
    aiLog.error(`No API key found for provider: ${provider}`);
    aiLog.info("Run 'jaimeet auth' → 'Update API key' to add one.");
    return;
  }

  const spinner = makeAiSpinner(`Testing connection to ${provider}...`);

  try {
    const model = getModelForProvider(provider);
    const result = await mod.testConnection(apiKey, model, {
      baseUrl: getProviderEndpoint(provider),
    });

    if (result.success) {
      spinner.success({ text: chalk.greenBright(`✅ ${result.message}`) });
    } else {
      spinner.error({ text: chalk.redBright(`❌ ${result.message}`) });
    }
  } catch (err) {
    spinner.error({ text: chalk.redBright(`❌ ${err.message}`) });
  }
}

async function changeModel(providerOverride) {
  const provider = providerOverride || getActiveProvider();
  const mod = await loadProvider(provider);
  const current = getModelForProvider(provider);

  let models = mod.getAvailableModels();
  if (typeof mod.fetchAvailableModels === "function") {
    const spinner = makeAiSpinner(`Fetching available models for ${provider}...`);
    const discovered = await mod.fetchAvailableModels({
      baseUrl: getProviderEndpoint(provider),
      apiKey: getApiKey(provider),
    });
    if (discovered.length > 0) {
      models = [...new Set([...discovered, ...models])];
      spinner.success({ text: chalk.green(`Found ${discovered.length} live model(s) from ${provider}`) });
    } else {
      spinner.stop();
      if (provider === "lmstudio" || provider === "ollama") {
        aiLog.warn(`Could not auto-fetch models from ${provider} (${getProviderEndpoint(provider)}). Showing defaults / custom entry.`);
      }
    }
  }

  const CUSTOM_SENTINEL = "__CUSTOM_MODEL__";
  const choices = [
    ...models.map((m) => ({
      name: m === current ? `${m} (current)` : m,
      value: m,
    })),
    { name: "✎ Enter a custom model ID manually...", value: CUSTOM_SENTINEL },
  ];

  let { model } = await inquirer.prompt([
    {
      type: "list",
      name: "model",
      message: `Choose model for ${chalk.yellowBright(provider)}:`,
      choices,
    },
  ]);

  if (model === CUSTOM_SENTINEL) {
    const { customModel } = await inquirer.prompt([
      {
        type: "input",
        name: "customModel",
        message: "Enter exact model ID (e.g. qwen2.5-coder:14b or deepseek/deepseek-r1):",
        default: current,
        validate: (v) => (v.trim().length > 0 ? true : "Model ID cannot be empty"),
      },
    ]);
    model = customModel.trim();
  }

  setModelForProvider(provider, model);
  aiLog.success(`Model for ${provider} set to: ${chalk.yellowBright(model)}`);
}

function viewConfig() {
  const settings = getGlobalSettings();
  const saved = getSavedProviders();

  console.log(chalk.bold.cyan("\n📋 Current Jaimeet AI Config\n"));
  console.log(
    chalk.gray("Active provider : ") + chalk.yellowBright(settings.activeProvider)
  );
  console.log(chalk.gray("Saved keys      : ") + chalk.white(saved.join(", ") || "none"));
  console.log(chalk.gray("\nEndpoints:"));
  console.log(`  ${chalk.gray("lmstudio".padEnd(12))} ${chalk.cyan(settings.endpoints?.lmstudio)}`);
  console.log(`  ${chalk.gray("ollama".padEnd(12))} ${chalk.cyan(settings.endpoints?.ollama)}`);
  console.log(
    `  ${chalk.gray("custom".padEnd(12))} ${chalk.cyan(
      settings.customProvider?.baseUrl || "(not configured)"
    )} [${settings.customProvider?.apiType || "openai"}]`
  );
  console.log(chalk.gray("\nModels:"));
  for (const [p, m] of Object.entries(settings.models || {})) {
    console.log(`  ${chalk.gray(p.padEnd(12))} ${chalk.white(m)}`);
  }
  console.log();
}
