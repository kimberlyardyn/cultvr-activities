-- Failed password sign-ins per email. After 5 in a row the account is locked
-- until the owner sets a new password via the emailed reset link. Only the
-- server (service key) reads or writes this table.
create table if not exists public.login_lockouts (
  email text primary key,
  failed_attempts integer not null default 0,
  locked_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.login_lockouts enable row level security;
-- No policies on purpose: no direct access for signed-in users.
