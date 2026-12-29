#![cfg(test)]
//! Milestone jobs. The single-payment tests are in `test.rs` and are not changed.
extern crate std;
use std::vec;

use super::*;

use proptest::prelude::*;
use soroban_sdk::vec as svec;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, Vec,
};

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

const DAY: u64 = 24 * 60 * 60;
const START: u64 = 1_800_000_000;
/// 1 unit of a 7-decimal Stellar asset.
const ONE: i128 = 10_000_000;

struct Ctx {
    env: Env,
    escrow: JobEscrowClient<'static>,
    token: Address,
    other_token: Address,
    admin: Address,
    guardian: Address,
    mediator: Address,
    fee: Address,
    client: Address,
    freelancer: Address,
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let admin = Address::generate(&env);
    let guardian = Address::generate(&env);
    let mediator = Address::generate(&env);
    let fee = Address::generate(&env);
    let client = Address::generate(&env);
    let freelancer = Address::generate(&env);

    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let other_token = env.register_stellar_asset_contract_v2(issuer).address();
    StellarAssetClient::new(&env, &token).mint(&client, &(1_000_000 * ONE));
    StellarAssetClient::new(&env, &other_token).mint(&client, &(1_000_000 * ONE));

    let id = env.register(
        JobEscrow,
        (
            admin.clone(),
            guardian.clone(),
            mediator.clone(),
            fee.clone(),
            250u32, // 2.5%
            7 * DAY,
            svec![&env, token.clone()],
        ),
    );
    let escrow = JobEscrowClient::new(&env, &id);
    let escrow: JobEscrowClient<'static> = unsafe { core::mem::transmute(escrow) };
    Ctx { env, escrow, token, other_token, admin, guardian, mediator, fee, client, freelancer }
}

