/**
 * projectMemory.js
 * Manages the .jaimeet/ folder inside a user's project.
 * Provides read/write helpers for all 5 memory files.
 *
 * Structure:
 *   project/.jaimeet/
 *     context.json       — stack & features (auto-detected + updated)
 *     chat-history.json  — full conversation log (source of truth)
 *     memory.json        — long-term key decisions
 *     project-map.json   — categorised file tree
 *     rules.json         — safe mode settings
 *     backups/           — timestamped file backups
 */

import fs from "node:fs";
import path from "node:path";

const JAIMEET_FOLDER = ".jaimeet";

// ─── Defaults ──────────────────────────────────────────────────────────────────

const DEFAULT_CONTEXT = {
  projectName: "unknown",
  framework: "unknown",
  backend: null,
  database: null,
  typescript: false,
  features: [],
};

const DEFAULT_MEMORY = {
  theme: null,
  authentication: null,
  stateManagement: null,
  uiFramework: null,
  codingStyle: "modern",
};

const DEFAULT_RULES = {
  mode: "safe",
  allowCommandExecution: false,
  allowFileChanges: false,
  allowDependencyInstall: false,
  allowDeleteFiles: false,
  alwaysAskPermission: true,
};

// ─── Path Helpers ──────────────────────────────────────────────────────────────

export function getJaimeetPath(projectPath) {
  return path.join(projectPath, JAIMEET_FOLDER);
}

function filePath(projectPath, filename) {
  return path.join(getJaimeetPath(projectPath), filename);
}

// ─── Session Detection ─────────────────────────────────────────────────────────

export function hasExistingSession(projectPath) {
  return fs.existsSync(getJaimeetPath(projectPath));
}

// ─── Init ─────────────────────────────────────────────────────────────────────

/**
 * Initialise the .jaimeet/ folder for a project.
 * Skips files that already exist.
 */
export function initMemory(projectPath, contextOverride = {}) {
  const dir = getJaimeetPath(projectPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "backups"), { recursive: true });

  const write = (name, data) => {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) {
      fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
    }
  };

  write("context.json", { ...DEFAULT_CONTEXT, ...contextOverride });
  write("chat-history.json", []);
  write("memory.json", { ...DEFAULT_MEMORY });
  write("project-map.json", {});
  write("rules.json", { ...DEFAULT_RULES });
}

// ─── Generic Read/Write ───────────────────────────────────────────────────────

