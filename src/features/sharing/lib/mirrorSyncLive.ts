// src/features/sharing/lib/mirrorSyncLive.ts
//
// M4.4b: keeps the hosted publish_shares / publish_links / publish_block_map in step with the
// local mirror (publishMirror.ts). LIVE (supabase). Never import this file from a test.
//
//   pushMirror(rootCopyId)  after a successful share: send what differs (see mirrorDiff.ts)
//   pullPublishMirror()     on a new-device download: copy the hosted rows into the local mirror
//
// The hosted state column is never written by the push (Unlink owns it), so a stale device
// cannot flip an unlinked share back to linked. Needs migration D on the server (grants).

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import {
  batchBlockDeletes,
  diffMirror,
  isEmptyDiff,
  type BlockRowT,
  type LinkRow,
  type MirrorSide,
  type ShareRow,
} from "@/features/sharing/lib/mirrorDiff";
import { pullLinksUpsertSql, valuesPlaceholders } from "@/features/sharing/lib/publishMirror";
import { useCopyIdStore } from "@/features/sharing/store/useCopyIdStore";

const PAGE = 1000;
const ID_CHUNK = 100;
// Block rows removed per request, and how many such requests run together.
const DELETE_BLOCKS_PER_REQUEST = 50;
const DELETE_CONCURRENCY = 4;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function fail(what: string, err: { code?: string; message: string }): never {
  throw new Error(`mirror ${what} failed (${err.code ?? "?"}): ${err.message}`);
}

/** All rows of a hosted query, 1000 at a time. */
async function fetchPaged<T>(
  run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message: string } | null }>,
  what: string
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) fail(what, error);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

async function readLocal(rootCopyId: string): Promise<MirrorSide> {
  const db = await getDb();
  const shares = await db.select<ShareRow[]>(
    `SELECT root_copy_id, owner_id, source_root_id FROM publish_shares WHERE root_copy_id = $1`,
    [rootCopyId]
  );
  const links = await db.select<LinkRow[]>(
    `SELECT copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision
     FROM publish_links WHERE root_copy_id = $1`,
    [rootCopyId]
  );
  const blocks: BlockRowT[] = [];
  for (const part of chunks(links.map((l) => l.copy_note_id), ID_CHUNK)) {
    const marks = valuesPlaceholders(part.length, 1).replace(/[()]/g, "");
    blocks.push(
      ...(await db.select<BlockRowT[]>(
        `SELECT copy_note_id, source_block_id, copy_block_id FROM publish_block_map WHERE copy_note_id IN (${marks})`,
        part
      ))
    );
  }
  return { share: shares[0] ?? null, links, blocks };
}

async function readHosted(rootCopyId: string): Promise<MirrorSide> {
  const { data: shareRows, error: shareErr } = await supabase
    .from("publish_shares")
    .select("root_copy_id, owner_id, source_root_id")
    .eq("root_copy_id", rootCopyId);
  if (shareErr) fail("read of publish_shares", shareErr);

  const links = await fetchPaged<LinkRow>(
    (from, to) =>
      supabase
        .from("publish_links")
        .select("copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision")
        .eq("root_copy_id", rootCopyId)
        .order("copy_note_id")
        .range(from, to),
    "read of publish_links"
  );

  const blocks: BlockRowT[] = [];
  for (const part of chunks(links.map((l) => l.copy_note_id), ID_CHUNK)) {
    blocks.push(
      ...(await fetchPaged<BlockRowT>(
        (from, to) =>
          supabase
            .from("publish_block_map")
            .select("copy_note_id, source_block_id, copy_block_id")
            .in("copy_note_id", part)
            .order("copy_note_id")
            .order("source_block_id")
            .range(from, to),
        "read of publish_block_map"
      ))
    );
  }
  return { share: ((shareRows ?? [])[0] as ShareRow | undefined) ?? null, links, blocks };
}

export interface MirrorPushSummary {
  links: number;
  blocks: number;
  deletedLinks: number;
  deletedBlocks: number;
}

