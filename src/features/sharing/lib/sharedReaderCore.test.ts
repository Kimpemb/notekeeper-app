import { describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import {
  sharedReaderCreator,
  type ReaderLoaders,
  type ReaderState,
} from "@/features/sharing/lib/sharedReaderCore";
import type { ShareTreeResult, SharedNote, SharedNoteResult } from "@/features/sharing/lib/sharedLoadResult";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";

const tree: TreeNode = {
  id: "r",
  title: "Root",
  children: [
    { id: "a", title: "A", children: [] },
    { id: "b", title: "B", children: [] },
  ],
};
const treeOk: ShareTreeResult = { ok: true, tree, updated: 1 };

function note(id: string): SharedNote {
  return { id, title: `Note ${id}`, content: "{}", updatedAt: null, ownerId: "o", shareRootId: "r" };
}
const noteOk = (id: string): SharedNoteResult => ({ ok: true, note: note(id) });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function make(over: Partial<ReaderLoaders> = {}) {
  const loaders: ReaderLoaders = {
    tree: async () => treeOk,
    note: async (id) => noteOk(id),
    ...over,
  };
  return createStore<ReaderState>(sharedReaderCreator(loaders));
}

describe("shared reader store (6.4)", () => {
  it("opening a share loads the tree and then the root note", async () => {
    const s = make();
    await s.getState().openShare("r");
    expect(s.getState().treeStatus).toBe("ready");
    expect(s.getState().tree?.id).toBe("r");
    expect(s.getState().noteId).toBe("r");
    expect(s.getState().noteStatus).toBe("ready");
    expect(s.getState().note?.id).toBe("r");
  });

  it("selecting another note loads it and keeps the tree", async () => {
    const s = make();
    await s.getState().openShare("r");
    await s.getState().selectNote("a");
    expect(s.getState().note?.id).toBe("a");
    expect(s.getState().tree?.id).toBe("r");
  });

  it("keeps the previous note on screen while the next one loads", async () => {
    const d = deferred<SharedNoteResult>();
    let first = true;
    const s = make({
      note: (id) => {
        if (first) {
          first = false;
          return Promise.resolve(noteOk(id));
        }
        return d.promise;
      },
    });
    await s.getState().openShare("r");
    const p = s.getState().selectNote("a");
    expect(s.getState().noteStatus).toBe("loading");
    expect(s.getState().note?.id).toBe("r");
    d.resolve(noteOk("a"));
    await p;
    expect(s.getState().note?.id).toBe("a");
  });

  it("a note that is not in the tree is 'gone' and loads nothing", async () => {
    let calls = 0;
    const s = make({
      note: async (id) => {
        calls += 1;
        return noteOk(id);
      },
    });
    await s.getState().openShare("r");
    const before = calls;
    await s.getState().selectNote("zzz");
    expect(s.getState().noteStatus).toBe("gone");
    expect(calls).toBe(before);
  });

  it("ignores a late answer for an older selection", async () => {
    const d1 = deferred<SharedNoteResult>();
    const d2 = deferred<SharedNoteResult>();
    const queue = [d1, d2];
    let first = true;
    const s = make({
      note: (id) => {
        if (first) {
          first = false;
          return Promise.resolve(noteOk(id));
        }
        return queue.shift()!.promise;
      },
    });
    await s.getState().openShare("r");
    const p1 = s.getState().selectNote("a");
    const p2 = s.getState().selectNote("b");
    d2.resolve(noteOk("b"));
    await p2;
    d1.resolve(noteOk("a"));
    await p1;
    expect(s.getState().note?.id).toBe("b");
    expect(s.getState().noteId).toBe("b");
  });

  it("a tree with no access shows no access and clears the note", async () => {
    const s = make({ tree: async () => ({ ok: false, reason: "no_access" }) });
    await s.getState().openShare("r");
    expect(s.getState().treeStatus).toBe("no_access");
    expect(s.getState().note).toBeNull();
  });

  it("a tree failure records offline or other", async () => {
    const off = make({ tree: async () => ({ ok: false, reason: "error", offline: true }) });
    await off.getState().openShare("r");
    expect(off.getState().treeStatus).toBe("error");
    expect(off.getState().treeErrorKind).toBe("offline");
    const other = make({ tree: async () => ({ ok: false, reason: "error", offline: false }) });
    await other.getState().openShare("r");
    expect(other.getState().treeErrorKind).toBe("other");
  });

  it("a note failure records the kind and retryNote loads it again", async () => {
    let fail = true;
    const s = make({
      note: async (id) => (id === "a" && fail ? { ok: false, reason: "error", offline: true } : noteOk(id)),
    });
    await s.getState().openShare("r");
    await s.getState().selectNote("a");
    expect(s.getState().noteStatus).toBe("error");
    expect(s.getState().noteErrorKind).toBe("offline");
    expect(s.getState().note).toBeNull();
    fail = false;
    await s.getState().retryNote();
    expect(s.getState().noteStatus).toBe("ready");
    expect(s.getState().note?.id).toBe("a");
  });

  it("the root note having no access means the whole share has no access", async () => {
    const s = make({ note: async () => ({ ok: false, reason: "no_access" }) });
    await s.getState().openShare("r");
    expect(s.getState().treeStatus).toBe("no_access");
    expect(s.getState().tree).toBeNull();
  });

  it("another note having no access is just 'gone'", async () => {
    const s = make({ note: async (id) => (id === "a" ? { ok: false, reason: "no_access" } : noteOk(id)) });
    await s.getState().openShare("r");
    await s.getState().selectNote("a");
    expect(s.getState().noteStatus).toBe("gone");
    expect(s.getState().treeStatus).toBe("ready");
  });

  it("refresh keeps the note being read when it is still in the tree", async () => {
    const s = make();
    await s.getState().openShare("r");
    await s.getState().selectNote("b");
    await s.getState().refresh();
    expect(s.getState().noteId).toBe("b");
    expect(s.getState().note?.id).toBe("b");
  });

  it("refresh falls back to the root when the note left the share", async () => {
    let current = treeOk;
    const s = make({ tree: async () => current });
    await s.getState().openShare("r");
    await s.getState().selectNote("b");
    current = { ok: true, tree: { id: "r", title: "Root", children: [{ id: "a", title: "A", children: [] }] }, updated: 2 };
    await s.getState().refresh();
    expect(s.getState().noteId).toBe("r");
    expect(s.getState().note?.id).toBe("r");
  });

  it("refresh that finds the access removed leaves nothing stale on screen", async () => {
    let current: ShareTreeResult = treeOk;
    const s = make({ tree: async () => current });
    await s.getState().openShare("r");
    current = { ok: false, reason: "no_access" };
    await s.getState().refresh();
    expect(s.getState().treeStatus).toBe("no_access");
    expect(s.getState().tree).toBeNull();
    expect(s.getState().note).toBeNull();
  });

  it("ignores answers that arrive after a reset", async () => {
    const d = deferred<ShareTreeResult>();
    const s = make({ tree: () => d.promise });
    const p = s.getState().openShare("r");
    s.getState().reset();
    d.resolve(treeOk);
    await p;
    expect(s.getState().tree).toBeNull();
    expect(s.getState().note).toBeNull();
    expect(s.getState().rootId).toBeNull();
  });

  it("opening a different share while the first tree loads ignores the first", async () => {
    const d = deferred<ShareTreeResult>();
    let first = true;
    const s = make({
      tree: (root) => {
        if (first) {
          first = false;
          return d.promise;
        }
        return Promise.resolve({ ok: true, tree: { id: root, title: root, children: [] }, updated: null } as ShareTreeResult);
      },
    });
    const p1 = s.getState().openShare("r1");
    await s.getState().openShare("r2");
    d.resolve({ ok: true, tree: { id: "r1", title: "r1", children: [] }, updated: null });
    await p1;
    expect(s.getState().rootId).toBe("r2");
    expect(s.getState().tree?.id).toBe("r2");
  });
});

describe("shared reader history (6.5)", () => {
  it("visit records history; back and forward walk it", async () => {
    const s = make();
    await s.getState().openShare("r");
    await s.getState().visit("a");
    await s.getState().visit("b");
    expect(s.getState().noteId).toBe("b");
    await s.getState().back();
    expect(s.getState().noteId).toBe("a");
    await s.getState().back();
    expect(s.getState().noteId).toBe("r");
    expect(s.getState().backStack).toEqual([]);
    await s.getState().forward();
    expect(s.getState().noteId).toBe("a");
    expect(s.getState().note?.id).toBe("a");
  });

  it("a new visit clears forward", async () => {
    const s = make();
    await s.getState().openShare("r");
    await s.getState().visit("a");
    await s.getState().back();
    await s.getState().visit("b");
    expect(s.getState().forwardStack).toEqual([]);
  });

  it("visiting the current note changes nothing; opening a share starts clean", async () => {
    const s = make();
    await s.getState().openShare("r");
    await s.getState().visit("r");
    expect(s.getState().backStack).toEqual([]);
    await s.getState().visit("a");
    await s.getState().openShare("r");
    expect(s.getState().backStack).toEqual([]);
    expect(s.getState().forwardStack).toEqual([]);
  });

  it("refresh drops history entries that left the share", async () => {
    let t: ShareTreeResult = treeOk;
    const s = make({ tree: async () => t });
    await s.getState().openShare("r");
    await s.getState().visit("a");
    await s.getState().visit("b");
    t = { ok: true, tree: { ...tree, children: [{ id: "b", title: "B", children: [] }] }, updated: 2 };
    await s.getState().refresh();
    expect(s.getState().backStack).toEqual(["r"]);
    expect(s.getState().noteId).toBe("b");
  });
});
