-- One new kind of signed transaction: a call made from the Week 1 test page
-- (handle_registry claim, creator_pay list_post and purchase, on testnet).
-- Nothing else changes. Safe to run more than once.
alter table public.tx_intents drop constraint if exists tx_intents_kind_check;
alter table public.tx_intents add constraint tx_intents_kind_check check (kind in (
  'payment', 'tip', 'purchase', 'trustline', 'escrow_fund', 'escrow_action',
  'earn_supply', 'earn_withdraw', 'fee_distribute', 'milestone_escrow', 'contract_test'));
