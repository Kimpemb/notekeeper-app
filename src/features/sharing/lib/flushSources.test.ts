// src/features/sharing/lib/flushSources.test.ts
import { describe, expect, it, vi } from "vitest";
import { flushOpenSources, FLUSH_PAUSE_MS, type FlushDeps } from "@/features/sharing/lib/flushSources";

function deps(open: Record<string, number>, saved: Record<string, boolean> = {}) {
  const calls: string[] = [];
  const d: FlushDeps = {
    openCount: (id) => open[id] ?? 0,
    requestSave: vi.fn(() => { calls.push("request"); }),
    sleep: vi.fn(async (ms: number) => { calls.push(`sleep:${ms}`); }),
    waitForSaves: vi.fn(async (id: string) => { calls.push(`wait:${id}`); return saved[id] ?? true; }),
  };
  return { d, calls };
}

describe("flushOpenSources", () => {
  it("does nothing when no source note is open", async () => {
    const { d, calls } = deps({});
    const r = await flushOpenSources(["a", "b"], d);
    expect(r).toEqual({ checked: [], unconfirmed: [] });
    expect(calls).toEqual([]);
  });

  it("requests a save, pauses, then waits only for open notes, in that order", async () => {
    const { d, calls } = deps({ b: 1 });
    const r = await flushOpenSources(["a", "b", "c"], d);
    expect(r).toEqual({ checked: ["b"], unconfirmed: [] });
    expect(calls).toEqual(["request", `sleep:${FLUSH_PAUSE_MS}`, "wait:b"]);
  });

  it("reports notes whose save could not be confirmed", async () => {
    const { d } = deps({ a: 1, b: 2 }, { b: false });
    const r = await flushOpenSources(["a", "b"], d);
    expect(r.checked).toEqual(["a", "b"]);
    expect(r.unconfirmed).toEqual(["b"]);
  });

  it("asks for the save once however many notes are open", async () => {
    const { d } = deps({ a: 1, b: 1 });
    await flushOpenSources(["a", "b"], d);
    expect(d.requestSave).toHaveBeenCalledTimes(1);
  });
});
