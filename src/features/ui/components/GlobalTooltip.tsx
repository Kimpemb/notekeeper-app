// src/features/ui/components/GlobalTooltip.tsx
//
// One themed tooltip for the whole app, replacing native `title` tooltips.
//
// Why: native tooltips are drawn by the OS/webview, so they follow the OS
// theme instead of the app theme, can't be styled, and can stay on screen
// after the element they belong to has been hidden or removed (until the next
// click). This component:
//   - lifts the `title` off the hovered element (so the native one never fires)
//     and shows the text in a tooltip styled with the app's theme variables;
//   - restores the `title` when the pointer leaves, so nothing else changes;
//   - checks every frame while visible that its target still exists, is still
//     laid out, and is still under the pointer, otherwise it hides itself.
// Zero changes needed at the ~215 existing title="..." call sites.

import { useEffect, useRef } from "react";

const SHOW_DELAY = 450; // ms before the tooltip appears
const GAP        = 8;   // px between target and tooltip
const MARGIN     = 8;   // min px from viewport edges

export function GlobalTooltip() {
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = tipRef.current;
    if (!tip) return;

    let target: HTMLElement | null = null;   // element whose title we hold
    let held = "";                           // its title text
    let visible = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let raf: number | null = null;
    let px = -1, py = -1;

    function hideTip() {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (raf !== null)   { cancelAnimationFrame(raf); raf = null; }
      visible = false;
      tip!.style.display = "none";
    }

    /** Give the title back to the element and forget it. */
    function release() {
      hideTip();
      if (target && target.isConnected && !target.hasAttribute("title") && held) {
        target.setAttribute("title", held);
      }
      target = null;
      held   = "";
    }

    function findTarget(start: EventTarget | null): HTMLElement | null {
      let n: Element | null = start instanceof Element ? start : null;
      while (n) {
        if (n instanceof HTMLElement) {
          if (n === target) return n;
          const t = n.getAttribute("title");
          if (t && t.trim()) return n;
        }
        n = n.parentElement;
      }
      return null;
    }

    function place() {
      if (!target) return;
      const r = target.getBoundingClientRect();
      tip!.style.visibility = "hidden";
      tip!.style.display    = "block";
      const tw = tip!.offsetWidth;
      const th = tip!.offsetHeight;
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(MARGIN, Math.min(left, window.innerWidth - tw - MARGIN));
      let top = r.bottom + GAP;
      if (top + th > window.innerHeight - MARGIN) top = r.top - th - GAP; // flip above
      top = Math.max(MARGIN, top);
      tip!.style.left       = `${left}px`;
      tip!.style.top        = `${top}px`;
      tip!.style.visibility = "visible";
    }

    function watch() {
      raf = requestAnimationFrame(watch);
      if (!target || !target.isConnected) { release(); return; }
      const r = target.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) { release(); return; }         // hidden / display:none
      const under = document.elementFromPoint(px, py);
      if (!under || !target.contains(under)) { release(); return; }       // pointer left, or covered
      place();                                                            // follow layout shifts
    }

    function show() {
      timer = null;
      if (!target || !held) return;
      tip!.textContent = held;
      visible = true;
      place();
      if (raf === null) raf = requestAnimationFrame(watch);
    }

    function onOver(e: MouseEvent) {
      px = e.clientX; py = e.clientY;
      const el = findTarget(e.target);
      if (el === target) return;
      release();
      if (!el) return;
      const t = el.getAttribute("title");
      if (!t) return;
      target = el;
      held   = t;
      el.removeAttribute("title");          // suppress the native tooltip
      timer = setTimeout(show, SHOW_DELAY);
    }

    function onMove(e: MouseEvent) { px = e.clientX; py = e.clientY; }

    function onOut(e: MouseEvent) {
      if (!target) return;
      const to = e.relatedTarget as Node | null;
      if (!to || !target.contains(to)) release();
    }

    // Anything that means "the user is doing something else now".
    function onDismiss() { if (visible || timer !== null) hideTip(); }

    document.addEventListener("mouseover",   onOver,  true);
    document.addEventListener("mousemove",   onMove,  { capture: true, passive: true });
    document.addEventListener("mouseout",    onOut,   true);
    document.addEventListener("mousedown",   onDismiss, true);
    document.addEventListener("keydown",     onDismiss, true);
    document.addEventListener("wheel",       onDismiss, { capture: true, passive: true });
    document.addEventListener("scroll",      onDismiss, true);
    document.addEventListener("contextmenu", onDismiss, true);
    window.addEventListener("blur",          release);
    document.documentElement.addEventListener("mouseleave", release);

    return () => {
      release();
      document.removeEventListener("mouseover",   onOver,  true);
      document.removeEventListener("mousemove",   onMove,  true);
      document.removeEventListener("mouseout",    onOut,   true);
      document.removeEventListener("mousedown",   onDismiss, true);
      document.removeEventListener("keydown",     onDismiss, true);
      document.removeEventListener("wheel",       onDismiss, true);
      document.removeEventListener("scroll",      onDismiss, true);
      document.removeEventListener("contextmenu", onDismiss, true);
      window.removeEventListener("blur",          release);
      document.documentElement.removeEventListener("mouseleave", release);
    };
  }, []);

  return (
    <div
      ref={tipRef}
      role="tooltip"
      style={{
        display: "none",
        position: "fixed",
        zIndex: 10000,
        pointerEvents: "none",
        maxWidth: 260,
        padding: "4px 8px",
        borderRadius: 6,
        fontSize: 11,
        lineHeight: 1.35,
        background: "var(--idemora-bg-secondary)",
        color: "var(--idemora-text-normal)",
        border: "1px solid var(--idemora-border)",
        boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
      }}
    />
  );
}
