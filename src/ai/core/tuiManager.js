/**
 * tuiManager.js
 * Presentation Layer for the interactive neo-blessed TUI.
 *
 * Features:
 *  - Responsive welcome banner (never wraps/breaks on compact terminals)
 *  - Markdown-formatted AI responses (headings, bold, inline code, fenced code blocks, lists)
 *  - Native blessed.list modal overlays with Up/Down row highlighting (no normalBuffer / stdin corruption)
 *  - Live 3-column layout: Live Agent Logs (left), Conversation & Diffs (center), Context (right)
 *  - Permission mode indicator (ASK / AUTO / PLAN) with Ctrl+M cycle
 */

import { createRequire } from "node:module";
import { escapeTags, renderMarkdownForBlessed } from "./markdownRenderer.js";

const require = createRequire(import.meta.url);
const blessed = require("neo-blessed");

export { escapeTags };

// ─── Module-level state ───────────────────────────────────────────────────────
let screen      = null;
let headerBox   = null;
let logsBox     = null;
let chatBox     = null;
let contextBox  = null;
let inputBox    = null;
let statusBox   = null;
let logsVisible = true;
let activeModal = null;
let modalDepth  = 0;
let armTimer    = null;

const chatHistory    = [];
const customLogs     = [];
const panelsList     = [];
let activePanelIndex = 0;
let onSubmitCallback = null;

let currentMeta = {
  providerName: "gemini",
  modelName: "gemini-2.5-pro",
  sessionName: "New Chat",
  permissionMode: "ask",
  thinkingLevel: "medium",
  statusText: "Ready",
};

const C = {
  bg:          "#0d0d11",
  headerBg:    "#12121a",
  borderIdle:  "#252532",
  borderFocus: "#4f8ef7",
  accent:      "#10b981",
  secondary:   "#8b5cf6",
  warning:     "#f59e0b",
  error:       "#ef4444",
  muted:       "#555568",
};

const timelineSteps = [
  { id: "scan",    text: "Scan workspace",      state: "pending" },
  { id: "context", text: "Load context",        state: "pending" },
  { id: "think",   text: "Agent reasoning",     state: "pending" },
  { id: "tools",   text: "Tools & execution",   state: "pending" },
  { id: "verify",  text: "Verify & finalize",   state: "pending" },
];

function formatModeBadge(mode) {
  switch (mode) {
    case "auto": return "{green-fg}AUTO MODE{/green-fg}";
    case "plan": return "{magenta-fg}PLAN MODE{/magenta-fg}";
    default:     return "{yellow-fg}ASK MODE{/yellow-fg}";
  }
}

function formatThinkingBadge(level) {
  switch (level) {
    case "high": return "{red-fg}Think:HIGH{/red-fg}";
    case "low":  return "{gray-fg}Think:LOW{/gray-fg}";
    default:     return "{cyan-fg}Think:MED{/cyan-fg}";
  }
}

function renderHeader() {
  if (!headerBox) return;
  const { providerName, modelName, sessionName, permissionMode, thinkingLevel } = currentMeta;
  headerBox.setContent(
    `  {bold}{blue-fg}JAIMEET AI{/blue-fg}{/bold}  {gray-fg}│{/gray-fg}  ${escapeTags(providerName)}: {cyan-fg}${escapeTags(modelName)}{/cyan-fg}  {gray-fg}│{/gray-fg}  ${formatModeBadge(permissionMode)}  {gray-fg}│{/gray-fg}  ${formatThinkingBadge(thinkingLevel)}  {gray-fg}│{/gray-fg}  Session: {magenta-fg}${escapeTags(sessionName)}{/magenta-fg}`
  );
}

function getChatInnerWidth() {
  if (!chatBox || typeof chatBox.width !== "number") return 56;
  return Math.max(36, chatBox.width - 4);
}