fn b32(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn bal(c: &Ctx, who: &Address) -> i128 {
    TokenClient::new(&c.env, &c.token).balance(who)
}

fn advance(c: &Ctx, secs: u64) {
    let t = c.env.ledger().timestamp();
    c.env.ledger().set_timestamp(t + secs);
}

fn amounts(c: &Ctx, a: &[i128]) -> Vec<i128> {
    let mut v = Vec::new(&c.env);
    for x in a {
        v.push_back(*x);
    }
    v
}

fn deadlines(c: &Ctx, days: &[u64]) -> Vec<u64> {
    let mut v = Vec::new(&c.env);
    for d in days {
        v.push_back(START + d * DAY);
    }
    v
}

/// Opens a job with one milestone per amount; milestone i is due after 10, 20, 30... days.
fn open(c: &Ctx, salt: u8, a: &[i128]) -> BytesN<32> {
    let days: std::vec::Vec<u64> = (1..=a.len() as u64).map(|i| i * 10).collect();
    c.escrow.open_milestone_job(&b32(&c.env, salt), &c.client, &c.freelancer, &c.token, &amounts(c, a), &deadlines(c, &days))
}

fn job(c: &Ctx, id: &BytesN<32>) -> MilestoneJob {
    c.escrow.get_milestone_job(id).unwrap()
}

fn ms(c: &Ctx, id: &BytesN<32>, i: u32) -> Milestone {
    c.escrow.get_milestone(id, &i).unwrap()
}

/// Partial-release accounting. Holds after every call, whatever happened before.
fn check_books(c: &Ctx, id: &BytesN<32>) {
    let j = job(c, id);
    assert_eq!(j.funded, j.paid_freelancer + j.paid_fee + j.refunded_client + j.locked, "funded = paid + fee + refunded + locked");
    let (mut total, mut funded, mut locked, mut net, mut fee, mut back) = (0i128, 0i128, 0i128, 0i128, 0i128, 0i128);
    for m in j.milestones.iter() {
        total += m.amount;
        if m.status != MilestoneStatus::Unfunded {
            funded += m.amount;
        }
        if m.status.holds_funds() {
            locked += m.amount;
            assert_eq!(m.paid_freelancer + m.paid_fee + m.refunded_client, 0, "an open milestone has paid nothing");
        }
        if m.status.is_terminal() {
            assert_eq!(m.paid_freelancer + m.paid_fee + m.refunded_client, m.amount, "a finished milestone paid exactly its amount");
        }
        assert!(m.paid_freelancer >= 0 && m.paid_fee >= 0 && m.refunded_client >= 0);
        net += m.paid_freelancer;
        fee += m.paid_fee;
        back += m.refunded_client;
    }
    assert_eq!(j.total, total);
    assert_eq!(j.funded, funded);
    assert_eq!(j.locked, locked);
    assert_eq!((j.paid_freelancer, j.paid_fee, j.refunded_client), (net, fee, back));
}

// ───────────────────────── the Week 2 scenario ─────────────────────────

#[test]
fn three_milestones_two_released_one_disputed() {
    let c = setup();
    let client_start = bal(&c, &c.client);
    let id = open(&c, 1, &[100 * ONE, 200 * ONE, 300 * ONE]);

    // Opening moves no money.
    assert_eq!(bal(&c, &c.client), client_start);
    assert_eq!(bal(&c, &c.escrow.address), 0);
    let j = job(&c, &id);
    assert_eq!((j.total, j.funded, j.locked), (600 * ONE, 0, 0));
    assert_eq!(j.milestones.len(), 3);
    check_books(&c, &id);

    // Milestone 1: funded, proven, approved.
    c.escrow.fund_milestone(&id, &0);
    assert_eq!(bal(&c, &c.escrow.address), 100 * ONE);
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 11));
    c.escrow.approve_milestone(&id, &0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Paid);
    assert_eq!(bal(&c, &c.freelancer), 975_000_000); // 100 less 2.5%
    assert_eq!(bal(&c, &c.fee), 25_000_000);
    assert_eq!(bal(&c, &c.escrow.address), 0);
    check_books(&c, &id);

    // Milestones 2 and 3 are funded together; milestone 2 is released.
    c.escrow.fund_milestone(&id, &1);
    c.escrow.fund_milestone(&id, &2);
    assert_eq!(c.escrow.total_locked(&c.token), 500 * ONE);
    c.escrow.submit_milestone_proof(&id, &1, &b32(&c.env, 12));
    c.escrow.approve_milestone(&id, &1);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::Paid);
    check_books(&c, &id);

    // Milestone 3 goes to dispute. The two released milestones stay released.
    c.escrow.submit_milestone_proof(&id, &2, &b32(&c.env, 13));
    c.escrow.open_milestone_dispute(&id, &2, &c.client);
    let j = job(&c, &id);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Paid);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::Paid);
    assert_eq!(ms(&c, &id, 2).status, MilestoneStatus::Disputed);
    assert!(ms(&c, &id, 2).disputed_with_proof);
    assert_eq!(j.funded, 600 * ONE);
    assert_eq!(j.paid_freelancer, 2_925_000_000); // 300 released less 2.5%
    assert_eq!(j.paid_fee, 75_000_000);
    assert_eq!(j.refunded_client, 0);
    assert_eq!(j.locked, 300 * ONE); // only the disputed milestone is still held
    assert_eq!(bal(&c, &c.escrow.address), 300 * ONE);
    assert_eq!(c.escrow.total_locked(&c.token), 300 * ONE);
    assert_eq!(bal(&c, &c.freelancer), 2_925_000_000);
    check_books(&c, &id);

    // While disputed, nobody but the mediator can move it.
    assert_eq!(c.escrow.try_approve_milestone(&id, &2), Err(Ok(ce(Error::InvalidState))));
    assert_eq!(c.escrow.try_cancel_milestone_by_freelancer(&id, &2), Err(Ok(ce(Error::InvalidState))));
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &2), Err(Ok(ce(Error::InvalidState))));
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &2), Err(Ok(ce(Error::InvalidState))));

    // The mediator splits the disputed milestone 120 to the freelancer, 180 back to the client.
    c.escrow.resolve_milestone_dispute(&id, &2, &(120 * ONE));
    let m = ms(&c, &id, 2);
    assert_eq!(m.status, MilestoneStatus::Resolved);
    assert_eq!((m.paid_freelancer, m.paid_fee, m.refunded_client), (1_170_000_000, 30_000_000, 180 * ONE));
    let j = job(&c, &id);
    assert_eq!(j.locked, 0);
    assert_eq!(bal(&c, &c.escrow.address), 0);
    assert_eq!(bal(&c, &c.freelancer), 4_095_000_000); // 420 less 2.5%
    assert_eq!(bal(&c, &c.fee), 105_000_000);
    assert_eq!(bal(&c, &c.client), client_start - 420 * ONE);
    assert_eq!(bal(&c, &c.mediator), 0);
    assert_eq!(bal(&c, &c.admin), 0);
    assert_eq!(bal(&c, &c.guardian), 0);
    check_books(&c, &id);
}

// ───────────────────────── opening a job ─────────────────────────

#[test]
fn open_validation() {
    let c = setup();
    let salt = b32(&c.env, 2);
    let one = amounts(&c, &[100]);
    let due = deadlines(&c, &[5]);
    let try_open = |freelancer: &Address, token: &Address, a: &Vec<i128>, d: &Vec<u64>| {
        c.escrow.try_open_milestone_job(&salt, &c.client, freelancer, token, a, d)
    };
    assert_eq!(try_open(&c.freelancer, &c.other_token, &one, &due), Err(Ok(ce(Error::TokenNotAllowed))));
    assert_eq!(try_open(&c.client, &c.token, &one, &due), Err(Ok(ce(Error::SameParty))));
    // No milestones, too many, or a different number of amounts and deadlines.
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[]), &deadlines(&c, &[])), Err(Ok(ce(Error::InvalidMilestones))));
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[1; 11]), &deadlines(&c, &[5; 11])), Err(Ok(ce(Error::InvalidMilestones))));
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[1, 2]), &due), Err(Ok(ce(Error::InvalidMilestones))));
    // Every amount above zero, every deadline in the future.
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[100, 0]), &deadlines(&c, &[5, 6])), Err(Ok(ce(Error::InvalidAmount))));
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[100, -5]), &deadlines(&c, &[5, 6])), Err(Ok(ce(Error::InvalidAmount))));
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[100, 100]), &deadlines(&c, &[5, 0])), Err(Ok(ce(Error::DeadlineInPast))));
    // A total that does not fit is refused, not wrapped.
    assert_eq!(try_open(&c.freelancer, &c.token, &amounts(&c, &[i128::MAX, 1]), &deadlines(&c, &[5, 6])), Err(Ok(ce(Error::Overflow))));
    // Ten milestones is the most.
    assert!(try_open(&c.freelancer, &c.token, &amounts(&c, &[1; 10]), &deadlines(&c, &[5; 10])).is_ok());
    // The same client and salt opens once.
    assert_eq!(try_open(&c.freelancer, &c.token, &one, &due), Err(Ok(ce(Error::JobExists))));
}

