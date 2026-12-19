// src/features/ai/lib/save/mathDelimiters.ts
//
// Pure string helper, kept free of editor imports so it can be unit-tested on its own.

// Math delimiter normalisation
// Convert LLM-style LaTeX delimiters in raw markdown to the HTML nodes that
// @tiptap/extension-mathematics expects. Must run BEFORE marked.parse() since
// marked does not know about LaTeX and would mangle $ signs otherwise.
//
// Escaping note: data-latex values are HTML-attribute-escaped so that
// generateJSON's HTML parser reconstructs them correctly.

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export function normaliseMathDelimiters(md: string): string {
  return (
    md
      // Block math first — must precede inline to avoid partial matches
      // \[...\]  →  <div data-type="block-math" data-latex="..."></div>
      .replace(/\\\[([^]*?)\\\]/g, (_: string, latex: string) =>
        `<div data-type="block-math" data-latex="${escapeAttr(latex.trim())}"></div>`,
      )
      // Inline math
      // \(...\)  →  <span data-type="inline-math" data-latex="..."></span>
      .replace(/\\\(([^]*?)\\\)/g, (_: string, latex: string) =>
        `<span data-type="inline-math" data-latex="${escapeAttr(latex.trim())}"></span>`,
      )
      // Also handle bare $...$ and $$...$$ (some LLMs use these)
      // Block $$...$$ first
      .replace(/\$\$([^$]+?)\$\$/g, (_: string, latex: string) =>
        `<div data-type="block-math" data-latex="${escapeAttr(latex.trim())}"></div>`,
      )
      // Inline $...$  — careful not to match $$ (already handled above).
      // Same rules as pandoc, so prices are not mistaken for math: the opening $ must be
      // followed by a non-space, the closing $ must follow a non-space and must not be
      // followed by a digit. "for $200 million ... estimated $250 million" stays plain text.
      .replace(/(?<![$\\])\$(?![\s$])([^$\n]*?[^\s$])\$(?![\d$])/g, (_: string, latex: string) =>
        `<span data-type="inline-math" data-latex="${escapeAttr(latex.trim())}"></span>`,
      )
  )
}