function buildWelcomeBanner() {
  const innerWidth = getChatInnerWidth();

  const headerLines =
    innerWidth >= 78
      ? [
          "",
          " {bold}{blue-fg}      ██╗ █████╗ ██╗███╗   ███╗███████╗███████╗████████╗    █████╗ ██╗{/blue-fg}{/bold}",
          " {bold}{blue-fg}      ██║██╔══██╗██║████╗ ████║██╔════╝██╔════╝╚══██╔══╝   ██╔══██╗██║{/blue-fg}{/bold}",
          " {bold}{blue-fg}      ██║███████║██║██╔████╔██║█████╗  █████╗     ██║      ███████║██║{/blue-fg}{/bold}",
          " {bold}{blue-fg} ██   ██║██╔══██║██║██║╚██╔╝██║██╔══╝  ██╔══╝     ██║      ██╔══██║██║{/blue-fg}{/bold}",
          " {bold}{blue-fg} ╚█████╔╝██║  ██║██║██║ ╚═╝ ██║███████╗███████╗   ██║      ██║  ██║██║{/blue-fg}{/bold}",
          " {bold}{blue-fg}  ╚════╝ ╚═╝  ╚═╝╚═╝╚═╝     ╚═╝╚══════╝╚══════╝   ╚═╝      ╚═╝  ╚═╝╚═╝{/blue-fg}{/bold}",
        ]
      : [
          "",
          "  {bold}{blue-fg}╔════════════════════════════════════╗{/blue-fg}{/bold}",
          "  {bold}{blue-fg}║{/blue-fg}     {bold}{cyan-fg}✦  J A I M E E T   A I  ✦{/cyan-fg}{/bold}      {bold}{blue-fg}║{/blue-fg}{/bold}",
          "  {bold}{blue-fg}║{/blue-fg}  {gray-fg}Agentic Developer & Scaffolder{/gray-fg}    {bold}{blue-fg}║{/blue-fg}{/bold}",
          "  {bold}{blue-fg}╚════════════════════════════════════╝{/blue-fg}{/bold}",
        ];

  return [
    ...headerLines,
    "",
    "  {white-fg}Reads, searches, edits, runs commands & scaffolds apps.{/white-fg}",
    "",
    "  {bold}{green-fg}Slash Commands:{/green-fg}{/bold}",
    "  {cyan-fg}  /history{/cyan-fg}     Browse, load or delete past chats",
    "  {cyan-fg}  /sessions{/cyan-fg}    Switch, create or delete sessions",
    "  {cyan-fg}  /mode{/cyan-fg}        Permission mode: ASK / AUTO / PLAN",
    "  {cyan-fg}  /thinking{/cyan-fg}    Reasoning depth: low / medium / high",
    "  {cyan-fg}  /provider{/cyan-fg}    Switch provider or /model (Ctrl+K)",
    "  {cyan-fg}  /apikey{/cyan-fg}      Update or reset saved API keys",
    "  {cyan-fg}  /scaffold{/cyan-fg}    Launch project template scaffolder",
    "  {cyan-fg}  /undo{/cyan-fg}        Restore last backup  •  {cyan-fg}/help{/cyan-fg} (Ctrl+G)",
    "",
    "  {gray-fg}Tip: Tag files with @path/file or ask in English / Hinglish.{/gray-fg}",
    "",
  ].join("\n");
}

