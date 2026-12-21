// src/lib/exporters/markdown.ts

// ─── Types ────────────────────────────────────────────────────────────────────

interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: PmMark[];
}

interface PmMark {
  type: string;
  attrs?: Record<string, unknown>;
}

// ─── Inline marks ─────────────────────────────────────────────────────────────
//
// Marks are applied to RUNS of adjacent text nodes, not to each node alone.
// Wrapping every node separately turns two neighbouring italic nodes into
// `_a__b_`, and a markdown parser cannot read `__` there as "close, then
// open": it keeps the underscores as literal text. (This happened with an
// italic link followed by an italic full stop.) Grouping on the outermost
// shared mark gives `_a b_` instead.

/** Marks this exporter writes, outermost first. Other marks (textStyle, ...) are ignored. */
const MARK_ORDER = ["strike", "italic", "bold", "link", "code"] as const;

type InlineItem =
  | { kind: "raw"; value: string }
  | { kind: "text"; text: string; keys: string[] };

/** Mark keys for a text node, outermost first. Links are keyed by href. */
function markKeys(marks: PmMark[] = []): string[] {
  const keys = new Map<number, string>();
  for (const mark of marks) {
    const order = MARK_ORDER.indexOf(mark.type as (typeof MARK_ORDER)[number]);
    if (order === -1) continue;
    keys.set(order, mark.type === "link" ? `link:${String(mark.attrs?.href ?? "")}` : mark.type);
  }
  return [...keys.entries()].sort((a, b) => a[0] - b[0]).map(([, key]) => key);
}

/** Wrap an already-rendered run in one mark. */
function wrapMark(key: string, inner: string): string {
  if (key.startsWith("link:")) return `[${inner}](${key.slice(5)})`;
  if (key === "code") return `\`${inner}\``;
  const delim = key === "bold" ? "**" : key === "strike" ? "~~" : "_";
  // `**bold **text` is not bold in markdown: the delimiter must touch the
  // words. Move edge whitespace outside, and skip whitespace-only runs.
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  if (!m || !m[2]) return inner;
  return `${m[1]}${delim}${m[2]}${delim}${m[3]}`;
}

function renderItems(items: InlineItem[]): string {
  let out = "";
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (item.kind === "raw") { out += item.value; i++; continue; }
    if (item.keys.length === 0) { out += item.text; i++; continue; }

    // Gather the run of adjacent text nodes that share the outermost mark.
    const key = item.keys[0];
    const group: InlineItem[] = [];
    while (i < items.length) {
      const next = items[i];
      if (next.kind !== "text" || next.keys[0] !== key) break;
      group.push({ kind: "text", text: next.text, keys: next.keys.slice(1) });
      i++;
    }
    out += wrapMark(key, renderItems(group));
  }
  return out;
}

// ─── Inline content ───────────────────────────────────────────────────────────

function inlineContent(nodes: PmNode[] = []): string {
  const items: InlineItem[] = nodes.map((node): InlineItem => {
    if (node.type === "text")      return { kind: "text", text: node.text ?? "", keys: markKeys(node.marks) };
    if (node.type === "hardBreak") return { kind: "raw", value: "  \n" };
    if (node.type === "noteLink")  return { kind: "raw", value: `[[${node.attrs?.label ?? node.attrs?.id ?? ""}]]` };
    if (node.type === "image")     return { kind: "raw", value: `![${node.attrs?.alt ?? ""}](${node.attrs?.src ?? ""})` };
    return { kind: "raw", value: inlineContent(node.content) };
  });
  return renderItems(items);
}

// ─── Block nodes ──────────────────────────────────────────────────────────────

