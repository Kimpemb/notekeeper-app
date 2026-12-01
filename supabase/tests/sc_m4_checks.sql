-- supabase/tests/sc_m4_checks.sql
--
-- Checks for migration D (grants on publish_shares, publish_links, publish_block_map, and the
-- tightened publish_links policy). LOCAL only (needs users a, b, c). One transaction, rolled
-- back. Every row should say ok = true.
-- Covers: F47 (explicit grants), SC12 again with real grants, the share-ownership hardening.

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
  r text; t text; p text;
begin
  select id into a from auth.users where email = 'a@test.local';
  select id into b from auth.users where email = 'b@test.local';
  select id into c from auth.users where email = 'c@test.local';
  if a is null or b is null or c is null then
    insert into res values ('SETUP', 'users a, b, c exist', false, format('a=%s b=%s c=%s', a, b, c));
    return;
  end if;

  -- Real publishes made on this local stack (a@test.local in the app) leave rows in the publish
  -- tables; these checks expect none. Inside this rolled-back transaction, clear them first.
  delete from publish_block_map where copy_note_id in (select id from notes where owner_id in (a, b, c));
  delete from publish_links where owner_id in (a, b, c);
  delete from publish_shares where owner_id in (a, b, c);

  -- ---------- grants (read straight from the catalog) ----------
  foreach t in array array['publish_shares', 'publish_links', 'publish_block_map'] loop
    insert into res values ('GRANT', t || ': authenticated has select, insert, update, delete',
      has_table_privilege('authenticated', 'public.' || t, 'select')
      and has_table_privilege('authenticated', 'public.' || t, 'insert')
      and has_table_privilege('authenticated', 'public.' || t, 'update')
      and has_table_privilege('authenticated', 'public.' || t, 'delete'), '');
    insert into res values ('GRANT', t || ': authenticated has no truncate, references or trigger',
      not has_table_privilege('authenticated', 'public.' || t, 'truncate')
      and not has_table_privilege('authenticated', 'public.' || t, 'references')
      and not has_table_privilege('authenticated', 'public.' || t, 'trigger'), '');
    insert into res values ('GRANT', t || ': anon has nothing',
      not has_table_privilege('anon', 'public.' || t, 'select')
      and not has_table_privilege('anon', 'public.' || t, 'insert')
      and not has_table_privilege('anon', 'public.' || t, 'update')
      and not has_table_privilege('anon', 'public.' || t, 'delete')
      and not has_table_privilege('anon', 'public.' || t, 'truncate'), '');
    insert into res values ('GRANT', t || ': public (every role) has nothing',
      not has_table_privilege('public', 'public.' || t, 'select')
      and not has_table_privilege('public', 'public.' || t, 'insert'), '');
    insert into res values ('GRANT', t || ': row level security is on',
      (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), '');
  end loop;

  -- ---------- setup ----------
  perform pg_temp.mk('CP1', a);
  perform pg_temp.mk('CP1k', a, 'CP1');
  perform pg_temp.mk('CP2', a);
  perform pg_temp.mk('BP1', b);

  -- ---------- A can do everything on own rows ----------
  r := pg_temp.run(a, format('insert into publish_shares (root_copy_id, owner_id, source_root_id) values (%L, %L, %L)', 'CP1', a, 'SRC1'));
  insert into res values ('OWNER', 'A creates a publish_shares row (state defaults to linked)',
    r = 'ok' and (select state from publish_shares where root_copy_id = 'CP1') = 'linked', r);
  r := pg_temp.run(a, format('insert into publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) values (%L, %L, %L, %L)', 'CP1k', 'CP1', a, 'SRC1k'));
  insert into res values ('OWNER', 'A creates a link under own share', r = 'ok', r);
  r := pg_temp.run(a, format('insert into publish_block_map (copy_note_id, source_block_id, copy_block_id) values (%L, %L, %L)', 'CP1k', 'sb', 'cb'));
  insert into res values ('OWNER', 'A writes a block-map row for own copy', r = 'ok', r);
  r := pg_temp.run(a, 'select count(*) from publish_shares') || '/' || pg_temp.run(a, 'select count(*) from publish_links') || '/' || pg_temp.run(a, 'select count(*) from publish_block_map');
  insert into res values ('OWNER', 'A reads own rows back', r = '1/1/1', r);
  r := pg_temp.run(a, format('update publish_shares set state = %L where root_copy_id = %L', 'unlinked', 'CP1'));
  insert into res values ('OWNER', 'A unlinks (state to unlinked)',
    r = 'ok' and (select state from publish_shares where root_copy_id = 'CP1') = 'unlinked', r);
  r := pg_temp.run(a, format('update publish_shares set state = %L where root_copy_id = %L', 'bogus', 'CP1'));
  insert into res values ('OWNER', 'A cannot set a state outside linked/unlinked', r like 'ERR 23514%', r);
  r := pg_temp.run(a, format('insert into publish_shares (root_copy_id, owner_id) values (%L, %L)', 'CP2', b));
  insert into res values ('OWNER', 'A cannot create a share row in B''s name', r like 'ERR 42501%', r);
  r := pg_temp.run(a, format('insert into publish_shares (root_copy_id, owner_id) values (%L, %L)', 'BP1', a));
  insert into res values ('OWNER', 'A cannot create a share row on B''s note', r like 'ERR 42501%', r);

  -- ---------- B is blocked ----------
  insert into res values ('BLOCK', 'B reads none of A''s rows',
    pg_temp.run(b, 'select count(*) from publish_shares') = '0'
    and pg_temp.run(b, 'select count(*) from publish_links') = '0'
    and pg_temp.run(b, 'select count(*) from publish_block_map') = '0', '');
  r := pg_temp.run(b, format('insert into publish_shares (root_copy_id, owner_id) values (%L, %L)', 'CP2', b));
  insert into res values ('BLOCK', 'B cannot create a share row on A''s note', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) values (%L, %L, %L, %L)', 'CP1k', 'CP1', a, 'x'));
  insert into res values ('BLOCK', 'B cannot write a link in A''s name', r like 'ERR 42501%', r);
  perform pg_temp.run(b, 'delete from publish_shares');
  perform pg_temp.run(b, 'delete from publish_links');
  perform pg_temp.run(b, 'delete from publish_block_map');
  perform pg_temp.run(b, format('update publish_shares set state = %L', 'linked'));
  insert into res values ('BLOCK', 'B''s delete and update touch nothing',
    (select count(*) from publish_shares) = 1 and (select count(*) from publish_links) = 1
    and (select count(*) from publish_block_map) = 1
    and (select state from publish_shares where root_copy_id = 'CP1') = 'unlinked', '');
  r := pg_temp.run(b, 'truncate publish_links');
  insert into res values ('BLOCK', 'B cannot truncate', r like 'ERR 42501%', r);
  r := pg_temp.run(c, 'select count(*) from publish_shares');
  insert into res values ('BLOCK', 'C reads nothing', r = '0', r);

  -- ---------- hardening: a link must point at the caller's own share ----------
  r := pg_temp.run(b, format('insert into publish_shares (root_copy_id, owner_id) values (%L, %L)', 'BP1', b));
  insert into res values ('HARDEN', 'B creates a share on own note', r = 'ok', r);
  perform pg_temp.mk('BP1k', b, 'BP1');
  r := pg_temp.run(b, format('insert into publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) values (%L, %L, %L, %L)', 'BP1k', 'CP1', b, 'x'));
  insert into res values ('HARDEN', 'B cannot attach a link to A''s share root', r like 'ERR 42501%', r);
  r := pg_temp.run(b, format('insert into publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) values (%L, %L, %L, %L)', 'BP1k', 'BP1', b, 'x'));
  insert into res values ('HARDEN', 'B can link under B''s own share', r = 'ok', r);

  -- ---------- signed out ----------
  r := pg_temp.run(null, 'select count(*) from publish_shares', 'anon');
  insert into res values ('ANON', 'signed-out read is refused', r like 'ERR 42501%', r);
  r := pg_temp.run(null, format('insert into publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) values (%L, %L, %L, %L)', 'CP2', 'CP1', a, 'x'), 'anon');
  insert into res values ('ANON', 'signed-out write is refused', r like 'ERR 42501%', r);

  -- ---------- cleanup path: deleting a share removes its links and block rows ----------
  r := pg_temp.run(a, format('delete from publish_shares where root_copy_id = %L', 'CP1'));
  insert into res values ('OWNER', 'A deletes a share: its links go with it, block rows stay (they hang off the notes)',
    r = 'ok' and (select count(*) from publish_links where root_copy_id = 'CP1') = 0
    and (select count(*) from publish_block_map where copy_note_id = 'CP1k') = 1, r);
end
$$;

select * from res order by check_id, what;

rollback;