// ─── initTui ─────────────────────────────────────────────────────────────────
export function initTui(options = {}) {
  currentMeta = {
    providerName: options.providerName || "gemini",
    modelName: options.modelName || "gemini-2.5-pro",
    sessionName: options.sessionName || "New Chat",
    permissionMode: options.permissionMode || "ask",
    thinkingLevel: options.thinkingLevel || "medium",
    statusText: "Ready",
  };

  panelsList.length = 0;
  chatHistory.length = 0;
  customLogs.length = 0;
  timelineSteps.forEach((s) => (s.state = "pending"));
  logsVisible = true;
  activePanelIndex = 0;
  activeModal = null;

  screen = blessed.screen({
    smartCSR:     true,
    title:        "Jaimeet AI",
    fullUnicode:  true,
    dockBorders:  true,
    warnings:     false,
    input:        process.stdin,
    output:       process.stdout,
    ignoreLocked: [
      "C-c",
      "up",
      "down",
      "pageup",
      "pagedown",
      "tab",
      "S-tab",
      "C-b",
      "C-t",
      "C-y",
      "C-e",
      "C-k",
      "C-g",
      "C-l",
      "C-r",
      "f1",
    ],
  });

  headerBox = blessed.box({
    parent:  screen,
    top:     0,
    left:    0,
    right:   0,
    height:  3,
    tags:    true,
    border:  { type: "line" },
    style:   { border: { fg: C.borderIdle }, bg: C.headerBg },
  });
  renderHeader();

  logsBox = blessed.box({
    parent:       screen,
    top:          3,
    left:         0,
    width:        "27%",
    bottom:       4,
    label:        " {bold}{magenta-fg}Live Agent Logs{/magenta-fg}{/bold} ",
    tags:         true,
    border:       { type: "line" },
    style:        { border: { fg: C.borderIdle }, bg: C.bg },
    scrollable:   true,
    alwaysScroll: true,
    mouse:        true,
    scrollbar: {
      ch:    " ",
      track: { bg: "#16161f" },
      style: { inverse: true, fg: C.secondary },
    },
  });

  chatBox = blessed.box({
    parent:       screen,
    top:          3,
    left:         "27%",
    width:        "51%",
    bottom:       4,
    label:        " {bold}{blue-fg}Conversation{/blue-fg}{/bold} ",
    tags:         true,
    border:       { type: "line" },
    style:        { border: { fg: C.borderIdle }, bg: C.bg },
    scrollable:   true,
    alwaysScroll: true,
    mouse:        true,
    scrollbar: {
      ch:    " ",
      track: { bg: "#16161f" },
      style: { inverse: true, fg: C.borderFocus },
    },
  });

  contextBox = blessed.box({
    parent:       screen,
    top:          3,
    left:         "78%",
    right:        0,
    bottom:       4,
    label:        " {bold}{green-fg}Context{/green-fg}{/bold} ",
    tags:         true,
    border:       { type: "line" },
    style:        { border: { fg: C.borderIdle }, bg: C.bg },
    scrollable:   true,
    alwaysScroll: true,
    mouse:        true,
  });

  inputBox = blessed.textbox({
    parent:  screen,
    bottom:  1,
    left:    0,
    right:   0,
    height:  3,
    tags:    true,
    label:   " {bold}{blue-fg}Ask Jaimeet (or /help){/blue-fg}{/bold} ",
    border:  { type: "line" },
    style:   { border: { fg: C.borderIdle }, bg: "#10101a" },
    keys:    false,
    mouse:   true,
  });

  statusBox = blessed.box({
    parent: screen,
    bottom: 0,
    left:   0,
    right:  0,
    height: 1,
    tags:   true,
    style:  { bg: "#0b0b14", fg: "#888899" },
  });

  panelsList.push(inputBox, chatBox, logsBox, contextBox);

  screen.key(["tab"], () => {
    if (activeModal) return;
    activePanelIndex = (activePanelIndex + 1) % panelsList.length;
    panelsList[activePanelIndex].focus();
    _refreshFocusBorders();
    screen.render();
  });

  screen.key(["S-tab"], () => {
    if (activeModal) return;
    activePanelIndex = (activePanelIndex - 1 + panelsList.length) % panelsList.length;
    panelsList[activePanelIndex].focus();
    _refreshFocusBorders();
    screen.render();
  });

  const getScrollTarget = () => {
    if (screen.focused === contextBox) return contextBox;
    if (screen.focused === logsBox) return logsBox;
    return chatBox;
  };

  // Explicit mouse wheel scrolling for all scrollable panels
  for (const box of [chatBox, logsBox, contextBox]) {
    box.on("wheelup", () => {
      if (activeModal || !screen) return;
      box.scroll(-3);
      screen.render();
    });
    box.on("wheeldown", () => {
      if (activeModal || !screen) return;
      box.scroll(3);
      screen.render();
    });
  }

  screen.key(["pageup"], () => {
    if (activeModal) return;
    const t = getScrollTarget();
    if (t) { t.scroll(-6); screen.render(); }
  });
  screen.key(["pagedown"], () => {
    if (activeModal) return;
    const t = getScrollTarget();
    if (t) { t.scroll(6); screen.render(); }
  });
  screen.key(["up"], () => {
    if (activeModal) return;
    const t = getScrollTarget();
    if (t) { t.scroll(-2); screen.render(); }
  });
  screen.key(["down"], () => {
    if (activeModal) return;
    const t = getScrollTarget();
    if (t) { t.scroll(2); screen.render(); }
  });

  screen.key(["f1", "C-g"], () => {
    if (activeModal) return;
    showHelpOverlay();
  });

  screen.key(["C-b", "C-t"], () => {
    if (activeModal) return;
    logsVisible = !logsVisible;
    adjustLayout(logsVisible ? "thinking" : "idle");
  });

  screen.key(["C-y"], () => {
    if (activeModal) return;
    screen.emit("cycle-mode");
  });

  screen.key(["C-e"], () => {
    if (activeModal) return;
    screen.emit("cycle-thinking");
  });

  screen.key(["C-k"], () => {
    if (activeModal || modalDepth > 0) return;
    modalDepth++;
    pauseInputForModal();
    screen.emit("switch-model");
  });

  screen.key(["C-l"], () => {
    if (activeModal) return;
    chatHistory.length = 0;
    renderChat();
  });

  screen.key(["C-r"], () => {
    if (activeModal) return;
    screen.emit("refresh-context");
  });

  screen.key(["C-c"], () => {
    exitTui();
    process.exit(0);
  });

  let resizeTimer = null;
  screen.on("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!screen) return;
      if (chatHistory.length === 0) renderChat();
      else screen.render();
    }, 50);
  });

  adjustLayout("thinking");
  renderTimeline();
  renderChat();
  updateStatusBar("Ready", currentMeta.modelName);

  setImmediate(() => {
    if (!inputBox || !screen) return;
    inputBox.focus();
    _refreshFocusBorders();
    screen.render();
  });
}

