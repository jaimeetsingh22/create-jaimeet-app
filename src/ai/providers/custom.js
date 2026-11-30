/**
 * Custom Provider — Lets users plug in ANY OpenAI-compatible or Anthropic-compatible API.
 * Configured via `jaimeet auth` -> Custom Provider (Base URL, Model, API Type, Optional API Key).
 */

import { getCustomProviderConfig } from "../core/globalConfig.js";

export function requiresApiKey() {
  return false; // Optional — some self-hosted gateways don't require auth
}

export function getDefaultModel() {
  return getCustomProviderConfig().model || "gpt-4o-mini";
}

export function getAvailableModels() {
  const configured = getCustomProviderConfig().model;
  return configured ? [configured] : ["gpt-4o-mini"];
}

function buildChatUrl(baseUrl, apiType) {
  const clean = (baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) {
    throw new Error(
      "Custom provider Base URL is not configured. Run 'jaimeet auth' to set it up."
    );
  }
  if (apiType === "anthropic") {
    return clean.endsWith("/messages") ? clean : `${clean}/v1/messages`;
  }
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

export async function fetchAvailableModels(options = {}) {
  const cfg = { ...getCustomProviderConfig(), ...(options.customConfig || {}) };
  if (!cfg.baseUrl || cfg.apiType === "anthropic") return [];
  const clean = cfg.baseUrl.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  const headers = {};
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  try {
    const res = await fetch(`${clean}/models`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (Array.isArray(data?.data)) {
      return data.data.map((m) => m.id).filter(Boolean);
    }
    return [];
  } catch {
    return [];
  }
}

export async function generateResponse(context, apiKey, model, options = {}) {
  const cfg = { ...getCustomProviderConfig(), ...(options.customConfig || {}) };
  const resolvedModel = model || cfg.model;
  if (!resolvedModel) {
    throw new Error("Custom provider model is not configured. Run 'jaimeet auth' first.");
  }

  const apiType = cfg.apiType || "openai";
  const url = buildChatUrl(cfg.baseUrl, apiType);
  const { system, messages } = context;

  const extraHeaders = cfg.headers && typeof cfg.headers === "object" ? cfg.headers : {};

  if (apiType === "anthropic") {
    const headers = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      ...extraHeaders,
    };
    if (apiKey) headers["x-api-key"] = apiKey;

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: 8192,
        system,
        messages,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Custom Anthropic API error ${res.status}`);
    }

    const data = await res.json();
    const text = data?.content?.[0]?.text;
    if (!text) throw new Error("Custom provider returned an empty response.");
    return text;
  }

  // Default: OpenAI-compatible
  const headers = {
    "Content-Type": "application/json",
    ...extraHeaders,
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: resolvedModel,
      messages: [
        { role: "system", content: system },
        ...messages,
      ],
      temperature: options.temperature ?? 0.2,
      max_tokens: 8192,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Custom API error ${res.status}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Custom provider returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model, options = {}) {
  try {
    const text = await generateResponse(
      { system: "Reply briefly.", messages: [{ role: "user", content: "Reply with: OK" }] },
      apiKey,
      model,
      options
    );
    return {
      success: Boolean(text),
      message: `Custom provider connected! Response: ${text.slice(0, 40)}`,
    };
  } catch (err) {
    return { success: false, message: err.message };
  }
}
