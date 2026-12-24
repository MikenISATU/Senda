#![no_std]
#![allow(deprecated)]
//! # Senda handle registry
//!
//! Usernames on Stellar. A handle such as `amara_ng` belongs to one account
//! and points to the address that should be paid when someone sends to it.
//!
//! ```text
//! claim(owner, "amara_ng")            amara_ng -> owner, pays owner
//! resolve("amara_ng")                 -> the address to pay
//! update("amara_ng", new_target)      owner only: pay a different address
//! transfer("amara_ng", new_owner)     owner and new owner both sign
//! release("amara_ng")                 owner only: give it up
//! ```
//!
//! Invariants (see tests):
//! * A handle is 3 to 20 characters of `a-z`, `0-9` and `_`, checked here,
//!   the same rule as Senda usernames. There are no capitals, so `Amara` and
//!   `amara` can never be two different handles.
//! * A handle has at most one owner, and an account owns at most one handle.
//!   The first valid claim wins; nobody can claim a handle that is taken or
//!   reserved.
//! * Only the owner can change where a handle points, release it, or start a
//!   transfer. A transfer also needs the new owner's signature, and points
//!   the handle at the new owner, so the old owner cannot keep receiving
//!   payments meant for it.
//! * A released handle cannot be claimed for 30 days, so a payment sent to a
//!   name someone just gave up does not reach a stranger.
//! * The admin can reserve names nobody has claimed and nothing else: there
//!   is no function that lets it take, move or re-point a handle someone
//!   owns. Upgrades wait 7 days.
//!
//! Known limit: a claim is first come, first served, and a pending claim is
//! public before it lands, so someone could claim the same name first. The
//! registry never moves money, so that costs the name, not funds.

mod storage;
#[cfg(test)]
mod test;

use senda_shared::{PendingUpgrade, UPGRADE_DELAY_SECS};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, Address, BytesN, Env, String, Vec,
};
use storage::*;

pub const MIN_LEN: u32 = 3;
pub const MAX_LEN: u32 = 20;
/// How long a released handle stays unclaimable.
pub const RELEASE_COOLDOWN_SECS: u64 = 30 * 24 * 60 * 60;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidHandle = 1,
    HandleTaken = 2,
    HandleReserved = 3,
    AlreadyHasHandle = 4,
    HandleNotFound = 5,
    SameOwner = 6,
    CoolingDown = 7,
    NoPendingAdmin = 8,
    NoPendingUpgrade = 9,
    UpgradeNotReady = 10,
    Overflow = 11,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HandleRecord {
    /// Who controls the handle.
    pub owner: Address,
    /// The address payments to this handle should go to.
    pub target: Address,
    pub claimed_at: u64,
    pub updated_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
}

#[contract]
pub struct HandleRegistry;

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

/// 3 to 20 characters, each one of `a-z`, `0-9` or `_`.
fn is_valid(handle: &String) -> bool {
    let len = handle.len();
    if !(MIN_LEN..=MAX_LEN).contains(&len) {
        return false;
    }
    let mut buf = [0u8; MAX_LEN as usize];
    let chars = &mut buf[..len as usize];
    handle.copy_into_slice(chars);
    chars.iter().all(|c| matches!(c, b'a'..=b'z' | b'0'..=b'9' | b'_'))
}

fn check_valid(env: &Env, handle: &String) {
    if !is_valid(handle) {
        panic_with_error!(env, Error::InvalidHandle);
    }
}

/// The handle's record, after its owner has signed.
fn owned(env: &Env, handle: &String) -> HandleRecord {
    let rec = get_record(env, handle).unwrap_or_else(|| panic_with_error!(env, Error::HandleNotFound));
    rec.owner.require_auth();
    rec
}

#[contractimpl]
impl HandleRegistry {
    /// `reserved` are names nobody may claim, such as `senda` or `admin`.
    pub fn __constructor(env: Env, admin: Address, reserved: Vec<String>) {
        for h in reserved.iter() {
            check_valid(&env, &h);
            set_reserved(&env, &h, true);
        }
        put_config(&env, &Config { admin });
    }

    // ────────────────────────────── handles ──────────────────────────────

    /// `owner` takes `handle`. It points at the owner until they `update` it.
    pub fn claim(env: Env, owner: Address, handle: String) {
        owner.require_auth();
        get_config(&env);
        check_valid(&env, &handle);
        if is_reserved(&env, &handle) {
            panic_with_error!(&env, Error::HandleReserved);
        }
        if get_record(&env, &handle).is_some() {
            panic_with_error!(&env, Error::HandleTaken);
        }
        if get_handle_of(&env, &owner).is_some() {
            panic_with_error!(&env, Error::AlreadyHasHandle);
        }
        if let Some(free_at) = get_free_at(&env, &handle) {
            if now(&env) < free_at {
                panic_with_error!(&env, Error::CoolingDown);
            }
            remove_free_at(&env, &handle);
        }
        let t = now(&env);
        put_record(&env, &handle, &HandleRecord { owner: owner.clone(), target: owner.clone(), claimed_at: t, updated_at: t });
        put_handle_of(&env, &owner, &handle);
        env.events().publish((symbol_short!("claimed"), owner), handle);
    }

    /// The owner points the handle at a different address. Only the owner can.
    pub fn update(env: Env, handle: String, new_target: Address) {
        let mut rec = owned(&env, &handle);
        get_config(&env);
        rec.target = new_target.clone();
        rec.updated_at = now(&env);
        put_record(&env, &handle, &rec);
        put_handle_of(&env, &rec.owner, &handle);
        env.events().publish((symbol_short!("updated"), rec.owner), (handle, new_target));
    }

