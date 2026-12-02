-- supabase/tests/sc_m6_checks.sql
--
-- Checks for M6 (Shared with me): a reader sees exactly what the policies allow, through the same
-- queries the app's loaders run (loadSharedWithMe, loadShareTree, loadSharedNote). Run by
-- run_all.sh, or paste into the LOCAL Studio SQL Editor (choose "Run without RLS"). Never live.
-- Needs users a@test.local, b@test.local, c@test.local and migrations through E applied.
-- One transaction, rolled back. Every row should say ok = true.
-- Covers: own grant rows, root and tree reads, no read without a grant, no read of unshared notes,
-- no writes by a reader, author handles through get_profiles, the newest updated_at (M6-E),
-- and that access removal (revoke, Stop sharing) leaves a reader with no rows and no error.

begin;

create temp table res (check_id text, what text, ok boolean, detail text);
grant all on res to public;

create function pg_temp.run(u uuid, q text, rl text default 'authenticated') returns text
language plpgsql as $f$
declare r text;
begin
  perform set_config('request.jwt.claims',
    case when u is null then '' else json_build_object('sub', u)::text end, true);
  execute format('set local role %I', rl);
  begin
    if q ilike 'select%' then execute q into r; else execute q; r := 'ok'; end if;
  exception when others then
    r := 'ERR ' || sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end
$f$;

create function pg_temp.mk(id text, owner uuid, parent text default null) returns void
language sql as $f$
  insert into notes (id, owner_id, title, parent_id, source_type, rag_excluded)
  values (id, owner, id, parent, 'note', false)
$f$;

do $$
declare
  a uuid; b uuid; c uuid;
  r text;
