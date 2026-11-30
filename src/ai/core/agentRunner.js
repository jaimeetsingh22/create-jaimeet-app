/**
 * agentRunner.js
 * Multi-step ReAct Agent Loop for Jaimeet AI.
 * Executes: Think -> Tool Calls -> Observe Results -> Verify -> Final Response.
 */

import { tryParse, buildRetryInstruction, wrapPlainTextFallback } from "./responseParser.js";
import { executeAgentTool } from "./agentTools.js";
import { getProviderEndpoint, getCustomProviderConfig, getThinkingLevel } from "./globalConfig.js";
import { updateMemory } from "./projectMemory.js";

const STEPS_BY_THINKING = { low: 6, medium: 12, high: 20 };

/**
 * Run a complete multi-step agent turn for a user prompt.
 *
 * @param {object} params
 * @param {string} params.projectPath
 * @param {string} params.userMessage
 * @param {object} params.provider
 * @param {string} params.providerName
 * @param {string|null} params.apiKey
 * @param {string} params.model
 * @param {{ system: string, messages: Array }} params.context
 * @param {object} params.callbacks
 *   - onStep(stepNum, maxSteps, label)
 *   - onThought(thoughtText)
 *   - onToolEvent({ category, message, status })
 *   - onDiff(filePath, diffText)
 *   - onStdout(stream, text)
 * @param {number} [params.maxSteps=12]
 * @returns {Promise<{ summary: string, modifiedFiles: string[], stepsUsed: number, error?: string }>}
 */
export async function runAgentLoop({
  projectPath,
  userMessage,
  provider,
  providerName,
  apiKey,
  model,
  context,
  callbacks = {},
  maxSteps,
}) {
  const {
    onStep = () => {},
    onThought = () => {},
    onToolEvent = () => {},
    onDiff = () => {},
    onStdout = () => {},
  } = callbacks;

  const thinkingLevel = getThinkingLevel();
  const effectiveMaxSteps = maxSteps || STEPS_BY_THINKING[thinkingLevel] || 12;
  const workingMessages = [...context.messages];
  const modifiedFiles = new Set();
  const providerOpts = {
    baseUrl: getProviderEndpoint(providerName),
    customConfig: providerName === "custom" ? getCustomProviderConfig() : undefined,
    thinkingLevel,
  };

  let finalSummary = "";
  let stepsUsed = 0;

  for (let step = 1; step <= effectiveMaxSteps; step++) {
    stepsUsed = step;
    onStep(step, effectiveMaxSteps, "Thinking...");

    let parsed = null;
    let rawResponse = "";
    const parseMessages = [...workingMessages];

    for (let attempt = 0; attempt < 3 && !parsed; attempt++) {
      try {
        rawResponse = await provider.generateResponse(
          { system: context.system, messages: parseMessages },
          apiKey,
          model,
          providerOpts
        );
      } catch (err) {
        onToolEvent({ category: "Provider", message: err.message, status: "error" });
        return {
          summary: "",
          modifiedFiles: [...modifiedFiles],
          stepsUsed,
          error: err.message,
        };
      }

      parsed = tryParse(rawResponse);
      if (!parsed && attempt < 2) {
        onToolEvent({
          category: "Parser",
          message: `Invalid JSON format. Retrying (${attempt + 1}/2)...`,
          status: "warn",
        });
        parseMessages.push({ role: "assistant", content: rawResponse });
        parseMessages.push({ role: "user", content: buildRetryInstruction(attempt + 2) });
      }
    }

    // Graceful plain-text fallback for conversational answers from smaller/local models
    if (!parsed) {
      parsed = wrapPlainTextFallback(rawResponse);
    }

    if (!parsed) {
      return {
        summary: "",
        modifiedFiles: [...modifiedFiles],
        stepsUsed,
        error: "AI returned an unparseable empty response.",
      };
    }

    if (parsed.thought) {
      onThought(parsed.thought);
    }

    // Legacy compatibility: if AI returned a summary AND toolCalls in legacy mode
    const toolCalls = parsed.toolCalls || [];

    if (toolCalls.length === 0) {
      const summary =
        parsed.final?.summary ||
        parsed.legacySummary ||
        "Done.";

      const memUpdates =
        parsed.final?.memoryUpdates ||
        parsed.legacyMemoryUpdates ||
        {};

      if (memUpdates && Object.keys(memUpdates).length > 0) {
        updateMemory(projectPath, memUpdates);
        onToolEvent({ category: "Memory", message: "Long-term decisions saved.", status: "success" });
      }

      finalSummary = summary;
      break;
    }

    // Append assistant turn to working memory
    workingMessages.push({
      role: "assistant",
      content: JSON.stringify({
        thought: parsed.thought,
        toolCalls,
      }),
    });

    // Execute each tool call sequentially (so permission dialogs & diffs never race)
    const observations = [];
    for (const tc of toolCalls) {
      onStep(step, effectiveMaxSteps, `Tool: ${tc.name}`);
      const result = await executeAgentTool(projectPath, tc, {
        onEvent: onToolEvent,
        onDiff,
        onStdout,
        userMessage,
      });

      if (result.modified) {
        modifiedFiles.add(result.modified);
      }

      observations.push(
        `[TOOL RESULT: ${tc.name} | ok=${result.ok}]\n${result.output}`
      );
    }

    // If this was the last step, ask model to summarize without calling more tools
    const stepWarning =
      step === effectiveMaxSteps - 1
        ? "\n\n[SYSTEM NOTE: You are on the final allowed step. Summarize your progress and findings in 'final.summary' with empty 'toolCalls'.]"
        : "";

    workingMessages.push({
      role: "user",
      content: observations.join("\n\n") + stepWarning,
    });

    // If legacy payload gave a summary alongside tools, keep it as fallback
    if (parsed.legacySummary && !finalSummary) {
      finalSummary = parsed.legacySummary;
    }
  }

  if (!finalSummary) {
    finalSummary =
      modifiedFiles.size > 0
        ? `Completed ${stepsUsed} agent steps and updated: ${[...modifiedFiles].join(", ")}.`
        : `Reached maximum step limit (${effectiveMaxSteps}). Please give a follow-up prompt to continue.`;
  }

  return {
    summary: finalSummary,
    modifiedFiles: [...modifiedFiles],
    stepsUsed,
  };
}
