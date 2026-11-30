-- supabase/migrations/20261130000000_note_sharing_d_publish_grants.sql
--
-- M4, migration D: explicit client grants on the three publish tables, and one hardening.
--
-- The app starts writing publish_shares, publish_links and publish_block_map in M4. Live's
-- default privileges give authenticated only REFERENCES, TRIGGER and TRUNCATE on a new table
-- (F47), so without this migration every client write fails with "permission denied".
--
-- Design:
--   * revoke everything from public, anon and authenticated, then grant exactly select, insert,
--     update, delete to authenticated. TRUNCATE, REFERENCES and TRIGGER are not granted.
--     TRUNCATE is not subject to RLS, so granting it would let any user empty the table.
--   * Row access stays with the owner-only policies from B2b (the gate).
--   * Hardening: a link may only point at a publish_shares row the caller owns. Before this,
--     a user could attach a link of their own to someone else's share root id (the foreign key
--     allowed it, and the policy only checked the copy note).
--
-- Idempotent: revoke/grant, drop policy if exists / create policy.

revoke all on public.publish_shares    from public;
revoke all on public.publish_shares    from anon;
revoke all on public.publish_shares    from authenticated;
grant select, insert, update, delete on public.publish_shares to authenticated;

revoke all on public.publish_links     from public;
revoke all on public.publish_links     from anon;
revoke all on public.publish_links     from authenticated;
grant select, insert, update, delete on public.publish_links to authenticated;

revoke all on public.publish_block_map from public;
revoke all on public.publish_block_map from anon;
revoke all on public.publish_block_map from authenticated;
grant select, insert, update, delete on public.publish_block_map to authenticated;

alter table public.publish_shares    enable row level security;
alter table public.publish_links     enable row level security;
alter table public.publish_block_map enable row level security;

drop policy if exists publish_links_owner_all on public.publish_links;
create policy publish_links_owner_all on public.publish_links
  for all to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and public.is_note_owner(copy_note_id, auth.uid())
    and exists (
      select 1 from public.publish_shares s
       where s.root_copy_id = publish_links.root_copy_id and s.owner_id = auth.uid()
    )
  );
