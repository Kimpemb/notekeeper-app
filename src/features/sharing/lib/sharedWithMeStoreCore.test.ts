import { describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import {
  sharedWithMeCreator,
  type ListLoader,
  type SharedWithMeState,
} from "@/features/sharing/lib/sharedWithMeStoreCore";
import type { SharedListResult } from "@/features/sharing/lib/sharedLoadResult";
import type { SharedShare } from "@/features/sharing/lib/sharedRows";

function share(rootId: string): SharedShare {
  return {
    rootId,
    title: `Note ${rootId}`,
    ownerId: "owner",
    role: "read",
    authorHandle: "amy",
    authorName: null,
    authorText: "@amy",
    byText: "by @amy",
    updatedAt: 1,
    updatedText: "Updated 1 Jan 1970",
    viaTeams: [],
    viaText: "",
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function make(loader: ListLoader) {
  return createStore<SharedWithMeState>(sharedWithMeCreator(loader));
}

const ok = (...ids: string[]): SharedListResult => ({ ok: true, items: ids.map(share) });

describe("shared-with-me store (6.3)", () => {
  it("starts idle and empty", () => {
    const s = make(async () => ok());
    expect(s.getState().status).toBe("idle");
    expect(s.getState().items).toEqual([]);
  });

  it("is loading while the loader runs, then ready with the rows", async () => {
    const d = deferred<SharedListResult>();
    const s = make(() => d.promise);
    const p = s.getState().load();
    expect(s.getState().status).toBe("loading");
    d.resolve(ok("a", "b"));
    await p;
    expect(s.getState().status).toBe("ready");
    expect(s.getState().items.map((i) => i.rootId)).toEqual(["a", "b"]);
  });

  it("an empty list is ready with no rows", async () => {
    const s = make(async () => ok());
    await s.getState().load();
    expect(s.getState().status).toBe("ready");
    expect(s.getState().items).toEqual([]);
  });

  it("an offline failure is an error of kind offline and clears the rows", async () => {
    let next: SharedListResult = ok("a");
    const s = make(async () => next);
    await s.getState().load();
    next = { ok: false, reason: "error", offline: true };
    await s.getState().load();
    expect(s.getState().status).toBe("error");
    expect(s.getState().errorKind).toBe("offline");
    expect(s.getState().items).toEqual([]);
  });

  it("any other failure is an error of kind other", async () => {
    const s = make(async () => ({ ok: false, reason: "error", offline: false }));
    await s.getState().load();
    expect(s.getState().errorKind).toBe("other");
  });

  it("a loader that throws becomes an error of kind other", async () => {
    const s = make(async () => {
      throw new Error("boom");
    });
    await s.getState().load();
    expect(s.getState().status).toBe("error");
    expect(s.getState().errorKind).toBe("other");
  });

  it("keeps the rows while a refresh runs, and the selection if the share is still there", async () => {
    const d = deferred<SharedListResult>();
    let first = true;
    const s = make(() => {
      if (first) {
        first = false;
        return Promise.resolve(ok("a", "b"));
      }
      return d.promise;
    });
    await s.getState().load();
    s.getState().select("b");
    const p = s.getState().load();
    expect(s.getState().status).toBe("loading");
    expect(s.getState().items).toHaveLength(2);
    d.resolve(ok("b"));
    await p;
    expect(s.getState().selectedRootId).toBe("b");
  });

  it("drops the selection when the share disappears at refresh", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    expect(s.getState().selectedRootId).toBeNull();
    expect(s.getState().items.map((i) => i.rootId)).toEqual(["b"]);
  });

  it("select ignores an id that is not in the list", async () => {
    const s = make(async () => ok("a"));
    await s.getState().load();
    s.getState().select("zzz");
    expect(s.getState().selectedRootId).toBeNull();
  });

  it("ignores a late answer from an older load (6.3-C)", async () => {
    const d1 = deferred<SharedListResult>();
    const d2 = deferred<SharedListResult>();
    const queue = [d1, d2];
    const s = make(() => queue.shift()!.promise);
    const p1 = s.getState().load();
    const p2 = s.getState().load();
    d2.resolve(ok("new"));
    await p2;
    d1.resolve(ok("old"));
    await p1;
    expect(s.getState().items.map((i) => i.rootId)).toEqual(["new"]);
    expect(s.getState().status).toBe("ready");
  });

  it("ignores an answer that arrives after a reset (view closed)", async () => {
    const d = deferred<SharedListResult>();
    const s = make(() => d.promise);
    const p = s.getState().load();
    s.getState().reset();
    d.resolve(ok("late"));
    await p;
    expect(s.getState().status).toBe("idle");
    expect(s.getState().items).toEqual([]);
  });

  it("reset clears everything", async () => {
    const s = make(async () => ok("a"));
    await s.getState().load();
    s.getState().select("a");
    s.getState().reset();
    expect(s.getState().status).toBe("idle");
    expect(s.getState().items).toEqual([]);
    expect(s.getState().selectedRootId).toBeNull();
    expect(s.getState().errorKind).toBeNull();
  });
});

describe("lost access (6.6-A)", () => {
  it("remembers the open share when a refresh finds it gone", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    expect(s.getState().selectedRootId).toBeNull();
    expect(s.getState().lostRootId).toBe("a");
  });

  it("does not set it when the open share is still there, or when nothing was open", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    expect(s.getState().lostRootId).toBeNull();
    s.getState().select("a");
    await s.getState().load();
    expect(s.getState().lostRootId).toBeNull();
    next = ok("b");
    s.getState().reset();
    await s.getState().load();
    expect(s.getState().lostRootId).toBeNull();
  });

  it("keeps it across another refresh while the share is still gone", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    await s.getState().load();
    expect(s.getState().lostRootId).toBe("a");
  });

  it("clears it when the share comes back", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    next = ok("a", "b");
    await s.getState().load();
    expect(s.getState().lostRootId).toBeNull();
  });

  it("clears it when another share is picked", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    s.getState().select("b");
    expect(s.getState().lostRootId).toBeNull();
    expect(s.getState().selectedRootId).toBe("b");
  });

  it("a failed refresh shows the error, not the lost-access sentence", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = { ok: false, reason: "error", offline: true };
    await s.getState().load();
    expect(s.getState().status).toBe("error");
    expect(s.getState().lostRootId).toBeNull();
  });

  it("reset clears it", async () => {
    let next: SharedListResult = ok("a", "b");
    const s = make(async () => next);
    await s.getState().load();
    s.getState().select("a");
    next = ok("b");
    await s.getState().load();
    s.getState().reset();
    expect(s.getState().lostRootId).toBeNull();
  });
});
