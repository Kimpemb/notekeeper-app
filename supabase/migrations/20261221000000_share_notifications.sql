-- supabase/migrations/20261221000000_share_notifications.sql
--
-- Email a person when a note is shared with them: direct grant, team attach, or joining a
-- team that already has notes. Triggers write to an outbox and ping the notify-share Edge
-- Function, so no app release is needed. A notification failure never blocks sharing.
--
-- Caps protect the Resend quota shared with sign-up and password-reset codes:
--   one email per person per note per 24 hours, 20 per sharer per day, 60 in total per day.
--
-- Needs two Vault secrets (without them rows queue but nothing is sent):
--   notify_share_url, notify_share_secret
-- Idempotent.

create extension if not exists pg_net;

create table if not exists public.notification_prefs (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  share_email boolean not null default true
);

create table if not exists public.share_notifications (
  id           bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id     uuid not null references auth.users(id) on delete cascade,
  root_id      text not null references public.notes(id) on delete cascade,
  created_at   timestamptz not null default now(),
  claimed_at   timestamptz,
  sent_at      timestamptz,
  attempts     integer not null default 0
);
create index if not exists idx_share_notifications_recipient
  on public.share_notifications(recipient_id, root_id, created_at);
create index if not exists idx_share_notifications_actor
  on public.share_notifications(actor_id, created_at);
create index if not exists idx_share_notifications_created
  on public.share_notifications(created_at);

alter table public.notification_prefs  enable row level security;
alter table public.share_notifications enable row level security;

revoke all on public.notification_prefs  from public, anon, authenticated;
revoke all on public.share_notifications from public, anon, authenticated;
grant select, insert, update on public.notification_prefs to authenticated;

drop policy if exists notification_prefs_own on public.notification_prefs;
create policy notification_prefs_own on public.notification_prefs
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ============================================================
-- enqueue one notification, applying opt-out and caps
-- ============================================================
create or replace function public._queue_share_notification(
  p_recipient uuid, p_actor uuid, p_root_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_recipient is null or p_actor is null or p_recipient = p_actor then return; end if;

  -- serialise the count-then-insert so concurrent shares cannot pass the caps
  perform pg_advisory_xact_lock(hashtext('idemora.share_notifications'));

  if exists (select 1 from notification_prefs
              where user_id = p_recipient and not share_email) then return; end if;
  if exists (select 1 from share_notifications
              where recipient_id = p_recipient and root_id = p_root_id
                and created_at > now() - interval '24 hours') then return; end if;
  if (select count(*) from share_notifications
       where actor_id = p_actor and created_at > now() - interval '24 hours') >= 20 then return; end if;
  if (select count(*) from share_notifications
       where created_at > now() - interval '24 hours') >= 60 then return; end if;

  insert into share_notifications (recipient_id, actor_id, root_id)
  values (p_recipient, p_actor, p_root_id);
end;
$$;

-- ============================================================
-- the three ways access is given
-- ============================================================
create or replace function public.notify_on_share()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_table_name = 'note_shares' then
      perform _queue_share_notification(new.user_id, n.owner_id, new.note_id)
         from notes n where n.id = new.note_id;
    elsif tg_table_name = 'team_shared_roots' then
      perform _queue_share_notification(m.user_id, new.shared_by, new.root_id)
         from team_members m where m.team_id = new.team_id;
    elsif tg_table_name = 'team_members' then
      perform _queue_share_notification(new.user_id, r.shared_by, r.root_id)
         from team_shared_roots r where r.team_id = new.team_id;
    end if;
  exception when others then
    raise warning 'share notification not queued: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists note_shares_notify on public.note_shares;
create trigger note_shares_notify after insert on public.note_shares
  for each row execute function public.notify_on_share();
drop trigger if exists team_shared_roots_notify on public.team_shared_roots;
create trigger team_shared_roots_notify after insert on public.team_shared_roots
  for each row execute function public.notify_on_share();
drop trigger if exists team_members_notify on public.team_members;
create trigger team_members_notify after insert on public.team_members
  for each row execute function public.notify_on_share();

-- ============================================================
-- ping the Edge Function (pg_net sends only after commit)
-- ============================================================
create or replace function public.ping_share_notifier()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url    text;
  v_secret text;
begin
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_share_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'notify_share_secret';
    if v_url is not null and v_secret is not null then
      perform net.http_post(
        url     := v_url,
        body    := '{}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
        timeout_milliseconds := 30000);
    end if;
  exception when others then
    raise warning 'share notifier not pinged: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists share_notifications_ping on public.share_notifications;
create trigger share_notifications_ping after insert on public.share_notifications
  for each row execute function public.ping_share_notifier();

-- ============================================================
-- claim unsent rows (service role only). Access is re-checked at send time, so a share
-- revoked before sending produces no email.
-- ============================================================
create or replace function public.claim_share_notifications()
returns table (id bigint, email text, actor_name text, note_title text)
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
         coalesce(nullif(n.title, ''), 'Untitled')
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

create or replace function public.mark_share_notification_sent(p_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update share_notifications set sent_at = now() where id = p_id;
$$;

revoke all on function public._queue_share_notification(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.notify_on_share()                  from public, anon, authenticated;
revoke all on function public.ping_share_notifier()              from public, anon, authenticated;
revoke all on function public.claim_share_notifications()        from public, anon, authenticated;
revoke all on function public.mark_share_notification_sent(bigint) from public, anon, authenticated;
grant execute on function public.claim_share_notifications()          to service_role;
grant execute on function public.mark_share_notification_sent(bigint) to service_role;
