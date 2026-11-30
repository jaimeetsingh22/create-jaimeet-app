/**
 * contextBuilder.js
 * Builds the agentic system prompt, project tree overview, memory, rules, and relevant files.
 */

import { loadContext, loadMemory, loadRules, loadProjectMap, getRecentHistory } from "./projectMemory.js";
import { selectRelevantFiles, formatFilesForPrompt } from "./fileSelector.js";
import { getPermissionMode } from "./permissionGuard.js";
import { getThinkingLevel } from "./globalConfig.js";

const SYSTEM_PROMPT = `You are Jaimeet AI, an autonomous agentic coding assistant inside the create-jaimeet-app CLI (similar to OpenCode, Claude Code, and Gemini CLI).

You work iteratively using a ReAct tool loop: inspect the codebase with tools, plan carefully, make surgical edits, run commands/tests if needed, verify your work, and then deliver a concise final answer.

CRITICAL OUTPUT FORMAT:
You MUST respond with ONLY a valid JSON object (no markdown fences around the outer JSON, no extra text outside JSON).

Schema:
{
  "thought": "1 short sentence explaining what you are checking or doing next",
  "toolCalls": [
    { "name": "<tool_name>", "args": { ... } }
  ],
  "final": {
    "summary": "Detailed markdown response to the user (ONLY include 'final' when you are DONE and toolCalls is empty, OR if you are answering a pure question with no tools needed)",
    "memoryUpdates": { "key": "value" }
  }
}

AVAILABLE TOOLS:
1. list_files: { "dir": ".", "maxDepth": 4 } — List files/folders in workspace.
2. read_file: { "path": "src/App.jsx", "startLine": 1, "endLine": 200 } — Read file with line numbers. Always read before editing!
3. search_code: { "query": "authMiddleware", "dir": ".", "isRegex": false } — Search text/regex across project files.
4. edit_file: { "path": "src/App.jsx", "target": "exact old code block", "replacement": "new code block" } — Preferred surgical edit! Include enough context lines so 'target' matches uniquely.
5. write_file: { "path": "src/newFile.js", "content": "full file content" } — Create a new file or completely rewrite a small file.
6. delete_file: { "path": "src/old.js" } — Delete a file (gated by user permission).
7. run_command: { "command": "npm test", "cwd": "." } — Run shell commands, install dependencies, run tests/builds. You will receive exitCode + stdout/stderr in the next turn.
8. git_status: {} — View modified/untracked files.
9. git_diff: { "path": "" } — View unstaged git diff.
10. verify_project: {} — Run TypeScript typecheck (tsc --noEmit) if configured.

AGENTIC RULES:
- NEVER guess file contents. Use list_files / search_code / read_file first!
- Prefer edit_file over write_file for existing files so changes stay minimal and surgical.
- You can batch multiple read-only tool calls (read_file, search_code, list_files, git_status) in one step.
- After editing files, if a tool reports a syntax/verification error, READ the file and FIX it before returning "final".
- Check PERMISSION MODE in context:
  * "ask": User will be prompted before edits/commands; explain clearly in "thought" why you need them.
  * "auto": Safe edits and commands run automatically.
  * "plan": Read-only mode! Use only read-only tools and output your step-by-step plan in "final.summary".
- Match the user's language! If the user writes in Hinglish (Hindi in Roman script), respond in friendly, clear Hinglish. If English, respond in English.
- UNINITIALIZED DIRECTORY RULE: If "Framework: unknown" and directory has no package.json/source files and the user asks to create a new project from scratch, mention our fast native scaffolding templates (ReactJS, ReactTS, MERN, NextJS, BackendAPI, BackendSSR — user can run /scaffold or ask "create mern", "create react", etc.) OR ask if they want you to build files directly.
- Never repeat an identical failed tool call without changing your approach.`;

