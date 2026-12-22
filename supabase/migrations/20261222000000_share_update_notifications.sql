-- supabase/migrations/20261222000000_share_update_notifications.sql
--
-- Second kind of email: "[name] updated a note shared with you". It is queued when a re-publish
-- really changes a shared note (a publish_links row's last_published_source_revision changes),
-- never when the same note is published again unchanged. First publishes only insert links, so
-- they are covered by the "shared with you" email and send nothing extra.
--
-- At most one email per person per note per 6 hours (any kind), and the same daily caps as before.
-- Idempotent. Run after 20261221000000_share_notifications.sql.

alter table public.share_notifications
  add column if not exists kind text not null default 'shared';
do $$ begin
  alter table public.share_notifications
    add constraint share_notifications_kind_check check (kind in ('shared', 'updated'));
exception when duplicate_object then null; end $$;

-- the old 3-argument version would make 3-argument calls ambiguous
drop function if exists public._queue_share_notification(uuid, uuid, text);

create or replace function public._queue_share_notification(
  p_recipient uuid, p_actor uuid, p_root_id text, p_kind text default 'shared')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_recipient is null or p_actor is null or p_recipient = p_actor then return; end if;

  perform pg_advisory_xact_lock(hashtext('idemora.share_notifications'));

  if exists (select 1 from notification_prefs
              where user_id = p_recipient and not share_email) then return; end if;

  if p_kind = 'updated' then
    -- one update email per person per note per 6 hours, and none right after a "shared" email
    if exists (select 1 from share_notifications
                where recipient_id = p_recipient and root_id = p_root_id
                  and created_at > now() - interval '6 hours') then return; end if;
  else
    if exists (select 1 from share_notifications
                where recipient_id = p_recipient and root_id = p_root_id and kind = 'shared'
                  and created_at > now() - interval '24 hours') then return; end if;
  end if;

  if (select count(*) from share_notifications
       where actor_id = p_actor and created_at > now() - interval '24 hours') >= 20 then return; end if;
  if (select count(*) from share_notifications
       where created_at > now() - interval '24 hours') >= 60 then return; end if;

  insert into share_notifications (recipient_id, actor_id, root_id, kind)
  values (p_recipient, p_actor, p_root_id, p_kind);
end;
$$;

-- ============================================================
-- a re-publish that changed notes: tell everyone who has access to that share
-- ============================================================
create or replace function public.notify_on_share_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_share record;
  v_user  record;
begin
  begin
    for v_share in
      select distinct l.root_copy_id, n.owner_id
        from new_rows l
        join old_rows o on o.copy_note_id = l.copy_note_id
        join notes n on n.id = l.root_copy_id
       where l.last_published_source_revision is distinct from o.last_published_source_revision
    loop
      for v_user in
        select g.user_id from note_shares g where g.note_id = v_share.root_copy_id
        union
        select m.user_id from team_shared_roots t
          join team_members m on m.team_id = t.team_id
         where t.root_id = v_share.root_copy_id
      loop
        perform _queue_share_notification(v_user.user_id, v_share.owner_id, v_share.root_copy_id, 'updated');
      end loop;
    end loop;
  exception when others then
    raise warning 'update notification not queued: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists publish_links_notify_update on public.publish_links;
create trigger publish_links_notify_update after update on public.publish_links
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_on_share_update();

-- ============================================================
-- claim: now also returns the kind (the return type changes, so drop first)
-- ============================================================
drop function if exists public.claim_share_notifications();

create function public.claim_share_notifications()
returns table (id bigint, email text, actor_name text, note_title text, kind text)
language sql
security definer
set search_path = public
as $$
  with due as (
    select s.id from share_notifications s
     where s.sent_at is null
       and s.attempts < 3
       and s.created_at > now() - interval '24 hours'
       and (s.claimed_at is null or s.claimed_at < now() - interval '10 minutes')
     order by s.id
     limit 20
     for update skip locked
  ), claimed as (
    update share_notifications s
       set claimed_at = now(), attempts = s.attempts + 1
      from due where s.id = due.id
    returning s.*
  )
  select c.id, u.email::text,
         coalesce(nullif(p.display_name, ''), '@' || p.handle, 'Someone'),
         coalesce(nullif(n.title, ''), 'Untitled'),
         c.kind
    from claimed c
    join auth.users u on u.id = c.recipient_id and u.email_confirmed_at is not null
    join notes n on n.id = c.root_id
     and n.is_published and n.deleted_at is null and n.purged_at is null
    left join profiles p on p.user_id = c.actor_id
   where exists (select 1 from note_shares g
                  where g.note_id = c.root_id and g.user_id = c.recipient_id)
      or exists (select 1 from team_shared_roots r
                   join team_members m on m.team_id = r.team_id
                  where r.root_id = c.root_id and m.user_id = c.recipient_id);
$$;

revoke all on function public._queue_share_notification(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.notify_on_share_update()          from public, anon, authenticated;
revoke all on function public.claim_share_notifications()       from public, anon, authenticated;
grant execute on function public.claim_share_notifications()    to service_role;
