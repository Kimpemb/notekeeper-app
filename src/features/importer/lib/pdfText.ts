// Pure rules for PDF text: whether a PDF is readable, and what the chat gets back.

export type PdfTextStatus = "ok" | "needs_ocr" | "failed";

/** Under this average, a PDF is treated as scanned. */
const MIN_CHARS_PER_PAGE = 50;
/** Most PDF text handed to the model in one read. */
export const PDF_READ_CHARS = 30_000;

export function classifyPdfText(totalChars: number, pageCount: number): PdfTextStatus {
  return totalChars / Math.max(pageCount, 1) < MIN_CHARS_PER_PAGE ? "needs_ocr" : "ok";
}

export interface PdfPage { page: number; text: string }

/** Whole pages from `fromPage` up to the size limit, with a header saying what is and isn't here. */
export function formatPdfRead(
  pages: PdfPage[],
  meta: { pageCount?: number; textStatus?: PdfTextStatus },
  fromPage = 1,
): string {
  if (pages.length === 0) {
    if (meta.textStatus === "needs_ocr") return "PDF with no readable text (probably scanned). OCR is not available yet.";
    if (meta.textStatus === "failed") return "Text extraction failed for this PDF, so its contents are unknown.";
    return "This PDF's text has not been extracted yet.";
  }

  const from = Math.max(1, Math.floor(fromPage) || 1);
  const shown: PdfPage[] = [];
  let size = 0;
  let nextPage: number | null = null;
  for (const p of pages.filter((p) => p.page >= from)) {
    if (shown.length > 0 && size + p.text.length > PDF_READ_CHARS) { nextPage = p.page; break; }
    shown.push({ page: p.page, text: p.text.slice(0, PDF_READ_CHARS) });
    size += p.text.length;
  }

  const total = meta.pageCount ?? pages[pages.length - 1].page;
  if (shown.length === 0) return `No readable text from page ${from} onwards (the PDF has ${total} pages).`;

  const head = [`PDF, ${total} pages. Showing pages ${shown[0].page} to ${shown[shown.length - 1].page}.`];
  if (nextPage !== null) head.push(`There is more: call getNote again with from_page ${nextPage}.`);
  if (meta.textStatus === "needs_ocr") head.push("Most of this PDF has no readable text (probably scanned).");
  else if (pages.length < total) head.push(`${total - pages.length} pages have no readable text.`);
  return [head.join(" "), ...shown.map((p) => `[Page ${p.page}]\n${p.text}`)].join("\n\n");
}
