-- 0010: reactions on posts and on chat messages. Safe to run more than once.
-- Posts: a like now carries which reaction it is. Every like made before this is a heart ("love").
-- Chats: one reaction per person per message, visible to the people in that chat only.

alter table public.likes add column if not exists reaction text not null default 'love';
alter table public.likes drop constraint if exists likes_reaction_check;
alter table public.likes add constraint likes_reaction_check check (reaction in ('love', 'like', 'haha', 'wow', 'sad', 'fire'));

-- A removed reaction keeps its row with reaction = null. That way the other person's
-- screen is told about it live (an update can be filtered per chat, a delete cannot).
create table if not exists public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  reaction text check (reaction is null or reaction in ('love', 'like', 'haha', 'wow', 'sad', 'fire')),
  updated_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);
create index if not exists message_reactions_conv on public.message_reactions (conversation_id);

-- People in the chat can read its reactions. Nobody writes from the browser:
-- every change goes through the API, which checks membership first.
alter table public.message_reactions enable row level security;
drop policy if exists message_reactions_read on public.message_reactions;
create policy message_reactions_read on public.message_reactions for select using (public.is_member(conversation_id));
revoke all on public.message_reactions from anon;
revoke insert, update, delete on public.message_reactions from authenticated;
grant select on public.message_reactions to authenticated;

-- Live updates in an open chat (row level security applies to these too).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_reactions') then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end $$;
