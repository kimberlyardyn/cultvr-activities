-- Daily web-search usage for the agent. Only the server (service key) reads or
-- writes it, so students can't reset their own limit.
create table if not exists public.agent_search_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  query text,
  created_at timestamptz not null default now()
);

create index if not exists agent_search_usage_user_created_idx
on public.agent_search_usage (user_id, created_at desc);

alter table public.agent_search_usage enable row level security;
-- No policies on purpose: no direct access for signed-in users.
