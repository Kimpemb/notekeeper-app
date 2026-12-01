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

import { supabase } from "@/features/sync/db/supabaseClient";
import { pushToHostedSync } from "@/features/sync/lib/pushToHostedSync";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { publishAll, type PublishOutcome } from "@/features/sharing/lib/publishLive";
import { pushMirror } from "@/features/sharing/lib/mirrorSyncLive";
import { flushSourceTree } from "@/features/sharing/lib/flushSourcesLive";
import {
  mapShareError,
  pushInOrder,
  type ShareErrorInfo,
} from "@/features/sharing/lib/publishShareCore";

type PublishOk = Extract<PublishOutcome, { ok: true }>;

export type PublishShareOutcome =
  | { ok: false; reason: Exclude<PublishOutcome, { ok: true }>["reason"] | "sync_paused" }
  | { ok: false; reason: "push_incomplete"; published: PublishOk; notSent: string[] }
  | { ok: false; reason: "share_failed"; published: PublishOk; error: ShareErrorInfo }
  | {
      ok: true;
      published: PublishOk;
      share: { notes: number; grantsAdded: number; grantsTotal: number };
      /** False when the hosted mirror could not be updated (the share itself worked). Publish again to retry. */
      mirrorSynced: boolean;
      mirrorError: string | null;
      /** Open source notes whose unsaved edits could not be confirmed saved before publishing (Q21). Usually empty. */
      unflushed: string[];
    };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function publishAndShare(
  rootId: string,
  opts: { userIds?: string[] } = {}
): Promise<PublishShareOutcome> {
  // A fresh device must not push while the vault gate is closed (same rule as the drain).
  if (!(await isVaultGateOpen())) return { ok: false, reason: "sync_paused" };

  // Q21: save edits still sitting in open editors, so the copy is built from what the author sees.
  const flush = await flushSourceTree(rootId);

  const published = await publishAll(rootId);
  if (!published.ok) return published;

  const run = await pushInOrder(
    [...published.pushOrder, ...published.orphans.trashed],
    (id) => pushToHostedSync(id),
    sleep
  );
  if (run.failed.length > 0) {
    return { ok: false, reason: "push_incomplete", published, notSent: run.failed.map((f) => f.id) };
  }

  const { data, error } = await supabase.rpc("share_note", {
    p_root_id: published.rootCopyId,
    p_user_ids: opts.userIds ?? [],
  });
  if (error) {
    return { ok: false, reason: "share_failed", published, error: mapShareError(error) };
  }

  let mirrorSynced = true;
  let mirrorError: string | null = null;
  try {
    await pushMirror(published.rootCopyId);
  } catch (err) {
    mirrorSynced = false;
    mirrorError = err instanceof Error ? err.message : String(err);
    console.warn("[publish] mirror sync failed:", mirrorError);
  }

  const r = (data ?? {}) as { notes?: number; grants_added?: number; grants_total?: number };
  return {
    ok: true,
    published,
    share: { notes: r.notes ?? 0, grantsAdded: r.grants_added ?? 0, grantsTotal: r.grants_total ?? 0 },
    mirrorSynced,
    mirrorError,
    unflushed: flush.unconfirmed,
  };
}
