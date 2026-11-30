/**
 * markdownRenderer.js
 * Converts standard Markdown into neo-blessed tagged text safely.
 * Always escapes `{` and `}` BEFORE applying blessed style tags.
 */

export function escapeTags(str) {
  return String(str ?? "").replace(/[{}]/g, (ch) =>
    ch === "{" ? "{open}" : "{close}"
  );
}

/**
 * Render inline markdown (**bold**, `code`, *italic*, [label](url))
 * Input should already have blessed tags escaped if coming from untrusted text,
 * or pass raw text and this function escapes it first.
 */
function formatInline(rawLine) {
  // Split around inline code spans so we don't parse bold/italic inside `code`
  const parts = rawLine.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        const inner = escapeTags(part.slice(1, -1));
        return `{cyan-fg}${inner}{/cyan-fg}`;
      }

      let s = escapeTags(part);
      // Markdown links: [text](url) -> text (url)
      s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "{underline}{cyan-fg}$1{/cyan-fg}{/underline} {gray-fg}($2){/gray-fg}");
      // Bold: **text** or __text__
      s = s.replace(/\*\*([^*]+)\*\*/g, "{bold}{white-fg}$1{/white-fg}{/bold}");
      s = s.replace(/__([^_]+)__/g, "{bold}{white-fg}$1{/white-fg}{/bold}");
      // Italic: *text* (only when not preceded/followed by *)
      s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1{yellow-fg}$2{/yellow-fg}");
      return s;
    })
    .join("");
}

/**
 * Convert a Markdown string into clean, readable neo-blessed formatted lines.
 *
 * @param {string} markdown
 * @param {number} [maxWidth=72]
 * @returns {string}
 */
export function renderMarkdownForBlessed(markdown, maxWidth = 72) {
  const lines = String(markdown ?? "").split(/\r?\n/);
  const out = [];
  let inCodeBlock = false;
  let codeLang = "";
  const ruleWidth = Math.max(20, Math.min(44, maxWidth - 6));

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    // Fenced code blocks ```lang
    if (trimmed.startsWith("```")) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = trimmed.slice(3).trim() || "code";
        out.push(`  {gray-fg}┌─ ${escapeTags(codeLang)} ${"─".repeat(Math.max(4, ruleWidth - codeLang.length - 4))}{/gray-fg}`);
      } else {
        inCodeBlock = false;
        codeLang = "";
        out.push(`  {gray-fg}└${"─".repeat(ruleWidth)}{/gray-fg}`);
      }
      continue;
    }

    if (inCodeBlock) {
      out.push(`  {gray-fg}│{/gray-fg} {cyan-fg}${escapeTags(rawLine)}{/cyan-fg}`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push(`  {gray-fg}${"─".repeat(ruleWidth)}{/gray-fg}`);
      continue;
    }

    // Headings
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = formatInline(headingMatch[2].trim());
      if (level === 1) {
        out.push("");
        out.push(`  {bold}{cyan-fg}${text}{/cyan-fg}{/bold}`);
        out.push(`  {cyan-fg}${"═".repeat(Math.min(ruleWidth, headingMatch[2].trim().length + 2))}{/cyan-fg}`);
      } else if (level === 2) {
        out.push("");
        out.push(`  {bold}{yellow-fg}▸ ${text}{/yellow-fg}{/bold}`);
      } else {
        out.push(`  {bold}{green-fg}${text}{/green-fg}{/bold}`);
      }
      continue;
    }

    // Blockquotes
    if (trimmed.startsWith("> ")) {
      out.push(`  {gray-fg}│{/gray-fg} ${formatInline(trimmed.slice(2))}`);
      continue;
    }

    // Unordered list items
    const bulletMatch = rawLine.match(/^(\s*)[-*+]\s+(.+)$/);
    if (bulletMatch) {
      const indent = "  " + " ".repeat(Math.min(6, bulletMatch[1].length));
      out.push(`${indent}{green-fg}•{/green-fg} ${formatInline(bulletMatch[2])}`);
      continue;
    }

    // Ordered list items
    const numMatch = rawLine.match(/^(\s*)(\d+)\.\s+(.+)$/);
    if (numMatch) {
      const indent = "  " + " ".repeat(Math.min(6, numMatch[1].length));
      out.push(`${indent}{yellow-fg}${numMatch[2]}.{/yellow-fg} ${formatInline(numMatch[3])}`);
      continue;
    }

    // Normal line
    if (!trimmed) {
      out.push("");
    } else {
      out.push(`  ${formatInline(rawLine)}`);
    }
  }

  return out.join("\n");
}
