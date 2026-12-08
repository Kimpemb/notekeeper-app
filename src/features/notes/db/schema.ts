// src/features/notes/db/schema.ts
// Each entry in ALL_MIGRATIONS is a single, complete SQL statement.
// tauri-plugin-sql executes one statement per db.execute() call.

export const ALL_MIGRATIONS: string[] = [
  // ── Tables ──────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS notes (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL DEFAULT 'Untitled',
    content     TEXT NOT NULL DEFAULT '{}',
    plaintext   TEXT NOT NULL DEFAULT '',
    tags        TEXT,
    parent_id   TEXT REFERENCES notes(id) ON DELETE SET NULL,
    sync_id     TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER
  )`,

  `CREATE TABLE IF NOT EXISTS note_versions (
    id          TEXT PRIMARY KEY,
    note_id     TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    plaintext   TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS backlinks (
    source_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    target_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    PRIMARY KEY (source_id, target_id)
  )`,

  `CREATE TABLE IF NOT EXISTS note_visits (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id     TEXT NOT NULL,
    visited_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  )`,

  // ── Indexes ──────────────────────────────────────────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_notes_parent_id  ON notes(parent_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_versions_note_id ON note_versions(note_id)`,
  `CREATE INDEX IF NOT EXISTS idx_backlinks_target ON backlinks(target_id)`,
  `CREATE INDEX IF NOT EXISTS idx_visits_note_id   ON note_visits(note_id)`,

  // ── FTS5 virtual table ───────────────────────────────────────────────────
  `CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    id UNINDEXED,
    title,
    plaintext,
    content='notes',
    content_rowid='rowid'
  )`,

  // ── FTS triggers ─────────────────────────────────────────────────────────
  `CREATE TRIGGER IF NOT EXISTS notes_fts_insert
    AFTER INSERT ON notes
    BEGIN
      INSERT INTO notes_fts(rowid, id, title, plaintext)
      VALUES (new.rowid, new.id, new.title, new.plaintext);
    END`,

  `CREATE TRIGGER IF NOT EXISTS notes_fts_update
    AFTER UPDATE ON notes
    BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, id, title, plaintext)
      VALUES ('delete', old.rowid, old.id, old.title, old.plaintext);
      INSERT INTO notes_fts(rowid, id, title, plaintext)
      VALUES (new.rowid, new.id, new.title, new.plaintext);
    END`,

  `CREATE TRIGGER IF NOT EXISTS notes_fts_delete
    AFTER DELETE ON notes
    BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, id, title, plaintext)
      VALUES ('delete', old.rowid, old.id, old.title, old.plaintext);
    END`,

  // ── Version snapshot trigger ─────────────────────────────────────────────
  `CREATE TRIGGER IF NOT EXISTS notes_version_on_update
    AFTER UPDATE OF content ON notes
    WHEN new.content != old.content
    BEGIN
      INSERT INTO note_versions(id, note_id, content, plaintext, created_at)
      VALUES (
        lower(hex(randomblob(16))),
        new.id,
        old.content,
        old.plaintext,
        old.updated_at
      );
    END`,

  // ── Version prune trigger ────────────────────────────────────────────────
  `CREATE TRIGGER IF NOT EXISTS notes_version_prune
    AFTER INSERT ON note_versions
    BEGIN
      DELETE FROM note_versions
      WHERE note_id = NEW.note_id
        AND id NOT IN (
          SELECT id FROM note_versions
          WHERE note_id = NEW.note_id
          ORDER BY created_at DESC
          LIMIT 50
        );
    END`,

  // ── sort_order column (migration — safe to run on existing DBs) ───────────
  `ALTER TABLE notes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`,

  // Week 3 — Semantic Similarity
  `CREATE TABLE IF NOT EXISTS suggestion_feedback (
    source_id   TEXT    NOT NULL,
    target_id   TEXT    NOT NULL,
    action      TEXT    NOT NULL CHECK(action IN ('accepted', 'ignored')),
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (source_id, target_id)
  )`,

  // ── Frontmatter column for structured metadata (Week 4) ──────────────────
  `ALTER TABLE notes ADD COLUMN frontmatter TEXT`,

  `CREATE TABLE IF NOT EXISTS note_blocks (
    block_id    TEXT NOT NULL,
    note_id     TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    block_type  TEXT NOT NULL DEFAULT 'paragraph',
    plaintext   TEXT NOT NULL DEFAULT '',
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (block_id)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_blocks_note_id ON note_blocks(note_id)`,

  `CREATE VIRTUAL TABLE IF NOT EXISTS blocks_fts USING fts5(
    block_id UNINDEXED,
    note_id  UNINDEXED,
    plaintext,
    content='note_blocks',
    content_rowid='rowid'
  )`,

  `CREATE TRIGGER IF NOT EXISTS blocks_fts_insert
    AFTER INSERT ON note_blocks
    BEGIN
      INSERT INTO blocks_fts(rowid, block_id, note_id, plaintext)
      VALUES (new.rowid, new.block_id, new.note_id, new.plaintext);
    END`,

  `CREATE TRIGGER IF NOT EXISTS blocks_fts_update
    AFTER UPDATE ON note_blocks
    BEGIN
      INSERT INTO blocks_fts(blocks_fts, rowid, block_id, note_id, plaintext)
      VALUES ('delete', old.rowid, old.block_id, old.note_id, old.plaintext);
      INSERT INTO blocks_fts(rowid, block_id, note_id, plaintext)
      VALUES (new.rowid, new.block_id, new.note_id, new.plaintext);
    END`,

  `CREATE TRIGGER IF NOT EXISTS blocks_fts_delete
    AFTER DELETE ON note_blocks
    BEGIN
      INSERT INTO blocks_fts(blocks_fts, rowid, block_id, note_id, plaintext)
      VALUES ('delete', old.rowid, old.block_id, old.note_id, old.plaintext);
    END`,

  `CREATE TABLE IF NOT EXISTS ai_summaries (
    note_id     TEXT    PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    summary     TEXT    NOT NULL,
    note_hash   INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS ai_tag_cache (
    note_id     TEXT    PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    tags        TEXT    NOT NULL,
    note_hash   INTEGER NOT NULL,
    created_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS ai_history (
    id          TEXT    PRIMARY KEY,
    note_id     TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    role        TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
    content     TEXT    NOT NULL,
    created_at  INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_ai_history_note_id ON ai_history(note_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS embeddings (
    block_id    TEXT    NOT NULL,
    note_id     TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    model_id    TEXT    NOT NULL,
    vector      BLOB    NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (block_id, model_id)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_embeddings_note_id ON embeddings(note_id)`,

  `CREATE TABLE IF NOT EXISTS embedding_jobs (
    block_id        TEXT    PRIMARY KEY,
    note_id         TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    status          TEXT    NOT NULL DEFAULT 'pending'
                            CHECK(status IN ('pending','processing','done','failed')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    updated_at      INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_embedding_jobs_status
    ON embedding_jobs(status, next_attempt_at)`,

  `CREATE TABLE IF NOT EXISTS ai_conversation_summary (
    note_id     TEXT    PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    summary     TEXT    NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    updated_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS canvases (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL DEFAULT 'Untitled Canvas',
    data       TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,

  `ALTER TABLE notes ADD COLUMN is_canvas INTEGER NOT NULL DEFAULT 0`,

  `ALTER TABLE notes ADD COLUMN canvas_state TEXT DEFAULT NULL`,

  // ── RAG v3 — new tables (appended, safe on existing DBs) ─────────────────
  // note_blocks v3 schema is rebuilt via migrateNoteBlocksV3() in initDb,
  // not here, because it requires DROP + recreate with new columns.
  // These two tables are genuinely new — no prior version exists.

  `CREATE TABLE IF NOT EXISTS note_title_chunks (
    note_id     TEXT    NOT NULL PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    title       TEXT    NOT NULL,
    source_type TEXT    NOT NULL DEFAULT 'note',
    updated_at  INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS embedding_quota_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id TEXT    NOT NULL,
    model_id    TEXT    NOT NULL,
    requests    INTEGER NOT NULL DEFAULT 0,
    date        TEXT    NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_quota_log_provider_date
    ON embedding_quota_log(provider_id, date)`,

  // ── Slot Rotation & Quota Management ─────────────────────────────────────

  // Add key_id to embedding_quota_log and rebuild unique constraint
  `ALTER TABLE embedding_quota_log ADD COLUMN key_id TEXT NOT NULL DEFAULT ''`,

  `CREATE UNIQUE INDEX IF NOT EXISTS idx_quota_log_unique
    ON embedding_quota_log(provider_id, model_id, key_id, date)`,

  `CREATE TABLE IF NOT EXISTS exhaustion_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id     TEXT    NOT NULL,
    model_id        TEXT    NOT NULL,
    key_id          TEXT    NOT NULL,
    slot            TEXT    NOT NULL,
    reason          TEXT    NOT NULL,
    exhausted_at    INTEGER NOT NULL,
    last_checked_at INTEGER,
    recovered_at    INTEGER
  )`,

  `CREATE TABLE IF NOT EXISTS exhaustion_log_archive (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id     TEXT    NOT NULL,
    model_id        TEXT    NOT NULL,
    key_id          TEXT    NOT NULL,
    slot            TEXT    NOT NULL,
    reason          TEXT    NOT NULL,
    exhausted_at    INTEGER NOT NULL,
    last_checked_at INTEGER,
    recovered_at    INTEGER,
    archived_at     INTEGER NOT NULL
  )`,

  // ── Phase 3 — RAG Exclusion & Breadcrumbs (M10) ──────────────────────────

  // M10a — rag_excluded flag on notes
  `ALTER TABLE notes ADD COLUMN rag_excluded INTEGER NOT NULL DEFAULT 0`,

  // M10b — breadcrumb on note_title_chunks
  `ALTER TABLE note_title_chunks ADD COLUMN breadcrumb TEXT`,

  // M10c — breadcrumb on embeddings
  `ALTER TABLE embeddings ADD COLUMN breadcrumb TEXT`,

  // ── Chat Sessions (persistent chat history per note) ─────────────────────
  `CREATE TABLE IF NOT EXISTS chat_sessions (
    note_id            TEXT     PRIMARY KEY,
    messages           TEXT     NOT NULL DEFAULT '[]',
    persisted_meta     TEXT     NOT NULL DEFAULT '[]',
    linked_note_id     TEXT,
    linked_note_title  TEXT,
    last_saved_at      INTEGER,
    rag_scope          TEXT     NOT NULL DEFAULT 'all',
    web_search_enabled INTEGER  NOT NULL DEFAULT 0,
    updated_at         INTEGER  NOT NULL
  )`,

  // ── Chat session Recents titles (feature/chat-session-recents) ───────────
  `ALTER TABLE chat_sessions ADD COLUMN summary_title TEXT`,

  `ALTER TABLE chat_sessions ADD COLUMN summary_title_generated INTEGER NOT NULL DEFAULT 0`,

  // ── File Import (feature/file-import) ────────────────────────────────────
  `ALTER TABLE notes ADD COLUMN source_type TEXT NOT NULL DEFAULT 'note'`,

  `ALTER TABLE notes ADD COLUMN source_file TEXT`,

  `ALTER TABLE notes ADD COLUMN source_meta TEXT`,

  // ── Calendar + Goals + Score (feature/calendar-goals-score) ──────────────

  `CREATE TABLE IF NOT EXISTS calendar_events (
    id              TEXT    NOT NULL PRIMARY KEY,
    title           TEXT    NOT NULL,
    date            TEXT    NOT NULL,
    time            TEXT,
    duration_mins   INTEGER,
    category        TEXT    NOT NULL DEFAULT 'personal',
    source_id       TEXT,
    source_type     TEXT,
    colour_state    TEXT    NOT NULL DEFAULT 'blue',
    recurrence      TEXT,
    recurrence_end  TEXT,
    notes           TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_calendar_events_date
    ON calendar_events(date)`,

  `CREATE INDEX IF NOT EXISTS idx_calendar_events_source
    ON calendar_events(source_id, source_type)`,

  `CREATE TABLE IF NOT EXISTS calendar_event_occurrences (
    id              TEXT    NOT NULL PRIMARY KEY,
    event_id        TEXT    NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    occurrence_date TEXT    NOT NULL,
    colour_state    TEXT    NOT NULL DEFAULT 'blue',
    overridden      INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE INDEX IF NOT EXISTS idx_occurrences_event_date
    ON calendar_event_occurrences(event_id, occurrence_date)`,

  `CREATE TABLE IF NOT EXISTS goals (
    id              TEXT    NOT NULL PRIMARY KEY,
    title           TEXT    NOT NULL,
    description     TEXT,
    start_date      TEXT    NOT NULL,
    target_date     TEXT    NOT NULL,
    colour_state    TEXT    NOT NULL DEFAULT 'blue',
    progress        INTEGER NOT NULL DEFAULT 0,
    category        TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS goal_milestones (
    id              TEXT    NOT NULL PRIMARY KEY,
    goal_id         TEXT    NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    title           TEXT    NOT NULL,
    date            TEXT    NOT NULL,
    colour_state    TEXT    NOT NULL DEFAULT 'blue',
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_milestones_goal
    ON goal_milestones(goal_id)`,

  `CREATE TABLE IF NOT EXISTS goal_links (
    id              TEXT    NOT NULL PRIMARY KEY,
    goal_id         TEXT    NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    source_id       TEXT    NOT NULL,
    source_type     TEXT    NOT NULL,
    weight          INTEGER NOT NULL DEFAULT 100,
    created_at      INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_goal_links_goal
    ON goal_links(goal_id)`,

  `CREATE TABLE IF NOT EXISTS daily_scores (
    id              TEXT    NOT NULL PRIMARY KEY,
    date            TEXT    NOT NULL UNIQUE,
    completed       INTEGER NOT NULL DEFAULT 0,
    total           INTEGER NOT NULL DEFAULT 0,
    streak_day      INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS score_event_log (
    id              TEXT    NOT NULL PRIMARY KEY,
    score_date      TEXT    NOT NULL,
    event_id        TEXT    NOT NULL,
    event_title     TEXT    NOT NULL,
    category        TEXT    NOT NULL,
    colour_state    TEXT    NOT NULL DEFAULT 'blue',
    locked          INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE INDEX IF NOT EXISTS idx_score_event_log_date
    ON score_event_log(score_date)`,

  `CREATE UNIQUE INDEX IF NOT EXISTS idx_score_event_log_event_date
    ON score_event_log(event_id, score_date)`,

  // ─── Event Groups ──────────────────────────────────────────────────────────

  `CREATE TABLE IF NOT EXISTS event_groups (
    id         TEXT    NOT NULL PRIMARY KEY,
    name       TEXT    NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_event_groups_name
    ON event_groups(name)`,

  // ─── Add columns to calendar_events ────────────────────────────────────────

  `ALTER TABLE calendar_events ADD COLUMN group_id TEXT REFERENCES event_groups(id) ON DELETE SET NULL`,

  `ALTER TABLE calendar_events ADD COLUMN linked_note_id TEXT`,

  // ── Memory Blocks Architecture ────────────────────────────────────────────

  `CREATE TABLE IF NOT EXISTS episodes (
    id               TEXT    NOT NULL PRIMARY KEY,
    note_id          TEXT,
    opened_at        INTEGER NOT NULL,
    closed_at        INTEGER,
    message_count    INTEGER NOT NULL DEFAULT 0,
    topic_summary    TEXT,
    intent_tags      TEXT,
    boundary_score   REAL    NOT NULL DEFAULT 0,
    episode_embedding BLOB,
    created_at       INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_episodes_note_id
    ON episodes(note_id)`,

  `CREATE INDEX IF NOT EXISTS idx_episodes_opened_at
    ON episodes(opened_at DESC)`,

  `CREATE TABLE IF NOT EXISTS episode_messages (
    id              TEXT    NOT NULL PRIMARY KEY,
    episode_id      TEXT    NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
    role            TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
    content         TEXT    NOT NULL,
    created_at      INTEGER NOT NULL,
    query_embedding BLOB
  )`,

  `CREATE INDEX IF NOT EXISTS idx_episode_messages_episode_id
    ON episode_messages(episode_id, created_at ASC)`,

  `ALTER TABLE note_blocks ADD COLUMN episode_id TEXT`,

  `ALTER TABLE note_blocks ADD COLUMN memory_metadata TEXT`,

  `ALTER TABLE note_blocks ADD COLUMN query_embedding BLOB`,

  `ALTER TABLE note_blocks ADD COLUMN episode_embedding BLOB`,

  // ── Thought Graph (feature/thought-graph) ────────────────────────────────

  `CREATE TABLE IF NOT EXISTS thought_graphs (
    id          TEXT    NOT NULL PRIMARY KEY,
    title       TEXT    NOT NULL DEFAULT 'Untitled Thought Graph',
    source_type TEXT    NOT NULL CHECK(source_type IN ('conversation','note')),
    source_id   TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_thought_graphs_source
    ON thought_graphs(source_type, source_id)`,

  `CREATE TABLE IF NOT EXISTS thought_nodes (
    id          TEXT    NOT NULL PRIMARY KEY,
    graph_id    TEXT    NOT NULL REFERENCES thought_graphs(id) ON DELETE CASCADE,
    type        TEXT    NOT NULL CHECK(type IN ('claim','idea','question','counterargument','evidence','assumption','conclusion')),
    summary     TEXT    NOT NULL,
    body        TEXT,
    state       TEXT    NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved','parked')),
    source_ref  TEXT,
    source_kind TEXT    CHECK(source_kind IN ('conversation','note','external')),
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_thought_nodes_graph ON thought_nodes(graph_id)`,

  `CREATE TABLE IF NOT EXISTS thought_edges (
    id          TEXT    NOT NULL PRIMARY KEY,
    graph_id    TEXT    NOT NULL REFERENCES thought_graphs(id) ON DELETE CASCADE,
    from_id     TEXT    NOT NULL REFERENCES thought_nodes(id) ON DELETE CASCADE,
    to_id       TEXT    NOT NULL REFERENCES thought_nodes(id) ON DELETE CASCADE,
    relation    TEXT    NOT NULL CHECK(relation IN ('supports','challenges','answers','leads_to','depends_on','refines')),
    created_at  INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_thought_edges_graph ON thought_edges(graph_id)`,
  `CREATE INDEX IF NOT EXISTS idx_thought_edges_from   ON thought_edges(from_id)`,
  `CREATE INDEX IF NOT EXISTS idx_thought_edges_to     ON thought_edges(to_id)`,

  `CREATE VIRTUAL TABLE IF NOT EXISTS thought_nodes_fts USING fts5(
    id UNINDEXED,
    graph_id UNINDEXED,
    summary,
    body,
    content='thought_nodes',
    content_rowid='rowid'
  )`,

  `CREATE TRIGGER IF NOT EXISTS thought_nodes_fts_insert
    AFTER INSERT ON thought_nodes
    BEGIN
      INSERT INTO thought_nodes_fts(rowid, id, graph_id, summary, body)
      VALUES (new.rowid, new.id, new.graph_id, new.summary, new.body);
    END`,

  `CREATE TRIGGER IF NOT EXISTS thought_nodes_fts_update
    AFTER UPDATE ON thought_nodes
    BEGIN
      INSERT INTO thought_nodes_fts(thought_nodes_fts, rowid, id, graph_id, summary, body)
      VALUES ('delete', old.rowid, old.id, old.graph_id, old.summary, old.body);
      INSERT INTO thought_nodes_fts(rowid, id, graph_id, summary, body)
      VALUES (new.rowid, new.id, new.graph_id, new.summary, new.body);
    END`,

  `CREATE TRIGGER IF NOT EXISTS thought_nodes_fts_delete
    AFTER DELETE ON thought_nodes
    BEGIN
      INSERT INTO thought_nodes_fts(thought_nodes_fts, rowid, id, graph_id, summary, body)
      VALUES ('delete', old.rowid, old.id, old.graph_id, old.summary, old.body);
    END`,

  // ── Scheduler v1 (feature/scheduler) ──────────────────────────────────────
  // See docs: "OS-Style Scheduling for Goals & Schedules — Design v5" §5.1, §13
  // and "Scheduler Data Model — Implementation Doc v1" §3.
  //
  // All additive/nullable so existing rows and existing UI keep working
  // unmodified. goalQueries.ts and schedulerStateQueries.ts already assume
  // these exist; without this migration those queries fail at runtime
  // against a real DB.

  `ALTER TABLE goals ADD COLUMN goal_class TEXT
    CHECK(goal_class IN ('deep_work','quick_task','deadline_driven','maintenance','finish_this','flexible'))
    DEFAULT 'flexible'`,

  `ALTER TABLE goals ADD COLUMN significance INTEGER
    CHECK(significance BETWEEN 1 AND 10)
    DEFAULT 5`,

  `ALTER TABLE goals ADD COLUMN estimated_duration_minutes INTEGER`,

  `ALTER TABLE goals ADD COLUMN last_progress_at INTEGER`,

  `ALTER TABLE goals ADD COLUMN deep_work_protected INTEGER NOT NULL DEFAULT 1`,

  // Single fixed-row state table for cross-call scheduler state (currently
  // just the Tier 4 aging-recovery daily cap — see sequencer.ts,
  // AgingRecommendationState, and schedulerStateQueries.ts).
  // The CHECK(id = 1) enforces the single-row invariant at the schema level,
  // matching the ROW_ID = 1 constant already hardcoded in
  // schedulerStateQueries.ts.
  `CREATE TABLE IF NOT EXISTS scheduler_state (
    id                              INTEGER NOT NULL PRIMARY KEY CHECK(id = 1),
    last_aging_recommendation_at    INTEGER,
    last_aging_recommended_goal_id  TEXT
  )`,

  `INSERT OR IGNORE INTO scheduler_state (id, last_aging_recommendation_at, last_aging_recommended_goal_id)
    VALUES (1, NULL, NULL)`,

  // ── Coverage Engine v1 (feature/scheduler — Handoff #1 §8.1) ──────────────
  // Additive; no existing table is modified. goal_milestones stays as-is for
  // goals that don't need decomposition — coverable_units is a parallel path
  // for content-aware, hour-precise milestone packing, not a replacement.

  `CREATE TABLE IF NOT EXISTS coverable_units (
    id                      TEXT    NOT NULL PRIMARY KEY,
    goal_id                 TEXT    NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    position                INTEGER NOT NULL,     -- strict outline order; packing and
                                                    -- coverage reporting both walk this order
    title                   TEXT    NOT NULL,
    effort_estimate_minutes INTEGER NOT NULL,      -- cold-start default: TBD, see Handoff #1 §7
    status                  TEXT    NOT NULL DEFAULT 'pending'
                              CHECK(status IN ('pending','covered','skipped')),
    assigned_event_id       TEXT    REFERENCES calendar_events(id) ON DELETE SET NULL,
    actual_minutes_spent    INTEGER,               -- null until a coverage report touches it
    created_at              INTEGER NOT NULL,
    updated_at              INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_coverable_units_goal
    ON coverable_units(goal_id, position)`,

  // ── Hour-bound milestones (feature/scheduler follow-up) ───────────────────
  // goal_milestones was date-only (see Implementation Doc v1 §2). A milestone
  // like an exam or a deadline is a real point in time, not just a day —
  // mirrors calendar_events' time/duration_mins pattern exactly (both
  // nullable) so eventTime.ts's getEndTime/eventsOverlap can be reused here
  // later without new helper code. NULL means "date-only, as before" —
  // existing milestones keep working unmodified.

  `ALTER TABLE goal_milestones ADD COLUMN time TEXT`,

  `ALTER TABLE goal_milestones ADD COLUMN duration_mins INTEGER`,

  // ── Sync Engine v1 — Revisioning Primitive (feature/sync-engine) ─────────
  // Identity: notes.id is already a stable, globally-unique UUID (see
  // uuid() usage in queries.ts) — it's reused as the sync engine's entity
  // identity directly. sync_id was investigated and found dormant: it's
  // regenerated in lockstep with id on every note-copy/import (never
  // survives independently of id), and nothing reads or compares it
  // anywhere in the codebase. No migration removes it yet — existing rows
  // keep it populated harmlessly — but no new code should depend on it.

  `ALTER TABLE notes ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`,

  // Bumped via trigger (not app code) so it fires regardless of which write
  // path touches content — editor autosave, AI write tools, or import —
  // same reasoning as notes_version_on_update below it. The nested UPDATE
  // only touches `revision`, never `content`, so it can't re-trigger
  // notes_version_on_update or itself (recursive_triggers is OFF by
  // default in SQLite — a trigger's own action never re-fires itself).
  `CREATE TRIGGER IF NOT EXISTS notes_revision_bump
    AFTER UPDATE OF content ON notes
    WHEN new.content != old.content
    BEGIN
      UPDATE notes SET revision = revision + 1 WHERE id = new.id;
    END`,

  // Block-level snapshots for the three-way diff (Core Design doc §4).
  // Deliberately separate from note_versions above — that table is a
  // whole-document undo/history feature (different purpose, different
  // retention count, different grain) and stays untouched. This one stores
  // actual per-block content (not just plaintext, unlike note_blocks) at a
  // given revision, so a fork's base_revision and the source's current
  // revision can be diffed block-by-block.
  `CREATE TABLE IF NOT EXISTS block_revision_snapshots (
    note_id     TEXT    NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    revision    INTEGER NOT NULL,
    block_id    TEXT    NOT NULL,
    content     TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (note_id, revision, block_id)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_block_snapshots_note_revision
    ON block_revision_snapshots(note_id, revision DESC)`,

  // Stage 0 decision: keep last 20 revisions per note. If a diff is ever
  // requested against a revision pruned here, application code must fall
  // back to treating every block as potentially conflicting — never guess.
  `CREATE TRIGGER IF NOT EXISTS block_snapshots_prune
    AFTER INSERT ON block_revision_snapshots
    BEGIN
      DELETE FROM block_revision_snapshots
      WHERE note_id = NEW.note_id
        AND revision NOT IN (
          SELECT DISTINCT revision FROM block_revision_snapshots
          WHERE note_id = NEW.note_id
          ORDER BY revision DESC
          LIMIT 20
        );
    END`,

  // ── Local publish/fork state cache (feature/sync-engine) ─────────────────
  // Canonical visibility + team membership lives server-side (Supabase,
  // Stage 1a) — these columns are a local cache so the UI can reflect
  // share state offline, and so fork reconciliation has a base_revision to
  // diff against without a network round trip.
  `ALTER TABLE notes ADD COLUMN is_published INTEGER NOT NULL DEFAULT 0`,

  `ALTER TABLE notes ADD COLUMN publish_visibility TEXT
    CHECK(publish_visibility IN ('team','public'))`,

  `ALTER TABLE notes ADD COLUMN publish_token TEXT`,

  `ALTER TABLE notes ADD COLUMN forked_from_note_id TEXT`,

  `ALTER TABLE notes ADD COLUMN forked_from_owner_id TEXT`,

  `ALTER TABLE notes ADD COLUMN fork_base_revision INTEGER`,

    // ── Block Revisioning: content-hash column (feature/sync-engine) ─────────
  // Populated from day one so a later migration to content-addressable
  // storage (Option C) needs no backfill — just add block_content_store
  // and switch the write path inside writeBlockRevisionSnapshot().
  `ALTER TABLE block_revision_snapshots ADD COLUMN content_hash TEXT`,

  // ── Stage 4c: durable hosted-push retry queue (feature/sync-engine) ───────
  // One row per note that failed to push (or is behind the server). Stores
  // only the note id + bookkeeping — pushToHostedSync reads current local
  // state at push time. state: 'pending' (retry w/ backoff),
  // 'parked_max_attempts' (needs manual retry / fresh save), 'remote_ahead'
  // (hosted is newer; not retried — Stage 4d reconciles these).
  `CREATE TABLE IF NOT EXISTS sync_push_queue (
    note_id          TEXT    PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    state            TEXT    NOT NULL
                     CHECK(state IN ('pending','parked_max_attempts','remote_ahead')),
    reason           TEXT,
    attempts         INTEGER NOT NULL DEFAULT 0,
    next_retry_at    INTEGER,
    local_revision   INTEGER,
    remote_revision  INTEGER,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_sync_push_queue_due
    ON sync_push_queue(state, next_retry_at)`,

  // ── Stage 4d.1: per-note sync base pointer (feature/sync-engine) ──────────
  // The local revision / updated_at and the hosted (server-assigned) revision
  // at which this device and the cloud were last known to be identical. This
  // is the "base" of every three-way diff. Separate from `notes` so recording
  // sync state never touches the notes row or its triggers.
  `CREATE TABLE IF NOT EXISTS note_sync_state (
    note_id                  TEXT    PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    synced_local_revision    INTEGER NOT NULL,
    synced_local_updated_at  INTEGER NOT NULL,
    synced_server_revision   INTEGER NOT NULL,
    synced_at                INTEGER NOT NULL
  )`,

  // Replace the snapshot prune trigger so it never deletes the snapshot at a
  // note's synced local revision (the diff base), in addition to keeping the
  // last 20 revisions. IF NOT EXISTS can't replace an existing trigger, hence
  // the DROP; both statements are idempotent on every launch.
  `DROP TRIGGER IF EXISTS block_snapshots_prune`,

  `CREATE TRIGGER block_snapshots_prune
    AFTER INSERT ON block_revision_snapshots
    BEGIN
      DELETE FROM block_revision_snapshots
      WHERE note_id = NEW.note_id
        AND revision NOT IN (
          SELECT DISTINCT revision FROM block_revision_snapshots
          WHERE note_id = NEW.note_id
          ORDER BY revision DESC
          LIMIT 20
        )
        AND revision IS NOT (
          SELECT synced_local_revision FROM note_sync_state
          WHERE note_id = NEW.note_id
        );
    END`,

  // Stage 4d.2 prerequisite (fix B): metadata edits (rename / move / reorder /
  // tags / frontmatter / trash) don't bump `revision` or `updated_at`, so sync
  // can't see them. meta_rev is a local counter bumped by a trigger; the sync
  // state records the value at the last agreement. WHEN guards against
  // UPDATE OF firing on same-value writes (autosave, bulk reorder).
  `ALTER TABLE notes ADD COLUMN meta_rev INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE note_sync_state ADD COLUMN synced_meta_rev INTEGER NOT NULL DEFAULT 0`,
  `DROP TRIGGER IF EXISTS notes_meta_rev_bump`,
  `CREATE TRIGGER notes_meta_rev_bump
    AFTER UPDATE OF title, parent_id, sort_order, tags, frontmatter, deleted_at ON notes
    WHEN new.title IS NOT old.title
      OR new.parent_id IS NOT old.parent_id
      OR new.sort_order IS NOT old.sort_order
      OR new.tags IS NOT old.tags
      OR new.frontmatter IS NOT old.frontmatter
      OR new.deleted_at IS NOT old.deleted_at
    BEGIN
      UPDATE notes SET meta_rev = meta_rev + 1 WHERE id = new.id;
    END`,

  // Stage 4d tombstones: remember a permanently deleted note's synced server
  // revision. note_sync_state cascade-deletes with the note, so without this a
  // permanent delete leaves no trace that the note ever synced. Rows exist only
  // for notes that had sync state; starter and never-synced notes get none.
  `CREATE TABLE IF NOT EXISTS note_tombstones (
    note_id                 TEXT    PRIMARY KEY,
    synced_server_revision  INTEGER NOT NULL,
    deleted_at              INTEGER NOT NULL,
    state                   TEXT    NOT NULL DEFAULT 'pending'
  )`,

  // BEFORE DELETE so it reads note_sync_state before the ON DELETE CASCADE
  // removes it (verified by noteTombstones.test.ts).
  `CREATE TRIGGER IF NOT EXISTS notes_tombstone_capture
    BEFORE DELETE ON notes
    BEGIN
      INSERT OR REPLACE INTO note_tombstones (note_id, synced_server_revision, deleted_at)
      SELECT note_id, synced_server_revision, CAST(strftime('%s','now') AS INTEGER) * 1000
      FROM note_sync_state
      WHERE note_id = old.id;
    END`,

  // Stage 4d.3: local-only review data. No foreign key to notes on purpose: a
  // backup of a purged note must survive the note being deleted. Never synced.
  `CREATE TABLE IF NOT EXISTS reconcile_backups (
    id              TEXT    PRIMARY KEY,
    note_id         TEXT    NOT NULL,
    kind            TEXT    NOT NULL,
    created_at      INTEGER NOT NULL,
    hosted_revision INTEGER,
    mine_title      TEXT,
    mine_content    TEXT,
    theirs_title    TEXT,
    theirs_content  TEXT
  )`,

  `CREATE INDEX IF NOT EXISTS idx_reconcile_backups_note
    ON reconcile_backups (note_id, created_at)`,

  // Step 14: metadata per side, so a backup can be restored in full. *_has_meta = 0
  // on older rows (and on a side that did not exist): a restore must then leave
  // parent, sort order, tags and frontmatter as they are now.
  `ALTER TABLE reconcile_backups ADD COLUMN mine_has_meta INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE reconcile_backups ADD COLUMN mine_parent_id TEXT`,
  `ALTER TABLE reconcile_backups ADD COLUMN mine_sort_order INTEGER`,
  `ALTER TABLE reconcile_backups ADD COLUMN mine_tags TEXT`,
  `ALTER TABLE reconcile_backups ADD COLUMN mine_frontmatter TEXT`,
  `ALTER TABLE reconcile_backups ADD COLUMN theirs_has_meta INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE reconcile_backups ADD COLUMN theirs_parent_id TEXT`,
  `ALTER TABLE reconcile_backups ADD COLUMN theirs_sort_order INTEGER`,
  `ALTER TABLE reconcile_backups ADD COLUMN theirs_tags TEXT`,
  `ALTER TABLE reconcile_backups ADD COLUMN theirs_frontmatter TEXT`,

  `CREATE TABLE IF NOT EXISTS reconcile_choices (
    user_id     TEXT    NOT NULL,
    note_id     TEXT    NOT NULL,
    block_id    TEXT    NOT NULL,
    mine_hash   TEXT    NOT NULL DEFAULT '',
    theirs_hash TEXT    NOT NULL DEFAULT '',
    action      TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (user_id, note_id, block_id)
  )`,

  // Note sharing (M2.3): a change to AI exclusion must be visible to sync, otherwise the
  // server never learns a note became excluded and cannot unshare it (plan decision 162).
  `DROP TRIGGER IF EXISTS notes_meta_rev_bump`,
  `CREATE TRIGGER notes_meta_rev_bump
    AFTER UPDATE OF title, parent_id, sort_order, tags, frontmatter, deleted_at, rag_excluded ON notes
    WHEN new.title IS NOT old.title
      OR new.parent_id IS NOT old.parent_id
      OR new.sort_order IS NOT old.sort_order
      OR new.tags IS NOT old.tags
      OR new.frontmatter IS NOT old.frontmatter
      OR new.deleted_at IS NOT old.deleted_at
      OR new.rag_excluded IS NOT old.rag_excluded
    BEGIN
      UPDATE notes SET meta_rev = meta_rev + 1 WHERE id = new.id;
    END`,

  // Note sharing (M4.2b): local mirrors of the hosted publish tables. They tell the app which
  // notes are published copies (so it can hide them, decision 174) and keep the note map and
  // block map the next publish needs. No foreign keys on purpose: rows must survive the order
  // in which notes and mirrors are written and removed.
  `CREATE TABLE IF NOT EXISTS publish_shares (
    root_copy_id    TEXT PRIMARY KEY,
    owner_id        TEXT NOT NULL,
    source_root_id  TEXT,
    state           TEXT NOT NULL DEFAULT 'linked',
    created_at      INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS publish_links (
    copy_note_id                    TEXT PRIMARY KEY,
    root_copy_id                    TEXT NOT NULL,
    owner_id                        TEXT NOT NULL,
    source_note_id                  TEXT NOT NULL,
    last_published_source_revision  INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_publish_links_root_copy_id ON publish_links(root_copy_id)`,
  `CREATE INDEX IF NOT EXISTS idx_publish_links_source_note_id ON publish_links(source_note_id)`,
  `CREATE TABLE IF NOT EXISTS publish_block_map (
    copy_note_id     TEXT NOT NULL,
    source_block_id  TEXT NOT NULL,
    copy_block_id    TEXT NOT NULL,
    PRIMARY KEY (copy_note_id, source_block_id)
  )`,

  // Note sharing (M8.1): the revision each copy note had when it was last published, so the
  // copy's own block snapshot at that revision can serve as the base of a three-way diff.
  // NULL means unknown (a share published before this column, or on another device); the diff
  // then has no base and every difference needs review. Local only, never sent to the server.
  `ALTER TABLE publish_links ADD COLUMN last_published_copy_revision INTEGER`,

  // The snapshot prune trigger again, now also keeping the snapshot at that pinned revision.
  // Same shape as the replacement above: keep the last 20 revisions, the synced revision, and
  // the published revision of a copy note.
  `DROP TRIGGER IF EXISTS block_snapshots_prune`,

  `CREATE TRIGGER block_snapshots_prune
    AFTER INSERT ON block_revision_snapshots
    BEGIN
      DELETE FROM block_revision_snapshots
      WHERE note_id = NEW.note_id
        AND revision NOT IN (
          SELECT DISTINCT revision FROM block_revision_snapshots
          WHERE note_id = NEW.note_id
          ORDER BY revision DESC
          LIMIT 20
        )
        AND revision IS NOT (
          SELECT synced_local_revision FROM note_sync_state
          WHERE note_id = NEW.note_id
        )
        AND revision IS NOT (
          SELECT last_published_copy_revision FROM publish_links
          WHERE copy_note_id = NEW.note_id
        );
    END`,

  // Note sharing Tier 2 (T2.1): what a clone follows. One row per cloned note. The base_* columns
  // hold the upstream version the cloner last saw (moved up after every update), so "keep mine" is
  // remembered. Local only, never sent to the server. A clone without block-id continuity (block
  // ids regenerated) gets no rows.
  `CREATE TABLE IF NOT EXISTS clone_follow (
    note_id             TEXT PRIMARY KEY,
    clone_root_id       TEXT NOT NULL,
    source_note_id      TEXT NOT NULL,
    source_owner_id     TEXT NOT NULL,
    base_copy_revision  INTEGER NOT NULL,
    base_title          TEXT NOT NULL,
    base_content        TEXT NOT NULL,
    base_tags           TEXT,
    base_frontmatter    TEXT,
    created_at          INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_clone_follow_clone_root_id ON clone_follow(clone_root_id)`,
  `CREATE INDEX IF NOT EXISTS idx_clone_follow_source_note_id ON clone_follow(source_note_id)`,

  // Note sharing Tier 2 (T2.1b): the rest of the spec's clone_follow shape (section 7.2), added as
  // ALTERs so vaults that already ran T2.1 get them too (initDb skips "duplicate column name").
  // share_root_id: the shared copy's share root (for the one-listing-per-share check). seen_parent_id:
  // the copy's parent as last seen (null until the first check; a null never reports a move).
  // state: 'following' | 'paused' | 'stopped' (no CHECK: a failing ALTER at start-up would block the
  // app, so the three values are enforced in code).
  `ALTER TABLE clone_follow ADD COLUMN share_root_id TEXT`,
  `ALTER TABLE clone_follow ADD COLUMN seen_parent_id TEXT`,
  `ALTER TABLE clone_follow ADD COLUMN state TEXT NOT NULL DEFAULT 'following'`,
  `ALTER TABLE clone_follow ADD COLUMN last_checked_at INTEGER`,
  `ALTER TABLE clone_follow ADD COLUMN last_applied_at INTEGER`,
  `CREATE INDEX IF NOT EXISTS idx_clone_follow_share_root_id ON clone_follow(share_root_id)`,
];