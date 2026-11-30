/**
 * responseParser.js
 * Parses structured JSON responses for the Agentic ReAct Step Protocol.
 *
 * Supports:
 * 1. Agent Step format:
 *    {
 *      "thought": "...",
 *      "toolCalls": [{ "name": "read_file", "args": { ... } }],
 *      "final": { "summary": "...", "memoryUpdates": {} }
 *    }
 * 2. Legacy One-Shot format (for backward compatibility with smaller models):
 *    {
 *      "summary": "...",
 *      "commands": [],
 *      "fileChanges": [],
 *      "memoryUpdates": {}
 *    }
 */

export function tryParse(raw) {
  if (!raw || typeof raw !== "string") return null;

  let text = raw.trim();

  // Strip reasoning <think>...</think> blocks emitted by DeepSeek-R1 / Qwen-Thinking models
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  // Strip markdown code fences if present
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  const tryObject = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      return normaliseAgentStep(parsed);
    } catch {
      return null;
    }
  };

  let result = tryObject(text);
  if (result) return result;

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    result = tryObject(text.slice(start, end + 1));
    if (result) return result;
  }

  return null;
}

function normaliseAgentStep(obj) {
  if (!obj || typeof obj !== "object") return null;

  // Format 1: New Agentic Step format
  const hasToolCalls = Array.isArray(obj.toolCalls);
  const hasFinal = obj.final && typeof obj.final === "object" && typeof obj.final.summary === "string";

  if (hasToolCalls || hasFinal) {
    const toolCalls = (obj.toolCalls || [])
      .filter((tc) => tc && typeof tc.name === "string" && tc.name.trim())
      .map((tc) => ({
        name: tc.name.trim(),
        args: tc.args && typeof tc.args === "object" ? tc.args : {},
      }));

    return {
      mode: "agent",
      thought: typeof obj.thought === "string" ? obj.thought.trim() : "",
      toolCalls,
      final: hasFinal
        ? {
            summary: obj.final.summary.trim(),
            memoryUpdates: obj.final.memoryUpdates && typeof obj.final.memoryUpdates === "object"
              ? obj.final.memoryUpdates
              : {},
          }
        : null,
    };
  }

  // Format 2: Legacy format -> convert to agent step / legacy payload
  if (typeof obj.summary === "string" || Array.isArray(obj.commands) || Array.isArray(obj.fileChanges)) {
    const toolCalls = [];

    if (Array.isArray(obj.fileChanges)) {
      for (const f of obj.fileChanges) {
        if (!f || typeof f.path !== "string") continue;
        if (f.action === "delete") {
          toolCalls.push({ name: "delete_file", args: { path: f.path } });
        } else if (f.action === "create" || f.action === "replace") {
          toolCalls.push({ name: "write_file", args: { path: f.path, content: f.content || "" } });
        }
      }
    }

    if (Array.isArray(obj.commands)) {
      for (const cmd of obj.commands) {
        if (typeof cmd === "string" && cmd.trim()) {
          toolCalls.push({ name: "run_command", args: { command: cmd.trim() } });
        }
      }
    }

    return {
      mode: "legacy",
      thought: "",
      toolCalls,
      final: toolCalls.length === 0
        ? {
            summary: (obj.summary || "").trim(),
            memoryUpdates: obj.memoryUpdates || {},
          }
        : null,
      legacySummary: (obj.summary || "").trim(),
      legacyMemoryUpdates: obj.memoryUpdates || {},
    };
  }

  return null;
}

/**
 * Fallback wrapper when a conversational model returns plain text after retries.
 */
export function wrapPlainTextFallback(raw) {
  const cleaned = String(raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
  if (!cleaned) return null;
  return {
    mode: "fallback",
    thought: "",
    toolCalls: [],
    final: {
      summary: cleaned,
      memoryUpdates: {},
    },
  };
}

export function buildRetryInstruction(attempt) {
  return `Your previous response was not valid JSON. Attempt ${attempt} of 3.

Respond with ONLY valid JSON in one of these shapes:
1) To run tools:
{
  "thought": "short reason for next step",
  "toolCalls": [
    { "name": "read_file", "args": { "path": "package.json" } }
  ]
}
2) When finished (or answering directly):
{
  "thought": "task complete",
  "toolCalls": [],
  "final": {
    "summary": "clear markdown answer to the user",
    "memoryUpdates": {}
  }
}`;
}
