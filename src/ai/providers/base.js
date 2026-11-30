/**
 * Provider Interface Contract
 *
 * Every provider module MUST export:
 *
 *   async function generateResponse(context, apiKey, model, options)
 *     context: { system: string, messages: Array<{role, content}> }
 *     options?: { baseUrl?: string, customConfig?: object, temperature?: number }
 *     Returns: string  (raw AI text — JSON expected)
 *
 *   async function testConnection(apiKey, model, options)
 *     Returns: { success: boolean, message: string }
 *
 *   function getDefaultModel()
 *     Returns: string
 *
 *   function getAvailableModels()
 *     Returns: string[]
 *
 * Optional exports:
 *   function requiresApiKey() => boolean (default true)
 *   async function fetchAvailableModels(options) => Promise<string[]>
 *
 * All providers use native Node.js fetch() — no external AI SDKs.
 */
