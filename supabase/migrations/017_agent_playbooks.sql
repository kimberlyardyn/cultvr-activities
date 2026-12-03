-- Agent playbooks: admin instructions are either "core" (always sent to the
-- agent) or a "playbook" the agent loads only when the conversation calls for
-- it (or automatically in the guided sessions listed in session_types).
alter table public.admin_ai_instructions
  add column if not exists kind text not null default 'core'
    check (kind in ('core', 'playbook')),
  add column if not exists use_when text,
  add column if not exists session_types text[] not null default '{}';
