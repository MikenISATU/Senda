//! # Milestone jobs
//!
//! A milestone job is one agreement between a client and a freelancer that is paid in
//! stages. Each stage ("milestone") has its own amount and its own deadline, is funded on
//! its own, and then moves through the same steps as a single-payment job:
//!
//! ```text
//! open_milestone_job ─► every milestone starts Unfunded
//!
//! Unfunded ─fund_milestone─► Funded ─submit_milestone_proof─► ProofSubmitted ─approve_milestone────────────► Paid
//!                              │  ▲                               │   │       ─claim_milestone_after_review─► Paid
//!                              │  └──request_milestone_revision───┘   │
//!                              │        (RevisionRequested)           └─open_milestone_dispute─► Disputed ─resolve─► Resolved
//!                              ├─refund_expired_milestone (after its deadline, no pending proof) ─► Refunded
//!                              └─cancel_milestone_by_freelancer ─► Refunded
//! ```
//!
//! What holds for every milestone job (see `test_milestones.rs`):
//! * A milestone is funded exactly once, with exactly its amount, pulled from the client.
//! * A milestone that is finished (Paid, Refunded or Resolved) never pays again.
//! * One milestone never touches the money of another: releasing, refunding or disputing
//!   milestone 2 leaves milestones 1 and 3 as they were.
//! * Partial-release accounting, at every moment:
//!   `funded == paid_freelancer + paid_fee + refunded_client + locked`.
//! * `total_locked(token)` counts milestone money and single-payment money together and
//!   always equals what the contract holds for jobs that are still open.
//! * Fee, review window and mediator are fixed when the job is opened. Later changes by
//!   the admin never reach a job that already exists.
//! * Nobody but the client and the freelancer can be paid from a milestone, apart from the
//!   platform fee. The mediator can only split a disputed milestone between those two.
//! * Pausing blocks opening and funding only. Every way out keeps working.
//!
//! Single-payment jobs (`fund`, `approve`, ...) are not changed by this module. They use
//! their own record and their own id (see `milestone_job_id`).

use crate::storage::{add_locked, get_config, is_token_allowed, sub_locked};
use crate::{
    now, tok, Error, JobEscrow, JobEscrowArgs, JobEscrowClient, DISPUTE_TIMEOUT_SECS, MAX_REVISIONS,
};
use senda_shared::{split_fee, PERSISTENT_BUMP, PERSISTENT_THRESHOLD};
use soroban_sdk::{
    contractimpl, contracttype, panic_with_error, symbol_short, xdr::ToXdr, Address, Bytes, BytesN,
    Env, Vec,
};

/// Most milestones one job can have. Keeps a job in one small ledger entry.
pub const MAX_MILESTONES: u32 = 10;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MilestoneStatus {
    /// Agreed but not paid in yet. No money is held for it.
    Unfunded = 0,
    Funded = 1,
    ProofSubmitted = 2,
    RevisionRequested = 3,
    Disputed = 4,
    Paid = 5,
    Refunded = 6,
    Resolved = 7,
}

impl MilestoneStatus {
    pub fn is_terminal(&self) -> bool {
        matches!(self, MilestoneStatus::Paid | MilestoneStatus::Refunded | MilestoneStatus::Resolved)
    }
    /// Money for this milestone is in the contract right now.
    pub fn holds_funds(&self) -> bool {
        matches!(
            self,
            MilestoneStatus::Funded
                | MilestoneStatus::ProofSubmitted
                | MilestoneStatus::RevisionRequested
                | MilestoneStatus::Disputed
        )
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    /// Work deadline (unix seconds). After it the client can be refunded if no proof is pending.
    pub deadline: u64,
    pub status: MilestoneStatus,
    pub proof_hash: Option<BytesN<32>>,
    pub proof_at: u64,
    pub revisions: u32,
    pub funded_at: u64,
    pub disputed_at: u64,
    /// True if the dispute was opened while proof was waiting for review.
    pub disputed_with_proof: bool,
    /// What this milestone paid out once it finished. The three add up to `amount`.
    pub paid_freelancer: i128,
    pub paid_fee: i128,
    pub refunded_client: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneJob {
    pub client: Address,
    pub freelancer: Address,
    pub token: Address,
    /// Fee, review window and mediator as they were when the job was opened.
    pub fee_bps: u32,
    pub review_period: u64,
    pub mediator: Address,
    pub created_at: u64,
    /// The agreed price: the sum of every milestone amount.
    pub total: i128,
    /// Paid in by the client so far.
    pub funded: i128,
    /// Paid out so far, across all finished milestones.
    pub paid_freelancer: i128,
    pub paid_fee: i128,
    pub refunded_client: i128,
    /// Held by the contract for this job right now.
    pub locked: i128,
    pub milestones: Vec<Milestone>,
}

#[contracttype]
#[derive(Clone)]
enum MilestoneKey {
    MsJob(BytesN<32>),
}

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

/// sha256(client_xdr || salt || "milestones"). The extra tag means a milestone job can
/// never share an id with a single-payment job, even for the same client and salt.
fn milestone_job_id(env: &Env, client: &Address, salt: &BytesN<32>) -> BytesN<32> {
    let mut b: Bytes = client.clone().to_xdr(env);
    b.append(&Bytes::from(salt.clone()));
    b.append(&Bytes::from_slice(env, b"milestones"));
    env.crypto().sha256(&b).to_bytes()
}

fn read(env: &Env, id: &BytesN<32>) -> Option<MilestoneJob> {
    let key = MilestoneKey::MsJob(id.clone());
    let job: Option<MilestoneJob> = env.storage().persistent().get(&key);
    if job.is_some() {
        env.storage().persistent().extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP);
    }
    job
}

fn write(env: &Env, id: &BytesN<32>, job: &MilestoneJob) {
    let key = MilestoneKey::MsJob(id.clone());
    env.storage().persistent().set(&key, job);
    env.storage().persistent().extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP);
}

