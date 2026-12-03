// src/features/sharing/lib/sharedViewerExtensions.ts
//
// M6 slice 6.4: the TipTap extension set of the READ-ONLY "Shared with me" viewer.
//
// Same node and mark names and attributes as the editor, so a shared note parses the same way, but
// built only from TipTap packages: no notes store, no tab stores, no database. Interactive pieces
// are small plain-DOM node views (no React) that reuse the editor's CSS class names, so shared
// notes look like notes. Links to other notes carry `data-share-note-id`; the viewer component
// handles the click and opens that note INSIDE the share.

import { Node, getSchema, type Extensions } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { Color } from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import { Mathematics } from "@tiptap/extension-mathematics";
import type { KnownTypes } from "@/features/sharing/lib/sharedDocContent";

/** Attribute the viewer component looks for when something is clicked. */
export const SHARE_NOTE_ATTR = "data-share-note-id";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}

// ── Callout ──────────────────────────────────────────────────────────────────
const CALLOUT_ICONS: Record<string, string> = {
  info: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M8 7v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="5" r="0.75" fill="currentColor"/></svg>`,
  warning: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 2.5L14 13H2L8 2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 7v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.5" r="0.75" fill="currentColor"/></svg>`,
  tip: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 2a4.5 4.5 0 0 1 2.5 8.2V11.5a.5.5 0 0 1-.5.5h-4a.5.5 0 0 1-.5-.5v-1.3A4.5 4.5 0 0 1 8 2Z" stroke="currentColor" stroke-width="1.4"/><path d="M6 13.5h4M7 15h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  danger: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
};

const ViewerCallout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return {
      type: {
        default: "info",
        parseHTML: (el) => el.getAttribute("data-type") ?? "info",
        renderHTML: (attrs) => ({ "data-type": attrs.type }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-callout": "", ...HTMLAttributes }, 0];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make("div");
      const icon = make("span", "callout-icon-btn");
      icon.contentEditable = "false";
      icon.style.cursor = "default";
      icon.style.pointerEvents = "none";
      const contentDOM = make("div", "callout-content");
      dom.append(icon, contentDOM);
      const apply = (type: string) => {
        const t = type in CALLOUT_ICONS ? type : "info";
        dom.className = `callout callout-${t}`;
        icon.innerHTML = CALLOUT_ICONS[t];
      };
      apply(String(node.attrs.type ?? "info"));
      return {
        dom,
        contentDOM,
        update: (n) => {
          if (n.type.name !== "callout") return false;
          apply(String(n.attrs.type ?? "info"));
          return true;
        },
      };
    };
  },
});

// ── Toggle (summary, body, parent). The arrow flips a CSS class only: nothing is written. ───────
const ViewerToggleSummary = Node.create({
  name: "toggleSummary",
  content: "inline*",
  defining: true,
  isolating: false,
  parseHTML() {
    return [{ tag: "div[data-toggle-summary]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-toggle-summary": "", ...HTMLAttributes }, 0];
  },
  addNodeView() {
    return () => {
      const dom = make("div", "toggle-summary-row");
      const contentDOM = make("div", "toggle-summary-content");
      dom.append(contentDOM);
      return { dom, contentDOM };
    };
  },
});

const ViewerToggleBody = Node.create({
  name: "toggleBody",
  content: "block+",
  defining: true,
  isolating: false,
  parseHTML() {
    return [{ tag: "div[data-toggle-body]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-toggle-body": "", ...HTMLAttributes }, 0];
  },
  addNodeView() {
    return () => {
      const dom = make("div", "toggle-body");
      const contentDOM = make("div", "toggle-body-content");
      dom.append(contentDOM);
      return { dom, contentDOM };
    };
  },
});

