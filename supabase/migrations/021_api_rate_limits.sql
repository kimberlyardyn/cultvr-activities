-- Per-student rate limits for the AI routes (agent, chat, voice, speech,
-- transcription). Only the server (service key) reads or writes this table
-- or calls the function.
create table if not exists public.api_rate_events (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  route text not null,
  created_at timestamptz not null default now()
);

create index if not exists api_rate_events_user_route_created_idx
on public.api_rate_events (user_id, route, created_at desc);

alter table public.api_rate_events enable row level security;
-- No policies on purpose: no direct access for signed-in users.

-- Checks every window in p_limits ([{"limit": 20, "seconds": 60}, ...]).
-- Returns 0 and records the request if allowed, otherwise the length (in
-- seconds) of the window that was exceeded. Serialized per user and route.
create or replace function public.rate_limit_hit(p_user uuid, p_route text, p_limits jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  rule jsonb;
  n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_route, 0));
  for rule in select * from jsonb_array_elements(p_limits) loop
    select count(*) into n
    from public.api_rate_events
    where user_id = p_user
      and route = p_route
      and created_at > now() - make_interval(secs => (rule ->> 'seconds')::int);
    if n >= (rule ->> 'limit')::int then
      return (rule ->> 'seconds')::int;
    end if;
  end loop;
  insert into public.api_rate_events (user_id, route) values (p_user, p_route);
  delete from public.api_rate_events
  where user_id = p_user and route = p_route and created_at < now() - interval '2 days';
  return 0;
end;
$$;

revoke all on function public.rate_limit_hit(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(uuid, text, jsonb) to service_role;
