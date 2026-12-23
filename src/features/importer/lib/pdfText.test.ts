import { describe, it, expect } from "vitest";
import { classifyPdfText, formatPdfRead, PDF_READ_CHARS } from "./pdfText";

const pages = Array.from({ length: 30 }, (_, i) => ({ page: i + 1, text: "x".repeat(2500) }));

describe("classifyPdfText", () => {
  it("judges by the average over all pages", () => {
    expect(classifyPdfText(0, 10)).toBe("needs_ocr");
    expect(classifyPdfText(400, 10)).toBe("needs_ocr");
    expect(classifyPdfText(500, 10)).toBe("ok");
  });
});

describe("formatPdfRead", () => {
  it("stops at the limit on a page boundary and says where to continue", () => {
    const out = formatPdfRead(pages, { pageCount: 30 });
    expect(out).toContain("Showing pages 1 to 12.");
    expect(out).toContain("from_page 13");
    expect(out.length).toBeLessThan(PDF_READ_CHARS + 1000);
  });
  it("reads from a later page to the end", () => {
    const out = formatPdfRead(pages, { pageCount: 30 }, 25);
    expect(out).toContain("Showing pages 25 to 30.");
    expect(out).not.toContain("from_page");
  });
  it("tells no text apart from a failed extraction", () => {
    expect(formatPdfRead([], { textStatus: "needs_ocr" })).toContain("no readable text");
    expect(formatPdfRead([], { textStatus: "failed" })).toContain("extraction failed");
  });
});
