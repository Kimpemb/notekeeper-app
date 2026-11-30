-- supabase/migrations/20261129000000_note_sharing_c_handles.sql
--
-- M3 (handles), migration C: explicit grants and policies on profiles, and claim_handle.
--
-- Design:
--   * profiles is written ONLY through claim_handle (SECURITY DEFINER). Clients get no
--     insert, update or delete privilege, so format, reserved words and uniqueness cannot be
--     bypassed by a direct table call.
--   * A signed-in user can read only their own profile row. Other people are found through
--     find_profile_by_handle (exact match, B2b). Reading other people's handles by user id
--     (for "Shared by @handle") is added in M6, not here.
--   * Grants are stated explicitly (F47): live's default privileges are tighter than local's,
--     so the revoke below also makes the local stack behave like live for this table.
--   * Handles are stored lowercase. claim_handle lower-cases and trims its input; the lookup
--     function does not fold case, so clients must lower-case what a user types before lookup.
--   * Handle changes are allowed (everything else refers to user_id). No cooldown yet.
--
-- Errors (all raised with the message as the code word):
--   not_signed_in (28000), invalid_handle (22023), reserved_handle (22023),
--   handle_taken (23505), display_name_too_long (22023)
--
-- Idempotent: drop policy if exists / create or replace / revoke and grant.

-- ============================================================
-- Grants and policy on profiles
-- ============================================================
alter table public.profiles enable row level security;

revoke all on public.profiles from public;
revoke all on public.profiles from anon;
revoke all on public.profiles from authenticated;
grant select on public.profiles to authenticated;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (user_id = auth.uid());

-- ============================================================
-- claim_handle: create or change the caller's handle
-- ============================================================
create or replace function public.claim_handle(p_handle text, p_display_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_handle  text := lower(btrim(coalesce(p_handle, '')));
  v_display text := nullif(btrim(coalesce(p_display_name, '')), '');
  v_reserved constant text[] := array[
    'admin', 'administrator', 'root', 'system', 'staff', 'moderator', 'mod',
    'idemora', 'support', 'help', 'security', 'official', 'team', 'teams',
    'api', 'www', 'app', 'null', 'undefined', 'anonymous', 'everyone', 'me', 'you',
    'noreply', 'abuse', 'billing', 'contact', 'info', 'legal', 'press', 'privacy',
    'terms', 'about', 'settings', 'login', 'logout', 'signin', 'signup', 'public',
    'published', 'shared', 'share', 'claude', 'anthropic'
  ];
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if v_handle !~ '^[a-z0-9_]{3,30}$' then
    raise exception 'invalid_handle' using errcode = '22023';
  end if;
  if v_handle = any (v_reserved) then
    raise exception 'reserved_handle' using errcode = '22023';
  end if;
  if v_display is not null and char_length(v_display) > 60 then
    raise exception 'display_name_too_long' using errcode = '22023';
  end if;

  begin
    insert into profiles (user_id, handle, display_name)
    values (v_uid, v_handle, v_display)
    on conflict (user_id) do update
      set handle = excluded.handle,
          display_name = excluded.display_name;
  exception when unique_violation then
    raise exception 'handle_taken' using errcode = '23505';
  end;

  return jsonb_build_object('user_id', v_uid, 'handle', v_handle, 'display_name', v_display);
end;
$$;

revoke execute on function public.claim_handle(text, text) from public;
revoke execute on function public.claim_handle(text, text) from anon;
grant execute on function public.claim_handle(text, text) to authenticated;
