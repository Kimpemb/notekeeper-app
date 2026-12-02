// src/features/sync/lib/noteFlags.ts
//
// Pure rules for the two columns the sync paths used to drop (Q16, Q17):
// `rag_excluded` (AI exclusion, the app's only "must not leave my vault" marker) and
// `source_type`. Kept apart from the live files so a test can pin the rules.

export interface FlagSide {
  rag_excluded?: number | boolean | null;
  source_type?: string | null;
}

export interface MergedFlags {
  ragExcluded: boolean;
  sourceType: string;
}

const isOn = (v: number | boolean | null | undefined): boolean => v === true || v === 1;

/**
 * Q16: a conflict copy or a restored note inherits from every side we can see.
 * Excluded if ANY side is excluded (the safe direction). The type comes from the first
 * side that has one, so pass the local note first; the default is 'note' as on download.
 */
export function inheritFlags(...sides: Array<FlagSide | null | undefined>): MergedFlags {
  let ragExcluded = false;
  let sourceType: string | null = null;
  for (const s of sides) {
    if (!s) continue;
    if (isOn(s.rag_excluded)) ragExcluded = true;
    if (sourceType === null && s.source_type) sourceType = s.source_type;
  }
  return { ragExcluded, sourceType: sourceType ?? "note" };
}

export interface PulledFlags {
  /** Value to write to the local column (0 or 1). */
  ragExcluded: 0 | 1;
  /** Value to write to the local column. */
  sourceType: string;
  /** True when rag_excluded changes: the local meta_rev trigger will bump (F39). */
  ragChanged: boolean;
}

/**
 * Q17: the pull-update path applies the hosted flags. A hosted value that is absent
 * (null or undefined, a row pushed before the sharing migration) leaves the local value alone.
 */
export function applyHostedFlags(local: FlagSide, remote: FlagSide): PulledFlags {
  const localRag: 0 | 1 = isOn(local.rag_excluded) ? 1 : 0;
  const ragExcluded: 0 | 1 =
    remote.rag_excluded === null || remote.rag_excluded === undefined ? localRag : isOn(remote.rag_excluded) ? 1 : 0;
  const sourceType = remote.source_type || local.source_type || "note";
  return { ragExcluded, sourceType, ragChanged: ragExcluded !== localRag };
}
