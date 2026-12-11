import type { Lang } from "./i18n";

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "direction"; text: string };

export interface HeadingBlock {
  type: "heading";
  level: 1 | 2 | 3;
  text: string;
  spoken: false;
  spokenWordCount: 0;
  sourceLineIndex: number;
}

export interface SpokenBlock {
  type: "paragraph" | "bullet";
  tokens: InlineToken[];
  spoken: true;
  spokenWordCount: number;
  sourceLineIndex: number;
}

export type ScriptBlock = HeadingBlock | SpokenBlock;

export interface ScriptSection {
  title: string;
  blockIndex: number;
  level: number;
}

export interface ParsedScript {
  blocks: ScriptBlock[];
  sections: ScriptSection[];
  spokenWordCount: number;
}

const WORD_REGEX = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const RU_PREP_REGEX =
  /(^|[\s([{"«—–-])(в|на|с|к|у|о|и|а|но|из|от|до|за|по|не|ни) +(?=\S)/giu;

/**
 * Decode an uploaded text/caption file: try strict UTF-8 first, fall back to windows-1251.
 */
export function decodeTextFile(buffer: ArrayBuffer): string {
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    decoded = new TextDecoder("windows-1251").decode(buffer);
  }
  return decoded.replace(/^\uFEFF/, "");
}

export function isCaptionFilename(filename: string): boolean {
  return /\.(srt|vtt)$/i.test(filename.trim());
}

/**
 * Strip subtitle timing/metadata ONLY for .srt and .vtt files.
 * Never run this on .md or .txt files so numeric lines in scripts are preserved.
 */
export function parseCaptions(raw: string): string {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const out: string[] = [];

  let i = 0;

  // Skip WEBVTT header and any immediately attached header metadata until first blank line
  if (lines.length > 0 && /^WEBVTT\b/i.test(lines[0].trim())) {
    i = 1;
    while (i < lines.length && lines[i].trim() !== "") {
      i += 1;
    }
  }

  const timestampLine =
    /^(?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}\s*-->\s*(?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}(?:\s.*)?$/;

  let skippingBlock = false;

  for (; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();

    if (trimmed === "") {
      skippingBlock = false;
      if (out.length > 0 && out[out.length - 1] !== "") {
        out.push("");
      }
      continue;
    }

    // Skip WEBVTT NOTE / STYLE / REGION blocks until the next blank line
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/i.test(trimmed)) {
      skippingBlock = true;
      continue;
    }

    if (skippingBlock) {
      continue;
    }

    // Skip cue timestamps
    if (timestampLine.test(trimmed)) {
      continue;
    }

    // Skip numeric cue sequence numbers when followed by a timestamp line (or standalone in SRT)
    if (/^\d+$/.test(trimmed)) {
      const next = (lines[i + 1] ?? "").trim();
      if (timestampLine.test(next)) {
        continue;
      }
    }

    // Remove inline VTT cue tags like <c>, </c>, <v Speaker>, <00:01:02.000>, <i>, <b>
    const cleaned = trimmed.replace(/<\/?[^>]+>/g, "").trim();
    if (cleaned) {
      out.push(cleaned);
    }
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Insert non-breaking spaces after short Russian prepositions and conjunctions
 * so lines never end on dangling single/two-letter words.
 */
export function glueRussianPrepositions(text: string): string {
  let result = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = result.replace(RU_PREP_REGEX, "$1$2\u00A0");
    if (next === result) break;
    result = next;
  }
  return result;
}

function countWordsInString(text: string): number {
  const matches = text.match(WORD_REGEX);
  return matches ? matches.length : 0;
}

/**
 * Tokenize a spoken line safely into plain text, **bold**, *italic*, and [stage directions].
 * Never produces raw HTML.
 */
export function tokenizeInline(line: string): {
  tokens: InlineToken[];
  spokenWordCount: number;
} {
  const pattern = /(\*\*[^*\n]+\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|\[[^\]\n]+\])/g;
  const tokens: InlineToken[] = [];
  let spokenWordCount = 0;
  let cursor = 0;

  for (const match of line.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      const rawPlain = line.slice(cursor, index);
      spokenWordCount += countWordsInString(rawPlain);
      tokens.push({ type: "text", text: glueRussianPrepositions(rawPlain) });
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      const inner = token.slice(2, -2);
      spokenWordCount += countWordsInString(inner);
      tokens.push({ type: "bold", text: glueRussianPrepositions(inner) });
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      const inner = token.slice(1, -1);
      spokenWordCount += countWordsInString(inner);
      tokens.push({ type: "italic", text: glueRussianPrepositions(inner) });
    } else if (token.startsWith("[") && token.endsWith("]")) {
      // Stage directions are excluded from spoken word count & WPM/ETA math
      tokens.push({ type: "direction", text: token });
    } else {
      spokenWordCount += countWordsInString(token);
      tokens.push({ type: "text", text: glueRussianPrepositions(token) });
    }

    cursor = index + token.length;
  }

  if (cursor < line.length) {
    const rawTail = line.slice(cursor);
    spokenWordCount += countWordsInString(rawTail);
    tokens.push({ type: "text", text: glueRussianPrepositions(rawTail) });
  }

  return { tokens, spokenWordCount };
}

/**
 * Parse a Markdown script into structured blocks, explicit heading sections, and spoken word count.
 */
export function parseScript(rawText: string, startLabel: string): ParsedScript {
  const normalized = rawText.replace(/\r\n?/g, "\n");
  const rawLines = normalized.split("\n");

  const blocks: ScriptBlock[] = [];
  const sections: ScriptSection[] = [];
  let spokenWordCount = 0;

  for (let rawLineIndex = 0; rawLineIndex < rawLines.length; rawLineIndex += 1) {
    const trimmed = rawLines[rawLineIndex].trim();
    if (!trimmed) continue;

    // Explicit Markdown headings (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      const headingText = glueRussianPrepositions(headingMatch[2].trim());
      const blockIndex = blocks.length;
      blocks.push({
        type: "heading",
        level,
        text: headingText,
        spoken: false,
        spokenWordCount: 0,
        sourceLineIndex: rawLineIndex,
      });
      sections.push({
        title: headingText,
        blockIndex,
        level,
      });
      continue;
    }

    // Bullet list items (- item, * item, • item)
    const bulletMatch = /^(?:[-*•])\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      const { tokens, spokenWordCount: words } = tokenizeInline(bulletMatch[1].trim());
      spokenWordCount += words;
      blocks.push({
        type: "bullet",
        tokens,
        spoken: true,
        spokenWordCount: words,
        sourceLineIndex: rawLineIndex,
      });
      continue;
    }

    // Regular spoken paragraph line
    const { tokens, spokenWordCount: words } = tokenizeInline(trimmed);
    spokenWordCount += words;
    blocks.push({
      type: "paragraph",
      tokens,
      spoken: true,
      spokenWordCount: words,
      sourceLineIndex: rawLineIndex,
    });
  }

  // Ensure section navigation always starts cleanly at the top
  if (sections.length === 0 || sections[0].blockIndex > 0) {
    sections.unshift({
      title: startLabel,
      blockIndex: 0,
      level: 0,
    });
  }

  return {
    blocks,
    sections,
    spokenWordCount,
  };
}

export function calculateEtaSeconds(spokenWordCount: number, wpm: number): number {
  if (spokenWordCount <= 0) return 0;
  return Math.ceil((spokenWordCount / Math.max(1, wpm)) * 60);
}

export function formatEta(totalSeconds: number, lang: Lang): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return lang === "ru" ? `${mm}м ${ss}с` : `${mm}m ${ss}s`;
}

/**
 * Create a clean filename slug for exporting .md scripts (handles Latin & Cyrillic safely).
 */
export function slugifyFilename(title: string): string {
  const cleaned = title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

  return cleaned || "teleprompter-script";
}
