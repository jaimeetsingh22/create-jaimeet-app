/**
 * Claude (Anthropic) Provider — uses native fetch() against Anthropic's REST API.
 * Default model: claude-3-5-haiku-latest
 */

const BASE_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

export function requiresApiKey() {
  return true;
}

export function getDefaultModel() {
  return "claude-3-5-sonnet-latest";
}

export function getAvailableModels() {
  return [
    "claude-3-5-sonnet-latest",
    "claude-3-5-haiku-latest",
    "claude-3-7-sonnet-latest",
    "claude-3-opus-latest",
  ];
}

/**
 * @param {{ system: string, messages: Array<{role,content}> }} context
 * @param {string} apiKey
 * @param {string} [model]
 * @returns {Promise<string>}
 */
export async function generateResponse(context, apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;
  const supportsThinking = /claude-(3-7|sonnet-4|opus-4)/i.test(model);
  const budgets = { low: 1024, medium: 4096, high: 12000 };

  const body = {
    model,
    max_tokens: 8192,
    system,
    messages,
  };

  if (supportsThinking && options.thinkingLevel && options.thinkingLevel !== "low") {
    body.thinking = {
      type: "enabled",
      budget_tokens: budgets[options.thinkingLevel] || 4096,
    };
  }

  let res = await fetch(BASE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok && body.thinking) {
    delete body.thinking;
    res = await fetch(BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
    });
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Claude API error ${res.status}`);
  }

  const data = await res.json();
  const textBlock = (data?.content || []).find((b) => b.type === "text") || data?.content?.[0];
  const text = textBlock?.text;
  if (!text) throw new Error("Claude returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = "claude-3-5-haiku-latest") {
  try {
    const body = {
      model,
      max_tokens: 20,
      messages: [{ role: "user", content: "Reply with: OK" }],
    };
    const res = await fetch(BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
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