export function updateTuiHeader(patch = {}) {
  currentMeta = { ...currentMeta, ...patch };
  renderHeader();
  updateStatusBar(currentMeta.statusText, currentMeta.modelName);
}

function _refreshFocusBorders() {
  if (!screen) return;
  panelsList.forEach((p) => {
    p.style.border.fg = p === screen.focused ? C.borderFocus : C.borderIdle;
  });
}

// ─── Layout adjustment ────────────────────────────────────────────────────────
export function adjustLayout(state) {
  if (!chatBox || !logsBox || !screen) return;

  if (state === "idle" && !logsVisible) {
    logsBox.hide();
    chatBox.left  = 0;
    chatBox.width = "78%";
  } else {
    logsBox.show();
    logsBox.left  = 0;
    logsBox.width = "27%";
    chatBox.left  = "27%";
    chatBox.width = "51%";
  }
  if (chatHistory.length === 0) renderChat();
  else screen.render();
}

export function beginModalLock() {
  modalDepth++;
  pauseInputForModal();
}

export function endModalLock() {
  modalDepth = Math.max(0, modalDepth - 1);
  if (modalDepth === 0) {
    rearmInputIfNeeded();
  }
}

function pauseInputForModal() {
  if (!inputBox) return;
  if (inputBox._reading && typeof inputBox._done === "function") {
    inputBox._done(null, null);
  }
  // Clean any pending/orphaned readInput listeners on nextTick as well
  process.nextTick(() => {
    if (inputBox && !inputBox._reading) {
      inputBox.removeAllListeners("keypress");
      inputBox.removeAllListeners("blur");
    }
  });
}

function rearmInputIfNeeded() {
  if (!screen || !inputBox || activeModal || modalDepth > 0) return;
  if (screen.focused === inputBox && !inputBox._reading) {
    inputBox.emit("rearm");
  }
}

// ─── Help Overlay ─────────────────────────────────────────────────────────────
export function showHelpOverlay() {
  if (!screen || activeModal) return;
  modalDepth++;
  pauseInputForModal();

  const helpText = [
    "",
    " {bold}{blue-fg}Shortcuts (Mac & Windows) & Slash Commands{/blue-fg}{/bold}",
    " " + "─".repeat(52),
    " {yellow-fg}Tab / S-Tab{/yellow-fg}  › Switch focus (Input/Chat/Logs/Context)",
    " {yellow-fg}Up/Dn/Wheel{/yellow-fg}  › Scroll active panel",
    " {yellow-fg}Ctrl+Y{/yellow-fg}       › Cycle mode: ASK → AUTO → PLAN",
    " {yellow-fg}Ctrl+E{/yellow-fg}       › Cycle thinking: LOW → MED → HIGH",
    " {yellow-fg}Ctrl+K{/yellow-fg}       › Switch model (current provider)",
    " {yellow-fg}Ctrl+B / T{/yellow-fg}   › Toggle Live Agent Logs panel",
    " {yellow-fg}Ctrl+R{/yellow-fg}       › Re-scan workspace  │  {yellow-fg}Ctrl+L{/yellow-fg} Clear chat",
    " {yellow-fg}Ctrl+G / F1{/yellow-fg}  › Toggle this Help   │  {yellow-fg}Ctrl+C{/yellow-fg} Exit",
    " " + "─".repeat(52),
    " {cyan-fg}/history{/cyan-fg} {cyan-fg}/sessions{/cyan-fg} {cyan-fg}/mode{/cyan-fg} {cyan-fg}/thinking{/cyan-fg} {cyan-fg}/model{/cyan-fg}",
    " {cyan-fg}/provider{/cyan-fg} {cyan-fg}/apikey{/cyan-fg} {cyan-fg}/scaffold{/cyan-fg} {cyan-fg}/undo{/cyan-fg} {cyan-fg}/reset{/cyan-fg}",
    "",
    " {gray-fg}Press any key or click anywhere to close.{/gray-fg}",
  ].join("\n");

  const helpBox = blessed.box({
    parent:    screen,
    top:       "center",
    left:      "center",
    width:     60,
    height:    20,
    tags:      true,
    keys:      true,
    mouse:     true,
    clickable: true,
    border:    { type: "line" },
    style:     { border: { fg: C.secondary }, bg: "#12121b" },
    label:     " {bold}{magenta-fg}Help{/magenta-fg}{/bold} ",
    content:   helpText,
  });

  activeModal = helpBox;
  screen.saveFocus();
  helpBox.focus();
  screen.render();

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (screen) {
      screen.removeListener("keypress", onKey);
      screen.removeListener("click", onClick);
    }
    helpBox.destroy();
    activeModal = null;
    modalDepth = Math.max(0, modalDepth - 1);
    if (screen) {
      screen.restoreFocus();
      _refreshFocusBorders();
      screen.render();
      setImmediate(rearmInputIfNeeded);
    }
  };

  const onKey = () => close();
  const onClick = () => close();

  helpBox.on("click", onClick);
  // Delay global listeners slightly so the opening F1/Ctrl+G doesn't instantly close it
  setTimeout(() => {
    if (closed || !screen) return;
    screen.on("keypress", onKey);
    screen.on("click", onClick);
  }, 80);
}