fn load(env: &Env, id: &BytesN<32>) -> MilestoneJob {
    read(env, id).unwrap_or_else(|| fail(env, Error::JobNotFound))
}

fn milestone(env: &Env, job: &MilestoneJob, index: u32) -> Milestone {
    job.milestones.get(index).unwrap_or_else(|| fail(env, Error::MilestoneNotFound))
}

fn add(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b).unwrap_or_else(|| fail(env, Error::Overflow))
}

fn sub(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_sub(b).unwrap_or_else(|| fail(env, Error::Overflow))
}

/// Pays out one milestone and closes it. `freelancer_gross` is the freelancer's share
/// before the platform fee; the rest of the milestone's amount returns to the client.
/// Only this milestone's money moves.
fn settle(
    env: &Env,
    id: &BytesN<32>,
    job: &mut MilestoneJob,
    index: u32,
    mut m: Milestone,
    freelancer_gross: i128,
    status: MilestoneStatus,
) {
    if freelancer_gross < 0 || freelancer_gross > m.amount {
        fail(env, Error::InvalidAmount);
    }
    let (net, fee) = split_fee(freelancer_gross, job.fee_bps).unwrap_or_else(|| fail(env, Error::Overflow));
    let client_part = sub(env, m.amount, freelancer_gross);

    // Effects first: close the milestone and update the job's running totals before any transfer.
    m.status = status;
    m.paid_freelancer = net;
    m.paid_fee = fee;
    m.refunded_client = client_part;
    job.paid_freelancer = add(env, job.paid_freelancer, net);
    job.paid_fee = add(env, job.paid_fee, fee);
    job.refunded_client = add(env, job.refunded_client, client_part);
    job.locked = sub(env, job.locked, m.amount);
    if job.locked < 0 {
        fail(env, Error::Overflow);
    }
    job.milestones.set(index, m.clone());
    write(env, id, job);
    sub_locked(env, &job.token, m.amount);

    // Interactions.
    let cfg = get_config(env);
    let this = env.current_contract_address();
    let t = tok(env, &job.token);
    if net > 0 {
        t.transfer(&this, &job.freelancer, &net);
    }
    if fee > 0 {
        t.transfer(&this, &cfg.fee_collector, &fee);
    }
    if client_part > 0 {
        t.transfer(&this, &job.client, &client_part);
    }
    env.events().publish(
        (symbol_short!("ms_done"), id.clone()),
        (index, status as u32, net, fee, client_part),
    );
}

#[contractimpl]
impl JobEscrow {
    // ─────────────────────────── milestone job lifecycle ───────────────────────────

