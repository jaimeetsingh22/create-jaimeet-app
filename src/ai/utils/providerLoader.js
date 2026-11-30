/**
 * providerLoader.js
 * Dynamically imports and returns the correct provider module.
 */

const PROVIDERS = [
  "gemini",
  "openai",
  "claude",
  "groq",
  "openrouter",
  "lmstudio",
  "ollama",
  "custom",
];

export function getSupportedProviders() {
  return PROVIDERS;
}

/**
 * Returns the provider module for the given provider name.
 */
export async function loadProvider(providerName) {
  const supported = getSupportedProviders();
  if (!supported.includes(providerName)) {
    throw new Error(
      `Unknown provider: "${providerName}". Supported: ${supported.join(", ")}`
    );
  }
  return await import(`../providers/${providerName}.js`);
}