// ─── Native Blessed Interactive List Modal (Row Highlighting + Up/Down) ───────
/**
 * Show an interactive row-highlighted list inside the TUI without leaving alternate buffer.
 *
 * @param {object} opts
 * @param {string} opts.title
 * @param {Array<string|{ label: string, value?: any }>} opts.items
 * @param {string} [opts.hint]
 * @param {boolean} [opts.allowDeleteKey=false]  If true, pressing 'd' or 'backspace'/'delete' returns action: 'delete'
 * @returns {Promise<{ action: "select"|"delete"|"cancel", index: number, value: any, label: string }>}
 */
export function showInteractiveList({
  title = "Select an option",
  items = [],
  hint = "↑/↓ Move  •  Enter Select  •  Esc Cancel",
  allowDeleteKey = false,
}) {
  if (!screen || items.length === 0) {
    return Promise.resolve({ action: "cancel", index: -1, value: null, label: "" });
  }

  return new Promise((resolve) => {
    modalDepth++;
    pauseInputForModal();
    const normalized = items.map((it) =>
      typeof it === "string" ? { label: it, value: it } : { label: it.label, value: it.value ?? it.label }
    );

    const maxLabelLen = normalized.reduce((m, it) => Math.max(m, it.label.length), 36);
    const termW = screen.width || 100;
    const termH = screen.height || 30;
    const boxW = Math.min(Math.max(54, maxLabelLen + 8, hint.length + 6), termW - 4);
    const listRows = Math.min(normalized.length, Math.max(5, termH - 10));
    const boxH = listRows + 6;

    const modal = blessed.box({
      parent: screen,
      top: "center",
      left: "center",
      width: boxW,
      height: boxH,
      tags: true,
      border: { type: "line" },
      style: {
        border: { fg: C.borderFocus },
        bg: "#12121d",
      },
      label: ` {bold}{cyan-fg}${escapeTags(title)}{/cyan-fg}{/bold} `,
    });

    const list = blessed.list({
      parent: modal,
      top: 1,
      left: 1,
      right: 1,
      bottom: 2,
      keys: true,
      vi: true,
      mouse: true,
      scrollable: true,
      tags: false,
      items: normalized.map((n) => ` ${n.label}`),
      style: {
        bg: "#12121d",
        fg: "#e2e8f0",
        item: { fg: "#cbd5e1", bg: "#12121d" },
        selected: { bg: "#2563eb", fg: "#ffffff", bold: true },
      },
      scrollbar: {
        ch: " ",
        track: { bg: "#1b1b29" },
        style: { inverse: true, fg: C.borderFocus },
      },
    });

    blessed.box({
      parent: modal,
      bottom: 0,
      left: 1,
      right: 1,
      height: 1,
      tags: true,
      style: { bg: "#12121d", fg: "#94a3b8" },
      content: ` {gray-fg}${escapeTags(hint)}{/gray-fg}`,
    });

    activeModal = modal;
    screen.saveFocus();
    list.select(0);
    list.focus();
    screen.render();

    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      modal.destroy();
      activeModal = null;
      modalDepth = Math.max(0, modalDepth - 1);
      if (screen) {
        screen.restoreFocus();
        _refreshFocusBorders();
        screen.render();
        setImmediate(rearmInputIfNeeded);
      }
      resolve(res);
    };

    list.on("select", (_item, index) => {
      const chosen = normalized[index];
      finish({
        action: "select",
        index,
        value: chosen ? chosen.value : null,
        label: chosen ? chosen.label : "",
      });
    });

    list.key(["escape", "q"], () => {
      finish({ action: "cancel", index: -1, value: null, label: "" });
    });

    if (allowDeleteKey) {
      list.key(["d", "delete", "backspace"], () => {
        const idx = list.selected;
        const chosen = normalized[idx];
        finish({
          action: "delete",
          index: idx,
          value: chosen ? chosen.value : null,
          label: chosen ? chosen.label : "",
        });
      });
    }
  });
}

/**
 * Native TUI text input modal (for custom values / API keys without leaving TUI).
 */