export function buildPromptContext(projectPath, userMessage, options = {}) {
  const { windowSize = 16 } = options;

  const context = loadContext(projectPath);
  const memory = loadMemory(projectPath);
  const rules = loadRules(projectPath);
  const projectMap = loadProjectMap(projectPath);
  const recentHistory = getRecentHistory(projectPath, windowSize);
  const permissionMode = getPermissionMode(projectPath);
  const thinkingLevel = getThinkingLevel();

  const relevantFiles = selectRelevantFiles(projectPath, userMessage, projectMap);
  const filesText = formatFilesForPrompt(relevantFiles);
  const treeSummary = formatProjectTreeSummary(projectMap);
  const contextBlock = buildContextBlock(context, memory, rules, permissionMode, thinkingLevel, treeSummary, filesText);

  let messages;
  if (recentHistory.length === 0) {
    messages = [
      {
        role: "user",
        content: `${contextBlock}\n\n---\n\nCURRENT REQUEST:\n${userMessage}`,
      },
    ];
  } else {
    const contextSummary = buildContextSummary(context, memory, permissionMode, thinkingLevel);
    messages = [
      ...recentHistory,
      {
        role: "user",
        content: `${contextSummary}\n\n${treeSummary}\n\nRELEVANT FILES:\n${filesText}\n\n---\n\nCURRENT REQUEST:\n${userMessage}`,
      },
    ];
  }

  return {
    system: SYSTEM_PROMPT,
    messages,
    relevantFilesCount: relevantFiles.length,
  };
}

function formatProjectTreeSummary(projectMap = {}) {
  const sections = [];
  for (const [group, list] of Object.entries(projectMap)) {
    if (Array.isArray(list) && list.length > 0) {
      const sample = list.slice(0, 15).join(", ");
      const extra = list.length > 15 ? ` (+${list.length - 15} more)` : "";
      sections.push(`- ${group} (${list.length}): ${sample}${extra}`);
    }
  }
  return sections.length
    ? `WORKSPACE FILE MAP:\n${sections.join("\n")}`
    : "WORKSPACE FILE MAP:\n(empty or unscanned — call list_files to inspect)";
}

function buildContextBlock(context, memory, rules, permissionMode, thinkingLevel, treeSummary, filesText) {
  const parts = [];

  parts.push(`PROJECT CONTEXT:
- Name: ${context.projectName || "unknown"}
- Framework: ${context.framework || "unknown"}
- Backend: ${context.backend || "none"}
- Database: ${context.database || "none"}
- TypeScript: ${context.typescript ? "yes" : "no"}
- Features: ${context.features?.join(", ") || "none"}`);

  const memEntries = Object.entries(memory).filter(([, v]) => v !== null);
  if (memEntries.length > 0) {
    parts.push(
      `LONG-TERM MEMORY:\n${memEntries.map(([k, v]) => `- ${k}: ${v}`).join("\n")}`
    );
  }

  parts.push(`PERMISSION MODE: ${permissionMode.toUpperCase()}
- allowFileChanges: ${rules.allowFileChanges}
- allowCommandExecution: ${rules.allowCommandExecution}
- allowDependencyInstall: ${rules.allowDependencyInstall}
- allowDeleteFiles: ${rules.allowDeleteFiles}
THINKING DEPTH: ${thinkingLevel.toUpperCase()} (${
    thinkingLevel === "high"
      ? "Analyze thoroughly, inspect edge cases & related files before editing"
      : thinkingLevel === "low"
      ? "Keep reasoning fast, concise, and direct"
      : "Balanced investigation and concise steps"
  })`);

  parts.push(treeSummary);
  parts.push(`PRE-LOADED RELEVANT FILES:\n${filesText}`);

  return parts.join("\n\n");
}

function buildContextSummary(context, memory, permissionMode, thinkingLevel) {
  const memEntries = Object.entries(memory).filter(([, v]) => v !== null);
  const memStr = memEntries.length
    ? memEntries.map(([k, v]) => `${k}=${v}`).join(", ")
    : "none";

  return `[Context: ${context.framework}${context.backend ? " + " + context.backend : ""}${
    context.database ? " + " + context.database : ""
  }${context.typescript ? " (TS)" : ""} | Mode: ${permissionMode.toUpperCase()} | Thinking: ${thinkingLevel.toUpperCase()} | Memory: ${memStr}]`;
}
