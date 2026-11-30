// src/features/sharing/lib/publishShareCore.ts
//
// M4.3a: PURE helpers for "sync the copy, then share it". No DB, no network, no supabase import
// (node-testable). publishShare.ts supplies the real push and the real rpc call.

export type PushStatus = "pushed" | "in_sync" | "skipped" | "remote_ahead" | "failed" | "busy";

export interface PushRun {
  /** Ids whose rows are on the server (pushed or already in sync). */
  done: string[];
  /** Ids that did not make it, with the last status seen. */
  failed: { id: string; status: PushStatus }[];
}

const OK: ReadonlySet<PushStatus> = new Set<PushStatus>(["pushed", "in_sync"]);
const MAX_BUSY_TRIES = 4;
const BUSY_WAIT_MS = 600;

/**
 * Pushes ids one at a time, in the order given (parents first). A "busy" note (a pull or another
 * push holds it) is retried a few times; any other non-ok status is final for this run.
 * Stops at the first final failure: later notes may depend on the failed one as a parent.
 */
export async function pushInOrder(
  ids: readonly string[],
  pushOne: (id: string) => Promise<PushStatus>,
  sleep: (ms: number) => Promise<void>
): Promise<PushRun> {
  const run: PushRun = { done: [], failed: [] };
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    let status: PushStatus = "busy";
    for (let attempt = 0; attempt < MAX_BUSY_TRIES && status === "busy"; attempt++) {
      if (attempt > 0) await sleep(BUSY_WAIT_MS);
      status = await pushOne(id);
    }
    if (OK.has(status)) {
      run.done.push(id);
    } else {
      run.failed.push({ id, status });
      for (const rest of ids.slice(i + 1)) run.failed.push({ id: rest, status: "skipped" });
      break;
    }
  }
  return run;
}

export type ShareFailure =
  | "not_signed_in"
  | "not_owner"
  | "inside_another_share"
  | "tree_not_shareable"
  | "too_many_notes"
  | "server_error";

export interface ShareErrorInfo {
  code: ShareFailure;
  /** Parsed counts for tree_not_shareable (server detail JSON), else null. */
  counts: Record<string, number> | null;
}

/** Maps a Supabase rpc error from share_note to one of the server's error words. */
export function mapShareError(err: { message?: string; details?: string | null }): ShareErrorInfo {
  const msg = err.message ?? "";
  const known: ShareFailure[] = [
    "not_signed_in",
    "not_owner",
    "inside_another_share",
    "tree_not_shareable",
    "too_many_notes",
  ];
  const code = known.find((k) => msg.includes(k)) ?? "server_error";
  let counts: Record<string, number> | null = null;
  if (code === "tree_not_shareable" && err.details) {
    try {
      const parsed = JSON.parse(err.details) as Record<string, unknown>;
      counts = {};
      for (const [k, v] of Object.entries(parsed)) if (typeof v === "number") counts[k] = v;
    } catch {
      counts = null;
    }
  }
  return { code, counts };
}
