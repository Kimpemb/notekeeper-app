-- supabase/tests/sc_m5_checks.sql
--
-- Checks for migration E (get_profiles). Run by run_all.sh, or paste into the LOCAL Studio SQL
-- Editor (choose "Run without RLS"). Never live.
-- Needs users a@test.local, b@test.local, c@test.local and migrations through E applied.
-- One transaction, rolled back. Every row should say ok = true.
-- Covers: visibility rules (self, granted by me, granted to me, nobody else, no transitivity),
-- omission instead of error, limits, anon and signed-out denial, grants, and that profiles
-- itself stays own-row-only (SC13).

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

-- Number of rows get_profiles returns for caller u when asked about the given ids.
create function pg_temp.gp(u uuid, ids uuid[]) returns text
language sql as $f$
  select pg_temp.run(u, format('select count(*) from get_profiles(%L::uuid[])', ids::text))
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

  delete from profiles where user_id in (a, b, c);
  -- In-app sharing leaves grant rows behind (F75 again); clear them inside this rolled-back transaction.
  delete from note_shares where user_id in (a, b, c)
    or note_id in (select id from notes where owner_id in (a, b, c));
  insert into profiles (user_id, handle, display_name) values
    (a, 'm5_alice', 'Alice'), (b, 'm5_bob', null), (c, 'm5_carol', 'Carol');

  -- A owns two roots, C owns one. A shares both of its roots with B (two grants, one person).
  perform pg_temp.mk('m5_root_a1', a);
  perform pg_temp.mk('m5_root_a2', a);
  perform pg_temp.mk('m5_root_c1', c);
  insert into note_shares (note_id, user_id) values ('m5_root_a1', b), ('m5_root_a2', b);

  -- ---------- grants and definition ----------
  insert into res values ('GRANT', 'authenticated can execute get_profiles',
    has_function_privilege('authenticated', 'public.get_profiles(uuid[])', 'execute'), '');
  insert into res values ('GRANT', 'anon cannot execute get_profiles',
    not has_function_privilege('anon', 'public.get_profiles(uuid[])', 'execute'), '');
  insert into res values ('GRANT', 'public cannot execute get_profiles',
    not has_function_privilege('public', 'public.get_profiles(uuid[])', 'execute'), '');
  insert into res values ('DEF', 'security definer with a fixed search_path',
    (select p.prosecdef and exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%')
       from pg_proc p where p.oid = 'public.get_profiles(uuid[])'::regprocedure), '');

  -- ---------- who sees whom ----------
  insert into res values ('SEE', 'A sees B (A granted B access)', pg_temp.gp(a, array[b]) = '1', pg_temp.gp(a, array[b]));
  insert into res values ('SEE', 'B sees A (A granted B access)', pg_temp.gp(b, array[a]) = '1', pg_temp.gp(b, array[a]));
  insert into res values ('SEE', 'a person sees themselves', pg_temp.gp(c, array[c]) = '1', pg_temp.gp(c, array[c]));
  insert into res values ('SEE', 'C sees nobody they are not connected to',
    pg_temp.gp(c, array[a, b]) = '0', pg_temp.gp(c, array[a, b]));
  insert into res values ('SEE', 'A does not see C (no share between them)', pg_temp.gp(a, array[c]) = '0', '');
  insert into res values ('SEE', 'B does not see C', pg_temp.gp(b, array[c]) = '0', '');
  insert into res values ('SEE', 'two grants to the same person still give one row',
    pg_temp.gp(a, array[b]) = '1', pg_temp.gp(a, array[b]));
  insert into res values ('SEE', 'duplicate ids in the request give one row',
    pg_temp.gp(a, array[b, b, b]) = '1', pg_temp.gp(a, array[b, b, b]));
  insert into res values ('SEE', 'a mixed request returns only what is visible',
    pg_temp.gp(a, array[a, b, c, gen_random_uuid()]) = '2', pg_temp.gp(a, array[a, b, c, gen_random_uuid()]));

  -- ---------- returned fields ----------
  r := pg_temp.run(a, format('select handle || ''/'' || coalesce(display_name, ''<null>'') from get_profiles(array[%L]::uuid[])', b));
  insert into res values ('FIELDS', 'a null display name comes back as null', r = 'm5_bob/<null>', r);
  r := pg_temp.run(b, format('select handle || ''/'' || coalesce(display_name, ''<null>'') from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('FIELDS', 'handle and display name are returned', r = 'm5_alice/Alice', r);
  r := pg_temp.run(b, format('select user_id::text from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('FIELDS', 'user_id is returned so the client can match rows', r = a::text, r);
  insert into res values ('FIELDS', 'exactly three columns',
    (select count(*) from pg_proc p, unnest(p.proargmodes) m
      where p.oid = 'public.get_profiles(uuid[])'::regprocedure and m = 't') = 3, '');

  -- ---------- readers: shares in the other direction ----------
  insert into note_shares (note_id, user_id) values ('m5_root_c1', a);
  insert into res values ('SEE', 'A sees C once C shares with A (author name for a reader)',
    pg_temp.gp(a, array[c]) = '1', pg_temp.gp(a, array[c]));
  insert into res values ('SEE', 'C sees A (C granted A access)', pg_temp.gp(c, array[a]) = '1', pg_temp.gp(c, array[a]));
  insert into res values ('SEE', 'no transitive visibility: B still does not see C',
    pg_temp.gp(b, array[c]) = '0', pg_temp.gp(b, array[c]));
  insert into res values ('SEE', '...and C still does not see B', pg_temp.gp(c, array[b]) = '0', pg_temp.gp(c, array[b]));

  -- ---------- access ends, visibility ends ----------
  delete from note_shares where note_id = 'm5_root_a1' and user_id = b;
  insert into res values ('REVOKE', 'with one of two grants left, B is still visible to A',
    pg_temp.gp(a, array[b]) = '1', pg_temp.gp(a, array[b]));
  delete from note_shares where note_id = 'm5_root_a2' and user_id = b;
  insert into res values ('REVOKE', 'with no grant left, A no longer sees B', pg_temp.gp(a, array[b]) = '0', pg_temp.gp(a, array[b]));
  insert into res values ('REVOKE', 'with no grant left, B no longer sees A', pg_temp.gp(b, array[a]) = '0', pg_temp.gp(b, array[a]));

  -- ---------- limits and edge cases ----------
  insert into res values ('EDGE', 'a null array returns no rows and no error',
    pg_temp.run(a, 'select count(*) from get_profiles(null::uuid[])') = '0', '');
  insert into res values ('EDGE', 'an empty array returns no rows',
    pg_temp.run(a, 'select count(*) from get_profiles(array[]::uuid[])') = '0', '');
  r := pg_temp.run(a, 'select count(*) from get_profiles((select array_agg(gen_random_uuid()) from generate_series(1, 200)))');
  insert into res values ('EDGE', 'exactly 200 ids is accepted', r = '0', r);
  r := pg_temp.run(a, 'select count(*) from get_profiles((select array_agg(gen_random_uuid()) from generate_series(1, 201)))');
  insert into res values ('EDGE', '201 ids is refused', r like 'ERR 22023 too_many_ids%', r);

  -- ---------- profiles itself stays own-row-only (SC13) ----------
  insert into note_shares (note_id, user_id) values ('m5_root_a1', b);
  insert into res values ('SC13', 'get_profiles does not widen a direct select: A still reads only their own row',
    pg_temp.run(a, 'select count(*) from profiles') = '1', pg_temp.run(a, 'select count(*) from profiles'));
  insert into res values ('SC13', '...and cannot read B''s row directly even though B is visible through the function',
    pg_temp.run(a, format('select count(*) from profiles where user_id = %L', b)) = '0', '');

  -- ---------- signed out and anon ----------
  r := pg_temp.run(null, format('select count(*) from get_profiles(array[%L]::uuid[])', a));
  insert into res values ('AUTH', 'authenticated role without a user gets not_signed_in', r like 'ERR 28000 not_signed_in%', r);
  r := pg_temp.run(null, format('select count(*) from get_profiles(array[%L]::uuid[])', a), 'anon');
  insert into res values ('ANON', 'anon cannot call get_profiles', r like 'ERR 42501%', r);
end
$$;

select * from res order by check_id, what;

rollback;