function readJson(projectPath, filename, fallback = {}) {
  const p = filePath(projectPath, filename);
  if (!fs.existsSync(p)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(projectPath, filename, data) {
  fs.writeFileSync(filePath(projectPath, filename), JSON.stringify(data, null, 2), "utf8");
}

// ─── Context ──────────────────────────────────────────────────────────────────

export function loadContext(projectPath) {
  return readJson(projectPath, "context.json", { ...DEFAULT_CONTEXT });
}

export function saveContext(projectPath, context) {
  writeJson(projectPath, "context.json", context);
}

// ─── Chat Sessions & Multi-session History ───────────────────────────────────

function loadSessionsData(projectPath) {
  const filename = "chat-sessions.json";
  const p = filePath(projectPath, filename);

  // Auto-migration from old chat-history.json if it exists
  const oldPath = filePath(projectPath, "chat-history.json");
  if (!fs.existsSync(p) && fs.existsSync(oldPath)) {
    try {
      const oldHistory = JSON.parse(fs.readFileSync(oldPath, "utf8"));
      if (Array.isArray(oldHistory) && oldHistory.length > 0) {
        const firstUserMsg = oldHistory.find((m) => m.role === "user")?.content || "Imported Chat";
        const title = firstUserMsg.slice(0, 40) + (firstUserMsg.length > 40 ? "..." : "");
        const session = {
          id: `session-${Date.now()}`,
          title,
          createdAt: new Date().toISOString(),
          messages: oldHistory,
        };
        const data = {
          activeSessionId: session.id,
          sessions: [session],
        };
        writeJson(projectPath, filename, data);
        fs.rmSync(oldPath, { force: true });
        return data;
      }
    } catch {}
  }

  return readJson(projectPath, filename, { activeSessionId: null, sessions: [] });
}

function saveSessionsData(projectPath, data) {
  writeJson(projectPath, "chat-sessions.json", data);
}

export function listSessions(projectPath) {
  const data = loadSessionsData(projectPath);
  return data.sessions.map(({ id, title, createdAt, messages }) => ({
    id,
    title,
    createdAt,
    messageCount: Array.isArray(messages) ? messages.length : 0,
  }));
}

export function clearAllSessions(projectPath) {
  saveSessionsData(projectPath, { activeSessionId: null, sessions: [] });
}

export function getActiveSessionId(projectPath) {
  const data = loadSessionsData(projectPath);
  return data.activeSessionId;
}

export function setActiveSessionId(projectPath, sessionId) {
  const data = loadSessionsData(projectPath);
  data.activeSessionId = sessionId;
  saveSessionsData(projectPath, data);
}

export function createSession(projectPath, title = "New Chat") {
  const data = loadSessionsData(projectPath);
  const newSession = {
    id: `session-${Date.now()}`,
    title,
    createdAt: new Date().toISOString(),
    messages: [],
  };
  data.sessions.push(newSession);
  data.activeSessionId = newSession.id;
  saveSessionsData(projectPath, data);
  return newSession.id;
}

export function deleteSession(projectPath, sessionId) {
  const data = loadSessionsData(projectPath);
  data.sessions = data.sessions.filter((s) => s.id !== sessionId);
  if (data.activeSessionId === sessionId) {
    data.activeSessionId = data.sessions.length > 0 ? data.sessions[0].id : null;
  }
  saveSessionsData(projectPath, data);
}

export function loadHistory(projectPath) {
  const data = loadSessionsData(projectPath);
  const active = data.sessions.find((s) => s.id === data.activeSessionId);
  return active ? active.messages : [];
}

export function appendHistory(projectPath, message) {
  const data = loadSessionsData(projectPath);
  let active = data.sessions.find((s) => s.id === data.activeSessionId);
  
  if (!active) {
    const newId = createSession(projectPath, "New Chat");
    const freshData = loadSessionsData(projectPath);
    active = freshData.sessions.find((s) => s.id === newId);
  }

  active.messages.push({ ...message, timestamp: new Date().toISOString() });

  // Auto-generate title if this is the first user message
  if (active.title === "New Chat" && message.role === "user") {
    const cleanMsg = message.content.replace(/\r?\n/g, " ");
    active.title = cleanMsg.slice(0, 45) + (cleanMsg.length > 45 ? "..." : "");
  }

  // Find index and update
  const idx = data.sessions.findIndex((s) => s.id === active.id);
  if (idx !== -1) {
    data.sessions[idx] = active;
  }
  saveSessionsData(projectPath, data);
}

export function getRecentHistory(projectPath, windowSize = 20) {
  const history = loadHistory(projectPath);
  return history
    .slice(-windowSize)
    .map(({ role, content }) => ({ role, content }));
}

// ─── Memory ───────────────────────────────────────────────────────────────────

export function loadMemory(projectPath) {
  return readJson(projectPath, "memory.json", { ...DEFAULT_MEMORY });
}

export function saveMemory(projectPath, memory) {
  writeJson(projectPath, "memory.json", memory);
}

/**
 * Merge new decisions into long-term memory.
 * Only updates fields that are provided (non-null).
 */
export function updateMemory(projectPath, updates = {}) {
  const current = loadMemory(projectPath);
  const merged = { ...current };
  for (const [k, v] of Object.entries(updates)) {
    if (v !== null && v !== undefined) merged[k] = v;
  }
  saveMemory(projectPath, merged);
}

// ─── Project Map ──────────────────────────────────────────────────────────────

export function loadProjectMap(projectPath) {
  return readJson(projectPath, "project-map.json", {});
}

export function saveProjectMap(projectPath, map) {
  writeJson(projectPath, "project-map.json", map);
}

// ─── Rules ────────────────────────────────────────────────────────────────────

export function loadRules(projectPath) {
  return readJson(projectPath, "rules.json", { ...DEFAULT_RULES });
}

export function saveRules(projectPath, rules) {
  writeJson(projectPath, "rules.json", rules);
}

export function updateRules(projectPath, patch = {}) {
  const current = loadRules(projectPath);
  saveRules(projectPath, { ...current, ...patch });
}

// ─── Reset ────────────────────────────────────────────────────────────────────

/**
 * Delete and reinitialise the .jaimeet/ folder.
 */
export function resetMemory(projectPath, contextOverride = {}) {
  const dir = getJaimeetPath(projectPath);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  initMemory(projectPath, contextOverride);
}
