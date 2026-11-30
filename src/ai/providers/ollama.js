/**
 * Ollama Provider — Local LLM inference via Ollama REST API.
 * Default base URL: http://localhost:11434
 * Auto-discovers locally pulled models via GET /api/tags.
 */

import { getProviderEndpoint } from "../core/globalConfig.js";

const DEFAULT_BASE_URL = "http://localhost:11434";

function normalizeBaseUrl(baseUrl) {
  const raw = (baseUrl || getProviderEndpoint("ollama") || DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, "");
}

export function requiresApiKey() {
  return false;
}

export function getDefaultModel() {
  return "qwen2.5-coder:7b";
}

export function getAvailableModels() {
  return [
    "qwen2.5-coder:7b",
    "qwen2.5-coder:14b",
    "llama3.1:8b",
    "deepseek-coder-v2:16b",
    "codellama:7b",
  ];
}

/**
 * List models installed on the local machine via Ollama /api/tags.
 */
export async function fetchAvailableModels(options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: "GET",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (Array.isArray(data?.models)) {
      return data.models.map((m) => m.name).filter(Boolean);
    }
    return [];
  } catch {
    return [];
  }
}

export async function generateResponse(context, _apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;
  const baseUrl = normalizeBaseUrl(options.baseUrl);

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
    stream: false,
    format: "json",
    options: {
      temperature: options.temperature ?? 0.2,
    },
  };

  let res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  // Fallback without format: "json" if an older/custom Ollama modelfile rejects it
  if (!res.ok) {
    delete body.format;
    res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error || `Ollama API error ${res.status}. Ensure Ollama is running on ${baseUrl}`
    );
  }

  const data = await res.json();
  const text = data?.message?.content;
  if (!text) throw new Error("Ollama returned an empty response.");
  return text;
}

export async function testConnection(_apiKey, model = getDefaultModel(), options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  try {
    const models = await fetchAvailableModels({ baseUrl });
    if (models.length === 0) {
      return {
        success: false,
        message: `Ollama reachable at ${baseUrl}, but no models found. Run: ollama pull ${model}`,
      };
    }

    const targetModel = models.includes(model) ? model : models[0];
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: "Reply with: OK" }],
        stream: false,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err?.error || `HTTP ${res.status}` };
    }

    return {
      success: true,
      message: `Connected to Ollama! Found ${models.length} local model(s). Tested: ${targetModel}`,
    };
  } catch (err) {
    return {
      success: false,
      message: `Cannot reach Ollama at ${baseUrl}: ${err.message}`,
    };
  }
}