/** Makes the hosted rows of one share match the local mirror. Throws on the first server error. */
export async function pushMirror(rootCopyId: string): Promise<MirrorPushSummary> {
  const local = await readLocal(rootCopyId);
  if (!local.share) throw new Error("mirror push: no local share row for " + rootCopyId);
  const hosted = await readHosted(rootCopyId);
  const d = diffMirror(local, hosted);
  const summary: MirrorPushSummary = {
    links: d.upsertLinks.length,
    blocks: d.upsertBlocks.length,
    deletedLinks: d.deleteLinkIds.length,
    deletedBlocks: d.deleteBlocks.length,
  };
  if (isEmptyDiff(d)) return summary;

  // Order matters: the share row first (links refer to it), then links, then block rows.
  // `state` is left out on purpose: a new row gets the column default, an existing row keeps it.
  if (d.upsertShare) {
    const { error } = await supabase.from("publish_shares").upsert(
      {
        root_copy_id: local.share.root_copy_id,
        owner_id: local.share.owner_id,
        source_root_id: local.share.source_root_id,
      },
      { onConflict: "root_copy_id" }
    );
    if (error) fail("write of publish_shares", error);
  }
  for (const part of chunks(d.upsertLinks, PAGE)) {
    const { error } = await supabase.from("publish_links").upsert(part, { onConflict: "copy_note_id" });
    if (error) fail("write of publish_links", error);
  }
  for (const part of chunks(d.upsertBlocks, PAGE)) {
    const { error } = await supabase
      .from("publish_block_map")
      .upsert(part, { onConflict: "copy_note_id,source_block_id" });
    if (error) fail("write of publish_block_map", error);
  }

  // Deletions last, so an interrupted run never leaves the hosted side with less than before.
  // One request per group of blocks (not one per block): hundreds of single deletes took
  // tens of seconds, because each is a full round trip to the server.
  const deleteBatches = batchBlockDeletes(d.deleteBlocks, DELETE_BLOCKS_PER_REQUEST);
  let nextBatch = 0;
  const deleteWorker = async () => {
    while (nextBatch < deleteBatches.length) {
      const batch = deleteBatches[nextBatch++];
      const { error } = await supabase
        .from("publish_block_map")
        .delete()
        .eq("copy_note_id", batch.copy_note_id)
        .in("source_block_id", batch.source_block_ids);
      if (error) fail("delete of publish_block_map", error);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(DELETE_CONCURRENCY, deleteBatches.length) }, deleteWorker)
  );
  for (const part of chunks(d.deleteLinkIds, ID_CHUNK)) {
    const { error } = await supabase.from("publish_links").delete().in("copy_note_id", part);
    if (error) fail("delete of publish_links", error);
  }
  return summary;
}

export interface MirrorPullSummary {
  shares: number;
  links: number;
  blocks: number;
}

/**
 * New-device download: copy every hosted share, link and block row of this account into the
 * local mirror, so this device knows which notes are published copies (and can hide them).
 * Replaces rows with the same key; never deletes local rows.
 */
export async function pullPublishMirror(): Promise<MirrorPullSummary> {
  const db = await getDb();

  const shares = await fetchPaged<{ root_copy_id: string; owner_id: string; source_root_id: string | null; state: string; created_at: string }>(
    (from, to) =>
      supabase
        .from("publish_shares")
        .select("root_copy_id, owner_id, source_root_id, state, created_at")
        .order("root_copy_id")
        .range(from, to),
    "read of publish_shares"
  );
  for (const s of shares) {
    await db.execute(
      `INSERT OR REPLACE INTO publish_shares (root_copy_id, owner_id, source_root_id, state, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [s.root_copy_id, s.owner_id, s.source_root_id, s.state, Date.parse(s.created_at) || Date.now()]
    );
  }

  const links = await fetchPaged<LinkRow>(
    (from, to) =>
      supabase
        .from("publish_links")
        .select("copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision")
        .order("copy_note_id")
        .range(from, to),
    "read of publish_links"
  );
  for (const part of chunks(links, 100)) {
    const params: unknown[] = [];
    for (const l of part) {
      params.push(l.copy_note_id, l.root_copy_id, l.owner_id, l.source_note_id, l.last_published_source_revision);
    }
    await db.execute(pullLinksUpsertSql(part.length), params);
  }

  const blocks = await fetchPaged<BlockRowT>(
    (from, to) =>
      supabase
        .from("publish_block_map")
        .select("copy_note_id, source_block_id, copy_block_id")
        .order("copy_note_id")
        .order("source_block_id")
        .range(from, to),
    "read of publish_block_map"
  );
  for (const part of chunks(blocks, 100)) {
    const params: unknown[] = [];
    for (const b of part) params.push(b.copy_note_id, b.source_block_id, b.copy_block_id);
    await db.execute(
      `INSERT OR REPLACE INTO publish_block_map (copy_note_id, source_block_id, copy_block_id)
       VALUES ${valuesPlaceholders(part.length, 3)}`,
      params
    );
  }
  await useCopyIdStore.getState().load();
  return { shares: shares.length, links: links.length, blocks: blocks.length };
}
