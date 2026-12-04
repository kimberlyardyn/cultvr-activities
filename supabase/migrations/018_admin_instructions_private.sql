-- Admin instructions and playbooks are private to the admin. Students no longer
-- read this table directly; the server reads it with the service key and puts
-- the relevant text into the AI prompt. The admin keeps full access through
-- "admin_ai_instructions_admin_write" (for all).
drop policy if exists "admin_ai_instructions_read" on public.admin_ai_instructions;
