-- 0009: milestone jobs, paid through a Trustless Work multi-release escrow.
-- A job is either paid once (Senda's own job_escrow contract, the default) or
-- paid milestone by milestone (Trustless Work). Safe to run more than once.

alter table public.jobs add column if not exists escrow_provider text not null default 'senda';
alter table public.jobs drop constraint if exists jobs_escrow_provider_check;
alter table public.jobs add constraint jobs_escrow_provider_check check (escrow_provider in ('senda', 'trustless_work'));

-- The agreed milestones. Fixed when the job is posted.
create table if not exists public.job_milestones (
  job_id uuid not null references public.jobs(id) on delete cascade,
  idx smallint not null check (idx between 0 and 9),
  description text not null check (char_length(description) between 3 and 200),
  amount numeric(30,7) not null check (amount > 0),
  primary key (job_id, idx)
);

-- Cache of the Trustless Work escrow for a job. The contract is the money authority.
create table if not exists public.tw_escrows (
  job_id uuid primary key references public.jobs(id),
  contract_id text check (contract_id ~ '^C[A-Z2-7]{55}$'),
  client_address text not null,
  freelancer_address text not null,
  amount numeric(30,7) not null check (amount > 0),
  deploy_tx text,
  fund_tx text,
  last_tx text,
  state jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now()
);

-- Server-only tables: all reads and writes go through the API (service role).
alter table public.job_milestones enable row level security;
alter table public.tw_escrows enable row level security;
revoke all on public.job_milestones from anon, authenticated;
revoke all on public.tw_escrows from anon, authenticated;

-- One new kind of signed transaction: every milestone escrow step.
alter table public.tx_intents drop constraint if exists tx_intents_kind_check;
alter table public.tx_intents add constraint tx_intents_kind_check check (kind in (
  'payment', 'tip', 'purchase', 'trustline', 'escrow_fund', 'escrow_action',
  'earn_supply', 'earn_withdraw', 'fee_distribute', 'milestone_escrow'));
