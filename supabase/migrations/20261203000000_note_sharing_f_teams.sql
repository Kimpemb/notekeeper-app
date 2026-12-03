-- supabase/migrations/20261203000000_note_sharing_f_teams.sql
--
-- M9-A, migration F: teams. A team is a named list of people owned by one person. A root that is
-- attached to a team (team_shared_roots) is readable by every member of that team.
--
-- Design (plan M9, decision T-A): team access is COMPUTED, not stored. has_note_share() gets one
-- extra branch (is the caller a member of a team this root is attached to), so removing a member
-- or an attachment ends access on the next request. No note_shares rows are written for teams, so
-- share_grant, share_revoke and note_shares' primary key are untouched.
--
-- Deliberate differences from the plan text (to record in the next plan version):
--   * Explicit table grants. Live's default privileges give `authenticated` only REFERENCES,
--     TRIGGER and TRUNCATE on a new table (F47), so without grants every client call fails with
--     "permission denied". Granted: select/insert/delete (teams also update(name) only).
--   * teams SELECT is "owner or member", not "member". An INSERT ... RETURNING checks the select
--     policy before the AFTER trigger has added the owner's member row, so a member-only rule
--     would reject the owner's own insert.
--   * share_role(root) takes no user argument. A SECURITY DEFINER function that answered "what
--     role does user X hold" would let anyone probe other people's access.
--   * Attachments are inserted with role = 'read' only (Tier 1). Tier 1b widens the check.
--   * my_share_roots() leaves out roots the caller owns: a member who attaches their own root to
--     a team must not see it listed under "Shared with me".
--   * team_shared_roots SELECT is "member, or the person who attached it". A DELETE with a WHERE
--     clause also needs the select policy, so without the second clause a removed member could
--     not detach their own attachment (they would see nothing).
--   * The owner's member row cannot be deleted through a policy (not a trigger), so deleting the
--     whole team still cascades.
--
-- Everything here is idempotent: create or replace, drop policy if exists, revoke/grant.

-- ============================================================
-- helpers (SECURITY DEFINER, stable, search_path pinned: no policy recursion)
-- ============================================================
create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from team_members
     where team_id = p_team_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_team_owner(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from teams
     where id = p_team_id and owner_id = auth.uid()
  );
$$;

