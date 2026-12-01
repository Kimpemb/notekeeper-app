-- supabase/migrations/20261201000000_note_sharing_e_get_profiles.sql
--
-- M5 (share dialog), migration E: get_profiles(p_user_ids), so the app can show handles and
-- display names for the people on the other end of a share (decision 188, Q19).
--
-- Who a caller may see (and nobody else):
--   1. themselves;
--   2. people the caller has granted access to (a note_shares row on a note the caller owns);
--   3. people who have granted the caller access (a note_shares row for the caller on a note
--      that person owns). M6 uses this for "Shared by @handle".
-- No transitive visibility: if A shares with B and C shares with A, B does not see C.
--
-- Behaviour:
--   * Ids the caller may not see are simply left out of the result. No error, so the function
--     cannot be used to find out whether an id exists.
--   * Returns user_id, handle, display_name and nothing else. profiles keeps its own-row-only
--     policy: this function does not widen what a direct select can read.
--   * At most 200 ids per call (too_many_ids, 22023). A null or empty array returns no rows.
--   * not_signed_in (28000) when there is no signed-in user.
--   * Team grants (M9) will extend rule 2 and 3 when note_shares gains team provenance.
--
-- Grants are stated explicitly (F47): authenticated only.
-- Idempotent: create or replace, revoke and grant.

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
       );
end;
$$;

revoke execute on function public.get_profiles(uuid[]) from public;
revoke execute on function public.get_profiles(uuid[]) from anon;
grant execute on function public.get_profiles(uuid[]) to authenticated;