begin
  select id into a from auth.users where email = 'a@test.local';
  select id into b from auth.users where email = 'b@test.local';
  select id into c from auth.users where email = 'c@test.local';
  if a is null or b is null or c is null then
    insert into res values ('SETUP', 'users a, b, c exist', false, format('a=%s b=%s c=%s', a, b, c));
    return;
  end if;

  delete from publish_block_map where copy_note_id in (select id from notes where owner_id in (a, b, c));
  delete from publish_links where owner_id in (a, b, c);
  delete from publish_shares where owner_id in (a, b, c);
  delete from profiles where user_id in (a, b, c);
  -- In-app sharing leaves grant rows behind (F75 again); clear them inside this rolled-back transaction.
  delete from note_shares where user_id in (a, b, c)
    or note_id in (select id from notes where owner_id in (a, b, c));
  insert into profiles (user_id, handle, display_name) values
    (a, 'm6_alice', 'Alice'), (b, 'm6_bob', null), (c, 'm6_carol', 'Carol');

  -- A owns three trees: m6_r1 (root + 2 children, one nested), m6_r2 (root only), and an unshared
  -- note m6_priv. A shares r1 and r2 with B. C gets nothing. B owns one note of their own.
  perform pg_temp.mk('m6_r1', a);
  perform pg_temp.mk('m6_r1a', a, 'm6_r1');
  perform pg_temp.mk('m6_r1b', a, 'm6_r1a');
  perform pg_temp.mk('m6_r2', a);
  perform pg_temp.mk('m6_priv', a);
  perform pg_temp.mk('m6_bown', b);
  update notes set content = '{"type":"doc"}' where id = 'm6_r1a';
  r := pg_temp.run(a, 'select share_note(''m6_r1'', array[''' || b || ''']::uuid[])');
  insert into res values ('SETUP', 'A shares tree r1 with B', r not like 'ERR%', r);
  r := pg_temp.run(a, 'select share_note(''m6_r2'', array[''' || b || ''']::uuid[])');
  insert into res values ('SETUP', 'A shares tree r2 with B', r not like 'ERR%', r);

  update notes set updated_at = '2026-11-01T10:00:00Z' where id in ('m6_r1', 'm6_r1a');
  update notes set updated_at = '2026-12-01T10:00:00Z' where id = 'm6_r1b';
  update notes set updated_at = '2026-10-01T10:00:00Z' where id = 'm6_r2';

  -- ---------- 1. my own grant rows (loadSharedWithMe step 1) ----------
  r := pg_temp.run(b, format('select count(*) from note_shares where user_id = %L', b));
  insert into res values ('GRANT', 'B reads exactly their own two grant rows', r = '2', r);
  r := pg_temp.run(b, 'select count(*) from note_shares');
  insert into res values ('GRANT', 'B, who owns no share, sees no other grant rows at all', r = '2', r);
  r := pg_temp.run(c, 'select count(*) from note_shares');
  insert into res values ('GRANT', 'C sees no grant rows', r = '0', r);
  r := pg_temp.run(a, format('select count(*) from note_shares where user_id = %L', a));
  insert into res values ('GRANT', 'A holds no grant: filtering by user_id gives 0', r = '0', r);
  r := pg_temp.run(a, 'select count(*) from note_shares');
  insert into res values ('GRANT', 'A unfiltered also sees grants on their own roots (so the loader must filter by user_id)', r = '2', r);

  -- ---------- 2. the root notes by id (step 2) ----------
  r := pg_temp.run(b, 'select count(*) from notes where id in (''m6_r1'', ''m6_r2'') and is_published = true and deleted_at is null');
  insert into res values ('ROOT', 'B reads both share roots by id', r = '2', r);
  r := pg_temp.run(c, 'select count(*) from notes where id in (''m6_r1'', ''m6_r2'')');
  insert into res values ('ROOT', 'C reads neither root', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from notes where id = ''m6_priv''');
  insert into res values ('ROOT', 'B cannot read A''s unshared note by id', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from notes where id = ''m6_bown''');
  insert into res values ('ROOT', 'B still reads their own note (the loader must ignore it: no share_root_id)', r = '1', r);
  r := pg_temp.run(b, 'select share_root_id is null from notes where id = ''m6_bown''');
  insert into res values ('ROOT', '...and it has no share_root_id, so loadSharedNote treats it as no access', r = 'true', r);

  -- ---------- 3. the tree (loadShareTree) and one note (loadSharedNote) ----------
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m6_r1'' and deleted_at is null');
  insert into res values ('TREE', 'B sees all three notes of tree r1', r = '3', r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m6_r2'' and deleted_at is null');
  insert into res values ('TREE', 'B sees the single note of tree r2', r = '1', r);
  r := pg_temp.run(c, 'select count(*) from notes where share_root_id in (''m6_r1'', ''m6_r2'')');
  insert into res values ('TREE', 'C sees no tree rows', r = '0', r);
  r := pg_temp.run(b, 'select content from notes where id = ''m6_r1a''');
  insert into res values ('NOTE', 'B reads the content of a nested share note', r = '{"type":"doc"}', r);
  r := pg_temp.run(c, 'select count(*) from notes where id = ''m6_r1a''');
  insert into res values ('NOTE', 'C cannot read that note', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from block_revision_snapshots where note_id in (select id from notes where share_root_id = ''m6_r1'')');
  insert into res values ('NOTE', 'B can read snapshot rows of the share without error (count is a number)', r !~ '^ERR', r);

  -- ---------- 4. newest change (M6-E) ----------
  r := pg_temp.run(b, 'select max(updated_at)::text from notes where share_root_id = ''m6_r1'' and deleted_at is null');
  insert into res values ('UPDATED', 'B sees the newest updated_at of tree r1 (the nested child, 1 Dec)', r like '2026-12-01%', r);
  update notes set updated_at = '2026-12-02T09:00:00Z', content = '{"type":"doc","x":1}' where id = 'm6_r1a';
  r := pg_temp.run(b, 'select max(updated_at)::text from notes where share_root_id = ''m6_r1'' and deleted_at is null');
  insert into res values ('UPDATED', 'after the author writes a change, the newest date B sees moves (2 Dec)', r like '2026-12-02%', r);
  update notes set title = 'renamed only' where id = 'm6_r1';
  r := pg_temp.run(b, 'select max(updated_at)::text from notes where share_root_id = ''m6_r1'' and deleted_at is null');
  insert into res values ('UPDATED', 'a rename alone does not move it (F49: only content writes stamp updated_at)', r like '2026-12-02%', r);

  -- ---------- 5. readers cannot write ----------
  perform pg_temp.run(b, 'update notes set title = ''hacked'' where id = ''m6_r1a''');
  insert into res values ('WRITE', 'B''s update of a shared note changes nothing',
    (select title from notes where id = 'm6_r1a') = 'm6_r1a', (select title from notes where id = 'm6_r1a'));
  perform pg_temp.run(b, 'delete from notes where id = ''m6_r1a''');
  insert into res values ('WRITE', 'B''s delete of a shared note removes nothing',
    exists (select 1 from notes where id = 'm6_r1a'), '');
  r := pg_temp.run(b, 'insert into notes (id, owner_id, title, parent_id, share_root_id, is_published) values (''m6_evil'', ''' || b || ''', ''x'', ''m6_r1'', ''m6_r1'', true)');
  insert into res values ('WRITE', 'B cannot plant a note inside A''s share (no row is flagged as part of it)',
    not exists (select 1 from notes where id = 'm6_evil' and share_root_id = 'm6_r1'), r);
  perform pg_temp.run(b, 'delete from note_shares where note_id = ''m6_r1'' and user_id = ''' || b || '''');
  insert into res values ('WRITE', 'B cannot delete their own grant row (only the owner manages grants)',
    exists (select 1 from note_shares where note_id = 'm6_r1' and user_id = b), '');

  -- ---------- 6. author handles (step 3) ----------
  r := pg_temp.run(b, format('select handle from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('HANDLE', 'B sees the author''s handle through get_profiles', r = 'm6_alice', r);
  r := pg_temp.run(c, format('select count(*) from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('HANDLE', 'C, with no grant, does not see A''s profile', r = '0', r);

  -- ---------- 7. access removed: no rows, no error ----------
  delete from note_shares where note_id = 'm6_r2' and user_id = b;
  r := pg_temp.run(b, 'select count(*) from notes where id = ''m6_r2''');
  insert into res values ('REVOKE', 'after the author removes B, the root is gone for B (no error)', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m6_r2''');
  insert into res values ('REVOKE', '...and so is the tree', r = '0', r);
  r := pg_temp.run(b, format('select count(*) from note_shares where user_id = %L', b));
  insert into res values ('REVOKE', '...and B''s own grant list drops to one row', r = '1', r);

  r := pg_temp.run(a, 'select unshare_note(''m6_r1'')');
  insert into res values ('STOP', 'A uses Stop sharing on r1', r not like 'ERR%', r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m6_r1'' or id = ''m6_r1a''');
  insert into res values ('STOP', 'after Stop sharing, B sees no note of that tree (no error)', r = '0', r);
  r := pg_temp.run(b, format('select count(*) from note_shares where user_id = %L', b));
  insert into res values ('STOP', '...and has no grant rows left', r = '0', r);

  -- ---------- 8. signed out ----------
  r := pg_temp.run(null, 'select count(*) from notes where share_root_id is not null', 'anon');
  insert into res values ('ANON', 'anon reads no shared notes', r = '0' or r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select count(*) from note_shares', 'anon');
  insert into res values ('ANON', 'anon reads no grant rows', r = '0' or r like 'ERR 42501%', r);
end
$$;

select * from res order by check_id, what;

rollback;
