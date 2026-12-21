// src/features/ai/lib/tools/noteFidelity.ts
//
// Pure helpers that measure how much a whole-note rewrite changed a note.
// fingerprintDoc counts the parts of a TipTap document that matter for
// fidelity; compareFingerprints turns two fingerprints into a one-line report
// plus warnings. No editor or database imports, so tests stay light.

type Json = Record<string, unknown>;

export interface NoteFingerprint {
  words:       number;
  paragraphs:  number; // paragraphs that contain text
  headings:    number;
  listItems:   number; // listItem and taskItem
  tables:      number;
  images:      number;
  links:       number; // distinct link hrefs
  codeBlocks:  number;
  blockquotes: number;
  subPages:    number;
  mathNodes:   number; // inlineMath and blockMath
}

/** Words may change by max(WORD_MIN_TOLERANCE, WORD_TOLERANCE_PERCENT of the old count) before a warning. */
export const WORD_TOLERANCE_PERCENT = 0.02;
export const WORD_MIN_TOLERANCE = 3;

const TEXTBLOCKS = new Set(["paragraph", "heading", "codeBlock"]);

function textOf(node: Json): string {
  if (node.type === "text") return typeof node.text === "string" ? node.text : "";
  const kids = Array.isArray(node.content) ? (node.content as Json[]) : [];
  return kids.map(textOf).join("");
}

export function fingerprintDoc(doc: unknown): NoteFingerprint {
  const fp: NoteFingerprint = {
    words: 0, paragraphs: 0, headings: 0, listItems: 0, tables: 0, images: 0,
    links: 0, codeBlocks: 0, blockquotes: 0, subPages: 0, mathNodes: 0,
  };
  const hrefs = new Set<string>();

  const walk = (node: Json) => {
    if (!node || typeof node !== "object") return;
    const type = node.type as string | undefined;

    if (Array.isArray(node.marks)) {
      for (const m of node.marks as Json[]) {
        const href = (m.attrs as Json | undefined)?.href;
        if (m.type === "link" && typeof href === "string" && href) hrefs.add(href);
      }
    }

    if (type && TEXTBLOCKS.has(type)) {
      // Join text nodes inside a block without spaces: split marks must not add words.
      const text = textOf(node).replace(/\s+/g, " ").trim();
      if (text) {
        fp.words += text.split(" ").length;
        if (type === "paragraph") fp.paragraphs++;
      }
    }

    switch (type) {
      case "heading":     fp.headings++; break;
      case "listItem":
      case "taskItem":    fp.listItems++; break;
      case "table":       fp.tables++; break;
      case "image":       fp.images++; break;
      case "codeBlock":   fp.codeBlocks++; break;
      case "blockquote":  fp.blockquotes++; break;
      case "subPage":     fp.subPages++; break;
      case "inlineMath":
      case "blockMath":   fp.mathNodes++; break;
    }

    if (Array.isArray(node.content)) for (const k of node.content as Json[]) walk(k);
  };

  walk((doc ?? {}) as Json);
  fp.links = hrefs.size;
  return fp;
}

export interface FidelityReport {
  summary:  string;
  warnings: string[];
}

const LABELS: [keyof NoteFingerprint, string][] = [
  ["paragraphs", "paragraphs"], ["words", "words"], ["headings", "headings"],
  ["listItems", "list items"], ["tables", "tables"], ["images", "images"],
  ["links", "links"], ["codeBlocks", "code blocks"], ["blockquotes", "blockquotes"],
  ["subPages", "sub-pages"], ["mathNodes", "math nodes"],
];

// Losing any of these is a warning. Words are checked separately against a threshold.
const LOSS_KEYS: [keyof NoteFingerprint, string][] = [
  ["tables", "tables"], ["images", "images"], ["links", "links"],
  ["subPages", "sub-pages"], ["mathNodes", "math nodes"],
];

export function compareFingerprints(before: NoteFingerprint, after: NoteFingerprint): FidelityReport {
  const parts: string[] = [];
  for (const [key, label] of LABELS) {
    // Always show paragraphs, words and headings; show the rest only when the note has any.
    const always = key === "paragraphs" || key === "words" || key === "headings";
    if (always || before[key] > 0 || after[key] > 0) {
      parts.push(`${label} ${before[key]} to ${after[key]}`);
    }
  }

  const warnings: string[] = [];
  for (const [key, label] of LOSS_KEYS) {
    if (after[key] < before[key]) {
      warnings.push(`${label} dropped from ${before[key]} to ${after[key]}.`);
    }
  }
  const tolerance = Math.max(WORD_MIN_TOLERANCE, Math.ceil(before.words * WORD_TOLERANCE_PERCENT));
  const delta = after.words - before.words;
  if (Math.abs(delta) > tolerance) {
    warnings.push(`word count changed by ${delta > 0 ? "+" : ""}${delta} (from ${before.words} to ${after.words}).`);
  }

  return { summary: parts.join(", "), warnings };
}
