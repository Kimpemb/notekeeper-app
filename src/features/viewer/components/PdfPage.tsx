// One page: the picture, with an invisible text layer on top for selecting,
// copying and highlighting matches. Mounted only while near the screen.

import { memo, useEffect, useRef } from "react";

type PDFDocumentProxy = import("pdfjs-dist").PDFDocumentProxy;

interface Props {
  doc: PDFDocumentProxy;
  pageNumber: number;
  /** How long to wait before drawing: pages on screen go first. */
  delay: number;
  scale: number;
  top: number;
  width: number;
  height: number;
  onSize: (page: number, width: number, height: number) => void;
  /** Called when the text layer is in the DOM, and with null when it goes. */
  onText: (page: number, layer: HTMLElement | null) => void;
}

export const PdfPage = memo(function PdfPage({ doc, pageNumber, delay, scale, top, width, height, onSize, onText }: Props) {
  const pictureRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  // Read once per draw: a page moving on or off screen must not redraw it.
  const delayRef = useRef(delay);
  delayRef.current = delay;

  useEffect(() => {
    let cancelled = false;
    let render: { cancel: () => void } | null = null;
    let textLayer: { cancel: () => void } | null = null;
    // A fresh canvas each time: pdfjs refuses to share one between two renders.
    const canvas = document.createElement("canvas");

    async function draw() {
      const pdfjs = await import("pdfjs-dist");
      const page = await doc.getPage(pageNumber);
      const picture = pictureRef.current, text = textRef.current;
      if (cancelled || !picture || !text) return;
      const base = page.getViewport({ scale: 1 });
      onSize(pageNumber, base.width, base.height);
      const viewport = page.getViewport({ scale });
      // Sharpness is capped: very large canvases are what make drawing slow.
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(4_000_000 / (viewport.width * viewport.height)));
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      const task = page.render({ canvasContext: ctx, viewport, canvas });
      render = task;
      await task.promise;
      if (cancelled) return;
      picture.replaceChildren(canvas);

      text.replaceChildren();
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      textLayer = layer;
      await layer.render();
      if (!cancelled) onText(pageNumber, text);
    }

    // Neighbouring pages wait their turn, and are skipped if flicked past.
    const wait = setTimeout(() => {
      draw().catch((err) => {
        if (!cancelled) console.error(`[PDFViewer] page ${pageNumber} failed:`, err);
      });
    }, delayRef.current);
    return () => {
      cancelled = true;
      clearTimeout(wait);
      render?.cancel();
      textLayer?.cancel();
      onText(pageNumber, null);
    };
  }, [doc, pageNumber, scale, onSize, onText]);

  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 shadow-lg rounded-sm bg-white overflow-hidden"
      style={{ top, width, height, ["--total-scale-factor" as string]: scale, ["--scale-round-x" as string]: "1px", ["--scale-round-y" as string]: "1px" }}
    >
      <div ref={pictureRef} />
      <div ref={textRef} className="pdf-text" />
    </div>
  );
});