    /// Client records the plan: one amount and one deadline per milestone. No money moves
    /// here; each milestone is paid in with `fund_milestone`. Returns the job id.
    pub fn open_milestone_job(
        env: Env,
        salt: BytesN<32>,
        client: Address,
        freelancer: Address,
        token: Address,
        amounts: Vec<i128>,
        deadlines: Vec<u64>,
    ) -> BytesN<32> {
        client.require_auth();
        let job_id = milestone_job_id(&env, &client, &salt);
        let cfg = get_config(&env);
        if cfg.paused {
            fail(&env, Error::Paused);
        }
        if !is_token_allowed(&env, &token) {
            fail(&env, Error::TokenNotAllowed);
        }
        if client == freelancer {
            fail(&env, Error::SameParty);
        }
        let n = amounts.len();
        if n == 0 || n > MAX_MILESTONES || deadlines.len() != n {
            fail(&env, Error::InvalidMilestones);
        }
        if read(&env, &job_id).is_some() {
            fail(&env, Error::JobExists);
        }
        let mut total: i128 = 0;
        let mut milestones: Vec<Milestone> = Vec::new(&env);
        for i in 0..n {
            let amount = amounts.get_unchecked(i);
            let deadline = deadlines.get_unchecked(i);
            if amount <= 0 {
                fail(&env, Error::InvalidAmount);
            }
            if deadline <= now(&env) {
                fail(&env, Error::DeadlineInPast);
            }
            total = add(&env, total, amount);
            milestones.push_back(Milestone {
                amount,
                deadline,
                status: MilestoneStatus::Unfunded,
                proof_hash: None,
                proof_at: 0,
                revisions: 0,
                funded_at: 0,
                disputed_at: 0,
                disputed_with_proof: false,
                paid_freelancer: 0,
                paid_fee: 0,
                refunded_client: 0,
            });
        }
        let job = MilestoneJob {
            client: client.clone(),
            freelancer: freelancer.clone(),
            token: token.clone(),
            fee_bps: cfg.fee_bps,
            review_period: cfg.review_period,
            mediator: cfg.mediator.clone(),
            created_at: now(&env),
            total,
            funded: 0,
            paid_freelancer: 0,
            paid_fee: 0,
            refunded_client: 0,
            locked: 0,
            milestones,
        };
        write(&env, &job_id, &job);
        env.events()
            .publish((symbol_short!("ms_open"), job_id.clone()), (client, freelancer, token, total, n));
        job_id
    }

    /// Client locks exactly this milestone's amount. Each milestone is funded once.
    pub fn fund_milestone(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        job.client.require_auth();
        if get_config(&env).paused {
            fail(&env, Error::Paused);
        }
        let mut m = milestone(&env, &job, index);
        if m.status != MilestoneStatus::Unfunded {
            fail(&env, Error::InvalidState);
        }
        if m.deadline <= now(&env) {
            fail(&env, Error::DeadlineInPast);
        }
        m.status = MilestoneStatus::Funded;
        m.funded_at = now(&env);
        let amount = m.amount;
        job.funded = add(&env, job.funded, amount);
        job.locked = add(&env, job.locked, amount);
        job.milestones.set(index, m);
        write(&env, &job_id, &job);
        add_locked(&env, &job.token, amount);
        // Pull funds. If the transfer fails the whole transaction reverts.
        tok(&env, &job.token).transfer(&job.client, &env.current_contract_address(), &amount);
        env.events().publish((symbol_short!("ms_fund"), job_id), (index, amount));
    }

    /// Freelancer records a hash of the work delivered for this milestone.
    pub fn submit_milestone_proof(env: Env, job_id: BytesN<32>, index: u32, proof_hash: BytesN<32>) {
        let mut job = load(&env, &job_id);
        job.freelancer.require_auth();
        let mut m = milestone(&env, &job, index);
        if !matches!(m.status, MilestoneStatus::Funded | MilestoneStatus::RevisionRequested) {
            fail(&env, Error::InvalidState);
        }
        // A late proof must not block the client's refund.
        if now(&env) > m.deadline {
            fail(&env, Error::DeadlinePassed);
        }
        m.status = MilestoneStatus::ProofSubmitted;
        m.proof_hash = Some(proof_hash.clone());
        m.proof_at = now(&env);
        job.milestones.set(index, m);
        write(&env, &job_id, &job);
        env.events().publish((symbol_short!("ms_proof"), job_id), (index, proof_hash));
    }

    /// Client asks for changes on this milestone. Extends its deadline so the freelancer has time.
    pub fn request_milestone_revision(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        job.client.require_auth();
        let mut m = milestone(&env, &job, index);
        if m.status != MilestoneStatus::ProofSubmitted {
            fail(&env, Error::InvalidState);
        }
        if m.revisions >= MAX_REVISIONS {
            fail(&env, Error::TooManyRevisions);
        }
        m.revisions += 1;
        m.status = MilestoneStatus::RevisionRequested;
        let min_deadline = now(&env)
            .checked_add(job.review_period)
            .unwrap_or_else(|| fail(&env, Error::Overflow));
        if m.deadline < min_deadline {
            m.deadline = min_deadline;
        }
        let revisions = m.revisions;
        job.milestones.set(index, m);
        write(&env, &job_id, &job);
        env.events().publish((symbol_short!("ms_rev"), job_id), (index, revisions));
    }

    /// Client approves this milestone and releases its payment (net of fee) to the freelancer.
    pub fn approve_milestone(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        job.client.require_auth();
        let m = milestone(&env, &job, index);
        if !m.status.holds_funds() || m.status == MilestoneStatus::Disputed {
            fail(&env, Error::InvalidState);
        }
        let amount = m.amount;
        settle(&env, &job_id, &mut job, index, m, amount, MilestoneStatus::Paid);
    }