#[test]
fn opening_and_funding_require_the_client() {
    let c = setup();
    let id = open(&c, 3, &[100, 200]);
    c.env.set_auths(&[]);
    // Without the client's signature: no new job, and no money pulled for an existing one.
    assert!(c
        .escrow
        .try_open_milestone_job(&b32(&c.env, 4), &c.client, &c.freelancer, &c.token, &amounts(&c, &[100]), &deadlines(&c, &[5]))
        .is_err());
    assert!(c.escrow.try_fund_milestone(&id, &0).is_err());
    assert_eq!(bal(&c, &c.escrow.address), 0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Unfunded);
}

#[test]
fn job_ids_cannot_be_squatted_and_never_collide_with_single_jobs() {
    let c = setup();
    let attacker = Address::generate(&c.env);
    StellarAssetClient::new(&c.env, &c.token).mint(&attacker, &1_000);
    let salt = b32(&c.env, 7);
    // An attacker who sees the salt opens with it first. Their id differs: ids include the client.
    let theirs = c.escrow.open_milestone_job(&salt, &attacker, &c.freelancer, &c.token, &amounts(&c, &[10]), &deadlines(&c, &[5]));
    let mine = c.escrow.open_milestone_job(&salt, &c.client, &c.freelancer, &c.token, &amounts(&c, &[10]), &deadlines(&c, &[5]));
    assert_ne!(theirs, mine);
    assert_eq!(mine, c.escrow.milestone_job_id_for(&c.client, &salt));
    // The same client and salt give a different id for a single-payment job.
    let single = c.escrow.fund(&salt, &c.client, &c.freelancer, &c.token, &50, &(START + 5 * DAY));
    assert_ne!(single, mine);
    assert_eq!(single, c.escrow.job_id_for(&c.client, &salt));
}

// ───────────────────────── per-milestone funding ─────────────────────────

#[test]
fn each_milestone_is_funded_once_with_exactly_its_amount() {
    let c = setup();
    let before = bal(&c, &c.client);
    let id = open(&c, 5, &[70, 30, 900]);

    // Any order: the third milestone can be funded first.
    c.escrow.fund_milestone(&id, &2);
    assert_eq!(bal(&c, &c.client), before - 900);
    assert_eq!(bal(&c, &c.escrow.address), 900);
    assert_eq!(c.escrow.total_locked(&c.token), 900);
    assert_eq!(ms(&c, &id, 2).status, MilestoneStatus::Funded);
    assert_eq!(ms(&c, &id, 2).funded_at, START);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Unfunded);
    check_books(&c, &id);

    // A second payment for the same milestone is refused and pulls nothing.
    assert_eq!(c.escrow.try_fund_milestone(&id, &2), Err(Ok(ce(Error::InvalidState))));
    assert_eq!(bal(&c, &c.client), before - 900);

    c.escrow.fund_milestone(&id, &0);
    assert_eq!(bal(&c, &c.escrow.address), 970);
    let j = job(&c, &id);
    assert_eq!((j.total, j.funded, j.locked), (1_000, 970, 970));
    check_books(&c, &id);

    // A milestone that does not exist, and a job that does not exist.
    assert_eq!(c.escrow.try_fund_milestone(&id, &3), Err(Ok(ce(Error::MilestoneNotFound))));
    assert_eq!(c.escrow.try_fund_milestone(&b32(&c.env, 99), &0), Err(Ok(ce(Error::JobNotFound))));
}

#[test]
fn a_milestone_cannot_be_funded_after_its_deadline_or_after_it_finished() {
    let c = setup();
    let id = open(&c, 6, &[100, 100]);
    c.escrow.fund_milestone(&id, &1);
    c.escrow.cancel_milestone_by_freelancer(&id, &1);
    // Finished milestones stay finished.
    assert_eq!(c.escrow.try_fund_milestone(&id, &1), Err(Ok(ce(Error::InvalidState))));
    // Milestone 1 was due after 10 days.
    advance(&c, 10 * DAY);
    assert_eq!(c.escrow.try_fund_milestone(&id, &0), Err(Ok(ce(Error::DeadlineInPast))));
    assert_eq!(bal(&c, &c.escrow.address), 0);
    check_books(&c, &id);
}

