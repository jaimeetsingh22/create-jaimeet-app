/**
 * agentTools.js
 * Tool-calling execution engine for the Jaimeet AI agentic developer.
 * Provides:
 *   - list_files, read_file, search_code, git_status, git_diff
 *   - write_file, edit_file, delete_file (diff preview + permission gate + backup + verify)
 *   - run_command (permission gate + dangerous command block + real-time stdout/stderr)
 *   - verify_project (syntax + tsc check)
 *
 * Emits real-time activity events via `onEvent({ category, message, status })`.
 */

import fs from "node:fs";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import stripAnsi from "strip-ansi";
import { resolveSafePath } from "./pathUtils.js";
import { createBackup } from "./backupManager.js";
import { verifyFile, runProjectTypeCheck } from "./codeVerifier.js";
import { getDiffString } from "./diffPreview.js";
import {
  askFilePermission,
  askCommandPermission,
  askInstallPermission,
  getPermissionMode,
} from "./permissionGuard.js";
import { getProjectCwd } from "./commandRunner.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".jaimeet",
  "dist",
  "build",
  ".next",
  "out",
  "coverage",
  ".cache",
  ".turbo",
]);

const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".woff", ".woff2",
  ".ttf", ".eot", ".mp4", ".mp3", ".zip", ".tar", ".gz", ".pdf", ".lock",
]);

const READ_ONLY_TOOLS = new Set([
  "list_files",
  "read_file",
  "search_code",
  "git_status",
  "git_diff",
  "verify_project",
]);

export function isReadOnlyTool(name) {
  return READ_ONLY_TOOLS.has(name);
}

/**
 * Load simple top-level patterns from .gitignore if present.
 */
function loadGitignoreNames(projectPath) {
  const giPath = path.join(projectPath, ".gitignore");
  const ignored = new Set();
  if (!fs.existsSync(giPath)) return ignored;
  try {
    const lines = fs.readFileSync(giPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const clean = line.trim().replace(/^\/+|\/+$/g, "");
      if (!clean || clean.startsWith("#") || clean.includes("*") || clean.includes("!")) continue;
      ignored.add(clean);
    }
  } catch {}
  return ignored;
}

function walkFiles(projectPath, startDir, maxDepth = 5, limit = 250) {
  const results = [];
  const gitignored = loadGitignoreNames(projectPath);

  function walk(dir, depth) {
    if (depth > maxDepth || results.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (results.length >= limit) break;
      if (IGNORED_DIRS.has(entry.name) || gitignored.has(entry.name)) continue;

      const full = path.join(dir, entry.name);
      const rel = path.relative(projectPath, full).replace(/\\/g, "/");
      if (gitignored.has(rel)) continue;

      if (entry.isDirectory()) {
        results.push(`${rel}/`);
        walk(full, depth + 1);
      } else {
        results.push(rel);
      }
    }
  }

  walk(startDir, 0);
  return results;
}

function emit(onEvent, category, message, status = "info") {
  if (typeof onEvent === "function") {
    onEvent({ category, message, status });
  }
}

/**
 * Execute a single tool call and return a compact string/object observation for the LLM.
 */
