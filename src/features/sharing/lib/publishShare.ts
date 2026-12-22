// src/features/sharing/lib/publishShare.ts
//
// M4.3b + M4.4b: Publish all, then sync the copy, share it, and sync the mirror tables. LIVE
// (supabase, stores). No UI yet.
// Dev console: const m = await import('/src/features/sharing/lib/publishShare.ts')
//              await m.publishAndShare('<source root note id>')
// Never import this file from a test.
//
// Order: (1) write the copy locally and record the local mirror (publishLive), (2) push the
// container and every copy note, parents first, through the ordinary push, (3) call share_note
// on the root copy, (4) send the mirror rows to the hosted publish_* tables. share_note needs
// the notes on the server with source_type = 'note'. It is safe to call again on an already
// shared root (it re-flags the tree and skips existing grants).

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { pushToHostedSync } from "@/features/sync/lib/pushToHostedSync";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { publishAll, type PublishOutcome } from "@/features/sharing/lib/publishLive";
import { pushMirror } from "@/features/sharing/lib/mirrorSyncLive";
import { flushSourceTree } from "@/features/sharing/lib/flushSourcesLive";
import {
  mapShareError,
  pushInLevels,
  type ShareErrorInfo,
} from "@/features/sharing/lib/publishShareCore";

type PublishOk = Extract<PublishOutcome, { ok: true }>;

/** What a share is doing right now, for the dialog's progress line. */
export type ShareProgress =
  | { stage: "preparing" }
  | { stage: "uploading"; done: number; total: number }
  | { stage: "access" };

export interface MirrorResult {
  synced: boolean;
  error: string | null;
}

export type PublishShareOutcome =
  | { ok: false; reason: Exclude<PublishOutcome, { ok: true }>["reason"] | "sync_paused" }
  | { ok: false; reason: "push_incomplete"; published: PublishOk; notSent: string[] }
  | { ok: false; reason: "share_failed"; published: PublishOk; error: ShareErrorInfo }
  | {
      ok: true;
      published: PublishOk;
      share: { notes: number; grantsAdded: number; grantsTotal: number };
      /**
       * The hosted mirror now finishes in the background, so these are what is known when the
       * share returns: always synced / no error. Wait for mirrorDone to learn the real result.
       */
      mirrorSynced: boolean;
      mirrorError: string | null;
      /** Settles when the background mirror sync ends. Never rejects. Publish again to retry a failure. */
      mirrorDone: Promise<MirrorResult>;
      /** Open source notes whose unsaved edits could not be confirmed saved before publishing (Q21). Usually empty. */
      unflushed: string[];
    };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Notes at the same depth are pushed together, this many at a time. Each push is several
// network round trips, so one at a time made big trees slow on a distant connection.
const PUSH_CONCURRENCY = 5;
const PARENT_CHUNK = 400;

async function loadShape(
  ids: readonly string[]
): Promise<{ parents: Map<string, string | null>; sizes: Map<string, number> }> {
  const db = await getDb();
  const parents = new Map<string, string | null>();
  const sizes = new Map<string, number>();
  for (let i = 0; i < ids.length; i += PARENT_CHUNK) {
    const part = ids.slice(i, i + PARENT_CHUNK);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    const rows = await db.select<{ id: string; parent_id: string | null; size: number }[]>(
      `SELECT id, parent_id, length(content) AS size FROM notes WHERE id IN (${marks})`,
      part
    );
    for (const r of rows) {
      parents.set(r.id, r.parent_id);
      sizes.set(r.id, r.size ?? 0);
    }
  }
  return { parents, sizes };
}

export async function publishAndShare(
  rootId: string,
  opts: { userIds?: string[]; onProgress?: (p: ShareProgress) => void } = {}
): Promise<PublishShareOutcome> {
  const progress = (p: ShareProgress) => {
    try {
      opts.onProgress?.(p);
    } catch {
      // a broken progress listener must never stop a share
    }
  };
  progress({ stage: "preparing" });
  // A fresh device must not push while the vault gate is closed (same rule as the drain).
  if (!(await isVaultGateOpen())) return { ok: false, reason: "sync_paused" };

  // Q21: save edits still sitting in open editors, so the copy is built from what the author sees.
  const t0 = Date.now();
  const flush = await flushSourceTree(rootId);
  const t1 = Date.now();

  const published = await publishAll(rootId);
  if (!published.ok) return published;
  const t2 = Date.now();

  const pushIds = [...published.pushOrder, ...published.orphans.trashed];
  const shape = await loadShape(pushIds);
  let uploaded = 0;
  progress({ stage: "uploading", done: 0, total: pushIds.length });
  const perNote: { id: string; ms: number }[] = [];
  const tPush = Date.now();
  const run = await pushInLevels(
    pushIds,
    shape.parents,
    PUSH_CONCURRENCY,
    async (id) => {
      const t = Date.now();
      const status = await pushToHostedSync(id);
      perNote.push({ id, ms: Date.now() - t });
      // "busy" notes are retried by pushInLevels, so only count a note once it is settled
      if (status !== "busy") progress({ stage: "uploading", done: ++uploaded, total: pushIds.length });
      return status;
    },
    sleep
  );
  const t3 = Date.now();
  if (run.failed.length > 0) {
    return { ok: false, reason: "push_incomplete", published, notSent: run.failed.map((f) => f.id) };
  }

  progress({ stage: "access" });
  const { data, error } = await supabase.rpc("share_note", {
    p_root_id: published.rootCopyId,
    p_user_ids: opts.userIds ?? [],
  });
  if (error) {
    return { ok: false, reason: "share_failed", published, error: mapShareError(error) };
  }

  const t4 = Date.now();

  // The mirror only helps a second device of the owner; the recipient needs nothing from it. So it
  // finishes in the background and the dialog can say "Shared" about a second sooner.
  const mirrorDone: Promise<MirrorResult> = pushMirror(published.rootCopyId).then(
    () => ({ synced: true, error: null }),
    (err) => {
      const error = err instanceof Error ? err.message : String(err);
      console.warn("[publish] mirror sync failed:", error);
      return { synced: false, error };
    }
  );
  void mirrorDone.then(() => console.info(`[publish] mirror finished ${Date.now() - t4}ms after the share returned`));

  const slowest = [...perNote]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 5)
    .map((n) => `${n.id.slice(0, 6)} ${n.ms}ms ${Math.round((shape.sizes.get(n.id) ?? 0) / 1024)}KB`);
  const totalKb = Math.round([...shape.sizes.values()].reduce((a, b) => a + b, 0) / 1024);
  console.info(
    `[publish] ${pushIds.length} notes, ${totalKb}KB | flush ${t1 - t0}ms, write copies ${t2 - t1}ms, load ${tPush - t2}ms, push ${t3 - tPush}ms, share rpc ${t4 - t3}ms | slowest: ${slowest.join("; ")}`
  );

  const r = (data ?? {}) as { notes?: number; grants_added?: number; grants_total?: number };
  return {
    ok: true,
    published,
    share: { notes: r.notes ?? 0, grantsAdded: r.grants_added ?? 0, grantsTotal: r.grants_total ?? 0 },
    mirrorSynced: true,
    mirrorError: null,
    mirrorDone,
    unflushed: flush.unconfirmed,
  };
}