#[test]
fn nothing_works_on_an_unfunded_milestone_but_funding() {
    let c = setup();
    let id = open(&c, 8, &[100]);
    let invalid = Err(Ok(ce(Error::InvalidState)));
    assert_eq!(c.escrow.try_submit_milestone_proof(&id, &0, &b32(&c.env, 1)), invalid);
    assert_eq!(c.escrow.try_request_milestone_revision(&id, &0), invalid);
    assert_eq!(c.escrow.try_approve_milestone(&id, &0), invalid);
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &0), invalid);
    assert_eq!(c.escrow.try_cancel_milestone_by_freelancer(&id, &0), invalid);
    assert_eq!(c.escrow.try_open_milestone_dispute(&id, &0, &c.client), invalid);
    assert_eq!(c.escrow.try_resolve_milestone_dispute(&id, &0, &0), invalid);
    assert_eq!(c.escrow.try_resolve_stale_milestone_dispute(&id, &0), invalid);
    advance(&c, 400 * DAY);
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &0), invalid);
    assert_eq!(bal(&c, &c.freelancer), 0);
    check_books(&c, &id);
}

// ───────────────────────── proof, approval, review timeout ─────────────────────────

#[test]
fn approval_releases_one_milestone_exactly_once() {
    let c = setup();
    let before = bal(&c, &c.client);
    let id = open(&c, 10, &[1_000 * ONE, 400 * ONE]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.fund_milestone(&id, &1);
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 9));
    assert_eq!(ms(&c, &id, 0).proof_hash, Some(b32(&c.env, 9)));
    assert_eq!(ms(&c, &id, 0).proof_at, START);
    c.escrow.approve_milestone(&id, &0);

    assert_eq!(bal(&c, &c.freelancer), 975 * ONE);
    assert_eq!(bal(&c, &c.fee), 25 * ONE);
    assert_eq!(bal(&c, &c.client), before - 1_400 * ONE);
    // The second milestone's money is still held, untouched.
    assert_eq!(bal(&c, &c.escrow.address), 400 * ONE);
    assert_eq!(c.escrow.total_locked(&c.token), 400 * ONE);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::Funded);
    check_books(&c, &id);

    // A released milestone cannot be released, refunded, cancelled or disputed again.
    let invalid = Err(Ok(ce(Error::InvalidState)));
    assert_eq!(c.escrow.try_approve_milestone(&id, &0), invalid);
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &0), invalid);
    assert_eq!(c.escrow.try_cancel_milestone_by_freelancer(&id, &0), invalid);
    assert_eq!(c.escrow.try_open_milestone_dispute(&id, &0, &c.freelancer), invalid);
    assert_eq!(c.escrow.try_submit_milestone_proof(&id, &0, &b32(&c.env, 9)), invalid);
    advance(&c, 400 * DAY);
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &0), invalid);
    assert_eq!(bal(&c, &c.freelancer), 975 * ONE);
}

#[test]
fn the_client_can_release_early_without_proof() {
    // Same as a single-payment job: approval is the client's call.
    let c = setup();
    let id = open(&c, 11, &[1_000]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.approve_milestone(&id, &0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Paid);
    assert_eq!(bal(&c, &c.freelancer), 975);
    check_books(&c, &id);
}

#[test]
fn a_late_proof_cannot_block_the_refund() {
    let c = setup();
    let id = open(&c, 12, &[500, 500]);
    c.escrow.fund_milestone(&id, &0);
    advance(&c, 10 * DAY + 1);
    assert_eq!(c.escrow.try_submit_milestone_proof(&id, &0, &b32(&c.env, 1)), Err(Ok(ce(Error::DeadlinePassed))));
    c.escrow.refund_expired_milestone(&id, &0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Refunded);
    // The second milestone has its own, later deadline and is still open for funding.
    c.escrow.fund_milestone(&id, &1);
    c.escrow.submit_milestone_proof(&id, &1, &b32(&c.env, 2));
    check_books(&c, &id);
}

#[test]
fn the_freelancer_can_claim_a_milestone_the_client_ignores() {
    let c = setup();
    let id = open(&c, 13, &[1_000, 2_000]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.fund_milestone(&id, &1);
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 2));
    // Without proof there is nothing to claim.
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &1), Err(Ok(ce(Error::InvalidState))));
    advance(&c, 7 * DAY - 1);
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &0), Err(Ok(ce(Error::ReviewWindowOpen))));
    advance(&c, 1);
    c.escrow.claim_milestone_after_review(&id, &0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Paid);
    assert_eq!(bal(&c, &c.freelancer), 975);
    assert_eq!(bal(&c, &c.escrow.address), 2_000);
    check_books(&c, &id);
}

#[test]
fn revisions_extend_that_milestones_deadline_and_are_capped() {
    let c = setup();
    let id = open(&c, 14, &[1_000, 1_000]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.fund_milestone(&id, &1);
    let other_deadline = ms(&c, &id, 1).deadline;
    // Only once there is proof to revise.
    assert_eq!(c.escrow.try_request_milestone_revision(&id, &0), Err(Ok(ce(Error::InvalidState))));
    for i in 0..MAX_REVISIONS {
        c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, i as u8));
        advance(&c, 5 * DAY);
        c.escrow.request_milestone_revision(&id, &0);
        // At least a full review window from now.
        assert!(ms(&c, &id, 0).deadline >= c.env.ledger().timestamp() + 7 * DAY);
        assert_eq!(ms(&c, &id, 0).revisions, i + 1);
    }
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 50));
    assert_eq!(c.escrow.try_request_milestone_revision(&id, &0), Err(Ok(ce(Error::TooManyRevisions))));
    // The other milestone's deadline did not move.
    assert_eq!(ms(&c, &id, 1).deadline, other_deadline);
    check_books(&c, &id);
}

