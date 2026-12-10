-- Central agent foundation: saved conversations, an event log the planner
-- reads, and an action log that also holds pending proposals and undo data.

create table if not exists public.agent_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agent_threads_user_updated_idx
on public.agent_threads (user_id, updated_at desc);

create table if not exists public.agent_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.agent_threads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  role text not null check (role in ('user', 'agent', 'result')),
  text text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists agent_messages_thread_created_idx
on public.agent_messages (thread_id, created_at);

create table if not exists public.agent_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists agent_events_user_created_idx
on public.agent_events (user_id, created_at desc);

alter table public.agent_actions
  add column if not exists source text not null default 'chat',
  add column if not exists proposal_id text,
  add column if not exists undo jsonb,
  add column if not exists expires_at timestamptz;
alter table public.agent_actions drop constraint if exists agent_actions_status_check;
alter table public.agent_actions add constraint agent_actions_status_check
  check (status in ('executed', 'failed', 'dismissed', 'proposed', 'undone'));
create index if not exists agent_actions_user_status_idx
on public.agent_actions (user_id, status, created_at desc);

alter table public.agent_threads enable row level security;
alter table public.agent_messages enable row level security;
alter table public.agent_events enable row level security;

drop policy if exists "agent_threads_all_own" on public.agent_threads;
create policy "agent_threads_all_own" on public.agent_threads for all
using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "agent_messages_all_own" on public.agent_messages;
create policy "agent_messages_all_own" on public.agent_messages for all
using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "agent_events_all_own" on public.agent_events;
create policy "agent_events_all_own" on public.agent_events for all
using (auth.uid() = user_id) with check (auth.uid() = user_id);
