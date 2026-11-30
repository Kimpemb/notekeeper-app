// src/features/sharing/lib/mirrorDiff.ts
//
// M4.4a: PURE comparison of one share's local mirror with its hosted copy. No DB, no network
// (node-testable). mirrorSyncLive.ts reads both sides, calls diffMirror and applies the result,
// so a republish of an unchanged share sends nothing.

export interface ShareRow {
  root_copy_id: string;
  owner_id: string;
  source_root_id: string | null;
}

export interface LinkRow {
  copy_note_id: string;
  root_copy_id: string;
  owner_id: string;
  source_note_id: string;
  last_published_source_revision: number;
}

export interface BlockKey {
  copy_note_id: string;
  source_block_id: string;
}

export interface BlockRowT extends BlockKey {
  copy_block_id: string;
}

export interface MirrorSide {
  share: ShareRow | null;
  links: LinkRow[];
  blocks: BlockRowT[];
}

export interface MirrorDiff {
  /** True when the hosted share row is missing or its source_root_id differs. */
  upsertShare: boolean;
  upsertLinks: LinkRow[];
  upsertBlocks: BlockRowT[];
  /** Hosted links the local mirror no longer has. */
  deleteLinkIds: string[];
  /** Hosted block rows the local mirror no longer has (includes those of deleted links). */
  deleteBlocks: BlockKey[];
}

const bkey = (k: BlockKey): string => `${k.copy_note_id}\u0000${k.source_block_id}`;

/** What must change on the hosted side so it matches the local side. Local wins. */
export function diffMirror(local: MirrorSide, hosted: MirrorSide): MirrorDiff {
  const upsertShare =
    local.share !== null &&
    (hosted.share === null ||
      hosted.share.source_root_id !== local.share.source_root_id ||
      hosted.share.owner_id !== local.share.owner_id);

  const hostedLinks = new Map(hosted.links.map((l) => [l.copy_note_id, l]));
  const upsertLinks = local.links.filter((l) => {
    const h = hostedLinks.get(l.copy_note_id);
    return (
      !h ||
      h.root_copy_id !== l.root_copy_id ||
      h.source_note_id !== l.source_note_id ||
      h.last_published_source_revision !== l.last_published_source_revision
    );
  });
  const localLinkIds = new Set(local.links.map((l) => l.copy_note_id));
  const deleteLinkIds = hosted.links.map((l) => l.copy_note_id).filter((id) => !localLinkIds.has(id));

  const hostedBlocks = new Map(hosted.blocks.map((b) => [bkey(b), b]));
  const upsertBlocks = local.blocks.filter((b) => hostedBlocks.get(bkey(b))?.copy_block_id !== b.copy_block_id);
  const localBlockKeys = new Set(local.blocks.map(bkey));
  const deleteBlocks = hosted.blocks
    .filter((b) => !localBlockKeys.has(bkey(b)))
    .map((b) => ({ copy_note_id: b.copy_note_id, source_block_id: b.source_block_id }));

  return { upsertShare, upsertLinks, upsertBlocks, deleteLinkIds, deleteBlocks };
}

export function isEmptyDiff(d: MirrorDiff): boolean {
  return (
    !d.upsertShare &&
    d.upsertLinks.length === 0 &&
    d.upsertBlocks.length === 0 &&
    d.deleteLinkIds.length === 0 &&
    d.deleteBlocks.length === 0
  );
}