export async function executeAgentTool(projectPath, toolCall, ctx = {}) {
  const { name, args = {} } = toolCall || {};
  const {
    onEvent = () => {},
    onDiff = () => {},
    onStdout = () => {},
    userMessage = "",
  } = ctx;

  const mode = getPermissionMode(projectPath);

  switch (name) {
    case "list_files": {
      const targetSubdir = args.dir || ".";
      const safe = resolveSafePath(projectPath, targetSubdir);
      if (!safe) return { ok: false, output: `Blocked: path escapes project root (${targetSubdir})` };
      if (!fs.existsSync(safe.absPath)) {
        return { ok: false, output: `Directory not found: ${targetSubdir}` };
      }
      emit(onEvent, "ListFiles", `Listing ${safe.relPath}`, "running");
      const files = walkFiles(projectPath, safe.absPath, Math.min(args.maxDepth || 5, 8), 250);
      emit(onEvent, "ListFiles", `Found ${files.length} entries in ${safe.relPath}`, "success");
      return {
        ok: true,
        output: files.length ? files.join("\n") : "(empty directory)",
      };
    }

    case "read_file": {
      const safe = resolveSafePath(projectPath, args.path);
      if (!safe || safe.relPath === ".") {
        return { ok: false, output: `Invalid or blocked path: ${args.path}` };
      }
      if (!fs.existsSync(safe.absPath)) {
        emit(onEvent, "ReadFile", `Missing: ${safe.relPath}`, "warn");
        return { ok: false, output: `File not found: ${safe.relPath}` };
      }
      if (fs.statSync(safe.absPath).isDirectory()) {
        return { ok: false, output: `${safe.relPath} is a directory. Use list_files instead.` };
      }

      const startLine = Math.max(1, Number(args.startLine) || 1);
      const endLine = Number(args.endLine) || startLine + 199;
      emit(onEvent, "ReadFile", `Reading ${safe.relPath} (L${startLine}-${endLine})`, "running");

      const content = fs.readFileSync(safe.absPath, "utf8");
      const lines = content.split(/\r?\n/);
      const clampedEnd = Math.min(lines.length, endLine);
      const slice = lines.slice(startLine - 1, clampedEnd);
      const numbered = slice.map((l, idx) => `${startLine + idx} | ${l}`).join("\n");

      emit(onEvent, "ReadFile", `Read ${safe.relPath} (${slice.length}/${lines.length} lines)`, "success");
      return {
        ok: true,
        output: `File: ${safe.relPath} (lines ${startLine}-${clampedEnd} of ${lines.length})\n${numbered}`,
      };
    }

    case "search_code": {
      const query = String(args.query || "").trim();
      if (!query) return { ok: false, output: "search_code requires a non-empty 'query'." };
      const safe = resolveSafePath(projectPath, args.dir || ".");
      if (!safe || !fs.existsSync(safe.absPath)) {
        return { ok: false, output: `Directory not found: ${args.dir || "."}` };
      }

      emit(onEvent, "Search", `Searching "${query}" in ${safe.relPath}`, "running");
      let regex = null;
      if (args.isRegex) {
        try {
          regex = new RegExp(query, "i");
        } catch (err) {
          return { ok: false, output: `Invalid regex: ${err.message}` };
        }
      }
      const queryLower = query.toLowerCase();
      const entries = walkFiles(projectPath, safe.absPath, 6, 400).filter((f) => !f.endsWith("/"));
      const matches = [];

      for (const rel of entries) {
        if (matches.length >= 60) break;
        if (BINARY_EXTS.has(path.extname(rel).toLowerCase())) continue;
        const abs = path.join(projectPath, rel);
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 256 * 1024) continue;
          const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const hit = regex ? regex.test(lines[i]) : lines[i].toLowerCase().includes(queryLower);
            if (hit) {
              matches.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (matches.length >= 60) break;
            }
          }
        } catch {}
      }

      emit(onEvent, "Search", `Found ${matches.length} match(es) for "${query}"`, "success");
      return {
        ok: true,
        output: matches.length ? matches.join("\n") : `No matches found for "${query}".`,
      };
    }

    case "write_file": {
      const safe = resolveSafePath(projectPath, args.path);
      if (!safe || safe.relPath === ".") {
        return { ok: false, output: `Blocked invalid path: ${args.path}` };
      }
      if (mode === "plan") {
        emit(onEvent, "PlanMode", `Skipped write to ${safe.relPath} (read-only plan mode)`, "warn");
        return { ok: false, output: "Blocked: currently in PLAN mode (read-only). Describe the change in your plan instead." };
      }

      const exists = fs.existsSync(safe.absPath);
      const oldContent = exists ? fs.readFileSync(safe.absPath, "utf8") : "";
      const newContent = String(args.content ?? "");

      const diffText = getDiffString(oldContent, newContent);
      onDiff(safe.relPath, diffText);

      const approved = await askFilePermission(
        projectPath,
        `${exists ? "Overwrite" : "Create"} ${safe.relPath}?`
      );
      if (!approved) {
        emit(onEvent, "WriteFile", `Denied by user: ${safe.relPath}`, "warn");
        return { ok: false, output: `User denied write to ${safe.relPath}.` };
      }

      emit(onEvent, "WriteFile", `${exists ? "Updating" : "Creating"} ${safe.relPath}`, "running");
      createBackup(projectPath, [safe.relPath]);
      fs.mkdirSync(path.dirname(safe.absPath), { recursive: true });
      fs.writeFileSync(safe.absPath, newContent, "utf8");

      const check = verifyFile(safe.absPath);
      if (!check.success) {
        emit(onEvent, "Verify", `Syntax issue in ${safe.relPath}: ${check.error}`, "error");
        return {
          ok: true,
          modified: safe.relPath,
          output: `Wrote ${safe.relPath}, BUT verification reported an error:\n${check.error}\nPlease fix this immediately.`,
        };
      }

      emit(onEvent, "WriteFile", `Saved & verified ${safe.relPath}`, "success");
      return { ok: true, modified: safe.relPath, output: `Successfully wrote ${safe.relPath} (verified OK).` };
    }

    case "edit_file": {
      const safe = resolveSafePath(projectPath, args.path);
      if (!safe || safe.relPath === ".") {
        return { ok: false, output: `Blocked invalid path: ${args.path}` };
      }
      if (mode === "plan") {
        emit(onEvent, "PlanMode", `Skipped edit to ${safe.relPath} (read-only plan mode)`, "warn");
        return { ok: false, output: "Blocked: currently in PLAN mode (read-only). Describe the change in your plan instead." };
      }
      if (!fs.existsSync(safe.absPath)) {
        return { ok: false, output: `File not found: ${safe.relPath}. Use write_file to create new files.` };
      }

      const oldContent = fs.readFileSync(safe.absPath, "utf8");
      const target = String(args.target ?? "");
      const replacement = String(args.replacement ?? "");

      if (!target) {
        return { ok: false, output: "edit_file requires a non-empty 'target' string to replace." };
      }

      const occurrences = oldContent.split(target).length - 1;
      if (occurrences === 0) {
        emit(onEvent, "EditFile", `Target mismatch in ${safe.relPath}`, "warn");
        return {
          ok: false,
          output: `Target block not found in ${safe.relPath}. Read the file with read_file to verify exact lines/whitespace before calling edit_file.`,
        };
      }

      const newContent = oldContent.replaceAll(target, replacement);
      const diffText = getDiffString(oldContent, newContent);
      onDiff(safe.relPath, diffText);

      const approved = await askFilePermission(
        projectPath,
        `Apply edit to ${safe.relPath} (${occurrences} occurrence${occurrences > 1 ? "s" : ""})?`
      );
      if (!approved) {
        emit(onEvent, "EditFile", `Denied by user: ${safe.relPath}`, "warn");
        return { ok: false, output: `User denied edit to ${safe.relPath}.` };
      }

      emit(onEvent, "EditFile", `Patching ${safe.relPath}`, "running");
      createBackup(projectPath, [safe.relPath]);
      fs.writeFileSync(safe.absPath, newContent, "utf8");

      const check = verifyFile(safe.absPath);
      if (!check.success) {
        emit(onEvent, "Verify", `Syntax issue in ${safe.relPath}: ${check.error}`, "error");
        return {
          ok: true,
          modified: safe.relPath,
          output: `Edited ${safe.relPath}, BUT verification reported an error:\n${check.error}\nPlease read the broken area and fix it.`,
        };
      }

      emit(onEvent, "EditFile", `Patched & verified ${safe.relPath}`, "success");
      return { ok: true, modified: safe.relPath, output: `Successfully patched ${safe.relPath} (verified OK).` };
    }

    case "delete_file": {
      const safe = resolveSafePath(projectPath, args.path);
      if (!safe || safe.relPath === ".") {
        return { ok: false, output: `Blocked invalid path: ${args.path}` };
      }
      if (mode === "plan") {
        return { ok: false, output: "Blocked: currently in PLAN mode (read-only)." };
      }
      if (!fs.existsSync(safe.absPath)) {
        return { ok: false, output: `File does not exist: ${safe.relPath}` };
      }

      const approved = await askFilePermission(
        projectPath,
        `DELETE file ${safe.relPath}?`,
        { isDelete: true }
      );
      if (!approved) {
        emit(onEvent, "DeleteFile", `Denied by user: ${safe.relPath}`, "warn");
        return { ok: false, output: `User denied deleting ${safe.relPath}.` };
      }

      createBackup(projectPath, [safe.relPath]);
      fs.rmSync(safe.absPath, { force: true });
      emit(onEvent, "DeleteFile", `Deleted ${safe.relPath}`, "success");
      return { ok: true, modified: safe.relPath, output: `Deleted ${safe.relPath} (backup saved).` };
    }

    case "run_command": {
      const command = String(args.command || "").trim();
      if (!command) return { ok: false, output: "run_command requires a non-empty 'command'." };
      if (mode === "plan") {
        emit(onEvent, "PlanMode", `Skipped command "${command}" (read-only plan mode)`, "warn");
        return { ok: false, output: "Blocked: currently in PLAN mode (read-only). Include this command in your plan." };
      }

      let targetCwd = projectPath;
      if (args.cwd) {
        const safeCwd = resolveSafePath(projectPath, args.cwd);
        if (!safeCwd || !fs.existsSync(safeCwd.absPath)) {
          return { ok: false, output: `Invalid cwd: ${args.cwd}` };
        }
        targetCwd = safeCwd.absPath;
      } else {
        targetCwd = await getProjectCwd(projectPath, [], userMessage);
      }

      const isInstall = /^(npm|pnpm|yarn|bun)\s+(install|add|i)\b/i.test(command);
      const approved = isInstall
        ? await askInstallPermission(projectPath, command)
        : await askCommandPermission(projectPath, command);

      if (!approved) {
        emit(onEvent, "Terminal", `Skipped: ${command}`, "warn");
        return { ok: false, output: `Command not approved/blocked: ${command}` };
      }

      emit(onEvent, "Terminal", `Running: ${command}`, "running");
      const res = await runCapturedCommand(command, targetCwd, onStdout);
      emit(
        onEvent,
        "Terminal",
        res.exitCode === 0 ? `Completed: ${command}` : `Failed (code ${res.exitCode}): ${command}`,
        res.exitCode === 0 ? "success" : "error"
      );

      const trimmedOut = res.output.length > 4000
        ? res.output.slice(0, 1500) + "\n... [truncated] ...\n" + res.output.slice(-2000)
        : res.output;

      return {
        ok: res.exitCode === 0,
        output: `Exit code: ${res.exitCode}\n${trimmedOut || "(no output)"}`,
      };
    }

    case "git_status": {
      emit(onEvent, "Git", "Checking git status", "running");
      try {
        const out = execSync("git status --short", { cwd: projectPath, stdio: "pipe", encoding: "utf8" });
        emit(onEvent, "Git", "Git status checked", "success");
        return { ok: true, output: out.trim() || "(working tree clean)" };
      } catch (err) {
        return { ok: false, output: `Not a git repo or git failed: ${err.message}` };
      }
    }

    case "git_diff": {
      const target = args.path ? resolveSafePath(projectPath, args.path)?.relPath || "" : "";
      emit(onEvent, "Git", `Checking git diff ${target || "(all)"}`, "running");
      try {
        const cmd = target ? `git diff -- "${target}"` : "git diff";
        const out = execSync(cmd, { cwd: projectPath, stdio: "pipe", encoding: "utf8" });
        emit(onEvent, "Git", "Git diff captured", "success");
        return { ok: true, output: out.trim().slice(0, 5000) || "(no unstaged diff)" };
      } catch (err) {
        return { ok: false, output: `git diff failed: ${err.message}` };
      }
    }

    case "verify_project": {
      emit(onEvent, "Verify", "Running project verification...", "running");
      const tscResult = runProjectTypeCheck(projectPath);
      if (tscResult.ran && !tscResult.success) {
        emit(onEvent, "Verify", "TypeScript errors detected", "error");
        return { ok: false, output: `tsc --noEmit failed:\n${tscResult.error}` };
      }
      emit(onEvent, "Verify", tscResult.ran ? "TypeScript check passed" : "No tsc project; file checks OK", "success");
      return {
        ok: true,
        output: tscResult.ran ? "TypeScript check (tsc --noEmit) passed with 0 errors." : "Verification OK.",
      };
    }

    default:
      return { ok: false, output: `Unknown tool: "${name}"` };
  }
}

function runCapturedCommand(command, cwd, onStdout) {
  return new Promise((resolve) => {
    let output = "";
    const shell = process.platform === "win32" ? "cmd.exe" : "/bin/sh";
    const shellArgs = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command];

    const child = spawn(shell, shellArgs, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: true,
    });

    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch {}
      output += "\n[Timed out after 90s]";
    }, 90000);

    child.stdout.on("data", (chunk) => {
      const str = stripAnsi(chunk.toString());
      output += str;
      if (str.trim()) onStdout("stdout", str);
    });

    child.stderr.on("data", (chunk) => {
      const str = stripAnsi(chunk.toString());
      output += str;
      if (str.trim()) onStdout("stderr", str);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, output: output.trim() });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, output: err.message });
    });
  });
}
