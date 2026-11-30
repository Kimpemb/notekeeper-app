// src/features/sharing/lib/publishShareCore.test.ts
import { describe, expect, it } from "vitest";
import { mapShareError, pushInOrder, type PushStatus } from "@/features/sharing/lib/publishShareCore";

const noSleep = async () => {};

describe("pushInOrder", () => {
  it("pushes everything in the given order", async () => {
    const seen: string[] = [];
    const run = await pushInOrder(["a", "b", "c"], async (id) => (seen.push(id), "pushed"), noSleep);
    expect(seen).toEqual(["a", "b", "c"]);
    expect(run).toEqual({ done: ["a", "b", "c"], failed: [] });
  });

  it("counts in_sync as done", async () => {
    const run = await pushInOrder(["a"], async () => "in_sync", noSleep);
    expect(run.done).toEqual(["a"]);
  });

  it("retries a busy note and succeeds", async () => {
    let calls = 0;
    const run = await pushInOrder(["a"], async () => (++calls < 3 ? "busy" : "pushed"), noSleep);
    expect(calls).toBe(3);
    expect(run.done).toEqual(["a"]);
  });

  it("gives up on a note that stays busy", async () => {
    let calls = 0;
    const run = await pushInOrder(["a", "b"], async () => (calls++, "busy"), noSleep);
    expect(calls).toBe(4);
    expect(run.failed).toEqual([
      { id: "a", status: "busy" },
      { id: "b", status: "skipped" },
    ]);
  });

  it("stops at the first failure and marks the rest skipped", async () => {
    const seen: string[] = [];
    const status = (id: string): PushStatus => (id === "b" ? "failed" : "pushed");
    const run = await pushInOrder(["a", "b", "c", "d"], async (id) => (seen.push(id), status(id)), noSleep);
    expect(seen).toEqual(["a", "b"]);
    expect(run.done).toEqual(["a"]);
    expect(run.failed).toEqual([
      { id: "b", status: "failed" },
      { id: "c", status: "skipped" },
      { id: "d", status: "skipped" },
    ]);
  });

  it("does not retry remote_ahead", async () => {
    let calls = 0;
    await pushInOrder(["a"], async () => (calls++, "remote_ahead"), noSleep);
    expect(calls).toBe(1);
  });
});

describe("mapShareError", () => {
  it.each([
    ["not_signed_in"],
    ["not_owner"],
    ["inside_another_share"],
    ["too_many_notes"],
  ])("recognises %s", (word) => {
    expect(mapShareError({ message: word }).code).toBe(word);
  });

  it("parses the counts of tree_not_shareable", () => {
    const e = mapShareError({
      message: "tree_not_shareable",
      details: JSON.stringify({ total: 5, ai_excluded: 1, source_type_null: 2 }),
    });
    expect(e.code).toBe("tree_not_shareable");
    expect(e.counts).toEqual({ total: 5, ai_excluded: 1, source_type_null: 2 });
  });

  it("survives broken detail text", () => {
    expect(mapShareError({ message: "tree_not_shareable", details: "oops" }).counts).toBeNull();
  });

  it("calls anything else a server error", () => {
    expect(mapShareError({ message: "boom" }).code).toBe("server_error");
    expect(mapShareError({}).code).toBe("server_error");
  });
});
