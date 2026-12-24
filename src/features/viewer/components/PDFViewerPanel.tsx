// src/features/viewer/components/PDFViewerPanel.tsx
//
// Renders a PDF stored in $APPDATA/attachments/ via the Tauri asset protocol.
// pdfjs-dist is lazy-loaded on first render — it never touches the initial bundle.
//
// Layout mirrors the Editor: a nav bar at the top, scrollable canvas area below.
// The note row is source_type='pdf', source_file='{uuid}.pdf',
// source_meta=JSON with { pageCount, originalName, importedAt, fileSize }.
//
// Text extraction for RAG happens in importPDF (M1.4), not here.
// This panel is read-only — no editing surface.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { PdfPage } from "./PdfPage";
import { pageTops, pageAt, pagesToDraw, PAGE_GAP } from "../lib/pdfLayout";
import { findIn, squash, matchRanges } from "../lib/pdfFind";
import { setViewingPage } from "../lib/viewingPage";
import "./pdfText.css";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { getAppDataDir } from "@/lib/tauri/fs";
import { Breadcrumb } from "@/features/editor/components/Editor/Breadcrumb";
import type { NoteSourceMeta } from "@/types";
import { getSavedPdfPage, savePdfPage, flushPdfPage } from "@/features/notes/lib/positionMemory";

// pdfjs types — imported lazily so the type-only import doesn't pull the bundle
type PDFDocumentProxy = import("pdfjs-dist").PDFDocumentProxy;

interface PDFViewerPanelProps {
  noteId: string;
  paneId: 1 | 2;
}

type LoadState = "idle" | "loading" | "ready" | "error";

// AFTER
// Singleton pdfjs worker — created once for the lifetime of the app.
// Multiple PDFViewerPanel instances share it; none of them destroy it.
let pdfjsWorkerInitialised = false;

async function initialisePdfjsWorker() {
  if (pdfjsWorkerInitialised) return;
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.mjs",
      import.meta.url
    ).href;
  }
  pdfjsWorkerInitialised = true;
}
const MIN_SCALE = 0.5;const MAX_SCALE = 3.0;
const SCALE_STEP = 0.25;