export function showTextModal({ title = "Input", placeholder = "", censor = false }) {
  if (!screen) return Promise.resolve(null);

  return new Promise((resolve) => {
    modalDepth++;
    pauseInputForModal();
    const termW = screen.width || 100;
    const boxW = Math.min(64, termW - 6);

    const modal = blessed.box({
      parent: screen,
      top: "center",
      left: "center",
      width: boxW,
      height: 7,
      tags: true,
      border: { type: "line" },
      style: { border: { fg: C.borderFocus }, bg: "#12121d" },
      label: ` {bold}{cyan-fg}${escapeTags(title)}{/cyan-fg}{/bold} `,
    });

    const tb = blessed.textbox({
      parent: modal,
      top: 1,
      left: 1,
      right: 1,
      height: 3,
      censor,
      border: { type: "line" },
      style: { border: { fg: "#334155" }, bg: "#0d0d14", fg: "#ffffff" },
      keys: true,
      inputOnFocus: false,
    });

    blessed.box({
      parent: modal,
      bottom: 0,
      left: 1,
      right: 1,
      height: 1,
      tags: true,
      style: { bg: "#12121d" },
      content: ` {gray-fg}${escapeTags(placeholder || "Enter value and press Enter (Esc to cancel)")}{/gray-fg}`,
    });

    activeModal = modal;
    screen.saveFocus();
    tb.focus();
    screen.render();

    tb.readInput((err, val) => {
      modal.destroy();
      activeModal = null;
      modalDepth = Math.max(0, modalDepth - 1);
      if (screen) {
        screen.restoreFocus();
        _refreshFocusBorders();
        screen.render();
        setImmediate(rearmInputIfNeeded);
      }
      if (err || val === null || val === undefined) {
        resolve(null);
      } else {
        resolve(String(val).trim());
      }
    });
  });
}

// ─── Confirm Prompt (native blessed list — no buffer switching!) ──────────────
export async function showConfirmPrompt(message, choices = ["Yes", "No"]) {
  if (!screen) return choices[0];

  const cleanTitle = String(message || "Confirm").replace(/\s+/g, " ").trim().slice(0, 72);
  const res = await showInteractiveList({
    title: cleanTitle,
    items: choices,
    hint: choices.length === 1 ? "Enter Dismiss" : "↑/↓ Highlight  •  Enter Confirm  •  Esc Cancel",
  });

  if (res.action === "cancel") {
    return choices[choices.length - 1] || "No";
  }
  return res.value;
}

// ─── Input Loop ─────────────────────────────────────────────────────────────
export function startInputLoop(onSubmit) {
  onSubmitCallback = onSubmit;

  function scheduleArm(delay = 0) {
    if (armTimer) clearTimeout(armTimer);
    armTimer = setTimeout(() => {
      armTimer = null;
      arm();
    }, delay);
  }

  function arm() {
    if (!screen || !inputBox || activeModal || modalDepth > 0 || inputBox._reading) return;
    // If user intentionally Tabbed to another panel to scroll it, don't yank focus back
    if (screen.focused && screen.focused !== inputBox && panelsList.includes(screen.focused)) {
      return;
    }

    // Guarantee zero stale readInput listeners from any interrupted cycle
    inputBox.removeAllListeners("keypress");
    inputBox.removeAllListeners("blur");

    inputBox.focus();
    _refreshFocusBorders();
    screen.render();

    inputBox.readInput((err, val) => {
      if (!screen || !inputBox) return;
      // If cancelled because a modal is opening or user Tabbed to another panel, do NOT re-arm here
      if (activeModal || modalDepth > 0) {
        return;
      }
      if (screen.focused && screen.focused !== inputBox) {
        return;
      }
      if (err || !val) {
        inputBox.clearValue();
        scheduleArm(10);
        return;
      }
      const text = val.trim();
      inputBox.clearValue();
      screen.render();
      if (text && onSubmitCallback) {
        modalDepth++;
        Promise.resolve(onSubmitCallback(text)).finally(() => {
          modalDepth = Math.max(0, modalDepth - 1);
          scheduleArm(10);
        });
      } else {
        scheduleArm(10);
      }
    });
  }

  // Re-arm input when user Tabs or clicks back into inputBox, or after a modal closes
  inputBox.on("focus", () => {
    if (!inputBox._reading && !activeModal && modalDepth === 0) {
      scheduleArm(10);
    }
  });
  inputBox.on("rearm", () => {
    if (!inputBox._reading && !activeModal && modalDepth === 0) {
      scheduleArm(10);
    }
  });

  scheduleArm(100);
}

