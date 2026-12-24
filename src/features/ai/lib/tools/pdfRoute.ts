// Decides whether a question is about a PDF, so it goes to the reading tools
// instead of general search. Pure: no DB or store imports.

export interface PdfRef { id: string; title: string }

export interface PdfTarget {
  /** One book, or several that fit equally well. */
  candidates: PdfRef[];
  page: number | null;
  /** The page open in the viewer, when the question is about that PDF. */
  viewing?: number;
}

const STOP = new Set(["the","and","for","what","page","pages","this","that","with","from","book","pdf","note","about","chapter","textbook","first","last","does","say","says","show","tell","edition"]);

const CURRENT_CUE = /\bthis (note|pdf|book|document|textbook|page|chapter|file)\b|\bwhat(?:'s| is) this\b|\bsummari[sz]e (this|it)\b|\b(in|on) here\b|\bpage\s+\d+|\bchapter\s+\d+|\b(first|last) pages?\b/i;
const NAMED_CUE = /\b(page|pages|chapter|book|textbook|pdf)\b|\bby\s+[a-z]{3,}/i;

export function pageInQuery(query: string): number | null {
  const m = query.match(/\b(?:page|pg\.?|p\.)\s*(\d{1,4})\b/i);
  return m ? Number(m[1]) : null;
}

const tokens = (s: string) =>
  [...new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t)))];

function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  return a.slice(0, 6) === b.slice(0, 6) && a.length >= 6 && b.length >= 6 ? true : withinOneEdit(a, b);
}

/** PDFs whose titles share the most words with the query (at least two). */
export function matchPdfTitles(query: string, pdfs: PdfRef[]): PdfRef[] {
  const words = tokens(query);
  const scored = pdfs.map((p) => ({
    pdf: p,
    score: tokens(p.title).filter((t) => words.some((w) => sameWord(t, w))).length,
  }));
  const best = Math.max(0, ...scored.map((s) => s.score));
  return best < 2 ? [] : scored.filter((s) => s.score === best).map((s) => s.pdf).slice(0, 5);
}

/**
 * `earlier` is the person's previous messages, newest last, so that
 * "and page 51?" still means the book named before.
 */
export function pdfTarget(
  query: string, pdfs: PdfRef[], current: PdfRef | null, earlier: string[] = [],
): PdfTarget | null {
  // "and 51?" names neither a page nor a book: it continues the one before.
  const followUp = query.match(/^\s*(?:and|what about|how about)\s+(\d{1,4})\s*\??\s*$/i);
  const page = followUp ? Number(followUp[1]) : pageInQuery(query);
  if (NAMED_CUE.test(query)) {
    const named = matchPdfTitles(query, pdfs);
    if (named.length) return { candidates: named, page };
  }
  if (!followUp && !CURRENT_CUE.test(query)) return null;
  // A follow-up means the book just discussed, even with another PDF open.
  if (current && !followUp) return { candidates: [current], page };
  for (const previous of [...earlier].reverse().slice(0, 3)) {
    const named = matchPdfTitles(previous, pdfs);
    if (named.length) return { candidates: named, page };
  }
  if (followUp && current) return { candidates: [current], page };
  return null;
}

export function pdfHint(target: PdfTarget): string {
  const list = target.candidates.map((c) => `"${c.title}" (id ${c.id})`).join("; ");
  const lines = [
    "PDF QUESTION. " + (target.candidates.length === 1
      ? `It is about the PDF ${list}.`
      : `Several PDFs fit: ${list}. Ask the user which one before reading.`),
    "Answer only from pages you read. getNote with from_page reads from a page; searchPdf finds pages on a topic; getPdfOutline gives the contents.",
    "Give page numbers as PDF page numbers, which can differ from the printed ones. Do not propose any change to notes.",
  ];
  if (target.viewing) lines.push(`The viewer is on PDF page ${target.viewing}. "This page", "here" and "this diagram" mean that page, not the last one you read.`);
  if (target.page) lines.push(`The user asked for page ${target.page}: call getNote with from_page ${target.page}.`);
  return lines.join("\n");
}