export function PDFViewerPanel({ noteId, paneId }: PDFViewerPanelProps) {
  const note = useNoteStore(
    useCallback((s) => s.notes.find((n) => n.id === noteId) ?? null, [noteId])
  );

  const paneGoBack    = useUIStore((s) => s.paneGoBack);
  const paneGoForward = useUIStore((s) => s.paneGoForward);
  const navCanBack    = useUIStore((s) => s.paneCanGoBack(paneId));
  const navCanFwd     = useUIStore((s) => s.paneCanGoForward(paneId));
 

  const navGoBack    = () => paneGoBack(paneId);
  const navGoForward = () => paneGoForward(paneId);

  const pane1ActiveNoteId = useUIStore((s) => s.activeTabNoteId());
  const pane2ActiveNoteId = useUIStore((s) => s.paneActiveNoteId(2));
  const isActiveTab = paneId === 1
    ? pane1ActiveNoteId === noteId
    : pane2ActiveNoteId === noteId;
 

  const [loadState, setLoadState]   = useState<LoadState>("loading");
  const [errorMsg, setErrorMsg]     = useState<string | null>(null);
  const [pdfDoc, setPdfDoc]         = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount]   = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale]   = useState(1.25);
  const [fitWidth, setFitWidth] = useState(false);

  const scrollRef    = useRef<HTMLDivElement>(null);
  /** Where the reader is: a page and how far into it. Survives zoom and resize. */
  const anchor       = useRef({ page: 1, fraction: 0 });
  const [sizes, setSizes]   = useState<Record<number, { width: number; height: number }>>({});
  const [view, setView]     = useState({ top: 0, width: 0, height: 0 });
  const scrollFrame = useRef(0);
  const findOpenRef = useRef(false);
  /** The page searching starts from: where the reader was, not where the last jump landed. */
  const findFrom = useRef<number | null>(null);
  const [findOpen, setFindOpen]   = useState(false);
  const [query, setQuery]         = useState("");
  const [matches, setMatches]     = useState<{ page: number; nth: number }[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [layerTick, setLayerTick] = useState(0);
  const layers       = useRef(new Map<number, HTMLElement>());
  const pageTexts    = useRef(new Map<number, string>());
  const findInput    = useRef<HTMLInputElement>(null);
  /** Set when the next highlight pass should scroll to the current match. */
  const revealMatch  = useRef(false);

  const sourceMeta: NoteSourceMeta | null = (() => {
    if (!note?.source_meta) return null;
    try { return JSON.parse(note.source_meta) as NoteSourceMeta; }
    catch { return null; }
  })();

  const originalName = sourceMeta?.originalName ?? note?.title ?? "Document";

  // ── Load PDF ────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!note?.source_file) return;
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    setPdfDoc(null);
    setSizes({});
    pageTexts.current.clear();
    anchor.current = { page: 1, fraction: 0 };

    async function load() {
    setLoadState("loading");
    setErrorMsg(null);

    try {
        await initialisePdfjsWorker();
        const pdfjs = await import("pdfjs-dist");

const appDataDir = await getAppDataDir();

let loadingTask;
if (import.meta.env.DEV) {
  const { invoke } = await import("@tauri-apps/api/core");
  const sep = appDataDir.includes("\\") ? "\\" : "/";
  const fullPath = `${appDataDir}${sep}attachments${sep}${note!.source_file}`;
  await new Promise(r => setTimeout(r, 0));
  const data = await invoke<ArrayBuffer>("read_file_bytes", { path: fullPath });
  loadingTask = pdfjs.getDocument({ data });
} else {
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  const sep = appDataDir.includes("\\") ? "\\" : "/";
  const fullPath = `${appDataDir}${sep}attachments${sep}${note!.source_file}`;
  const assetUrl = convertFileSrc(fullPath);
  loadingTask = pdfjs.getDocument({ url: assetUrl });
}
        task = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) return;
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });

        const savedPage = await getSavedPdfPage(noteId);
        if (cancelled) return;
        const start = savedPage ? Math.max(1, Math.min(doc.numPages, Math.round(savedPage))) : 1;
        anchor.current = { page: start, fraction: 0 };
        setSizes({ 0: { width: first.width, height: first.height } });
        setPdfDoc(doc);
        setPageCount(doc.numPages);
        setCurrentPage(start);
        setLoadState("ready");
    } catch (err) {
        if (cancelled) return;
        const msg = String(err);
        if (msg.toLowerCase().includes("password")) {
        setErrorMsg("This PDF is password-protected and cannot be opened.");
        } else {
        setErrorMsg("This PDF could not be opened. The file may be damaged.");
        }
        setLoadState("error");
    }
    }

    load();
    // destroy() releases the document and its worker memory.
    return () => { cancelled = true; task?.destroy().catch(() => {}); };
  }, [note?.source_file]);

  // ── Layout ──────────────────────────────────────────────────────────────────

  // sizes[0] is page 1's size: the estimate for pages not yet drawn.
  const base = sizes[0] ?? { width: 612, height: 792 };
  const effectiveScale = fitWidth && view.width
    ? Math.max(0.1, (view.width - 48) / base.width)
    : scale;
  const tops = useMemo(
    () => pageTops(Array.from({ length: pageCount }, (_, i) => Math.floor((sizes[i + 1] ?? base).height * effectiveScale))),
    [pageCount, sizes, base, effectiveScale]
  );
  const [firstDrawn, lastDrawn] = pageCount ? pagesToDraw(tops, view.top, view.height) : [1, 0];
  const widest = Math.max(base.width, ...Object.values(sizes).map((s) => s.width)) * effectiveScale;

  const scrollToAnchor = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return;
    const { page, fraction } = anchor.current;
    const top = tops[page - 1] ?? 0;
    el.scrollTop = Math.max(0, top - PAGE_GAP + fraction * ((tops[page] ?? top) - top));
    setView((v) => ({ ...v, top: el.scrollTop }));
  }, [tops]);

  // Page sizes, zoom or tab visibility changed: stay on the same spot.
  useLayoutEffect(() => {
    if (loadState === "ready") scrollToAnchor();
  }, [scrollToAnchor, loadState, isActiveTab]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight) setView((v) => ({ ...v, width: el.clientWidth, height: el.clientHeight }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [note?.id]);

  // One update per frame, however many scroll events arrive.
  function handleScroll() {
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => { scrollFrame.current = 0; readScroll(); });
  }

  function readScroll() {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0 || loadState !== "ready") return;
    const top = el.scrollTop;
    // Re-render only when a different set of pages needs drawing.
    setView((v) => {
      const [a, b] = pagesToDraw(tops, v.top, v.height);
      const [c, d] = pagesToDraw(tops, top, v.height);
      return a === c && b === d ? v : { ...v, top };
    });
    const atEnd = top + el.clientHeight >= el.scrollHeight - 2;
    const page = atEnd && top > 0 ? pageCount : pageAt(tops, top + Math.min(el.clientHeight * 0.3, 200));
    const reading = pageAt(tops, top + PAGE_GAP);
    const height = (tops[reading] ?? 0) - (tops[reading - 1] ?? 0);
    anchor.current = { page: reading, fraction: height ? Math.max(0, top + PAGE_GAP - tops[reading - 1]) / height : 0 };
    setCurrentPage(page);
  }

  const onSize = useCallback((page: number, width: number, height: number) => {
    // A page the same size as the estimate changes nothing. Storing it anyway
    // would reset the scroll position in the middle of a scroll.
    setSizes((all) => {
      const known = all[page] ?? all[0];
      return known && Math.abs(known.width - width) < 1 && Math.abs(known.height - height) < 1
        ? all : { ...all, [page]: { width, height } };
    });
  }, []);

  const onText = useCallback((page: number, layer: HTMLElement | null) => {
    if (layer) layers.current.set(page, layer); else layers.current.delete(page);
    if (findOpenRef.current) setLayerTick((t) => t + 1);
  }, []);

  // ── Page navigation ─────────────────────────────────────────────────────────

  function goToPage(page: number) {
    const target = Math.max(1, Math.min(pageCount, page));
    anchor.current = { page: target, fraction: 0 };
    setCurrentPage(target);
    scrollToAnchor();
  }

  function prevPage() { goToPage(currentPage - 1); }
  function nextPage() { goToPage(currentPage + 1); }

  useEffect(() => { findOpenRef.current = findOpen; }, [findOpen]);

  // ── Find in document ────────────────────────────────────────────────────────

  useEffect(() => {
    let cancelled = false;
    setMatches([]);
    setMatchIndex(0);
    // Cleared or closed: the next search starts from wherever the reader is then.
    if (!findOpen || squash(query).length < 2) findFrom.current = null;
    if (!pdfDoc || !findOpen || squash(query).length < 2) { setSearching(false); return; }
    const from = (findFrom.current ??= anchor.current.page);

    const timer = setTimeout(async () => {
      setSearching(true);
      const found: { page: number; nth: number }[] = [];
      for (let p = 1; p <= pdfDoc.numPages && !cancelled; p++) {
        let text = pageTexts.current.get(p);
        if (text === undefined) {
          try {
            const content = await (await pdfDoc.getPage(p)).getTextContent();
            text = squash(content.items.map((i) => ("str" in i ? i.str : "")).join(""));
          } catch { text = ""; }
          pageTexts.current.set(p, text);
        }
        findIn(text, query).forEach((_, nth) => found.push({ page: p, nth }));
      }
      if (cancelled) return;
      // Start at the first match on or after the page being read.
      const start = Math.max(0, found.findIndex((m) => m.page >= from));
      revealMatch.current = found.length > 0;
      setMatches(found);
      setMatchIndex(start);
      setSearching(false);
      if (found.length) goToPage(found[start].page);
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [pdfDoc, query, findOpen]);

  function stepMatch(by: number) {
    if (!matches.length) return;
    const next = (matchIndex + by + matches.length) % matches.length;
    revealMatch.current = true;
    setMatchIndex(next);
    if (!layers.current.has(matches[next].page)) goToPage(matches[next].page);
  }

  useEffect(() => {
    if (typeof Highlight === "undefined" || !CSS.highlights || !isActiveTab) return;
    const all: Range[] = [];
    let current: Range | undefined;
    if (findOpen && matches.length) {
      const target = matches[matchIndex];
      for (const [page, layer] of layers.current) {
        const ranges = matchRanges(layer, query);
        if (page === target.page) current = ranges[target.nth];
        all.push(...ranges);
      }
    }
    CSS.highlights.set("pdf-match", new Highlight(...all));
    CSS.highlights.set("pdf-match-current", new Highlight(...(current ? [current] : [])));
    if (current && revealMatch.current && scrollRef.current) {
      revealMatch.current = false;
      const box = current.getBoundingClientRect();
      const frame = scrollRef.current.getBoundingClientRect();
      scrollRef.current.scrollBy({ top: box.top - frame.top - frame.height / 3 });
    }
    return () => { CSS.highlights.delete("pdf-match"); CSS.highlights.delete("pdf-match-current"); };
  }, [matches, matchIndex, layerTick, findOpen, isActiveTab, query]);

  function closeFind() { setFindOpen(false); setQuery(""); }

  useEffect(() => {
    if (loadState !== "ready") return;
    setViewingPage(noteId, currentPage);
    savePdfPage(noteId, currentPage);
  }, [currentPage, loadState, noteId]);

  useEffect(() => () => flushPdfPage(noteId), [noteId]);

  function zoomIn()  { setFitWidth(false); setScale((s) => Math.min(MAX_SCALE, s + SCALE_STEP)); }
  function zoomOut() { setFitWidth(false); setScale((s) => Math.max(MIN_SCALE, s - SCALE_STEP)); }
  function resetZoom() { setFitWidth(true); }

  // Keyboard: left/right turn pages, up/down scroll, Ctrl+F finds.
  useEffect(() => {
    if (!isActiveTab) return;
    function handle(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInput.current?.select(), 0);
        return;
      }
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) return;
      if (e.key === "ArrowRight") { e.preventDefault(); nextPage(); }
      if (e.key === "ArrowLeft")  { e.preventDefault(); prevPage(); }
      if (e.key === "ArrowDown")  { e.preventDefault(); scrollRef.current?.scrollBy({ top: 80 }); }
      if (e.key === "ArrowUp")    { e.preventDefault(); scrollRef.current?.scrollBy({ top: -80 }); }
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [isActiveTab, currentPage, pageCount, tops]);

  if (!note) return null;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-full w-full overflow-hidden flex-col">

      {/* ── Nav bar (mirrors Editor's) ── */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            onClick={navGoBack}
            disabled={!navCanBack}
            title="Go back (Ctrl+[)"
            className="shrink-0 w-9 h-9 flex items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
          >
            <svg width="20" height="20" viewBox="0 0 14 14" fill="none">
              <path d="M9 7H3M3 7l3.5-3.5M3 7l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
          <button
            onClick={navGoForward}
            disabled={!navCanFwd}
            title="Go forward (Ctrl+])"
            className="shrink-0 w-6 h-6 flex items-center justify-center rounded-md transition-colors duration-150 disabled:opacity-25 disabled:cursor-not-allowed text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
          >
            <svg width="20" height="20" viewBox="0 0 14 14" fill="none">
              <path d="M5 7h6M11 7L7.5 3.5M11 7L7.5 10.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          {/* Breadcrumb when the PDF sits under a parent note (same as the editor);
              top-level PDFs keep the plain filename */}
          {note.parent_id ? (
            <Breadcrumb noteId={noteId} paneId={paneId} />
          ) : (
            <span className="text-xs text-idemora-text-muted ml-1 truncate max-w-50" title={originalName}>
              {originalName}
            </span>
          )}
        </div>

        
      </div>

      {/* ── PDF toolbar ── */}
      <div className="flex items-center gap-2 px-3 h-10 shrink-0 border-b border-idemora-border bg-idemora-bg-header">

        {/* Page navigation */}
        <div className="flex items-center gap-1">
          <button
            onClick={prevPage}
            disabled={currentPage <= 1 || loadState !== "ready"}
            className="w-7 h-7 flex items-center justify-center rounded text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M9 2L5 7l4 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          <div className="flex items-center gap-1 text-xs text-idemora-text-muted">
            <input
              type="number"
              value={currentPage}
              min={1}
              max={pageCount}
              disabled={loadState !== "ready"}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!isNaN(v)) goToPage(v);
              }}
              className="w-10 h-6 text-center text-xs rounded border border-idemora-border bg-idemora-bg-secondary text-idemora-text-normal outline-none focus:border-blue-500/50 disabled:opacity-40 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <span>/</span>
            <span>{pageCount || "–"}</span>
          </div>

          <button
            onClick={nextPage}
            disabled={currentPage >= pageCount || loadState !== "ready"}
            className="w-7 h-7 flex items-center justify-center rounded text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M5 2l4 5-4 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
        </div>

        <div className="w-px h-5 bg-idemora-border shrink-0" />

        {/* Zoom controls */}
        <div className="flex items-center gap-1">
          <button
            onClick={zoomOut}
            disabled={loadState !== "ready" || (!fitWidth && scale <= MIN_SCALE)}
            className="w-7 h-7 flex items-center justify-center rounded text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Zoom out"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.3"/>
              <path d="M9.5 9.5l3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
              <path d="M4 6h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
            </svg>
          </button>

          <button
            onClick={resetZoom}
            className={`px-2 h-6 rounded text-xs transition-colors ${
              fitWidth
                ? "bg-blue-500/10 text-blue-400"
                : "text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary"
            }`}
            title="Fit to width"
          >
            {fitWidth ? "Fit" : `${Math.round(scale * 100)}%`}
          </button>

          <button
            onClick={zoomIn}
            disabled={loadState !== "ready" || (!fitWidth && scale >= MAX_SCALE)}
            className="w-7 h-7 flex items-center justify-center rounded text-idemora-text-muted hover:text-idemora-text-normal hover:bg-idemora-bg-secondary disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Zoom in"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.3"/>
              <path d="M9.5 9.5l3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
              <path d="M4 6h4M6 4v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        {/* Find in document, right aligned on the same line */}
        <div className="ml-auto flex items-center gap-1 min-w-0 text-xs text-idemora-text-muted">
          {findOpen ? (
            <>
              <input
                ref={findInput}
                autoFocus
                value={query}
                placeholder="Find"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1); }
                  if (e.key === "Escape") { e.preventDefault(); closeFind(); }
                }}
                className="w-36 min-w-0 h-6 px-2 rounded border border-idemora-border bg-idemora-bg-secondary text-idemora-text-normal outline-none focus:border-blue-500/50"
              />
              <span className="shrink-0 whitespace-nowrap">
                {searching ? "…" : matches.length ? `${matchIndex + 1}/${matches.length}` : squash(query).length >= 2 ? "0/0" : ""}
              </span>
              <button onClick={() => stepMatch(-1)} disabled={!matches.length} title="Previous match (Shift+Enter)" className="w-6 h-6 rounded hover:bg-idemora-bg-secondary disabled:opacity-30">↑</button>
              <button onClick={() => stepMatch(1)} disabled={!matches.length} title="Next match (Enter)" className="w-6 h-6 rounded hover:bg-idemora-bg-secondary disabled:opacity-30">↓</button>
              <button onClick={closeFind} title="Close (Esc)" className="w-6 h-6 rounded hover:bg-idemora-bg-secondary">×</button>
            </>
          ) : (
            <button onClick={() => setFindOpen(true)} disabled={loadState !== "ready"} title="Find in document (Ctrl+F)" className="px-2 h-6 rounded hover:text-idemora-text-normal hover:bg-idemora-bg-secondary disabled:opacity-30">
              Find
            </button>
          )}
        </div>
      </div>

      {/* ── Pages ── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-auto bg-idemora-bg-secondary"
        style={{ scrollbarGutter: "stable", overflowAnchor: "none" }}
      >
        {loadState === "loading" && (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm text-idemora-text-muted animate-pulse">Loading…</p>
          </div>
        )}

        {loadState === "error" && (
          <div className="flex h-full items-center justify-center p-8">
            <div className="max-w-sm text-center space-y-2">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" className="mx-auto text-idemora-text-faint">
                <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
                <path d="M14 2v6h6M12 11v4M12 17.5v.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
              <p className="text-sm text-idemora-text-muted">{errorMsg}</p>
            </div>
          </div>
        )}

        {loadState === "ready" && pdfDoc && (
          <div className="relative" style={{ height: tops[pageCount], minWidth: widest + 48 }}>
            {Array.from({ length: Math.max(0, lastDrawn - firstDrawn + 1) }, (_, i) => firstDrawn + i).map((p) => (
              <PdfPage
                key={p}
                doc={pdfDoc}
                pageNumber={p}
                delay={p >= pageAt(tops, view.top) && p <= pageAt(tops, view.top + view.height) ? 0 : 60}
                scale={effectiveScale}
                top={tops[p - 1]}
                width={Math.floor((sizes[p] ?? base).width * effectiveScale)}
                height={Math.floor((sizes[p] ?? base).height * effectiveScale)}
                onSize={onSize}
                onText={onText}
              />
            ))}
          </div>
        )}

        {loadState === "idle" && (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm text-idemora-text-faint">No file selected.</p>
          </div>
        )}
      </div>
    </div>
  );
}