const ARROW = `<svg class="toggle-arrow-icon" width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M4 2l4 4-4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const ViewerToggle = Node.create({
  name: "toggle",
  group: "block",
  content: "toggleSummary toggleBody?",
  defining: true,
  addAttributes() {
    return {
      open: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-open") === "true",
        renderHTML: (attrs) => ({ "data-open": attrs.open ? "true" : "false" }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-toggle]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-toggle": "", ...HTMLAttributes }, 0];
  },
  addNodeView() {
    return ({ node }) => {
      let open = Boolean(node.attrs.open);
      const dom = make("div");
      const header = make("div", "toggle-header");
      header.contentEditable = "false";
      const btn = make("button", "toggle-arrow-btn");
      btn.type = "button";
      btn.tabIndex = -1;
      btn.innerHTML = ARROW;
      header.append(btn);
      const contentDOM = make("div", "toggle-children");
      dom.append(header, contentDOM);
      const sync = () => {
        dom.className = `toggle-block ${open ? "toggle-open" : "toggle-closed"}`;
        btn.setAttribute("aria-label", open ? "Collapse" : "Expand");
      };
      sync();
      btn.addEventListener("click", () => {
        open = !open;
        sync();
      });
      return {
        dom,
        contentDOM,
        update: (n) => {
          if (n.type.name !== "toggle") return false;
          open = Boolean(n.attrs.open);
          sync();
          return true;
        },
        stopEvent: (e) => e.target instanceof HTMLElement && e.target.closest(".toggle-arrow-btn") !== null,
      };
    };
  },
});

// ── Links to other notes (the viewer component opens them inside the share) ─────────────────────
const ViewerNoteLink = Node.create({
  name: "noteLink",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { id: { default: null }, label: { default: "" } };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-note-link]",
        getAttrs: (element) => {
          const el = element as HTMLElement;
          return { id: el.getAttribute("id") ?? null, label: el.getAttribute("label") ?? el.textContent ?? "" };
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-note-link": "", ...HTMLAttributes }, String(HTMLAttributes.label ?? "")];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make(
        "span",
        "inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded text-xs font-medium cursor-pointer select-none bg-blue-500/10 text-blue-400 border border-blue-500/20 hover:bg-blue-500/20"
      );
      if (node.attrs.id) dom.setAttribute(SHARE_NOTE_ATTR, String(node.attrs.id));
      dom.textContent = String(node.attrs.label || "Untitled");
      return { dom };
    };
  },
});

const ViewerDateChip = Node.create({
  name: "dateChip",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      isoDate: { default: null },
      displayDate: { default: "" },
      calendarEventId: { default: null },
      time: { default: null },
      durationMins: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-date-chip]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-date-chip": "" }, String(HTMLAttributes.displayDate ?? "")];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make(
        "span",
        "inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/25 text-blue-300 text-xs font-medium select-none"
      );
      const time = node.attrs.time ? ` \u00b7 ${String(node.attrs.time)}` : "";
      dom.textContent = `${String(node.attrs.displayDate ?? "")}${time}`;
      return { dom };
    };
  },
});

// ── Sub-pages, PDF links, block references ───────────────────────────────────────────────────────
const SUBPAGE_ICON = `<svg width="18" height="18" viewBox="0 0 16 16" fill="none"><path d="M4 2h6l3 3v9a1 1 0 01-1 1H4a1 1 0 01-1-1V3a1 1 0 011-1z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M10 2v3h3" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 8h4M6 11h3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>`;
const ViewerSubPage = Node.create({
  name: "subPage",
  group: "block",
  atom: true,
  addAttributes() {
    return { noteId: { default: null }, title: { default: "Untitled" }, mode: { default: "editing" } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="sub-page"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-type": "sub-page" }, String(HTMLAttributes.title ?? "")];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make("div", "subpage-node-wrapper my-0.5");
      const row = make(
        "div",
        "flex items-center gap-2.5 px-1 py-1.5 rounded-md text-base text-idemora-text-normal cursor-pointer hover:text-blue-400"
      );
      if (node.attrs.noteId) row.setAttribute(SHARE_NOTE_ATTR, String(node.attrs.noteId));
      // Same outline icon as the editor's sub-page row (not the emoji).
      const icon = make("span", "shrink-0 text-idemora-text-muted");
      icon.innerHTML = SUBPAGE_ICON;
      const label = make("span", "flex-1 select-none");
      label.textContent = String(node.attrs.title || "Untitled");
      row.append(icon, label);
      dom.append(row);
      return { dom };
    };
  },
});

const ViewerPdfLink = Node.create({
  name: "pdfLink",
  group: "block",
  atom: true,
  addAttributes() {
    return { noteId: { default: null }, title: { default: "Document" } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="pdf-link"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-type": "pdf-link" }, String(HTMLAttributes.title ?? "")];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make("div", "my-0.5 px-1 py-1.5 text-base text-idemora-text-muted");
      dom.textContent = `${String(node.attrs.title || "Document")} (PDF)`;
      return { dom };
    };
  },
});

const ViewerBlockRef = Node.create({
  name: "blockRef",
  group: "block",
  atom: true,
  addAttributes() {
    return { sourceNoteId: { default: "" }, blockId: { default: "" }, snapshot: { default: "" } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="block-ref"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-type": "block-ref" }, String(HTMLAttributes.snapshot ?? "")];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = make("div", "my-1 pl-3 pr-2 py-1 border-l-2 border-blue-500/40 text-idemora-text-muted cursor-pointer hover:text-idemora-text-normal");
      if (node.attrs.sourceNoteId) dom.setAttribute(SHARE_NOTE_ATTR, String(node.attrs.sourceNoteId));
      dom.textContent = String(node.attrs.snapshot || "Referenced block");
      return { dom };
    };
  },
});

// ── Code highlighting without the editor's React node view ──────────────────────────────────────
const lowlight = createLowlight(common);

/** The extension list of the viewer. Call it once per editor. */
export function viewerExtensions(): Extensions {
  return [
    // Link clicks are handled by the viewer component (opened outside the app), never by the page.
    StarterKit.configure({ codeBlock: false, link: { openOnClick: false, autolink: false } }),
    Color,
    TextStyle,
    Highlight.configure({ multicolor: true }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: "plaintext", HTMLAttributes: { class: "hljs" } }),
    ViewerCallout,
    TaskList,
    TaskItem.configure({ nested: true, HTMLAttributes: { class: "task-item" } }),
    Table.configure({ resizable: true, HTMLAttributes: { class: "editor-table" } }),
    TableRow,
    TableHeader,
    TableCell,
    ViewerToggleSummary,
    ViewerToggleBody,
    ViewerToggle,
    ViewerNoteLink,
    ViewerDateChip,
    ViewerSubPage,
    ViewerPdfLink,
    ViewerBlockRef,
    Mathematics.configure({ katexOptions: { throwOnError: false } }),
  ];
}

/** The node and mark types a document may use in the viewer. */
export function knownTypesOf(schema: Schema): KnownTypes {
  return { nodes: new Set(Object.keys(schema.nodes)), marks: new Set(Object.keys(schema.marks)) };
}

/** The viewer's schema without creating an editor (tests, and the document component). */
export function viewerSchema(): Schema {
  return getSchema(viewerExtensions());
}
