// src/lib/idleGate.ts
//
// Background work (startup jobs, maintenance) should not compete with someone who is
// typing or clicking. Await whenUserIdle() between jobs: it resolves once there has
// been no keyboard, mouse or scroll input for `quietMs`, or after `maxWaitMs` so a
// busy user can't hold background work off forever.

let lastInput = 0;

if (typeof window !== "undefined") {
  const mark = () => { lastInput = Date.now(); };
  for (const type of ["keydown", "pointerdown", "wheel"]) {
    window.addEventListener(type, mark, { capture: true, passive: true });
  }
}

export async function whenUserIdle(quietMs = 1500, maxWaitMs = 15000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const wait = lastInput + quietMs - Date.now();
    if (wait <= 0 || Date.now() >= deadline) return;
    await new Promise((resolve) => setTimeout(resolve, Math.min(wait, deadline - Date.now())));
  }
}