// ─── Chat rendering (with Markdown beautification!) ──────────────────────────
function renderChat() {
  if (!chatBox || !screen) return;

  if (chatHistory.length === 0) {
    chatBox.setContent(buildWelcomeBanner());
  } else {
    const innerWidth = getChatInnerWidth();
    const rule = "─".repeat(Math.max(20, Math.min(44, innerWidth - 4)));
    let content = "\n";

    for (const msg of chatHistory) {
      if (msg.role === "system_raw") {
        content += msg.text;
      } else if (msg.role === "system") {
        content += `  {gray-fg}${escapeTags(msg.text)}{/gray-fg}\n\n`;
      } else if (msg.role === "user") {
        content += `  {bold}{blue-fg}You ›{/blue-fg}{/bold}\n  ${escapeTags(msg.text)}\n\n  {gray-fg}${rule}{/gray-fg}\n\n`;
      } else {
        const renderedMd = renderMarkdownForBlessed(msg.text, innerWidth);
        content += `  {bold}{green-fg}Jaimeet AI ›{/green-fg}{/bold}\n${renderedMd}\n\n  {gray-fg}${rule}{/gray-fg}\n\n`;
      }
    }
    chatBox.setContent(content);
  }
  chatBox.setScrollPerc(100);
  screen.render();
}

export function clearChatDisplay() {
  chatHistory.length = 0;
  renderChat();
}

export function appendChatMessage(role, text, isStreaming = false) {
  if (
    isStreaming &&
    chatHistory.length > 0 &&
    chatHistory[chatHistory.length - 1].role === role
  ) {
    chatHistory[chatHistory.length - 1].text += text;
  } else {
    chatHistory.push({ role, text });
  }
  renderChat();
}

// ─── Timeline & Live Agent Logs ───────────────────────────────────────────────
export function setTimelineStep(id, state) {
  const step = timelineSteps.find((s) => s.id === id);
  if (step) {
    step.state = state;
    renderTimeline();
  }
}

export function resetTimeline() {
  timelineSteps.forEach((s) => (s.state = "pending"));
  renderTimeline();
}

export function appendLog(category, message, status = "info") {
  const iconMap = {
    success: "{green-fg}✓{/green-fg}",
    warn:    "{yellow-fg}⚠{/yellow-fg}",
    error:   "{red-fg}✗{/red-fg}",
    running: "{yellow-fg}⟳{/yellow-fg}",
    info:    "{cyan-fg}›{/cyan-fg}",
  };
  const icon = iconMap[status] || "{gray-fg}›{/gray-fg}";
  const time = new Date().toTimeString().slice(0, 8);
  customLogs.push(` ${icon} {gray-fg}${time} [${escapeTags(category)}]{/gray-fg} ${escapeTags(message)}`);
  if (customLogs.length > 80) customLogs.shift();
  renderTimeline();
}

function renderTimeline() {
  if (!logsBox || !screen) return;

  const icons  = { success: "{green-fg}✓{/green-fg}", running: "{yellow-fg}⟳{/yellow-fg}", error: "{red-fg}✗{/red-fg}", pending: "{gray-fg}○{/gray-fg}" };
  const colMap = { success: "white-fg",                running: "yellow-fg",                error: "red-fg",             pending: "gray-fg" };

  const lines = timelineSteps.map((s) => {
    const ic  = icons[s.state]  || icons.pending;
    const col = colMap[s.state] || "gray-fg";
    return ` ${ic} {${col}}${s.text}{/${col}}`;
  });

  let content = "\n" + lines.join("\n");
  content += `\n\n {gray-fg}${"─".repeat(24)}{/gray-fg}\n`;
  if (customLogs.length > 0) {
    content += customLogs.slice(-24).join("\n");
  } else {
    content += " {gray-fg}Waiting for agent activity...{/gray-fg}";
  }

  logsBox.setContent(content);
  logsBox.setScrollPerc(100);
  screen.render();
}