    /// Freelancer claims this milestone if the client ignored its proof for the whole
    /// review window. Stops a client from stalling forever.
    pub fn claim_milestone_after_review(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        job.freelancer.require_auth();
        let m = milestone(&env, &job, index);
        if m.status != MilestoneStatus::ProofSubmitted {
            fail(&env, Error::InvalidState);
        }
        let open_until = m
            .proof_at
            .checked_add(job.review_period)
            .unwrap_or_else(|| fail(&env, Error::Overflow));
        if now(&env) < open_until {
            fail(&env, Error::ReviewWindowOpen);
        }
        let amount = m.amount;
        settle(&env, &job_id, &mut job, index, m, amount, MilestoneStatus::Paid);
    }

    /// Full refund of this milestone to the client after its deadline when no proof is
    /// pending. Anyone can call it: the money can only go back to the client. Works while paused.
    pub fn refund_expired_milestone(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        let m = milestone(&env, &job, index);
        if !matches!(m.status, MilestoneStatus::Funded | MilestoneStatus::RevisionRequested) {
            fail(&env, Error::InvalidState);
        }
        if now(&env) <= m.deadline {
            fail(&env, Error::DeadlineNotReached);
        }
        settle(&env, &job_id, &mut job, index, m, 0, MilestoneStatus::Refunded);
    }

    /// Freelancer gives up this milestone; the client gets its amount back.
    pub fn cancel_milestone_by_freelancer(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        job.freelancer.require_auth();
        let m = milestone(&env, &job, index);
        if !m.status.holds_funds() || m.status == MilestoneStatus::Disputed {
            fail(&env, Error::InvalidState);
        }
        settle(&env, &job_id, &mut job, index, m, 0, MilestoneStatus::Refunded);
    }

    /// Either party sends this milestone to the mediator. Other milestones carry on.
    pub fn open_milestone_dispute(env: Env, job_id: BytesN<32>, index: u32, by: Address) {
        let mut job = load(&env, &job_id);
        if by != job.client && by != job.freelancer {
            fail(&env, Error::NotParty);
        }
        by.require_auth();
        let mut m = milestone(&env, &job, index);
        if !m.status.holds_funds() || m.status == MilestoneStatus::Disputed {
            fail(&env, Error::InvalidState);
        }
        m.disputed_with_proof = m.status == MilestoneStatus::ProofSubmitted;
        m.status = MilestoneStatus::Disputed;
        m.disputed_at = now(&env);
        job.milestones.set(index, m);
        write(&env, &job_id, &job);
        env.events().publish((symbol_short!("ms_disp"), job_id), (index, by));
    }

    /// Mediator splits this milestone's amount between freelancer and client only.
    pub fn resolve_milestone_dispute(env: Env, job_id: BytesN<32>, index: u32, freelancer_amount: i128) {
        let mut job = load(&env, &job_id);
        job.mediator.require_auth();
        let m = milestone(&env, &job, index);
        if m.status != MilestoneStatus::Disputed {
            fail(&env, Error::InvalidState);
        }
        settle(&env, &job_id, &mut job, index, m, freelancer_amount, MilestoneStatus::Resolved);
    }

    /// Fallback if the mediator never acts, callable by anyone after the dispute timeout.
    /// Decided by state: if proof was waiting for review the freelancer is paid, otherwise
    /// the client is refunded.
    pub fn resolve_stale_milestone_dispute(env: Env, job_id: BytesN<32>, index: u32) {
        let mut job = load(&env, &job_id);
        let m = milestone(&env, &job, index);
        if m.status != MilestoneStatus::Disputed {
            fail(&env, Error::InvalidState);
        }
        let stale_at = m
            .disputed_at
            .checked_add(DISPUTE_TIMEOUT_SECS)
            .unwrap_or_else(|| fail(&env, Error::Overflow));
        if now(&env) < stale_at {
            fail(&env, Error::DisputeNotStale);
        }
        let freelancer_gross = if m.disputed_with_proof { m.amount } else { 0 };
        settle(&env, &job_id, &mut job, index, m, freelancer_gross, MilestoneStatus::Resolved);
    }

    // ─────────────────────────────── reads ───────────────────────────────

    /// The id `open_milestone_job` will assign for this client and salt.
    pub fn milestone_job_id_for(env: Env, client: Address, salt: BytesN<32>) -> BytesN<32> {
        milestone_job_id(&env, &client, &salt)
    }

    /// The whole job: parties, running totals and every milestone.
    pub fn get_milestone_job(env: Env, job_id: BytesN<32>) -> Option<MilestoneJob> {
        read(&env, &job_id)
    }

    pub fn get_milestone(env: Env, job_id: BytesN<32>, index: u32) -> Option<Milestone> {
        read(&env, &job_id).and_then(|j| j.milestones.get(index))
    }
}
