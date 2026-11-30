-- supabase/tests/sc_m3_checks.sql
--
-- Checks for migration C (profiles grants and policy, claim_handle). Run by run_all.sh, or
-- paste into the LOCAL Studio SQL Editor (choose "Run without RLS"). Never live.
-- Needs users a@test.local, b@test.local, c@test.local and migrations through C applied.
-- One transaction, rolled back. Every row should say ok = true.
-- Covers: M3 handle rules, SC7 (lookup is exact), SC13 (own profile only), anon denied.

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

create function pg_temp.claim(u uuid, h text, d text default null) returns text
language sql as $f$
  select pg_temp.run(u, format('select claim_handle(%L, %L)::text', h, d))
$f$;

create function pg_temp.lookup(u uuid, h text) returns int
language sql as $f$
  select pg_temp.run(u, format('select count(*) from find_profile_by_handle(%L)', h))::int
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

  -- ---------- claim and exact lookup ----------
  r := pg_temp.claim(a, 'm3_alice', 'Alice');
  insert into res values ('CLAIM', 'A claims a handle', r::jsonb ->> 'handle' = 'm3_alice', r);
  insert into res values ('CLAIM', '...the row exists with the display name',
    (select display_name from profiles where user_id = a and handle = 'm3_alice') = 'Alice', '');
  insert into res values ('SC7', 'B finds A by the exact handle', pg_temp.lookup(b, 'm3_alice') = 1, '');
  insert into res values ('SC7', 'partial handle finds nothing', pg_temp.lookup(b, 'm3_ali') = 0, '');
  insert into res values ('SC7', 'wildcard % finds nothing', pg_temp.lookup(b, 'm3_ali%') = 0, '');
  insert into res values ('SC7', 'wildcard _ finds nothing', pg_temp.lookup(b, 'm3_alic_') = 0, '');
  insert into res values ('SC7', 'lookup does not fold case', pg_temp.lookup(b, 'M3_ALICE') = 0, '');

  -- ---------- normalisation ----------
  r := pg_temp.claim(c, '  M3_Carol  ', '  Carol  ');
  insert into res values ('NORM', 'input is trimmed and lower-cased, display name trimmed',
    r::jsonb ->> 'handle' = 'm3_carol' and r::jsonb ->> 'display_name' = 'Carol'
    and (select handle from profiles where user_id = c) = 'm3_carol', r);
  r := pg_temp.claim(c, 'm3_carol', '   ');
  insert into res values ('NORM', 'a blank display name is stored as null',
    (select display_name from profiles where user_id = c) is null, r);

  -- ---------- format rules ----------
  r := pg_temp.claim(b, 'ab');
  insert into res values ('FORMAT', 'too short (2) is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, repeat('x', 31));
  insert into res values ('FORMAT', 'too long (31) is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, repeat('x', 30));
  insert into res values ('FORMAT', 'exactly 30 is accepted', r like '{%', r);
  r := pg_temp.claim(b, 'abc');
  insert into res values ('FORMAT', 'exactly 3 is accepted', r like '{%', r);
  r := pg_temp.claim(b, 'bad-name');
  insert into res values ('FORMAT', 'hyphen is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, 'with space');
  insert into res values ('FORMAT', 'inner space is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, 'émile_x');
  insert into res values ('FORMAT', 'non-ASCII letter is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, 'bob%');
  insert into res values ('FORMAT', 'a wildcard character cannot be claimed', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, '');
  insert into res values ('FORMAT', 'empty is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.run(b, 'select claim_handle(null)::text');
  insert into res values ('FORMAT', 'null is refused', r like 'ERR 22023 invalid_handle%', r);
  r := pg_temp.claim(b, 'm3_bob', repeat('d', 61));
  insert into res values ('FORMAT', 'display name over 60 characters is refused',
    r like 'ERR 22023 display_name_too_long%', r);
  r := pg_temp.claim(b, 'm3_bob', repeat('d', 60));
  insert into res values ('FORMAT', 'display name of exactly 60 is accepted', r like '{%', r);

  -- ---------- reserved words ----------
  r := pg_temp.claim(b, 'admin');
  insert into res values ('RESERVED', 'admin is refused', r like 'ERR 22023 reserved_handle%', r);
  r := pg_temp.claim(b, 'Idemora');
  insert into res values ('RESERVED', 'Idemora is refused (case-insensitive)', r like 'ERR 22023 reserved_handle%', r);
  r := pg_temp.claim(b, 'support');
  insert into res values ('RESERVED', 'support is refused', r like 'ERR 22023 reserved_handle%', r);
  insert into res values ('RESERVED', '...B still has the handle from before (m3_bob)',
    (select handle from profiles where user_id = b) = 'm3_bob', '');

  -- ---------- uniqueness ----------
  r := pg_temp.claim(b, 'm3_alice');
  insert into res values ('UNIQUE', 'B cannot take A''s handle', r like 'ERR 23505 handle_taken%', r);
  r := pg_temp.claim(b, 'M3_ALICE');
  insert into res values ('UNIQUE', '...nor in another case', r like 'ERR 23505 handle_taken%', r);
  insert into res values ('UNIQUE', '...and A''s profile is unchanged',
    (select handle from profiles where user_id = a) = 'm3_alice', '');

  -- ---------- change ----------
  r := pg_temp.claim(a, 'm3_alice');
  insert into res values ('CHANGE', 'claiming your own current handle again is fine', r like '{%', r);
  r := pg_temp.claim(a, 'm3_alice_two', 'Alice 2');
  insert into res values ('CHANGE', 'A changes the handle (same user_id, still one row)',
    r like '{%' and (select count(*) from profiles where user_id = a) = 1
    and (select handle from profiles where user_id = a) = 'm3_alice_two', r);
  insert into res values ('CHANGE', '...the old handle finds nothing, the new one finds A',
    pg_temp.lookup(b, 'm3_alice') = 0 and pg_temp.lookup(b, 'm3_alice_two') = 1, '');
  r := pg_temp.claim(b, 'm3_alice');
  insert into res values ('CHANGE', '...and the freed handle can be claimed by someone else', r like '{%', r);

  -- ---------- table privileges and policy (SC13) ----------
  insert into res values ('SC13', 'A reads only their own profile row',
    pg_temp.run(a, 'select count(*) from profiles') = '1', '');
  insert into res values ('SC13', 'A cannot read B''s row by user id',
    pg_temp.run(a, format('select count(*) from profiles where user_id = %L', b)) = '0', '');
  r := pg_temp.run(a, format('insert into profiles (user_id, handle) values (%L, %L)', gen_random_uuid(), 'm3_direct'));
  insert into res values ('DIRECT', 'a direct insert into profiles is refused', r like 'ERR 42501%', r);
  r := pg_temp.run(a, format('update profiles set handle = %L where user_id = %L', 'm3_hack', a));
  insert into res values ('DIRECT', 'a direct update of own handle is refused', r like 'ERR 42501%', r);
  r := pg_temp.run(a, format('update profiles set handle = %L where user_id = %L', 'm3_hack', b));
  insert into res values ('DIRECT', 'a direct update of B''s handle is refused', r like 'ERR 42501%', r);
  r := pg_temp.run(a, 'delete from profiles');
  insert into res values ('DIRECT', 'a direct delete is refused', r like 'ERR 42501%', r);
  insert into res values ('DIRECT', '...and nothing changed',
    (select handle from profiles where user_id = a) = 'm3_alice_two'
    and (select handle from profiles where user_id = b) = 'm3_alice', '');

  -- ---------- signed out and anon ----------
  r := pg_temp.claim(null, 'm3_nobody');
  insert into res values ('AUTH', 'signed in role without a user cannot claim', r like 'ERR 28000 not_signed_in%', r);
  r := pg_temp.run(null, 'select claim_handle(''m3_anon'')::text', 'anon');
  insert into res values ('ANON', 'anon cannot execute claim_handle', r like 'ERR 42501%', r);
  r := pg_temp.run(null, 'select count(*) from profiles', 'anon');
  insert into res values ('ANON', 'anon cannot read profiles', r like 'ERR 42501%' or r = '0', r);
  r := pg_temp.run(null, 'select count(*) from find_profile_by_handle(''m3_alice'')', 'anon');
  insert into res values ('ANON', 'anon cannot look up handles', r like 'ERR 42501%', r);
end
$$;

select * from res order by check_id, what;

rollback;