// ─── Context Panel ────────────────────────────────────────────────────────────
export function updateContextPanel(context = {}, _memory = {}, _rules = {}, indicator = {}, stats = {}, sessionHistory = []) {
  if (!contextBox || !screen) return;

  let c = "\n";

  if (sessionHistory && sessionHistory.length > 0) {
    c += " {bold}{yellow-fg}Recent Turns{/yellow-fg}{/bold}\n";
    c += " {gray-fg}──────────────────────{/gray-fg}\n";
    const recent = sessionHistory.slice(-6).reverse();
    for (const msg of recent) {
      const roleLabel = msg.role === "user" ? "{blue-fg}You{/blue-fg}" : "{green-fg}AI {/green-fg}";
      const preview = escapeTags((msg.content || msg.text || "").replace(/\s+/g, " ").slice(0, 20));
      c += ` ${roleLabel} {gray-fg}${preview}…{/gray-fg}\n`;
    }
    c += "\n";
  }

  c += " {bold}{blue-fg}Context Sources{/blue-fg}{/bold}\n";
  c += `  ${indicator.slidingWindow ? "{green-fg}✓{/green-fg}" : "{gray-fg}○{/gray-fg}"} History Window\n`;
  c += `  ${indicator.memoryJson    ? "{green-fg}✓{/green-fg}" : "{gray-fg}○{/gray-fg}"} Long-Term Memory\n`;
  c += `  ${indicator.contextJson   ? "{green-fg}✓{/green-fg}" : "{gray-fg}○{/gray-fg}"} Stack Context\n`;
  c += `  ${indicator.rulesJson     ? "{green-fg}✓{/green-fg}" : "{gray-fg}○{/gray-fg}"} Permission Rules\n`;
  c += `  {cyan-fg}•{/cyan-fg} Pre-loaded: ${indicator.relevantFilesCount || 0}\n\n`;

  c += " {gray-fg}──────────────────────{/gray-fg}\n\n";

  c += " {bold}{blue-fg}Project{/blue-fg}{/bold}\n";
  c += `  {gray-fg}Framework{/gray-fg}  {white-fg}${escapeTags(context.framework || "—")}{/white-fg}\n`;
  c += `  {gray-fg}Backend  {/gray-fg}  {white-fg}${escapeTags(context.backend   || "—")}{/white-fg}\n`;
  c += `  {gray-fg}Database {/gray-fg}  {white-fg}${escapeTags(context.database  || "—")}{/white-fg}\n\n`;

  c += " {gray-fg}──────────────────────{/gray-fg}\n\n";

  c += " {bold}{blue-fg}Session{/blue-fg}{/bold}\n";
  c += `  {gray-fg}Messages {/gray-fg}  {white-fg}${stats.messagesCount || 0}{/white-fg}\n`;
  c += `  {gray-fg}Files    {/gray-fg}  {white-fg}${stats.filesCount    || 0}{/white-fg}\n`;
  c += `  {gray-fg}Memory   {/gray-fg}  {white-fg}${stats.memoryLoaded ? "Loaded" : "Empty"}{/white-fg}\n`;

  contextBox.setContent(c);
  screen.render();
}

// ─── Status Bar ───────────────────────────────────────────────────────────────
export function updateStatusBar(status, modelName = "") {
  currentMeta.statusText = status;
  if (modelName) currentMeta.modelName = modelName;
  if (!statusBox || !screen) return;

  const indicator =
    status === "Ready"
      ? "{green-fg}● Ready{/green-fg}"
      : `{yellow-fg}⟳ ${escapeTags(status)}{/yellow-fg}`;

  statusBox.setContent(
    `  ${indicator}  {gray-fg}│{/gray-fg}  ${formatModeBadge(currentMeta.permissionMode)} {gray-fg}(^Y){/gray-fg}  {gray-fg}│{/gray-fg}  ${formatThinkingBadge(currentMeta.thinkingLevel)} {gray-fg}(^E){/gray-fg}  {gray-fg}│{/gray-fg}  ${escapeTags(currentMeta.modelName)} {gray-fg}(^K){/gray-fg}  {gray-fg}│{/gray-fg}  {yellow-fg}^B{/yellow-fg} Logs  {yellow-fg}^G{/yellow-fg} Help  {yellow-fg}^C{/yellow-fg} Exit`
  );
  screen.render();
}

// ─── Diff Preview ─────────────────────────────────────────────────────────────
export function renderDiffInChat(filePath, diffText) {
  if (!chatBox) return;

  const lines = diffText
    .split("\n")
    .slice(0, 80)
    .map((line) => {
      const safe = escapeTags(line);
      if (line.startsWith("+"))  return `{green-fg}${safe}{/green-fg}`;
      if (line.startsWith("-"))  return `{red-fg}${safe}{/red-fg}`;
      if (line.startsWith("@@")) return `{cyan-fg}${safe}{/cyan-fg}`;
      return `{gray-fg}${safe}{/gray-fg}`;
    })
    .join("\n");

  const block =
    `\n  {bold}{yellow-fg}📄 Diff: ${escapeTags(filePath)}{/yellow-fg}{/bold}\n` +
    `  {gray-fg}${"─".repeat(42)}{/gray-fg}\n` +
    `${lines}\n` +
    `  {gray-fg}${"─".repeat(42)}{/gray-fg}\n\n`;

  chatHistory.push({ role: "system_raw", text: block });
  renderChat();
}

// ─── Teardown ─────────────────────────────────────────────────────────────────
export function exitTui() {
  activeModal = null;
  modalDepth = 0;
  if (armTimer) {
    clearTimeout(armTimer);
    armTimer = null;
  }
  if (screen) {
    try { screen.destroy(); } catch {}
    screen = null;
  }
  headerBox = null;
  logsBox = null;
  chatBox = null;
  contextBox = null;
  inputBox = null;
  statusBox = null;
  panelsList.length = 0;
}

export function getTuiScreen() {
  return screen;
}