// ───────────────────────── deadline refund ─────────────────────────

#[test]
fn deadline_refund_per_milestone_only_without_pending_proof() {
    let c = setup();
    let before = bal(&c, &c.client);
    let id = open(&c, 20, &[500, 700, 900]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.fund_milestone(&id, &1);
    c.escrow.fund_milestone(&id, &2);
    c.escrow.submit_milestone_proof(&id, &1, &b32(&c.env, 2));

    // Before the deadline: no refund.
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &0), Err(Ok(ce(Error::DeadlineNotReached))));
    // Exactly at the deadline still counts as in time.
    advance(&c, 10 * DAY);
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &0), Err(Ok(ce(Error::DeadlineNotReached))));
    advance(&c, 1);
    // Anyone can trigger it: no signature at all is needed, and the money goes to the client.
    c.env.set_auths(&[]);
    c.escrow.refund_expired_milestone(&id, &0);
    c.env.mock_all_auths();
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Refunded);
    assert_eq!(ms(&c, &id, 0).refunded_client, 500);
    assert_eq!(bal(&c, &c.client), before - 1_600);
    assert_eq!(bal(&c, &c.freelancer), 0);
    assert_eq!(bal(&c, &c.fee), 0); // no fee on a refund

    // Past milestone 2's deadline, but its proof is waiting for review: not refundable.
    advance(&c, 12 * DAY);
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &1), Err(Ok(ce(Error::InvalidState))));
    // Milestone 3 is not due yet.
    assert_eq!(c.escrow.try_refund_expired_milestone(&id, &2), Err(Ok(ce(Error::DeadlineNotReached))));
    let j = job(&c, &id);
    assert_eq!((j.funded, j.refunded_client, j.locked), (2_100, 500, 1_600));
    check_books(&c, &id);
}

#[test]
fn freelancer_cancel_refunds_that_milestone_only() {
    let c = setup();
    let before = bal(&c, &c.client);
    let id = open(&c, 21, &[400, 600]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.fund_milestone(&id, &1);
    c.escrow.cancel_milestone_by_freelancer(&id, &0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Refunded);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::Funded);
    assert_eq!(bal(&c, &c.client), before - 600);
    assert_eq!(bal(&c, &c.escrow.address), 600);
    check_books(&c, &id);
}

// ───────────────────────── disputes ─────────────────────────

#[test]
fn only_the_two_parties_can_dispute_and_only_the_mediator_can_resolve() {
    let c = setup();
    let id = open(&c, 30, &[1_000]);
    c.escrow.fund_milestone(&id, &0);
    let stranger = Address::generate(&c.env);
    assert_eq!(c.escrow.try_open_milestone_dispute(&id, &0, &stranger), Err(Ok(ce(Error::NotParty))));
    assert_eq!(c.escrow.try_open_milestone_dispute(&id, &0, &c.mediator), Err(Ok(ce(Error::NotParty))));
    // Nothing to resolve before a dispute exists.
    assert_eq!(c.escrow.try_resolve_milestone_dispute(&id, &0, &500), Err(Ok(ce(Error::InvalidState))));

    c.escrow.open_milestone_dispute(&id, &0, &c.freelancer);
    assert!(!ms(&c, &id, 0).disputed_with_proof);
    assert_eq!(c.escrow.try_open_milestone_dispute(&id, &0, &c.client), Err(Ok(ce(Error::InvalidState))));

    // More than the milestone, or a negative share, is refused.
    assert_eq!(c.escrow.try_resolve_milestone_dispute(&id, &0, &1_001), Err(Ok(ce(Error::InvalidAmount))));
    assert_eq!(c.escrow.try_resolve_milestone_dispute(&id, &0, &-1), Err(Ok(ce(Error::InvalidAmount))));

    // With no signature from the mediator the split does not happen.
    c.env.set_auths(&[]);
    assert!(c.escrow.try_resolve_milestone_dispute(&id, &0, &600).is_err());
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Disputed);
    c.env.mock_all_auths();

    c.escrow.resolve_milestone_dispute(&id, &0, &600);
    assert_eq!(bal(&c, &c.freelancer), 585); // 600 less 2.5%
    assert_eq!(bal(&c, &c.fee), 15);
    assert_eq!(ms(&c, &id, 0).refunded_client, 400);
    assert_eq!(bal(&c, &c.mediator), 0);
    assert_eq!(bal(&c, &c.admin), 0);
    check_books(&c, &id);
}

