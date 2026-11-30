/**
 * Gemini Provider — uses native fetch() against Google's REST API.
 * Supports live model discovery and thinkingLevel (low / medium / high).
 */

const BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";

export function requiresApiKey() {
  return true;
}

export function getDefaultModel() {
  return "gemini-2.5-pro";
}

export function getAvailableModels() {
  return [
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
  ];
}

export async function fetchAvailableModels(options = {}) {
  if (!options.apiKey) return getAvailableModels();
  try {
    const res = await fetch(`${BASE_URL}?key=${options.apiKey}`, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return getAvailableModels();
    const data = await res.json();
    const live = (data?.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent")
      )
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(
        (id) =>
          id.startsWith("gemini-") &&
          !/(image|imagen|banana|tts|audio|robotics|computer-use|embedding)/i.test(id)
      );

    return live.length > 0 ? [...new Set([...getAvailableModels(), ...live])] : getAvailableModels();
  } catch {
    return getAvailableModels();
  }
}

function toGeminiContents(messages) {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

function buildThinkingConfig(model, thinkingLevel) {
  if (!thinkingLevel) return undefined;
  const lower = String(model || "").toLowerCase();
  if (!lower.includes("2.5") && !lower.includes("3.")) return undefined;
  const budgets = { low: 1024, medium: 4096, high: 16384 };
  const budget = budgets[thinkingLevel];
  return budget ? { thinkingBudget: budget } : undefined;
}

export async function generateResponse(context, apiKey, model = getDefaultModel(), options = {}) {
  const { system, messages } = context;

  const generationConfig = {
    responseMimeType: "application/json",
    temperature: options.temperature ?? 0.25,
    maxOutputTokens: 8192,
  };

  const thinkingConfig = buildThinkingConfig(model, options.thinkingLevel);
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: toGeminiContents(messages),
    generationConfig,
  };

  const url = `${BASE_URL}/${model}:generateContent?key=${apiKey}`;

  let res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  // If thinkingConfig wasn't supported by the selected model, retry once without it
  if (!res.ok && body.generationConfig.thinkingConfig) {
    delete body.generationConfig.thinkingConfig;
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  // Auto-fallback to gemini-2.5-flash if pro fails
  if (!res.ok && model === "gemini-2.5-pro") {
    const fallbackUrl = `${BASE_URL}/gemini-2.5-flash:generateContent?key=${apiKey}`;
    res = await fetch(fallbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API error ${res.status}`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  // Prefer non-thought text part if thinking parts are returned
  const textPart = parts.find((p) => !p.thought && typeof p.text === "string") || parts[0];
  const text = textPart?.text;
  if (!text) throw new Error("Gemini returned an empty response.");
  return text;
}

export async function testConnection(apiKey, model = "gemini-2.0-flash") {
  try {
    const body = {
      contents: [{ role: "user", parts: [{ text: "Reply with: OK" }] }],
      generationConfig: { maxOutputTokens: 10 },
    };
    const url = `${BASE_URL}/${model}:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
