-- Profile details the agent gathers when getting to know a student: school,
-- graduation year, interests, and background (optional, shared by the student).
alter table public.student_admissions_profiles
  add column if not exists school_name text,
  add column if not exists graduation_year text,
  add column if not exists interests text,
  add column if not exists background text;
