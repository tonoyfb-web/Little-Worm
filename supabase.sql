-- NearbyAlert database setup. Run this once in Supabase: SQL Editor > New query > Run.
-- Before that: Authentication > Providers > enable "Anonymous Sign-Ins".

create table if not exists public.messages (
  id         uuid primary key,
  created_at timestamptz not null default now(),
  user_id    uuid not null default auth.uid(),
  cell       text not null check (cell ~ '^-?[0-9]+_-?[0-9]+$'),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  nick       text not null check (char_length(nick) between 1 and 24),
  kind       text not null default 'msg' check (kind in ('msg','medical','danger','safe','need')),
  body       text not null check (char_length(body) between 1 and 500)
);

create index if not exists messages_cell_created_idx
  on public.messages (cell, created_at desc);

alter table public.messages enable row level security;

-- Anyone signed in (anonymously) can read messages from the last 24 hours.
drop policy if exists "read recent" on public.messages;
create policy "read recent" on public.messages
  for select to authenticated
  using (created_at > now() - interval '24 hours');

-- Anyone signed in can post as themselves.
drop policy if exists "post own" on public.messages;
create policy "post own" on public.messages
  for insert to authenticated
  with check (user_id = auth.uid());

-- Basic spam brake: one message per 2 seconds per device.
create or replace function public.messages_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.messages
    where user_id = new.user_id and created_at > now() - interval '2 seconds'
  ) then
    raise exception 'slow down';
  end if;
  return new;
end $$;

drop trigger if exists messages_rate_limit_trg on public.messages;
create trigger messages_rate_limit_trg
  before insert on public.messages
  for each row execute function public.messages_rate_limit();

-- Live updates.
alter publication supabase_realtime add table public.messages;

-- Optional: delete old messages every 30 minutes.
-- Enable the pg_cron extension first (Database > Extensions), then uncomment:
-- select cron.schedule('purge-messages', '*/30 * * * *',
--   $$ delete from public.messages where created_at < now() - interval '24 hours' $$);