#[test]
fn a_dispute_on_one_milestone_leaves_the_others_working() {
    let c = setup();
    let id = open(&c, 31, &[1_000, 2_000, 3_000]);
    for i in 0..3 {
        c.escrow.fund_milestone(&id, &i);
    }
    c.escrow.open_milestone_dispute(&id, &1, &c.client);
    // Milestones 1 and 3 carry on through their own steps.
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 1));
    c.escrow.approve_milestone(&id, &0);
    c.escrow.submit_milestone_proof(&id, &2, &b32(&c.env, 3));
    c.escrow.request_milestone_revision(&id, &2);
    c.escrow.submit_milestone_proof(&id, &2, &b32(&c.env, 4));
    advance(&c, 7 * DAY);
    c.escrow.claim_milestone_after_review(&id, &2);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::Disputed);
    assert_eq!(bal(&c, &c.escrow.address), 2_000);
    assert_eq!(job(&c, &id).locked, 2_000);
    check_books(&c, &id);
}

#[test]
fn stale_dispute_without_proof_refunds_the_client() {
    let c = setup();
    let before = bal(&c, &c.client);
    let id = open(&c, 32, &[1_000, 50]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.open_milestone_dispute(&id, &0, &c.freelancer);
    advance(&c, DISPUTE_TIMEOUT_SECS - 1);
    assert_eq!(c.escrow.try_resolve_stale_milestone_dispute(&id, &0), Err(Ok(ce(Error::DisputeNotStale))));
    advance(&c, 1);
    c.env.set_auths(&[]); // anyone
    c.escrow.resolve_stale_milestone_dispute(&id, &0);
    assert_eq!(bal(&c, &c.client), before);
    assert_eq!(bal(&c, &c.freelancer), 0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Resolved);
    check_books(&c, &id);
}

#[test]
fn stale_dispute_over_pending_proof_pays_the_freelancer() {
    let c = setup();
    let id = open(&c, 33, &[1_000]);
    c.escrow.fund_milestone(&id, &0);
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 4));
    c.escrow.open_milestone_dispute(&id, &0, &c.client);
    advance(&c, DISPUTE_TIMEOUT_SECS);
    c.escrow.resolve_stale_milestone_dispute(&id, &0);
    assert_eq!(bal(&c, &c.freelancer), 975);
    assert_eq!(bal(&c, &c.fee), 25);
    check_books(&c, &id);
}

// ───────────────────────── who may sign what ─────────────────────────

#[test]
fn each_step_needs_its_own_signer() {
    let c = setup();
    let id = open(&c, 40, &[1_000, 1_000, 1_000]);
    for i in 0..3 {
        c.escrow.fund_milestone(&id, &i);
    }
    c.escrow.submit_milestone_proof(&id, &1, &b32(&c.env, 1));
    // With no signatures at all, none of the signed steps goes through.
    c.env.set_auths(&[]);
    assert!(c.escrow.try_submit_milestone_proof(&id, &0, &b32(&c.env, 1)).is_err());
    assert!(c.escrow.try_approve_milestone(&id, &0).is_err());
    assert!(c.escrow.try_request_milestone_revision(&id, &1).is_err());
    assert!(c.escrow.try_cancel_milestone_by_freelancer(&id, &0).is_err());
    assert!(c.escrow.try_open_milestone_dispute(&id, &0, &c.client).is_err());
    assert!(c.escrow.try_open_milestone_dispute(&id, &0, &c.freelancer).is_err());
    c.env.ledger().set_timestamp(START + 8 * DAY);
    assert!(c.escrow.try_claim_milestone_after_review(&id, &1).is_err());
    // Nothing moved.
    assert_eq!(bal(&c, &c.escrow.address), 3_000);
    assert_eq!(bal(&c, &c.freelancer), 0);
    assert_eq!(ms(&c, &id, 0).status, MilestoneStatus::Funded);
    assert_eq!(ms(&c, &id, 1).status, MilestoneStatus::ProofSubmitted);
}

// ───────────────────────── admin changes and pausing ─────────────────────────

#[test]
fn pause_blocks_opening_and_funding_but_not_the_ways_out() {
    let c = setup();
    let id = open(&c, 50, &[100, 200, 300, 400]);
    for i in 0..3 {
        c.escrow.fund_milestone(&id, &i);
    }
    c.escrow.pause(&c.guardian);
    assert_eq!(
        c.escrow.try_open_milestone_job(&b32(&c.env, 51), &c.client, &c.freelancer, &c.token, &amounts(&c, &[100]), &deadlines(&c, &[5])),
        Err(Ok(ce(Error::Paused)))
    );
    assert_eq!(c.escrow.try_fund_milestone(&id, &3), Err(Ok(ce(Error::Paused))));
    // Every way out still works while paused.
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 1));
    c.escrow.approve_milestone(&id, &0);
    c.escrow.cancel_milestone_by_freelancer(&id, &1);
    c.escrow.open_milestone_dispute(&id, &2, &c.client);
    c.escrow.resolve_milestone_dispute(&id, &2, &150);
    assert_eq!(bal(&c, &c.escrow.address), 0);
    c.escrow.unpause();
    c.escrow.fund_milestone(&id, &3);
    check_books(&c, &id);
}

