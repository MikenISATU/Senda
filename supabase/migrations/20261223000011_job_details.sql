-- Job details: level, categories, skills, and how many people are wanted.
-- Safe to run more than once. Existing jobs keep working and simply have none of these set.

alter table public.jobs add column if not exists level text;
alter table public.jobs add column if not exists categories text[] not null default '{}';
alter table public.jobs add column if not exists skills text[] not null default '{}';
-- positions_unit set and positions_count null means "unlimited".
alter table public.jobs add column if not exists positions_unit text;
alter table public.jobs add column if not exists positions_count integer;

alter table public.jobs drop constraint if exists jobs_level_check;
alter table public.jobs add constraint jobs_level_check
  check (level is null or level in ('zero_knowledge', 'entry_level', 'beginner', 'professional', 'expert'));

alter table public.jobs drop constraint if exists jobs_categories_check;
alter table public.jobs add constraint jobs_categories_check check (cardinality(categories) <= 5);

alter table public.jobs drop constraint if exists jobs_skills_check;
alter table public.jobs add constraint jobs_skills_check check (cardinality(skills) <= 10);

alter table public.jobs drop constraint if exists jobs_positions_check;
alter table public.jobs add constraint jobs_positions_check check (
  case
    when positions_unit is null then positions_count is null
    else positions_unit in ('positions', 'openings', 'slots') and (positions_count is null or positions_count between 1 and 100000)
  end
);
