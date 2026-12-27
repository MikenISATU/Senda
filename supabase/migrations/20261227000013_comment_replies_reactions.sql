-- 0013: replies to comments, and reactions on comments. Safe to run more than once.
-- A reply is a comment that names the comment it answers. Replies sit one level deep:
-- a reply to a reply is kept under the same first comment, so a thread never nests further.
alter table public.comments add column if not exists parent_id uuid references public.comments(id) on delete cascade;
create index if not exists comments_parent on public.comments (parent_id) where parent_id is not null;

-- One reaction per person per comment, from the same list as posts and chat messages.
-- A reaction that was taken back keeps its row with reaction = null, so the comment's
-- writer is told about a person's reaction once, not every time it is switched on and off.
create table if not exists public.comment_reactions (
  comment_id uuid not null references public.comments(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  reaction text check (reaction is null or reaction in ('love', 'like', 'haha', 'wow', 'sad', 'fire')),
  updated_at timestamptz not null default now(),
  primary key (comment_id, profile_id)
);
create index if not exists comment_reactions_post on public.comment_reactions (post_id);

-- Anyone who can read comments can read their reactions, like the likes on a post.
-- Nobody writes from the browser: every change goes through the API.
alter table public.comment_reactions enable row level security;
drop policy if exists comment_reactions_read on public.comment_reactions;
create policy comment_reactions_read on public.comment_reactions for select using (true);
revoke insert, update, delete on public.comment_reactions from anon;
revoke insert, update, delete on public.comment_reactions from authenticated;
grant select on public.comment_reactions to anon, authenticated;
