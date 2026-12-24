// Keyword search over one PDF's pages. Works before embeddings are ready.

import type { PdfPage } from "./pdfText";

export function searchPages(pages: PdfPage[], query: string, limit = 5): { page: number; snippet: string }[] {
  const terms = [...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3))];
  if (terms.length === 0) return [];
  const lower = pages.map((p) => p.text.toLowerCase());
  // A term on few pages says more than one on every page.
  const weight = terms.map((t) => Math.log(1 + pages.length / (1 + lower.filter((x) => x.includes(t)).length)));
  return pages
    .map((p, i) => {
      let score = 0;
      terms.forEach((t, k) => {
        const count = lower[i].split(t).length - 1;
        if (count) score += weight[k] * (1 + Math.log(count));
      });
      const first = Math.min(...terms.map((t) => lower[i].indexOf(t)).filter((n) => n >= 0));
      const at = Number.isFinite(first) ? Math.max(0, first - 100) : 0;
      return { page: p.page, score, snippet: p.text.slice(at, at + 300) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.page - b.page)
    .slice(0, limit)
    .map(({ page, snippet }) => ({ page, snippet }));
}
