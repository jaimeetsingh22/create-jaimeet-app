/**
 * LM Studio Provider — OpenAI-compatible local server via native fetch().
 * Default base URL: http://localhost:1234/v1
 * Automatically discovers loaded models via GET /v1/models.
 */

import { getProviderEndpoint } from "../core/globalConfig.js";

const DEFAULT_BASE_URL = "http://localhost:1234/v1";

function normalizeBaseUrl(baseUrl) {
  const raw = (baseUrl || getProviderEndpoint("lmstudio") || DEFAULT_BASE_URL).trim();
  const clean = raw.replace(/\/+$/, "");
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
}

export function requiresApiKey() {
  return false;
}

export function getDefaultModel() {
  return "local-model";
}

export function getAvailableModels() {
  return ["local-model"];
}

/**
 * Query LM Studio's /v1/models endpoint to discover currently loaded models.
 */
export async function fetchAvailableModels(options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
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

export async function generateResponse(context, apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;
  const baseUrl = normalizeBaseUrl(options.baseUrl);

  // If user still has placeholder "local-model", try resolving the first loaded model
  let resolvedModel = model;
  if (!resolvedModel || resolvedModel === "local-model") {
    const loaded = await fetchAvailableModels({ baseUrl });
    if (loaded.length > 0) resolvedModel = loaded[0];
  }

  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = {
    model: resolvedModel,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
    temperature: options.temperature ?? 0.2,
    max_tokens: 8192,
  };

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message ||
        `LM Studio API error ${res.status}. Ensure LM Studio Local Server is running on ${baseUrl}`
    );
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("LM Studio returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = getDefaultModel(), options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  try {
    const models = await fetchAvailableModels({ baseUrl });
    if (models.length === 0) {
      return {
        success: false,
        message: `Connected to ${baseUrl}, but no model is loaded in LM Studio. Load a model first.`,
      };
    }

    const targetModel =
      model && model !== "local-model" && models.includes(model) ? model : models[0];

    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "Reply with: OK" }],
        max_tokens: 10,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err?.error?.message || `HTTP ${res.status}` };
    }

    return {
      success: true,
      message: `Connected to LM Studio! Active model: ${targetModel} (${models.length} loaded)`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Cannot reach LM Studio at ${baseUrl}: ${err.message}`,
    };
  }
}
