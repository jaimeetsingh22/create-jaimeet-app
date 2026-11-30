/**
 * globalConfig.js
 * Manages OS-level Jaimeet AI configuration stored in ~/.jaimeet/
 * API keys are encrypted with AES-256-GCM using the machine's unique ID.
 *
 * Storage layout:
 *   ~/.jaimeet/
 *     providers.json.enc   ← encrypted { provider: apiKey } map
 *     global-settings.json ← { activeProvider, models, endpoints, customProvider }
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import nodeMachineId from "node-machine-id";
const { machineIdSync } = nodeMachineId;

const ALGORITHM = "aes-256-gcm";

function getJaimeetDir() {
  return process.env.JAIMEET_HOME || path.join(os.homedir(), ".jaimeet");
}
function getEncFile() {
  return path.join(getJaimeetDir(), "providers.json.enc");
}
function getSettingsFile() {
  return path.join(getJaimeetDir(), "global-settings.json");
}
const JAIMEET_DIR = getJaimeetDir();

// ─── Key Derivation ────────────────────────────────────────────────────────────

function getEncryptionKey() {
  const id = machineIdSync();
  return crypto.createHash("sha256").update(id).digest(); // 32 bytes
}

// ─── Encryption Helpers ────────────────────────────────────────────────────────

function encrypt(plaintext, key) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

function decrypt(encryptedData, key) {
  const [ivHex, authTagHex, ciphertext] = encryptedData.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

// ─── Directory Bootstrap ───────────────────────────────────────────────────────

function ensureJaimeetDir() {
  const dir = getJaimeetDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// ─── Provider Key Storage ──────────────────────────────────────────────────────

function loadProviderMap() {
  const encFile = getEncFile();
  if (!fs.existsSync(encFile)) return {};
  try {
    const raw = fs.readFileSync(encFile, "utf8").trim();
    if (!raw) return {};
    const key = getEncryptionKey();
    const json = decrypt(raw, key);
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function saveProviderMap(map) {
  ensureJaimeetDir();
  const key = getEncryptionKey();
  const encrypted = encrypt(JSON.stringify(map), key);
  fs.writeFileSync(getEncFile(), encrypted, "utf8");
}

export function saveApiKey(provider, apiKey) {
  const map = loadProviderMap();
  map[provider] = apiKey;
  saveProviderMap(map);
}

export function getApiKey(provider) {
  const map = loadProviderMap();
  return map[provider] || null;
}

export function removeApiKey(provider) {
  const map = loadProviderMap();
  delete map[provider];
  saveProviderMap(map);
}

export function getSavedProviders() {
  return Object.keys(loadProviderMap());
}

// ─── Global Settings ───────────────────────────────────────────────────────────

const DEFAULT_SETTINGS = {
  activeProvider: "gemini",
  thinkingLevel: "medium", // "low" | "medium" | "high"
  models: {
    gemini: "gemini-2.5-pro",
    openai: "gpt-4o",
    claude: "claude-3-5-sonnet-latest",
    groq: "llama-3.3-70b-versatile",
    openrouter: "openai/gpt-4o-mini",
    lmstudio: "local-model",
    ollama: "qwen2.5-coder:7b",
    custom: "gpt-4o-mini",
  },
  endpoints: {
    lmstudio: "http://localhost:1234/v1",
    ollama: "http://localhost:11434",
  },
  customProvider: {
    name: "Custom Provider",
    baseUrl: "",
    apiType: "openai", // "openai" | "anthropic"
    model: "",
    headers: {},
  },
};

export function getGlobalSettings() {
  const settingsFile = getSettingsFile();
  if (!fs.existsSync(settingsFile)) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      models: { ...DEFAULT_SETTINGS.models, ...(parsed.models || {}) },
      endpoints: { ...DEFAULT_SETTINGS.endpoints, ...(parsed.endpoints || {}) },
      customProvider: {
        ...DEFAULT_SETTINGS.customProvider,
        ...(parsed.customProvider || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveGlobalSettings(settings) {
  ensureJaimeetDir();
  fs.writeFileSync(getSettingsFile(), JSON.stringify(settings, null, 2), "utf8");
}

export function getActiveProvider() {
  return getGlobalSettings().activeProvider || "gemini";
}

export function getThinkingLevel() {
  const level = getGlobalSettings().thinkingLevel || "medium";
  return ["low", "medium", "high"].includes(level) ? level : "medium";
}

export function setThinkingLevel(level) {
  if (!["low", "medium", "high"].includes(level)) return;
  const settings = getGlobalSettings();
  settings.thinkingLevel = level;
  saveGlobalSettings(settings);
}

export function setActiveProvider(provider) {
  const settings = getGlobalSettings();
  settings.activeProvider = provider;
  saveGlobalSettings(settings);
}

export function getModelForProvider(provider) {
  const settings = getGlobalSettings();
  if (provider === "custom" && settings.customProvider?.model) {
    return settings.customProvider.model;
  }
  return settings.models?.[provider] || DEFAULT_SETTINGS.models[provider];
}

export function setModelForProvider(provider, model) {
  const settings = getGlobalSettings();
  if (!settings.models) settings.models = {};
  settings.models[provider] = model;
  if (provider === "custom") {
    settings.customProvider = { ...(settings.customProvider || {}), model };
  }
  saveGlobalSettings(settings);
}

export function getProviderEndpoint(provider) {
  const settings = getGlobalSettings();
  if (provider === "custom") {
    return settings.customProvider?.baseUrl || "";
  }
  return settings.endpoints?.[provider] || DEFAULT_SETTINGS.endpoints[provider] || "";
}

export function setProviderEndpoint(provider, baseUrl) {
  const settings = getGlobalSettings();
  if (provider === "custom") {
    settings.customProvider = { ...(settings.customProvider || {}), baseUrl };
  } else {
    settings.endpoints = { ...(settings.endpoints || {}), [provider]: baseUrl };
  }
  saveGlobalSettings(settings);
}

export function getCustomProviderConfig() {
  return getGlobalSettings().customProvider || { ...DEFAULT_SETTINGS.customProvider };
}

export function setCustomProviderConfig(patch) {
  const settings = getGlobalSettings();
  settings.customProvider = {
    ...(settings.customProvider || DEFAULT_SETTINGS.customProvider),
    ...patch,
  };
  if (patch.model) {
    settings.models = { ...(settings.models || {}), custom: patch.model };
  }
  saveGlobalSettings(settings);
}

export function isLocalProvider(provider) {
  return provider === "lmstudio" || provider === "ollama";
}

export function isProviderConfigured(provider) {
  if (provider === "lmstudio" || provider === "ollama") return true;
  if (provider === "custom") {
    const cfg = getCustomProviderConfig();
    return Boolean(cfg.baseUrl && cfg.baseUrl.trim());
  }
  return Boolean(getApiKey(provider));
}

export { JAIMEET_DIR };
