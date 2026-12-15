-- Errors students hit (server and browser), for the admin progress page and
-- email alerts. Only the server's service key reads or writes this table.
create table if not exists public.app_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null check (source in ('server', 'browser')),
  message text not null,
  detail text,
  path text,
  user_id uuid references auth.users(id) on delete set null,
  alerted boolean not null default false
);

create index if not exists app_errors_created_at_idx on public.app_errors (created_at desc);

-- Row level security with no policies: students can't read or write it.
alter table public.app_errors enable row level security;
