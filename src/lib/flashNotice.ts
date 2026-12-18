// src/lib/flashNotice.ts
//
// A small "Copied" style message in the bottom-right corner. Self-contained (no store, no
// React tree), so any module can call it. Calling again replaces the message and restarts
// the timer.

let el: HTMLDivElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export function flashNotice(message: string, ms = 1800): void {
  if (typeof document === "undefined") return;
  if (!el) {
    el = document.createElement("div");
    el.setAttribute("role", "status");
    el.className =
      "fixed bottom-4 right-4 z-50 px-3 py-2 rounded-lg bg-idemora-bg-secondary border border-idemora-border text-idemora-text-muted shadow-lg text-sm pointer-events-none";
  }
  el.textContent = message;
  if (!el.isConnected) document.body.appendChild(el);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { el?.remove(); timer = null; }, ms);
}