#[test]
fn fee_review_window_and_mediator_are_fixed_when_the_job_opens() {
    let c = setup();
    let id = open(&c, 52, &[1_000, 1_000, 1_000]);
    c.escrow.fund_milestone(&id, &0);

    // The admin changes everything after the job exists.
    let new_mediator = Address::generate(&c.env);
    let new_collector = Address::generate(&c.env);
    c.escrow.set_fee(&1_000);
    c.escrow.set_review_period(&(2 * DAY));
    c.escrow.set_roles(&c.guardian, &new_mediator, &new_collector);
    c.escrow.set_token_allowed(&c.token, &false);

    let j = job(&c, &id);
    assert_eq!((j.fee_bps, j.review_period, j.mediator.clone()), (250, 7 * DAY, c.mediator.clone()));

    // Milestones funded later still use the job's own fee and token, even though the token
    // is no longer accepted for new jobs.
    c.escrow.fund_milestone(&id, &1);
    c.escrow.approve_milestone(&id, &1);
    assert_eq!(bal(&c, &c.freelancer), 975);
    // The fee goes to whoever collects fees today.
    assert_eq!(bal(&c, &new_collector), 25);

    // The job's own review window (7 days), not the new 2 days.
    c.escrow.submit_milestone_proof(&id, &0, &b32(&c.env, 1));
    advance(&c, 3 * DAY);
    assert_eq!(c.escrow.try_claim_milestone_after_review(&id, &0), Err(Ok(ce(Error::ReviewWindowOpen))));

    // New jobs cannot use the token any more.
    assert_eq!(
        c.escrow.try_open_milestone_job(&b32(&c.env, 53), &c.client, &c.freelancer, &c.token, &amounts(&c, &[1]), &deadlines(&c, &[20])),
        Err(Ok(ce(Error::TokenNotAllowed)))
    );
    check_books(&c, &id);
}

// ───────────────────── next to single-payment jobs ─────────────────────

#[test]
fn single_payment_jobs_and_milestone_jobs_do_not_touch_each_other() {
    let c = setup();
    let before = bal(&c, &c.client);
    let salt = b32(&c.env, 60);
    let single = c.escrow.fund(&salt, &c.client, &c.freelancer, &c.token, &5_000, &(START + 14 * DAY));
    let staged = c.escrow.open_milestone_job(&salt, &c.client, &c.freelancer, &c.token, &amounts(&c, &[1_000, 2_000]), &deadlines(&c, &[10, 20]));
    c.escrow.fund_milestone(&staged, &0);
    c.escrow.fund_milestone(&staged, &1);

    // One total for the token, both kinds of job in it.
    assert_eq!(c.escrow.total_locked(&c.token), 8_000);
    assert_eq!(bal(&c, &c.escrow.address), 8_000);

    // Each kind is only reachable through its own functions.
    assert_eq!(c.escrow.get_job(&staged), None);
    assert_eq!(c.escrow.get_milestone_job(&single), None);
    assert_eq!(c.escrow.try_approve(&staged), Err(Ok(ce(Error::JobNotFound))));
    assert_eq!(c.escrow.try_refund_expired(&staged), Err(Ok(ce(Error::JobNotFound))));
    assert_eq!(c.escrow.try_approve_milestone(&single, &0), Err(Ok(ce(Error::JobNotFound))));
    assert_eq!(c.escrow.try_fund_milestone(&single, &0), Err(Ok(ce(Error::JobNotFound))));

    // Releasing a milestone does not change the single-payment job.
    let single_before = c.escrow.get_job(&single).unwrap();
    c.escrow.approve_milestone(&staged, &0);
    assert_eq!(c.escrow.get_job(&single).unwrap(), single_before);
    assert_eq!(c.escrow.total_locked(&c.token), 7_000);

    // Paying the single-payment job does not change the milestone job.
    let staged_before = job(&c, &staged);
    c.escrow.submit_proof(&single, &b32(&c.env, 1));
    c.escrow.approve(&single);
    assert_eq!(job(&c, &staged), staged_before);
    assert_eq!(c.escrow.get_job(&single).unwrap().status, JobStatus::Paid);
    assert_eq!(c.escrow.total_locked(&c.token), 2_000);
    assert_eq!(bal(&c, &c.escrow.address), 2_000);

    c.escrow.cancel_milestone_by_freelancer(&staged, &1);
    assert_eq!(c.escrow.total_locked(&c.token), 0);
    assert_eq!(bal(&c, &c.escrow.address), 0);
    // 5,000 + 1,000 were paid out (less fee to the collector), 2,000 came back.
    assert_eq!(bal(&c, &c.client), before - 6_000);
    assert_eq!(bal(&c, &c.freelancer) + bal(&c, &c.fee), 6_000);
    check_books(&c, &staged);
}

#[test]
fn milestone_job_id_derivation_is_stable() {
    // sha256(client_xdr || salt || "milestones"). Apps derive the same id before sending.
    let env = Env::default();
    let id = env.register(
        JobEscrow,
        (Address::generate(&env), Address::generate(&env), Address::generate(&env), Address::generate(&env), 0u32, 86_400u64, Vec::<Address>::new(&env)),
    );
    let c = JobEscrowClient::new(&env, &id);
    let client = Address::from_str(&env, "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR");
    let salt = BytesN::from_array(&env, &[7; 32]);
    let got = c.milestone_job_id_for(&client, &salt);
    let hex = got.to_array().iter().map(|b| std::format!("{:02x}", b)).collect::<std::string::String>();
    std::println!("RUST_MILESTONE_JOB_ID {}", hex);
    assert_eq!(hex, "f2eefc0e2fc7961e0d2ac7c782351c1a05c1c0eea07fa97c548b6fabfd30b533");
    assert_ne!(got, c.job_id_for(&client, &salt));
}

