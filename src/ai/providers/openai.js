/**
 * OpenAI Provider — uses native fetch() against OpenAI's REST API.
 * Default model: gpt-4o
 */

const BASE_URL = "https://api.openai.com/v1/chat/completions";

export function requiresApiKey() {
  return true;
}

export function getDefaultModel() {
  return "gpt-4o";
}

export function getAvailableModels() {
  return ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o3-mini"];
}

export async function fetchAvailableModels(options = {}) {
  if (!options.apiKey) return getAvailableModels();
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return getAvailableModels();
    const data = await res.json();
    const live = (data?.data || [])
      .map((m) => m.id)
      .filter((id) => /^(gpt-|o1|o3|o4)/.test(id) && !id.includes("audio") && !id.includes("realtime"));
    return live.length > 0 ? [...new Set([...getAvailableModels(), ...live.slice(0, 25)])] : getAvailableModels();
  } catch {
    return getAvailableModels();
  }
}

export async function generateResponse(context, apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;
  const isReasoningModel = /^(o1|o3|o4|gpt-5)/.test(model);

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
    response_format: { type: "json_object" },
    ...(isReasoningModel
      ? { reasoning_effort: options.thinkingLevel || "medium" }
      : { temperature: options.temperature ?? 0.25, max_tokens: 8192 }),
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
    throw new Error(err?.error?.message || `OpenAI API error ${res.status}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenAI returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = "gpt-4o-mini") {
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
