import { describe, it, expect } from "vitest";
import { marked } from "marked";
import { prosemirrorBodyToMarkdown, prosemirrorToMarkdown } from "./markdown";

type Mark = { type: string; attrs?: Record<string, unknown> };
const text = (t: string, marks: Mark[] = []) => ({ type: "text", text: t, ...(marks.length ? { marks } : {}) });
const para = (...content: object[]) => ({ type: "paragraph", content });
const body = (...content: object[]) => JSON.stringify({ type: "doc", content });

const italic: Mark = { type: "italic" };
const bold: Mark = { type: "bold" };
const link = (href: string): Mark => ({ type: "link", attrs: { href, target: "_blank", rel: "noopener" } });

describe("inline marks: runs of adjacent text nodes", () => {
  it("does not produce `__` between an italic link and an italic full stop", () => {
    // The shape found in the Rogan note: NewsRadio (link + italic), then "." (italic).
    const md = prosemirrorBodyToMarkdown(
      body(para(text("Hardball and "), text("NewsRadio", [link("https://x.test/n"), italic]), text(".", [italic]))),
    );
    expect(md).toBe("Hardball and _[NewsRadio](https://x.test/n)._\n");
    expect(md).not.toContain("__");
  });

  it("parses back to a single emphasis with no stray underscores", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("NewsRadio", [link("https://x.test/n"), italic]), text(".", [italic]))),
    );
    const html = marked.parseInline(md.trim()) as string;
    expect(html).toBe('<em><a href="https://x.test/n">NewsRadio</a>.</em>');
  });

  it("gives the same output whatever order the marks are listed in", () => {
    const a = prosemirrorBodyToMarkdown(body(para(text("word", [link("https://x.test"), italic, bold]))));
    const b = prosemirrorBodyToMarkdown(body(para(text("word", [bold, italic, link("https://x.test")]))));
    expect(a).toBe(b);
  });

  it("merges neighbouring bold nodes that differ only by another mark", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("see ", [bold]), text("this", [bold, link("https://x.test")]), text(" now", [bold]))),
    );
    expect(md).toBe("**see [this](https://x.test) now**\n");
  });

  it("keeps two different links separate", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("a", [link("https://a.test")]), text("b", [link("https://b.test")]))),
    );
    expect(md).toBe("[a](https://a.test)[b](https://b.test)\n");
  });

  it("does not merge across a hard break or a note link", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("one", [italic]), { type: "hardBreak" }, text("two", [italic]))),
    );
    expect(md).toBe("_one_  \n_two_\n");
  });

  it("moves edge whitespace outside the delimiters so the emphasis still parses", () => {
    const md = prosemirrorBodyToMarkdown(body(para(text("Bold ", [bold]), text("text"))));
    expect(md).toBe("**Bold** text\n");
    expect(marked.parseInline(md.trim())).toBe("<strong>Bold</strong> text");
  });

  it("drops whitespace-only marked runs instead of writing empty delimiters", () => {
    const md = prosemirrorBodyToMarkdown(body(para(text("a"), text(" ", [italic]), text("b"))));
    expect(md).toBe("a b\n");
  });

  it("ignores marks it has no markdown for (textStyle with an empty colour)", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("plain", [{ type: "textStyle", attrs: { color: "" } }]))),
    );
    expect(md).toBe("plain\n");
  });

  it("writes inline code innermost", () => {
    const md = prosemirrorBodyToMarkdown(body(para(text("x", [{ type: "code" }, bold]))));
    expect(md).toBe("**`x`**\n");
  });
});

describe("prosemirrorBodyToMarkdown: blocks are separated by a blank line", () => {
  it("keeps consecutive paragraphs as separate paragraphs after a markdown parse", () => {
    const md = prosemirrorBodyToMarkdown(body(para(text("one")), para(text("two")), para(text("three"))));
    expect(md).toBe("one\n\ntwo\n\nthree\n");
    expect((marked.parse(md) as string).match(/<p>/g)).toHaveLength(3);
  });

  it("separates a list from the paragraph after it", () => {
    const md = prosemirrorBodyToMarkdown(
      body(
        { type: "bulletList", content: [
          { type: "listItem", content: [para(text("milk"))] },
          { type: "listItem", content: [para(text("eggs"))] },
        ] },
        para(text("Call the dentist.")),
      ),
    );
    expect(md).toBe("- milk\n- eggs\n\nCall the dentist.\n");
    const html = marked.parse(md) as string;
    expect(html).toContain("<li>eggs</li>");
    expect(html).toContain("<p>Call the dentist.</p>");
  });

  it("puts a heading and the paragraph after it on separate blocks", () => {
    const md = prosemirrorBodyToMarkdown(body({ type: "heading", attrs: { level: 2 }, content: [text("Title")] }, para(text("Body"))));
    expect(md).toBe("## Title\n\nBody\n");
  });

  it("drops empty paragraphs instead of stacking blank lines", () => {
    const md = prosemirrorBodyToMarkdown(body(para(text("a")), { type: "paragraph" }, para(text("b"))));
    expect(md).toBe("a\n\nb\n");
  });

  it("keeps a sub-page marker on its own line between blank lines", () => {
    const md = prosemirrorBodyToMarkdown(
      body(para(text("before")), { type: "subPage", attrs: { noteId: "n1", title: "Child" } }, para(text("after"))),
    );
    const lines = md.split("\n");
    const i = lines.findIndex((l) => l.startsWith("<!-- subpage:"));
    expect(i).toBeGreaterThan(0);
    expect(lines[i - 1]).toBe("");
    expect(lines[i + 1]).toBe("");
  });

  it("keeps paragraphs inside a blockquote separate", () => {
    const md = prosemirrorBodyToMarkdown(
      body({ type: "blockquote", content: [para(text("first")), para(text("second"))] }),
    );
    // The trailing ">" line is how blockquotes were already exported.
    expect(md).toBe("> first\n>\n> second\n>\n");
    expect((marked.parse(md) as string).match(/<p>/g)).toHaveLength(2);
  });

  it("returns an empty string for an empty or invalid document", () => {
    expect(prosemirrorBodyToMarkdown(body())).toBe("");
    expect(prosemirrorBodyToMarkdown("not json")).toBe("");
  });
});

describe("prosemirrorToMarkdown (file export) keeps its existing block layout", () => {
  it("still uses the grouped mark output", () => {
    const md = prosemirrorToMarkdown(
      "T",
      body(para(text("NewsRadio", [link("https://x.test/n"), italic]), text(".", [italic]))),
    );
    expect(md).toContain("_[NewsRadio](https://x.test/n)._");
    expect(md).not.toContain("__");
  });
});