function convertNode(node: PmNode, indent = 0, listIndex = 0, separate = false): string {
  const pad = "  ".repeat(indent);

  switch (node.type) {

    case "paragraph": {
      const text = inlineContent(node.content);
      return text ? `${pad}${text}\n` : "\n";
    }

    case "heading": {
      const level = (node.attrs?.level as number) ?? 1;
      const hashes = "#".repeat(level);
      return `${hashes} ${inlineContent(node.content)}\n`;
    }

    case "bulletList": {
      return (node.content ?? []).map((item) =>
        convertNode(item, indent, 0)
      ).join("");
    }

    case "orderedList": {
      return (node.content ?? []).map((item, i) =>
        convertNode(item, indent, i + 1)
      ).join("");
    }

    case "listItem": {
      const bullet = listIndex > 0 ? `${listIndex}.` : "-";
      const children = node.content ?? [];
      const lines: string[] = [];
      children.forEach((child, i) => {
        if (i === 0) {
          const text = inlineContent(child.content);
          lines.push(`${pad}${bullet} ${text}`);
        } else {
          lines.push(convertNode(child, indent + 1));
        }
      });
      return lines.join("\n") + "\n";
    }

    case "taskList": {
      return (node.content ?? []).map((item) =>
        convertNode(item, indent)
      ).join("");
    }

    case "taskItem": {
      const checked = node.attrs?.checked ? "x" : " ";
      const children = node.content ?? [];
      const lines: string[] = [];
      children.forEach((child, i) => {
        if (i === 0) {
          const text = inlineContent(child.content);
          lines.push(`${pad}- [${checked}] ${text}`);
        } else {
          lines.push(convertNode(child, indent + 1));
        }
      });
      return lines.join("\n") + "\n";
    }

    case "blockquote": {
      const inner = convertNodes(node.content ?? [], 0, separate);
      return inner.split("\n").map((l) => l ? `> ${l}` : ">").join("\n") + "\n";
    }

    case "codeBlock": {
      const lang = (node.attrs?.language as string) ?? "";
      const code = (node.content ?? []).map((n) => n.text ?? "").join("");
      return `\`\`\`${lang}\n${code}\n\`\`\`\n`;
    }

    case "horizontalRule": {
      return `---\n`;
    }

    case "image": {
      const src = (node.attrs?.src as string) ?? "";
      const alt = (node.attrs?.alt as string) ?? "";
      return `![${alt}](${src})\n`;
    }

    case "callout": {
      const type = (node.attrs?.type as string) ?? "info";
      const prefix = { info: "ℹ️", warning: "⚠️", tip: "💡", danger: "🚨" }[type] ?? "ℹ️";
      const inner = convertNodes(node.content ?? [], 0, separate);
      const lines = inner.trim().split("\n").map((l) => `> ${l}`).join("\n");
      return `> ${prefix}\n${lines}\n`;
    }

     case "toggle": {
      // New schema: toggle > inline* + toggleBody?
      // Inline nodes are the title, toggleBody holds the collapsible content.
      const inlineNodes = (node.content ?? []).filter((n) => n.type !== "toggleBody");
      const body        = node.content?.find((n) => n.type === "toggleBody");
      const title       = inlineContent(inlineNodes);
      const inner       = body ? convertNodes(body.content ?? [], 0, separate) : "";
      const bodyLines   = inner.trim().split("\n").map((l) => `  ${l}`).join("\n");
      return `<details>\n<summary>${title}</summary>\n\n${bodyLines}\n\n</details>\n`;
    }

    case "table": {
      return convertTable(node);
    }

    // ── Idemora-specific nodes — encoded as HTML comments for round-trip ───────

    case "dataview": {
      const query = (node.attrs?.query as string) ?? "";
      return `<!-- dataview: ${JSON.stringify({ query })} -->\n`;
    }

    case "blockRef": {
      const { sourceNoteId, blockId, snapshot } = node.attrs ?? {};
      return `<!-- blockref: ${JSON.stringify({ sourceNoteId, blockId, snapshot })} -->\n`;
    }

    case "subPage": {
      // Atom node — no content. Encode as HTML comment for round-trip identity.
      // The node is preserved at JSON level; this representation is only for
      // model reads (getNote) so the model knows a subpage exists here.
      const { noteId, title } = node.attrs ?? {};
      return `<!-- subpage: ${JSON.stringify({ noteId, title })} -->\n`;
    }

    default:
      return convertNodes(node.content ?? [], indent, separate);
  }
}

/**
 * `separate` puts a blank line between blocks. Without it, two paragraphs come
 * out as `a\nb\n`, which a markdown parser reads back as ONE paragraph. Empty
 * paragraphs are dropped when separating, since markdown cannot represent them
 * and their only effect was extra blank lines.
 */
function convertNodes(nodes: PmNode[], indent = 0, separate = false): string {
  const parts = nodes.map((n) => convertNode(n, indent, 0, separate));
  if (!separate) return parts.join("");
  return parts
    .filter((p) => p.trim() !== "")
    .map((p) => (p.endsWith("\n") ? p : p + "\n"))
    .join("\n");
}

// ─── Table ────────────────────────────────────────────────────────────────────

function convertTable(tableNode: PmNode): string {
  const rows = tableNode.content ?? [];
  const lines: string[] = [];

  rows.forEach((row, rowIndex) => {
    const cells = (row.content ?? []).map((cell) => {
      const text = inlineContent(
        (cell.content ?? []).flatMap((n) => n.content ?? [])
      );
      return text.replace(/\|/g, "\\|");
    });
    lines.push(`| ${cells.join(" | ")} |`);
    if (rowIndex === 0) {
      lines.push(`| ${cells.map(() => "---").join(" | ")} |`);
    }
  });

  return lines.join("\n") + "\n";
}

// ─── Body-only markdown (no title/frontmatter) ───────────────────────────────
// Used by the AI write-tool pipeline, which round-trips note bodies through
// markdown for append/insert/replace operations and needs just the content —
// not a full exportable document with a title header and YAML frontmatter.

export function prosemirrorBodyToMarkdown(contentJson: string): string {
  let doc: PmNode;
  try {
    doc = JSON.parse(contentJson);
  } catch {
    return "";
  }
  return convertNodes(doc.content ?? [], 0, true);
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function prosemirrorToMarkdown(
  title: string,
  contentJson: string,
  tags?: string | null,
  frontmatter?: string | null
): string {
  let doc: PmNode;
  try {
    doc = JSON.parse(contentJson);
  } catch {
    return `# ${title}\n`;
  }

  const yamlLines: string[] = [];

  if (tags) {
    try {
      const parsed = JSON.parse(tags);
      if (Array.isArray(parsed) && parsed.length > 0) {
        yamlLines.push(`tags: ${JSON.stringify(parsed)}`);
      }
    } catch { /* skip malformed */ }
  }

  if (frontmatter) {
    try {
      JSON.parse(frontmatter); // validate
      yamlLines.push(`frontmatter: ${frontmatter}`);
    } catch { /* skip malformed */ }
  }

  const body = convertNodes(doc.content ?? []);
  const header = yamlLines.length > 0
    ? `---\n${yamlLines.join("\n")}\n---\n\n`
    : "";

  return `${header}# ${title}\n\n${body}`.trimEnd() + "\n";
}