create or replace function public.team_owner_id(p_team_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_id from teams where id = p_team_id;
$$;

-- Is this note a live share root owned by this user? (the attach rule, SC11)
create or replace function public.is_owned_share_root(p_root_id text, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from notes n
     where n.id = p_root_id
       and n.owner_id = p_user_id
       and n.share_root_id = n.id
       and n.is_published
       and n.publish_visibility = 'team'
       and n.deleted_at is null
       and n.purged_at is null
  );
$$;

-- ============================================================
-- the one source of truth for "may this person read this share root"
-- ============================================================
create or replace function public.has_note_share(check_root_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from note_shares
     where note_shares.note_id = check_root_id
       and note_shares.user_id = auth.uid()
  )
  or exists (
    select 1
      from team_shared_roots r
      join team_members m on m.team_id = r.team_id
     where r.root_id = check_root_id
       and m.user_id = auth.uid()
  );
$$;

-- can_read_note now calls has_note_share instead of repeating the inline check.
create or replace function public.can_read_note(check_note_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from notes n
    where n.id = check_note_id
      and (
        n.owner_id = auth.uid()
        or (
          n.is_published
          and n.publish_visibility = 'team'
          and public.has_note_share(coalesce(n.share_root_id, n.id))
        )
      )
  );
$$;

-- Highest role the caller holds on a root, direct or through a team (read < suggest < edit).
-- Null when the caller has no access.
create or replace function public.share_role(p_root_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select u.role
    from (
      select s.role
        from note_shares s
       where s.note_id = p_root_id and s.user_id = auth.uid()
      union all
      select r.role
        from team_shared_roots r
        join team_members m on m.team_id = r.team_id
       where r.root_id = p_root_id and m.user_id = auth.uid()
    ) u
   order by case u.role when 'edit' then 3 when 'suggest' then 2 when 'read' then 1 else 0 end desc
   limit 1;
$$;

-- Every root the caller can read through a direct grant or a team: one row per root, highest
-- role. Roots the caller owns are left out.
create or replace function public.my_share_roots()
returns table (root_id text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (u.root_id) u.root_id, u.role
    from (
      select s.note_id as root_id, s.role
        from note_shares s
       where s.user_id = auth.uid()
      union all
      select r.root_id, r.role
        from team_shared_roots r
        join team_members m on m.team_id = r.team_id
       where m.user_id = auth.uid()
    ) u
   where not public.is_note_owner(u.root_id, auth.uid())
   order by u.root_id,
            case u.role when 'edit' then 3 when 'suggest' then 2 when 'read' then 1 else 0 end desc;
$$;

-- ============================================================
-- triggers: the owner is a member; the team holds at most 25 people
-- ============================================================
alter table public.teams drop constraint if exists teams_name_length;
alter table public.teams add constraint teams_name_length
  check (char_length(btrim(name)) between 1 and 60);

create or replace function public.teams_add_owner_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into team_members (team_id, user_id) values (new.id, new.owner_id)
  on conflict do nothing;
  return null;
end;
$$;

drop trigger if exists teams_add_owner on public.teams;
create trigger teams_add_owner
  after insert on public.teams
  for each row
  execute function public.teams_add_owner_member();

-- Teams that exist before this migration get their owner row too (none expected).
insert into public.team_members (team_id, user_id)
select id, owner_id from public.teams
on conflict do nothing;

-- Errors: team_full (P0001). The team row is locked first so two adds cannot both slip past 25.
create or replace function public.team_members_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from teams where id = new.team_id for update;
  if (select count(*) from team_members where team_id = new.team_id) >= 25 then
    raise exception 'team_full' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists team_members_cap on public.team_members;
create trigger team_members_cap
  before insert on public.team_members
  for each row
  execute function public.team_members_cap();

-- ============================================================
-- policies
-- ============================================================
drop policy if exists teams_select on public.teams;
create policy teams_select on public.teams
  for select to authenticated
  using (owner_id = auth.uid() or public.is_team_member(id));

drop policy if exists teams_insert on public.teams;
create policy teams_insert on public.teams
  for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists teams_update on public.teams;
create policy teams_update on public.teams
  for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists teams_delete on public.teams;
create policy teams_delete on public.teams
  for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists team_members_select on public.team_members;
create policy team_members_select on public.team_members
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists team_members_insert on public.team_members;
create policy team_members_insert on public.team_members
  for insert to authenticated
  with check (public.is_team_owner(team_id));

-- The owner removes anyone; a member removes themselves (leave); nobody removes the owner's row.
drop policy if exists team_members_delete on public.team_members;
create policy team_members_delete on public.team_members
  for delete to authenticated
  using (
    (public.is_team_owner(team_id) or user_id = auth.uid())
    and user_id <> public.team_owner_id(team_id)
  );

drop policy if exists team_shared_roots_select on public.team_shared_roots;
create policy team_shared_roots_select on public.team_shared_roots
  for select to authenticated
  using (public.is_team_member(team_id) or shared_by = auth.uid());

-- SC11: a member attaches only a root they own, and only as themselves.
drop policy if exists team_shared_roots_insert on public.team_shared_roots;
create policy team_shared_roots_insert on public.team_shared_roots
  for insert to authenticated
  with check (
    public.is_team_member(team_id)
    and shared_by = auth.uid()
    and role = 'read'
    and public.is_owned_share_root(root_id, auth.uid())
  );

-- The team owner detaches anything; a member detaches what they attached.
drop policy if exists team_shared_roots_delete on public.team_shared_roots;
create policy team_shared_roots_delete on public.team_shared_roots
  for delete to authenticated
  using (public.is_team_owner(team_id) or shared_by = auth.uid());

-- ============================================================
-- grants (F47): exactly what the app needs, nothing for anon
-- ============================================================
revoke all on public.teams             from public, anon, authenticated;
revoke all on public.team_members      from public, anon, authenticated;
revoke all on public.team_shared_roots from public, anon, authenticated;

grant select, insert, delete on public.teams to authenticated;
grant update (name) on public.teams to authenticated;
grant select, insert, delete on public.team_members to authenticated;
grant select, insert, delete on public.team_shared_roots to authenticated;

alter table public.teams             enable row level security;
alter table public.team_members      enable row level security;
alter table public.team_shared_roots enable row level security;

revoke all on function public.is_team_member(uuid)           from public, anon;
revoke all on function public.is_team_owner(uuid)            from public, anon;
revoke all on function public.team_owner_id(uuid)            from public, anon;
revoke all on function public.is_owned_share_root(text, uuid) from public, anon;
revoke all on function public.has_note_share(text)           from public, anon;
revoke all on function public.can_read_note(text)            from public, anon;
revoke all on function public.share_role(text)               from public, anon;
revoke all on function public.my_share_roots()               from public, anon;
revoke all on function public.teams_add_owner_member()       from public, anon, authenticated;
revoke all on function public.team_members_cap()             from public, anon, authenticated;

grant execute on function public.is_team_member(uuid)            to authenticated, service_role;
grant execute on function public.is_team_owner(uuid)             to authenticated, service_role;
grant execute on function public.team_owner_id(uuid)             to authenticated, service_role;
grant execute on function public.is_owned_share_root(text, uuid) to authenticated, service_role;
grant execute on function public.has_note_share(text)            to authenticated, service_role;
grant execute on function public.can_read_note(text)             to authenticated, service_role;
grant execute on function public.share_role(text)                to authenticated, service_role;
grant execute on function public.my_share_roots()                to authenticated, service_role;

-- ============================================================
-- get_profiles: also team peers, and owners of roots reached through a team
-- ============================================================
-- Same contract as migration E (ids the caller may not see are left out; at most 200 ids).
-- Added: (4) people in a team the caller belongs to; (5) owners of roots the caller can read
-- through a team. Still no transitive visibility.
create or replace function public.get_profiles(p_user_ids uuid[])
returns table (user_id uuid, handle text, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if coalesce(cardinality(p_user_ids), 0) > 200 then
    raise exception 'too_many_ids' using errcode = '22023';
  end if;

  return query
    select p.user_id, p.handle, p.display_name
      from profiles p
     where p.user_id = any (coalesce(p_user_ids, '{}'::uuid[]))
       and (
            p.user_id = v_uid
         or exists (
              select 1
                from note_shares s
                join notes n on n.id = s.note_id
               where s.user_id = p.user_id
                 and n.owner_id = v_uid
            )
         or exists (
              select 1
                from note_shares s
                join notes n on n.id = s.note_id
               where s.user_id = v_uid
                 and n.owner_id = p.user_id
            )
         or exists (
              select 1
                from team_members mine
                join team_members theirs on theirs.team_id = mine.team_id
               where mine.user_id = v_uid
                 and theirs.user_id = p.user_id
            )
         or exists (
              select 1
                from team_members mine
                join team_shared_roots r on r.team_id = mine.team_id
                join notes n on n.id = r.root_id
               where mine.user_id = v_uid
                 and n.owner_id = p.user_id
            )
       );
end;
$$;

revoke execute on function public.get_profiles(uuid[]) from public;
revoke execute on function public.get_profiles(uuid[]) from anon;
grant execute on function public.get_profiles(uuid[]) to authenticated;
