create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  display_name text,
  student_year text,
  nav_layout text not null default 'left'
    check (nav_layout in ('left', 'top')),
  nav_collapsed boolean not null default false,
  top_nav_collapsed boolean not null default false,
  appearance text not null default 'paper'
    check (appearance in ('paper', 'dark')),
  font_family text not null default 'serif'
    check (font_family in ('serif', 'sans')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists display_name text;

alter table public.profiles
  add column if not exists nav_layout text not null default 'left';

alter table public.profiles
  add column if not exists nav_collapsed boolean not null default false;

alter table public.profiles
  add column if not exists top_nav_collapsed boolean not null default false;

alter table public.profiles
  add column if not exists appearance text not null default 'paper';

alter table public.profiles
  add column if not exists font_family text not null default 'serif';

create table if not exists public.student_admissions_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  date_of_birth date,
  user_identity text,
  location text,
  grade_level text,
  current_priority text,
  coaching_style text not null default 'encouraging'
    check (coaching_style in ('direct', 'encouraging', 'structured', 'exploratory')),
  personality_notes text,
  -- Gathered when getting to know the student (migrations/022_profile_identity.sql).
  school_name text,
  graduation_year text,
  interests text,
  background text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null,
  body text not null,
  category text not null default 'Reflection',
  activity_id uuid references public.activities(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notes
  add column if not exists activity_id uuid references public.activities(id) on delete set null;

create index if not exists notes_activity_id_idx on public.notes(activity_id);

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null,
  status text not null default 'active',
  target_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null,
  status text not null default 'todo',
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null,
  role text,
  years text,
  impact text,
  category text,
  position text,
  description text,
  grades text[] not null default '{}'::text[],
  start_date text,
  end_date text,
  in_progress boolean not null default false,
  hours_per_week integer not null default 0,
  weeks_per_year integer not null default 0,
  tags text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.activities
  add column if not exists category text,
  add column if not exists position text,
  add column if not exists description text,
  add column if not exists grades text[] not null default '{}'::text[],
  add column if not exists start_date text,
  add column if not exists end_date text,
  add column if not exists in_progress boolean not null default false,
  add column if not exists hours_per_week integer not null default 0,
  add column if not exists weeks_per_year integer not null default 0,
  add column if not exists tags text[] not null default '{}'::text[];

create table if not exists public.awards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null,
  scope text,
  year text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.college_list (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null,
  location text,
  fit_reason text,
  status text not null default 'Dream'
    check (status in ('Dream', 'Reach', 'Match', 'Necessity', 'Getting Close', 'Actualized', 'Set Aside For Now')),
  priority text not null default 'Medium'
    check (priority in ('High', 'Medium', 'Low')),
  notes text,
  source text not null default 'manual'
    check (source in ('manual', 'conversation', 'imported')),
  last_mentioned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  file_name text not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_ai_instructions (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'text' check (source in ('text', 'document')),
  title text,
  content text not null,
  file_name text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 'core' is always sent to the agent; a 'playbook' is loaded only when the
  -- conversation calls for it (see migrations/017_agent_playbooks.sql).
  kind text not null default 'core' check (kind in ('core', 'playbook')),
  use_when text,
  session_types text[] not null default '{}'
);

create table if not exists public.resume_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  full_name text,
  email text,
  phone text,
  location text,
  links text,
  summary text,
  education jsonb not null default '[]'::jsonb,  -- array of { school, degree, location, graduation, gpa, details }
  skills text,
  interests text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.feedback_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  user_email text,
  category text not null default 'question'
    check (category in ('question', 'bug', 'feedback', 'other')),
  message text not null,
  attachment_paths text[] not null default '{}'::text[],
  status text not null default 'open'
    check (status in ('open', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);

create table if not exists public.guided_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  session_type text not null,
  session_label text not null,
  focus text,
  interaction_mode text not null default 'voice'
    check (interaction_mode in ('voice', 'chat', 'mixed')),
  status text not null default 'completed'
    check (status in ('active', 'reviewed', 'completed', 'abandoned')),
  transcript text,
  summary text,
  prompt_count integer not null default 0,
  answered_count integer not null default 0,
  note_id uuid references public.notes(id) on delete set null,
  goal_id uuid references public.goals(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.guided_session_answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.guided_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  prompt_index integer not null,
  prompt text not null,
  answer text,
  source text not null default 'chat'
    check (source in ('voice', 'chat', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, prompt_index)
);

create table if not exists public.guided_session_turns (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.guided_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  role text not null check (role in ('student', 'assistant', 'system')),
  modality text not null check (modality in ('voice', 'chat')),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create table if not exists public.student_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  memory_type text not null
    check (
      memory_type in (
        'theme',
        'strength',
        'gap',
        'activity_evidence',
        'essay_seed',
        'college_fit',
        'next_prompt',
        'coaching_preference'
      )
    ),
  label text not null,
  summary text not null,
  confidence numeric not null default 0.6
    check (confidence >= 0 and confidence <= 1),
  source_session_id uuid references public.guided_sessions(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'archived', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists guided_sessions_user_created_idx
on public.guided_sessions (user_id, created_at desc);

create index if not exists guided_session_answers_session_idx
on public.guided_session_answers (session_id, prompt_index);

create index if not exists guided_session_turns_session_idx
on public.guided_session_turns (session_id, occurred_at);

create index if not exists college_list_user_updated_idx
on public.college_list (user_id, updated_at desc);

create index if not exists student_memories_user_created_idx
on public.student_memories (user_id, created_at desc);

create index if not exists student_memories_user_type_idx
on public.student_memories (user_id, memory_type, status);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.student_admissions_profiles enable row level security;
alter table public.student_memories enable row level security;
alter table public.notes enable row level security;
alter table public.goals enable row level security;
alter table public.tasks enable row level security;
alter table public.activities enable row level security;
alter table public.awards enable row level security;
alter table public.college_list enable row level security;
alter table public.documents enable row level security;
alter table public.admin_ai_instructions enable row level security;
alter table public.resume_profiles enable row level security;
alter table public.feedback_messages enable row level security;
alter table public.guided_sessions enable row level security;
alter table public.guided_session_answers enable row level security;
alter table public.guided_session_turns enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
on public.profiles for select
using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
on public.profiles for insert
with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles for update
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "student_admissions_profiles_all_own" on public.student_admissions_profiles;
create policy "student_admissions_profiles_all_own"
on public.student_admissions_profiles for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "student_memories_all_own" on public.student_memories;
create policy "student_memories_all_own"
on public.student_memories for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "resume_profiles_all_own" on public.resume_profiles;
create policy "resume_profiles_all_own"
on public.resume_profiles for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "feedback_insert_own" on public.feedback_messages;
create policy "feedback_insert_own"
on public.feedback_messages for insert
with check (auth.uid() = user_id);

drop policy if exists "feedback_select_own" on public.feedback_messages;
create policy "feedback_select_own"
on public.feedback_messages for select
using (auth.uid() = user_id);

-- No student read policy: instructions and playbooks are read server-side with
-- the service key (see migrations/018_admin_instructions_private.sql).
drop policy if exists "admin_ai_instructions_read" on public.admin_ai_instructions;

drop policy if exists "admin_ai_instructions_admin_write" on public.admin_ai_instructions;
create policy "admin_ai_instructions_admin_write"
on public.admin_ai_instructions for all
to authenticated
using (lower(auth.jwt() ->> 'email') = 'savantseal@gmail.com')
with check (lower(auth.jwt() ->> 'email') = 'savantseal@gmail.com');

drop policy if exists "notes_all_own" on public.notes;
create policy "notes_all_own"
on public.notes for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "goals_all_own" on public.goals;
create policy "goals_all_own"
on public.goals for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "tasks_all_own" on public.tasks;
create policy "tasks_all_own"
on public.tasks for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "activities_all_own" on public.activities;
create policy "activities_all_own"
on public.activities for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "awards_all_own" on public.awards;
create policy "awards_all_own"
on public.awards for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "college_list_all_own" on public.college_list;
create policy "college_list_all_own"
on public.college_list for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "documents_all_own" on public.documents;
create policy "documents_all_own"
on public.documents for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "guided_sessions_all_own" on public.guided_sessions;
create policy "guided_sessions_all_own"
on public.guided_sessions for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "guided_session_answers_all_own" on public.guided_session_answers;
create policy "guided_session_answers_all_own"
on public.guided_session_answers for all
using (auth.uid() = user_id)
with check (
  auth.uid() = user_id
  and exists (
    select 1
    from public.guided_sessions
    where guided_sessions.id = guided_session_answers.session_id
      and guided_sessions.user_id = auth.uid()
  )
);

drop policy if exists "guided_session_turns_all_own" on public.guided_session_turns;
create policy "guided_session_turns_all_own"
on public.guided_session_turns for all
using (auth.uid() = user_id)
with check (
  auth.uid() = user_id
  and exists (
    select 1
    from public.guided_sessions
    where guided_sessions.id = guided_session_turns.session_id
      and guided_sessions.user_id = auth.uid()
  )
);

insert into storage.buckets (id, name, public)
values ('student_uploads', 'student_uploads', false)
on conflict (id) do nothing;

drop policy if exists "student_uploads_select_own" on storage.objects;
create policy "student_uploads_select_own"
on storage.objects for select
using (
  bucket_id = 'student_uploads'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "student_uploads_insert_own" on storage.objects;
create policy "student_uploads_insert_own"
on storage.objects for insert
with check (
  bucket_id = 'student_uploads'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "student_uploads_delete_own" on storage.objects;
create policy "student_uploads_delete_own"
on storage.objects for delete
using (
  bucket_id = 'student_uploads'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Many-to-many links from a note to multiple activities / awards (see
-- migrations/015_note_link_tables.sql).
create table if not exists public.note_activities (
  note_id uuid not null references public.notes(id) on delete cascade,
  activity_id uuid not null references public.activities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (note_id, activity_id)
);

create table if not exists public.note_awards (
  note_id uuid not null references public.notes(id) on delete cascade,
  award_id uuid not null references public.awards(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (note_id, award_id)
);

create index if not exists note_activities_note_id_idx on public.note_activities(note_id);
create index if not exists note_awards_note_id_idx on public.note_awards(note_id);

alter table public.note_activities enable row level security;
alter table public.note_awards enable row level security;

drop policy if exists "note_activities_all_own" on public.note_activities;
create policy "note_activities_all_own"
on public.note_activities for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "note_awards_all_own" on public.note_awards;
create policy "note_awards_all_own"
on public.note_awards for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

-- Agent platform: execution log, proactive insights, and workspace RAG chunks
-- (see migrations/016_agent_platform.sql).
create table if not exists public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  tool text not null,
  args jsonb not null default '{}'::jsonb,
  reason text,
  status text not null default 'executed'
    check (status in ('executed', 'failed', 'dismissed')),
  result text,
  created_at timestamptz not null default now()
);

create index if not exists agent_actions_user_created_idx
on public.agent_actions (user_id, created_at desc);

-- Failed password sign-ins (migrations/020_login_lockouts.sql). RLS on with no
-- policies: only the server's service key reads or writes it.
create table if not exists public.login_lockouts (
  email text primary key,
  failed_attempts integer not null default 0,
  locked_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.login_lockouts enable row level security;

-- Daily web-search usage (migrations/019_agent_search_usage.sql). RLS on with
-- no policies: only the server's service key reads or writes it.
create table if not exists public.agent_search_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  query text,
  created_at timestamptz not null default now()
);

create index if not exists agent_search_usage_user_created_idx
on public.agent_search_usage (user_id, created_at desc);

alter table public.agent_search_usage enable row level security;

create table if not exists public.agent_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  kind text not null,
  title text not null,
  detail text,
  prompt text,
  status text not null default 'new'
    check (status in ('new', 'dismissed')),
  created_at timestamptz not null default now()
);

create index if not exists agent_insights_user_created_idx
on public.agent_insights (user_id, created_at desc);

create extension if not exists vector with schema extensions;

create table if not exists public.workspace_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  source_type text not null,
  source_id uuid,
  title text,
  content text not null,
  embedding vector(1536),
  created_at timestamptz not null default now()
);

create index if not exists workspace_chunks_user_idx
on public.workspace_chunks (user_id, created_at desc);

create index if not exists workspace_chunks_embedding_idx
on public.workspace_chunks using hnsw (embedding vector_cosine_ops);

create or replace function public.match_workspace_chunks(
  query_embedding vector(1536),
  match_count int default 6
)
returns table (
  id uuid,
  source_type text,
  source_id uuid,
  title text,
  content text,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    c.id,
    c.source_type,
    c.source_id,
    c.title,
    c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from public.workspace_chunks c
  where c.user_id = auth.uid()
    and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 20);
$$;

alter table public.agent_actions enable row level security;
alter table public.agent_insights enable row level security;
alter table public.workspace_chunks enable row level security;

drop policy if exists "agent_actions_all_own" on public.agent_actions;
create policy "agent_actions_all_own"
on public.agent_actions for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "agent_insights_all_own" on public.agent_insights;
create policy "agent_insights_all_own"
on public.agent_insights for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "workspace_chunks_all_own" on public.workspace_chunks;
create policy "workspace_chunks_all_own"
on public.workspace_chunks for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

-- Per-student API rate limits (migrations/021_api_rate_limits.sql).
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

-- Central agent foundation (migrations/023_agent_foundation.sql).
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

-- Agent Today: digest, task provenance, daily plans (migrations/024_agent_today.sql).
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

-- Errors students hit (server and browser), for the admin page and email
-- alerts (migrations/025_app_errors.sql). Only the service key uses it.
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
