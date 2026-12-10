-- Step 1 of the central agent's planning: conversations are reviewed for
-- commitments (digest), tasks remember where they came from, and a daily plan
-- per student feeds the Agent's Today view.

alter table public.agent_threads
  add column if not exists digested_at timestamptz;

alter table public.tasks
  add column if not exists source text,
  add column if not exists source_thread_id uuid references public.agent_threads(id) on delete set null;

create table if not exists public.agent_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  plan_date date not null,
  summary text,
  next_steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, plan_date)
);

alter table public.agent_plans enable row level security;
drop policy if exists "agent_plans_all_own" on public.agent_plans;
create policy "agent_plans_all_own" on public.agent_plans for all
using (auth.uid() = user_id) with check (auth.uid() = user_id);