// ───────────────────────── any order of calls ─────────────────────────

#[derive(Debug, Clone)]
enum Op {
    Fund(u32),
    Proof(u32),
    Revision(u32),
    Approve(u32),
    Claim(u32),
    Refund(u32),
    Cancel(u32),
    Dispute(u32, bool),
    Resolve(u32, u16),
    Stale(u32),
    Advance(u32),
}

fn op() -> impl Strategy<Value = Op> {
    // Index 5 does not exist: calls on a missing milestone must be harmless too.
    let i = 0u32..6;
    prop_oneof![
        3 => i.clone().prop_map(Op::Fund),
        2 => i.clone().prop_map(Op::Proof),
        1 => i.clone().prop_map(Op::Revision),
        2 => i.clone().prop_map(Op::Approve),
        1 => i.clone().prop_map(Op::Claim),
        1 => i.clone().prop_map(Op::Refund),
        1 => i.clone().prop_map(Op::Cancel),
        1 => (i.clone(), any::<bool>()).prop_map(|(i, b)| Op::Dispute(i, b)),
        1 => (i.clone(), 0u16..=10_000).prop_map(|(i, p)| Op::Resolve(i, p)),
        1 => i.prop_map(Op::Stale),
        2 => (0u32..(12 * 24 * 3600)).prop_map(Op::Advance),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, .. ProptestConfig::default() })]

    /// For any sequence of calls on a five-milestone job, with a single-payment job open beside it:
    /// * the partial-release books balance after every call
    /// * the contract holds exactly what is locked, and `total_locked` says so
    /// * no value appears or disappears across client, freelancer, fee collector and contract
    /// * the single-payment job is never changed
    #[test]
    fn milestones_conserve_value(
        sizes in proptest::collection::vec(1i128..1_000_000_000, 5),
        ops in proptest::collection::vec(op(), 1..60),
    ) {
        let c = setup();
        let start_total = bal(&c, &c.client);
        let single = c.escrow.fund(&b32(&c.env, 70), &c.client, &c.freelancer, &c.token, &777, &(START + 400 * DAY));
        let single_job = c.escrow.get_job(&single).unwrap();
        let id = c.escrow.open_milestone_job(
            &b32(&c.env, 71), &c.client, &c.freelancer, &c.token,
            &amounts(&c, &sizes), &deadlines(&c, &[10, 20, 30, 40, 50]),
        );
        for o in ops {
            match o {
                Op::Fund(i) => { let _ = c.escrow.try_fund_milestone(&id, &i); }
                Op::Proof(i) => { let _ = c.escrow.try_submit_milestone_proof(&id, &i, &b32(&c.env, 9)); }
                Op::Revision(i) => { let _ = c.escrow.try_request_milestone_revision(&id, &i); }
                Op::Approve(i) => { let _ = c.escrow.try_approve_milestone(&id, &i); }
                Op::Claim(i) => { let _ = c.escrow.try_claim_milestone_after_review(&id, &i); }
                Op::Refund(i) => { let _ = c.escrow.try_refund_expired_milestone(&id, &i); }
                Op::Cancel(i) => { let _ = c.escrow.try_cancel_milestone_by_freelancer(&id, &i); }
                Op::Dispute(i, by_client) => {
                    let who = if by_client { c.client.clone() } else { c.freelancer.clone() };
                    let _ = c.escrow.try_open_milestone_dispute(&id, &i, &who);
                }
                Op::Resolve(i, pct) => {
                    if let Some(m) = c.escrow.get_milestone(&id, &i) {
                        let share = m.amount * pct as i128 / 10_000;
                        let _ = c.escrow.try_resolve_milestone_dispute(&id, &i, &share);
                    }
                }
                Op::Stale(i) => { let _ = c.escrow.try_resolve_stale_milestone_dispute(&id, &i); }
                Op::Advance(s) => advance(&c, s as u64),
            }

            check_books(&c, &id);
            let j = job(&c, &id);
            prop_assert_eq!(c.escrow.total_locked(&c.token), j.locked + 777);
            prop_assert_eq!(bal(&c, &c.escrow.address), j.locked + 777);
            prop_assert_eq!(bal(&c, &c.freelancer), j.paid_freelancer);
            prop_assert_eq!(bal(&c, &c.fee), j.paid_fee);
            prop_assert_eq!(bal(&c, &c.client), start_total - 777 - j.funded + j.refunded_client);
            let everything = bal(&c, &c.client) + bal(&c, &c.freelancer) + bal(&c, &c.fee) + bal(&c, &c.escrow.address);
            prop_assert_eq!(everything, start_total);
            prop_assert_eq!(c.escrow.get_job(&single).unwrap(), single_job.clone());
        }
    }
}