    /// The owner hands the handle to `new_owner`, who must sign too and must
    /// not already have one. The handle then points at the new owner.
    pub fn transfer(env: Env, handle: String, new_owner: Address) {
        let mut rec = owned(&env, &handle);
        new_owner.require_auth();
        get_config(&env);
        if new_owner == rec.owner {
            panic_with_error!(&env, Error::SameOwner);
        }
        if get_handle_of(&env, &new_owner).is_some() {
            panic_with_error!(&env, Error::AlreadyHasHandle);
        }
        let old_owner = rec.owner.clone();
        remove_handle_of(&env, &old_owner);
        rec.owner = new_owner.clone();
        rec.target = new_owner.clone();
        rec.updated_at = now(&env);
        put_record(&env, &handle, &rec);
        put_handle_of(&env, &new_owner, &handle);
        env.events().publish((symbol_short!("transfer"), old_owner, new_owner), handle);
    }

    /// The owner gives the handle up. Nobody can claim it for 30 days.
    pub fn release(env: Env, handle: String) {
        let rec = owned(&env, &handle);
        get_config(&env);
        let free_at = now(&env)
            .checked_add(RELEASE_COOLDOWN_SECS)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        remove_record(&env, &handle);
        remove_handle_of(&env, &rec.owner);
        put_free_at(&env, &handle, free_at);
        env.events().publish((symbol_short!("released"), rec.owner), (handle, free_at));
    }

    /// Anyone can keep a handle from running out of storage time. Changes nothing else.
    pub fn keep_alive(env: Env, handle: String) {
        get_config(&env);
        bump_handle(&env, &handle);
    }

    // ─────────────────────────────── views ───────────────────────────────

    /// The address to pay for this handle, or nothing if nobody has it.
    pub fn resolve(env: Env, handle: String) -> Option<Address> {
        get_record(&env, &handle).map(|r| r.target)
    }

    pub fn owner_of(env: Env, handle: String) -> Option<Address> {
        get_record(&env, &handle).map(|r| r.owner)
    }

    /// The handle this account owns, if any.
    pub fn handle_of(env: Env, owner: Address) -> Option<String> {
        get_handle_of(&env, &owner)
    }

    pub fn get(env: Env, handle: String) -> Option<HandleRecord> {
        get_record(&env, &handle)
    }

    /// True if a claim for this handle would be accepted right now from an account with no handle.
    pub fn is_available(env: Env, handle: String) -> bool {
        is_valid(&handle)
            && !is_reserved(&env, &handle)
            && get_record(&env, &handle).is_none()
            && get_free_at(&env, &handle).map_or(true, |t| now(&env) >= t)
    }

    pub fn is_reserved(env: Env, handle: String) -> bool {
        is_reserved(&env, &handle)
    }

    pub fn get_config(env: Env) -> Config {
        get_config(&env)
    }

    pub fn pending_upgrade(env: Env) -> Option<PendingUpgrade> {
        get_pending_upgrade(&env)
    }

    // ──────────────────────────── governance ────────────────────────────
    // None of these can take, move or re-point a handle someone owns.

    /// Reserves or frees a name. A name someone already owns cannot be reserved.
    pub fn set_reserved(env: Env, handle: String, reserved: bool) {
        get_config(&env).admin.require_auth();
        check_valid(&env, &handle);
        if reserved && get_record(&env, &handle).is_some() {
            panic_with_error!(&env, Error::HandleTaken);
        }
        set_reserved(&env, &handle, reserved);
        env.events().publish((symbol_short!("reserved"),), (handle, reserved));
    }

    pub fn propose_admin(env: Env, new_admin: Address) {
        get_config(&env).admin.require_auth();
        set_pending_admin(&env, &new_admin);
    }

    pub fn accept_admin(env: Env) {
        let pending = get_pending_admin(&env).unwrap_or_else(|| panic_with_error!(&env, Error::NoPendingAdmin));
        pending.require_auth();
        let mut cfg = get_config(&env);
        cfg.admin = pending;
        put_config(&env, &cfg);
        clear_pending_admin(&env);
    }

    /// Step 1 of a timelocked upgrade (7 days).
    pub fn propose_upgrade(env: Env, wasm_hash: BytesN<32>) {
        get_config(&env).admin.require_auth();
        let eta = now(&env)
            .checked_add(UPGRADE_DELAY_SECS)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        set_pending_upgrade(&env, &PendingUpgrade { wasm_hash: wasm_hash.clone(), eta });
        env.events().publish((symbol_short!("upg_prop"),), (wasm_hash, eta));
    }

    pub fn cancel_upgrade(env: Env) {
        get_config(&env).admin.require_auth();
        clear_pending_upgrade(&env);
    }

    pub fn execute_upgrade(env: Env) {
        get_config(&env).admin.require_auth();
        let p = get_pending_upgrade(&env).unwrap_or_else(|| panic_with_error!(&env, Error::NoPendingUpgrade));
        if now(&env) < p.eta {
            panic_with_error!(&env, Error::UpgradeNotReady);
        }
        clear_pending_upgrade(&env);
        env.deployer().update_current_contract_wasm(p.wasm_hash.clone());
        env.events().publish((symbol_short!("upgraded"),), p.wasm_hash);
    }
}
