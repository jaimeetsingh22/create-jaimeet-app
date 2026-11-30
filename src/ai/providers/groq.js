/**
 * Groq Provider — OpenAI-compatible REST API using native fetch().
 * Default model: llama-3.3-70b-versatile
 */

const BASE_URL = "https://api.groq.com/openai/v1/chat/completions";

export function requiresApiKey() {
  return true;
}

export function getDefaultModel() {
  return "llama-3.3-70b-versatile";
}

export function getAvailableModels() {
  return [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "qwen-2.5-coder-32b",
    "deepseek-r1-distill-llama-70b",
  ];
}

export async function fetchAvailableModels(options = {}) {
  if (!options.apiKey) return getAvailableModels();
  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return getAvailableModels();
    const data = await res.json();
    const live = (data?.data || []).map((m) => m.id).filter(Boolean);
    return live.length > 0 ? [...new Set([...getAvailableModels(), ...live])] : getAvailableModels();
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
export async function generateResponse(context, apiKey, model = getDefaultModel()) {
  const { system, messages } = context;

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
    response_format: { type: "json_object" },
    temperature: 0.3,
    max_tokens: 8192,
  };

  const res = await fetch(BASE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Groq API error ${res.status}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Groq returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = "llama-3.1-8b-instant") {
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
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, message: err?.error?.message || `HTTP ${res.status}` };
    }
    return { success: true, message: "Connection successful!" };
  } catch (err) {
    return { success: false, message: err.message };
  }
}
