/**
 * OpenRouter Provider — OpenAI-compatible REST API using native fetch().
 * Provides access to hundreds of models from a single API key.
 */

const BASE_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODELS_URL = "https://openrouter.ai/api/v1/models";

export function requiresApiKey() {
  return true;
}

export function getDefaultModel() {
  return "openai/gpt-4o-mini";
}

export function getAvailableModels() {
  return [
    "openai/gpt-4o-mini",
    "openai/gpt-4o",
    "anthropic/claude-3.5-sonnet",
    "anthropic/claude-3.5-haiku",
    "google/gemini-2.5-flash",
    "google/gemini-2.5-pro",
    "deepseek/deepseek-chat-v3-0324:free",
    "qwen/qwen-2.5-coder-32b-instruct:free",
    "meta-llama/llama-3.3-70b-instruct:free",
  ];
}

export async function fetchAvailableModels() {
  try {
    const res = await fetch(MODELS_URL, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return getAvailableModels();
    const data = await res.json();
    if (Array.isArray(data?.data) && data.data.length > 0) {
      const ids = data.data.map((m) => m.id).filter(Boolean);
      const curated = getAvailableModels();
      const merged = [...new Set([...curated, ...ids.slice(0, 40)])];
      return merged;
    }
    return getAvailableModels();
  } catch {
    return getAvailableModels();
  }
}

/**
 * @param {{ system: string, messages: Array<{role,content}> }} context
 * @param {string} apiKey
 * @param {string} [model]
 * @returns {Promise<string>}
 */
export async function generateResponse(context, apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
    temperature: options.temperature ?? 0.2,
    max_tokens: 8192,
  };

  const res = await fetch(BASE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://github.com/jaimeetsingh22/create-jaimeet-app",
      "X-Title": "Jaimeet AI CLI",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `OpenRouter API error ${res.status}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenRouter returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = getDefaultModel()) {
  try {
    const body = {
      model,
      messages: [{ role: "user", content: "Reply with: OK" }],
      max_tokens: 10,
    };
    const res = await fetch(BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://github.com/jaimeetsingh22/create-jaimeet-app",
        "X-Title": "Jaimeet AI CLI",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err?.error?.message || `HTTP ${res.status}` };
    }
    return { success: true, message: `OpenRouter connected! Model: ${model}` };
  } catch (err) {
    return { success: false, message: err.message };
  }
}
