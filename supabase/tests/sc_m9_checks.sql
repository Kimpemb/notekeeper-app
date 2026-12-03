-- supabase/tests/sc_m9_checks.sql
--
-- Checks for M9 (Teams): SC5, SC10, SC11, plus non-member isolation, the 25-member cap, leave and
-- delete, anon, grants, and the team rules in get_profiles. Run by run_all.sh, or paste into the
-- LOCAL Studio SQL Editor (choose "Run without RLS"). Never live.
-- Needs users a@test.local, b@test.local, c@test.local and migrations through F applied.
-- One transaction, rolled back. Every row should say ok = true.
-- The cap check inserts 24 throwaway rows into auth.users inside the transaction (rolled back).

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
  t1 uuid := 'aaaaaaaa-0000-0000-0000-0000000000a1';
  t2 uuid := 'aaaaaaaa-0000-0000-0000-0000000000a2';
  r text;
  i integer;
  fake uuid;
begin
  select id into a from auth.users where email = 'a@test.local';
  select id into b from auth.users where email = 'b@test.local';
  select id into c from auth.users where email = 'c@test.local';
  if a is null or b is null or c is null then
    insert into res values ('SETUP', 'users a, b, c exist', false, format('a=%s b=%s c=%s', a, b, c));
    return;
  end if;

  delete from team_shared_roots where team_id in (select id from teams where owner_id in (a, b, c));
  delete from team_members where team_id in (select id from teams where owner_id in (a, b, c));
  delete from teams where owner_id in (a, b, c);
  delete from publish_block_map where copy_note_id in (select id from notes where owner_id in (a, b, c));
  delete from publish_links where owner_id in (a, b, c);
  delete from publish_shares where owner_id in (a, b, c);
  delete from profiles where user_id in (a, b, c);
  delete from note_shares where user_id in (a, b, c)
    or note_id in (select id from notes where owner_id in (a, b, c));
  insert into profiles (user_id, handle, display_name) values
    (a, 'm9_alice', 'Alice'), (b, 'm9_bob', null), (c, 'm9_carol', 'Carol');

  -- Trees. A owns r1 (root + child) and r2; B owns br (root) and bpriv (never shared); C owns cr.
  perform pg_temp.mk('m9_r1', a);
  perform pg_temp.mk('m9_r1a', a, 'm9_r1');
  perform pg_temp.mk('m9_r2', a);
  perform pg_temp.mk('m9_br', b);
  perform pg_temp.mk('m9_bpriv', b);
  perform pg_temp.mk('m9_cr', c);
  update notes set content = '{"type":"doc"}' where id = 'm9_r1a';
  r := pg_temp.run(a, 'select share_note(''m9_r1'')');
  insert into res values ('SETUP', 'A shares tree r1 (no people)', r not like 'ERR%', r);
  r := pg_temp.run(a, 'select share_note(''m9_r2'')');
  insert into res values ('SETUP', 'A shares r2 (no people)', r not like 'ERR%', r);
  r := pg_temp.run(b, 'select share_note(''m9_br'')');
  insert into res values ('SETUP', 'B shares br (no people)', r not like 'ERR%', r);
  r := pg_temp.run(c, 'select share_note(''m9_cr'')');
  insert into res values ('SETUP', 'C shares cr (no people)', r not like 'ERR%', r);

  -- ---------- 1. create a team; the owner is a member ----------
  r := pg_temp.run(a, format('insert into teams (id, owner_id, name) values (%L, %L, %L)', t1, a, 'Alpha'));
  insert into res values ('TEAM', 'A creates a team', r = 'ok', r);
  r := pg_temp.run(a, format('select count(*) from team_members where team_id = %L', t1));
  insert into res values ('TEAM', 'the owner is a member at once (trigger)', r = '1', r);
  r := pg_temp.run(a, format('insert into teams (id, owner_id, name) values (%L, %L, %L)', gen_random_uuid(), b, 'Fake'));
  insert into res values ('TEAM', 'A cannot create a team owned by B', r like 'ERR 42501%', r);
  r := pg_temp.run(a, format('insert into teams (id, owner_id, name) values (%L, %L, %L)', gen_random_uuid(), a, '   '));
  insert into res values ('TEAM', 'a blank team name is refused', r like 'ERR 23514%', r);
  r := pg_temp.run(a, format('update teams set name = %L where id = %L', 'Alpha 2', t1));
  insert into res values ('TEAM', 'the owner renames the team',
    (select name from teams where id = t1) = 'Alpha 2', r);
  perform pg_temp.run(a, format('update teams set name = %L where id = %L', 'Alpha', t1));
  r := pg_temp.run(a, format('update teams set owner_id = %L where id = %L', b, t1));
  insert into res values ('TEAM', 'the owner cannot hand the team to someone else (column grant)',
    r like 'ERR 42501%' and (select owner_id from teams where id = t1) = a, r);

  -- ---------- 2. members: only the owner adds ----------
  r := pg_temp.run(b, format('insert into team_members (team_id, user_id) values (%L, %L)', t1, b));
  insert into res values ('MEMBER', 'B cannot add themselves to A''s team', r like 'ERR 42501%', r);
  r := pg_temp.run(a, format('insert into team_members (team_id, user_id) values (%L, %L)', t1, b));
  insert into res values ('MEMBER', 'A adds B', r = 'ok', r);
  r := pg_temp.run(b, format('insert into team_members (team_id, user_id) values (%L, %L)', t1, c));
  insert into res values ('MEMBER', 'B (a member, not the owner) cannot add C', r like 'ERR 42501%', r);
  insert into res values ('MEMBER', '...and C was not added',
    not exists (select 1 from team_members where team_id = t1 and user_id = c), '');

  -- ---------- 3. SC-M9-a: a non-member sees nothing of the team ----------
  r := pg_temp.run(b, format('select count(*) from team_members where team_id = %L', t1));
  insert into res values ('NONMEMBER', 'B (member) lists both members', r = '2', r);
  r := pg_temp.run(b, format('select count(*) from teams where id = %L', t1));
  insert into res values ('NONMEMBER', 'B (member) reads the team row', r = '1', r);
  r := pg_temp.run(c, 'select count(*) from teams');
  insert into res values ('NONMEMBER', 'C reads no team', r = '0', r);
  r := pg_temp.run(c, 'select count(*) from team_members');
  insert into res values ('NONMEMBER', 'C lists no members', r = '0', r);
  r := pg_temp.run(c, 'select count(*) from team_shared_roots');
  insert into res values ('NONMEMBER', 'C sees no attachments', r = '0', r);

  -- ---------- 4. SC11: attach rules ----------
  r := pg_temp.run(a, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_r1'', ''read'', %L)', t1, a));
  insert into res values ('ATTACH', 'A (owner and member) attaches their own root r1', r = 'ok', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_r2'', ''read'', %L)', t1, b));
  insert into res values ('ATTACH', 'SC11: B cannot attach A''s root r2 (as themselves)', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_r2'', ''read'', %L)', t1, a));
  insert into res values ('ATTACH', 'SC11: B cannot attach r2 pretending to be A (shared_by = A)', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_br'', ''read'', %L)', t1, a));
  insert into res values ('ATTACH', 'B cannot attach their own root with shared_by = A', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_br'', ''suggest'', %L)', t1, b));
  insert into res values ('ATTACH', 'B cannot attach with a role above read (Tier 1)', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_bpriv'', ''read'', %L)', t1, b));
  insert into res values ('ATTACH', 'B cannot attach a note that is not a share root', r like 'ERR 42501%', r);
  r := pg_temp.run(c, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_cr'', ''read'', %L)', t1, c));
  insert into res values ('ATTACH', 'C (not a member) cannot attach their own root', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_br'', ''read'', %L)', t1, b));
  insert into res values ('ATTACH', 'B attaches their own root br', r = 'ok', r);

  -- ---------- 5. reading through the team ----------
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1''');
  insert into res values ('READ', 'B reads A''s tree r1 through the team (2 notes)', r = '2', r);
  r := pg_temp.run(b, 'select content from notes where id = ''m9_r1a''');
  insert into res values ('READ', 'B reads the content of a note in it', r = '{"type":"doc"}', r);
  r := pg_temp.run(b, 'select count(*) from notes where id = ''m9_r2''');
  insert into res values ('READ', 'B cannot read r2 (not attached, not granted)', r = '0', r);
  r := pg_temp.run(a, 'select count(*) from notes where share_root_id = ''m9_br''');
  insert into res values ('READ', 'A (a member) reads B''s attached root br', r = '1', r);
  r := pg_temp.run(c, 'select count(*) from notes where share_root_id in (''m9_r1'', ''m9_br'')');
  insert into res values ('READ', 'C reads neither tree', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from block_revision_snapshots where note_id in (select id from notes where share_root_id = ''m9_r1'')');
  insert into res values ('READ', 'B reads snapshot rows of the team share without error', r !~ '^ERR', r);
  perform pg_temp.run(b, 'update notes set title = ''hacked'' where id = ''m9_r1a''');
  insert into res values ('READ', 'a team reader cannot write the note',
    (select title from notes where id = 'm9_r1a') = 'm9_r1a', '');
  r := pg_temp.run(b, 'select role from my_share_roots()');
  insert into res values ('ROOTS', 'my_share_roots for B lists r1 only (not their own br)', r = 'read', r);
  r := pg_temp.run(b, 'select count(*) from my_share_roots()');
  insert into res values ('ROOTS', '...exactly one row', r = '1', r);
  r := pg_temp.run(b, 'select root_id from my_share_roots()');
  insert into res values ('ROOTS', '...and that row is r1', r = 'm9_r1', r);
  r := pg_temp.run(c, 'select count(*) from my_share_roots()');
  insert into res values ('ROOTS', 'C has no roots', r = '0', r);

  -- ---------- 6. SC-M9-e: get_profiles team rules ----------
  r := pg_temp.run(b, format('select handle from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('PROFILES', 'B sees A''s handle (peer and owner of a root via the team)', r = 'm9_alice', r);
  r := pg_temp.run(a, format('select count(*) from get_profiles(array[%L]::uuid[])', b));
  insert into res values ('PROFILES', 'A sees B (peer)', r = '1', r);
  r := pg_temp.run(c, format('select count(*) from get_profiles(array[%L, %L]::uuid[])', a, b));
  insert into res values ('PROFILES', 'C (in no team, no grant) sees neither A nor B', r = '0', r);
  r := pg_temp.run(b, format('select count(*) from get_profiles(array[%L]::uuid[])', c));
  insert into res values ('PROFILES', 'B still does not see C (no shared team)', r = '0', r);

  -- ---------- 7. SC5: removing a member ends access on the next read ----------
  r := pg_temp.run(b, format('delete from team_members where team_id = %L and user_id = %L', t1, a));
  insert into res values ('REMOVE', 'B (a member) cannot remove A',
    exists (select 1 from team_members where team_id = t1 and user_id = a), r);
  r := pg_temp.run(a, format('delete from team_members where team_id = %L and user_id = %L', t1, a));
  insert into res values ('REMOVE', 'the owner''s own member row cannot be removed',
    exists (select 1 from team_members where team_id = t1 and user_id = a), r);
  r := pg_temp.run(a, format('delete from team_members where team_id = %L and user_id = %L', t1, b));
  insert into res values ('REMOVE', 'SC5: A removes B', not exists (select 1 from team_members where team_id = t1 and user_id = b), r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1'' or id = ''m9_r1a''');
  insert into res values ('REMOVE', 'SC5: B reads nothing of r1 on the next request (no error)', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from block_revision_snapshots where note_id = ''m9_r1a''');
  insert into res values ('REMOVE', 'SC5: ...nor its snapshots', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from my_share_roots()');
  insert into res values ('REMOVE', 'SC5: ...and my_share_roots is empty', r = '0', r);
  r := pg_temp.run(b, format('select count(*) from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('REMOVE', '...and B no longer sees A''s profile', r = '0', r);
  r := pg_temp.run(b, format('select count(*) from teams where id = %L', t1));
  insert into res values ('REMOVE', '...nor the team', r = '0', r);
  r := pg_temp.run(a, 'select count(*) from notes where share_root_id = ''m9_br''');
  insert into res values ('REMOVE', 'T-F: B''s attachment br stays until detached (A still reads it)', r = '1', r);

  -- ---------- 8. SC11: detach rules ----------
  r := pg_temp.run(b, format('delete from team_shared_roots where team_id = %L and root_id = ''m9_br''', t1));
  insert into res values ('DETACH', 'a removed member can still detach their own attachment',
    not exists (select 1 from team_shared_roots where team_id = t1 and root_id = 'm9_br'), r);
  -- Re-add B, B re-attaches br; then the owner detaches it, and B cannot detach A's r1.
  perform pg_temp.run(a, format('insert into team_members (team_id, user_id) values (%L, %L)', t1, b));
  perform pg_temp.run(b, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_br'', ''read'', %L)', t1, b));
  r := pg_temp.run(b, format('delete from team_shared_roots where team_id = %L and root_id = ''m9_r1''', t1));
  insert into res values ('DETACH', 'SC11: a member cannot detach another member''s attachment',
    exists (select 1 from team_shared_roots where team_id = t1 and root_id = 'm9_r1'), r);
  r := pg_temp.run(a, format('delete from team_shared_roots where team_id = %L and root_id = ''m9_br''', t1));
  insert into res values ('DETACH', 'SC11: the team owner detaches any attachment (B''s br)',
    not exists (select 1 from team_shared_roots where team_id = t1 and root_id = 'm9_br'), r);
  r := pg_temp.run(a, 'select count(*) from notes where share_root_id = ''m9_br''');
  insert into res values ('DETACH', '...and A no longer reads br', r = '0', r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1''');
  insert into res values ('DETACH', 'B (re-added) reads r1 again', r = '2', r);

  -- ---------- 9. leave, and Stop sharing ----------
  r := pg_temp.run(b, format('delete from team_members where team_id = %L and user_id = %L', t1, b));
  insert into res values ('LEAVE', 'B leaves the team', not exists (select 1 from team_members where team_id = t1 and user_id = b), r);
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1''');
  insert into res values ('LEAVE', '...and loses access to r1', r = '0', r);
  perform pg_temp.run(a, format('insert into team_members (team_id, user_id) values (%L, %L)', t1, b));
  r := pg_temp.run(a, 'select unshare_note(''m9_r1'')');
  insert into res values ('STOP', 'A uses Stop sharing on r1', r not like 'ERR%', r);
  insert into res values ('STOP', '...which clears the team attachment',
    not exists (select 1 from team_shared_roots where root_id = 'm9_r1'), '');
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1'' or id = ''m9_r1a''');
  insert into res values ('STOP', '...and B (still a member) reads nothing', r = '0', r);

  -- ---------- 10. SC10: direct grant plus team grant ----------
  r := pg_temp.run(a, format('select share_grant(''m9_r2'', %L, ''read'')', b));
  insert into res values ('SC10', 'A grants B read directly on r2', r not like 'ERR%', r);
  r := pg_temp.run(b, 'select share_role(''m9_r2'')');
  insert into res values ('SC10', 'B''s role is read', r = 'read', r);
  -- Tier 1 clients cannot attach above read, so the suggest attachment is set up as the owner of the DB.
  insert into team_shared_roots (team_id, root_id, role, shared_by) values (t1, 'm9_r2', 'suggest', a);
  r := pg_temp.run(b, 'select share_role(''m9_r2'')');
  insert into res values ('SC10', 'direct read + team suggest = suggest', r = 'suggest', r);
  r := pg_temp.run(b, 'select count(*) from my_share_roots() where root_id = ''m9_r2''');
  insert into res values ('SC10', 'my_share_roots lists r2 once, not twice', r = '1', r);
  r := pg_temp.run(b, 'select role from my_share_roots() where root_id = ''m9_r2''');
  insert into res values ('SC10', '...with the higher role', r = 'suggest', r);
  delete from team_shared_roots where team_id = t1 and root_id = 'm9_r2';
  r := pg_temp.run(b, 'select share_role(''m9_r2'')');
  insert into res values ('SC10', 'removing the team attachment drops B to read', r = 'read', r);
  r := pg_temp.run(a, format('select share_revoke(''m9_r2'', %L)', b));
  r := pg_temp.run(b, 'select coalesce(share_role(''m9_r2''), ''none'')');
  insert into res values ('SC10', 'revoking the direct grant leaves B with no role', r = 'none', r);
  r := pg_temp.run(c, 'select coalesce(share_role(''m9_r2''), ''none'')');
  insert into res values ('SC10', 'C has no role', r = 'none', r);

  -- ---------- 11. SC-M9-b: the 25-member cap (owner included) ----------
  r := pg_temp.run(a, format('insert into teams (id, owner_id, name) values (%L, %L, %L)', t2, a, 'Big'));
  insert into res values ('CAP', 'A creates a second team', r = 'ok', r);
  for i in 1..24 loop
    fake := gen_random_uuid();
    insert into auth.users (id, email) values (fake, 'm9_fake_' || i || '@test.local');
    insert into team_members (team_id, user_id) values (t2, fake);
  end loop;
  insert into res values ('CAP', 'the team holds 25 people (owner + 24)',
    (select count(*) from team_members where team_id = t2) = 25, '');
  r := pg_temp.run(a, format('insert into team_members (team_id, user_id) values (%L, %L)', t2, b));
  insert into res values ('CAP', 'SC-M9-b: the 26th member is refused', r like 'ERR P0001 team_full%', r);
  insert into res values ('CAP', '...and the team is still 25',
    (select count(*) from team_members where team_id = t2) = 25, '');

  -- ---------- 12. deleting a team ends access ----------
  r := pg_temp.run(b, format('delete from teams where id = %L', t1));
  insert into res values ('DELETE', 'B (a member, not the owner) cannot delete the team',
    exists (select 1 from teams where id = t1), r);
  perform pg_temp.run(a, 'select share_note(''m9_r1'')');
  perform pg_temp.run(a, format('insert into team_shared_roots (team_id, root_id, role, shared_by) values (%L, ''m9_r1'', ''read'', %L)', t1, a));
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1''');
  insert into res values ('DELETE', 'after re-sharing and re-attaching, B reads r1 through the team', r = '2', r);
  r := pg_temp.run(a, format('delete from teams where id = %L', t1));
  insert into res values ('DELETE', 'SC-M9-c: the owner deletes the team', not exists (select 1 from teams where id = t1), r);
  insert into res values ('DELETE', '...members and attachments are gone',
    not exists (select 1 from team_members where team_id = t1)
    and not exists (select 1 from team_shared_roots where team_id = t1), '');
  r := pg_temp.run(b, 'select count(*) from notes where share_root_id = ''m9_r1''');
  insert into res values ('DELETE', '...and B reads nothing', r = '0', r);

  -- ---------- 13. SC-M9-d: signed out ----------
  r := pg_temp.run(null, 'select count(*) from teams', 'anon');
  insert into res values ('ANON', 'anon reads no teams', r = '0' or r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select count(*) from team_members', 'anon');
  insert into res values ('ANON', 'anon reads no team members', r = '0' or r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select count(*) from team_shared_roots', 'anon');
  insert into res values ('ANON', 'anon reads no attachments', r = '0' or r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select count(*) from my_share_roots()', 'anon');
  insert into res values ('ANON', 'anon cannot call my_share_roots', r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select share_role(''m9_r2'')', 'anon');
  insert into res values ('ANON', 'anon cannot call share_role', r like 'ERR 42501%', r);

  -- ---------- 14. grants ----------
  insert into res values ('GRANT', 'authenticated has no TRUNCATE on the team tables',
    not has_table_privilege('authenticated', 'public.teams', 'TRUNCATE')
    and not has_table_privilege('authenticated', 'public.team_members', 'TRUNCATE')
    and not has_table_privilege('authenticated', 'public.team_shared_roots', 'TRUNCATE'), '');
  insert into res values ('GRANT', 'anon has no privileges on the team tables',
    not has_table_privilege('anon', 'public.teams', 'SELECT')
    and not has_table_privilege('anon', 'public.team_members', 'SELECT')
    and not has_table_privilege('anon', 'public.team_shared_roots', 'SELECT'), '');
  insert into res values ('GRANT', 'team_members and team_shared_roots cannot be updated by clients',
    not has_table_privilege('authenticated', 'public.team_members', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.team_shared_roots', 'UPDATE'), '');
end
$$;

select * from res order by check_id, what;

rollback;
