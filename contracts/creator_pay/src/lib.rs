#![no_std]
#![allow(deprecated)]
//! # Senda creator pay
//!
//! Paid posts that can have more than one creator. A creator lists a post
//! with a price and says how the money is shared. A buyer pays once and has
//! access from then on.
//!
//! ```text
//! list_post(creator, salt, token, price, splits)      -> post id
//! purchase(buyer, post)
//!     for each co-creator:
//!         fee_splitter.pay(buyer -> co-creator, their share of the price, Purchase)
//!             buyer ──► co-creator      share minus Senda's fee
//!             buyer ──► treasury        fee x treasury share
//!             buyer ──► community       fee x community share
//!     (all in one transaction: everyone is paid or nobody is)
//! has_access(post, user)                              -> true for buyers and creators
//! ```
//!
//! This contract never holds or moves money itself. Every stroop goes from
//! the buyer straight to its destination through the fee splitter, the same
//! contract and the same `pay` that Senda's sends, tips and single-creator
//! post sales already use. So the fee rate, the fee recipients, the allowed
//! currencies and the pause switch are the splitter's, in one place.
//!
//! Invariants (see tests):
//! * A purchase takes exactly `price` from the buyer, and the co-creators and
//!   fee recipients together receive exactly `price`. This contract's balance
//!   and the splitter's balance stay at zero.
//! * Splits total 100%, have 1 to 5 distinct recipients, and are fixed when
//!   the post is listed. The price is fixed too. Nobody can change either.
//! * A post id is sha256(creator || salt), computed here, so nobody can take
//!   an id that another creator would get.
//! * A buyer pays for a post at most once. Creators and co-creators have
//!   access without paying and cannot buy their own post.
//! * Only the buyer can authorise a purchase; only the creator can list a
//!   post or stop its sale. Stopping a sale never removes access already bought.
//! * The admin has no function that touches a post, a price, a split, a
//!   payment or anyone's access. The fee splitter's address is fixed at
//!   deployment. Upgrades wait 7 days.

mod storage;
#[cfg(test)]
mod test;

use senda_shared::{PendingUpgrade, BPS_DENOMINATOR, UPGRADE_DELAY_SECS};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, symbol_short,
    xdr::ToXdr, Address, Bytes, BytesN, Env, Vec,
};
use storage::*;

/// At most this many people share one post's earnings.
pub const MAX_CREATORS: u32 = 5;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidSplits = 1,
    InvalidPrice = 2,
    TokenNotAllowed = 3,
    AlreadyListed = 4,
    PostNotFound = 5,
    NotForSale = 6,
    AlreadyOwned = 7,
    NoPendingAdmin = 8,
    NoPendingUpgrade = 9,
    UpgradeNotReady = 10,
    Overflow = 11,
}

/// One person's part of a post's price.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub to: Address,
    /// Basis points of the price. All splits of a post total 10_000.
    pub bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Post {
    /// Who listed it. Only they can stop or restart the sale.
    pub creator: Address,
    pub token: Address,
    /// What a buyer pays in total, in the token's smallest unit.
    pub price: i128,
    pub splits: Vec<Split>,
    /// False once the creator stops the sale. Buyers keep their access.
    pub active: bool,
    /// How many times it has been bought.
    pub sold: u32,
    pub listed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    /// Senda's fee splitter. Every payment goes through it. Fixed at deployment.
    pub fee_splitter: Address,
}

/// What the payment is for, as the fee splitter defines it (same values).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum PayKind {
    Send = 0,
    Tip = 1,
    Purchase = 2,
}

/// The two fee splitter functions this contract uses.
#[contractclient(name = "SplitterClient")]
pub trait Splitter {
    /// Pays `to` and the fee recipients from `from`. Returns the fee taken.
    fn pay(env: Env, from: Address, to: Address, token: Address, amount: i128, kind: PayKind) -> i128;
    fn is_token_allowed(env: Env, token: Address) -> bool;
}

#[contract]
pub struct CreatorPay;

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn check_splits(env: &Env, splits: &Vec<Split>) {
    if splits.is_empty() || splits.len() > MAX_CREATORS {
        panic_with_error!(env, Error::InvalidSplits);
    }
    let mut total: u32 = 0;
    for (i, s) in splits.iter().enumerate() {
        if s.bps == 0 {
            panic_with_error!(env, Error::InvalidSplits);
        }
        total = total.checked_add(s.bps).unwrap_or_else(|| panic_with_error!(env, Error::InvalidSplits));
        for (j, other) in splits.iter().enumerate() {
            if j > i && other.to == s.to {
                panic_with_error!(env, Error::InvalidSplits);
            }
        }
    }
    if total as i128 != BPS_DENOMINATOR {
        panic_with_error!(env, Error::InvalidSplits);
    }
}

/// Each co-creator's part of `price`, in the order of `splits`. The last one
/// gets whatever is left, so the parts always total `price`.
fn parts_of(env: &Env, price: i128, splits: &Vec<Split>) -> Vec<i128> {
    let mut parts = Vec::new(env);
    let last = splits.len() - 1;
    let mut left = price;
    for (i, s) in splits.iter().enumerate() {
        let part = if i as u32 == last {
            left
        } else {
            price
                .checked_mul(s.bps as i128)
                .and_then(|v| v.checked_div(BPS_DENOMINATOR))
                .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
        };
        left -= part;
        parts.push_back(part);
    }
    parts
}

fn derive_post_id(env: &Env, creator: &Address, salt: &BytesN<32>) -> BytesN<32> {
    let mut b: Bytes = creator.clone().to_xdr(env);
    b.append(&Bytes::from(salt.clone()));
    env.crypto().sha256(&b).to_bytes()
}

/// Creators and co-creators always have access; a buyer has it once they have paid.
fn can_open(env: &Env, id: &BytesN<32>, post: &Post, who: &Address) -> bool {
    if post.creator == *who || post.splits.iter().any(|s| s.to == *who) {
        return true;
    }
    has_bought(env, id, who)
}

#[contractimpl]
impl CreatorPay {
    pub fn __constructor(env: Env, admin: Address, fee_splitter: Address) {
        put_config(&env, &Config { admin, fee_splitter });
    }

    // ─────────────────────────────── posts ───────────────────────────────

    /// Puts a post up for sale and returns its id, sha256(creator || salt).
    /// `splits` says who shares the price and must total 100% (10_000). The
    /// creator is not added automatically: include them to pay them.
    pub fn list_post(env: Env, creator: Address, salt: BytesN<32>, token: Address, price: i128, splits: Vec<Split>) -> BytesN<32> {
        creator.require_auth();
        let cfg = get_config(&env);
        check_splits(&env, &splits);
        if price <= 0 {
            panic_with_error!(&env, Error::InvalidPrice);
        }
        // Every co-creator must be owed at least the smallest unit, or the price is too small for the split.
        if parts_of(&env, price, &splits).iter().any(|p| p <= 0) {
            panic_with_error!(&env, Error::InvalidPrice);
        }
        if !SplitterClient::new(&env, &cfg.fee_splitter).is_token_allowed(&token) {
            panic_with_error!(&env, Error::TokenNotAllowed);
        }
        let id = derive_post_id(&env, &creator, &salt);
        if get_post(&env, &id).is_some() {
            panic_with_error!(&env, Error::AlreadyListed);
        }
        let post = Post { creator: creator.clone(), token: token.clone(), price, splits, active: true, sold: 0, listed_at: now(&env) };
        put_post(&env, &id, &post);
        env.events().publish((symbol_short!("listed"), creator, id.clone()), (token, price));
        id
    }

    /// The creator stops (`false`) or restarts (`true`) the sale. People who
    /// already bought the post keep their access either way.
    pub fn set_active(env: Env, post_id: BytesN<32>, active: bool) {
        let mut post = get_post(&env, &post_id).unwrap_or_else(|| panic_with_error!(&env, Error::PostNotFound));
        post.creator.require_auth();
        get_config(&env); // keeps the contract alive
        post.active = active;
        put_post(&env, &post_id, &post);
        env.events().publish((symbol_short!("active"), post_id), active);
    }

    /// The buyer pays the post's price, shared between the co-creators, with
    /// Senda's fee taken by the fee splitter. Returns the total fee.
    pub fn purchase(env: Env, buyer: Address, post_id: BytesN<32>) -> i128 {
        buyer.require_auth();
        let cfg = get_config(&env);
        let mut post = get_post(&env, &post_id).unwrap_or_else(|| panic_with_error!(&env, Error::PostNotFound));
        if !post.active {
            panic_with_error!(&env, Error::NotForSale);
        }
        if can_open(&env, &post_id, &post, &buyer) {
            panic_with_error!(&env, Error::AlreadyOwned);
        }
        // Record the sale first, then pay. If any payment fails, all of this is undone.
        post.sold = post.sold.checked_add(1).unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        put_post(&env, &post_id, &post);
        set_bought(&env, &post_id, &buyer);

        let splitter = SplitterClient::new(&env, &cfg.fee_splitter);
        let parts = parts_of(&env, post.price, &post.splits);
        let mut fee: i128 = 0;
        for (s, part) in post.splits.iter().zip(parts.iter()) {
            let taken = splitter.pay(&buyer, &s.to, &post.token, &part, &PayKind::Purchase);
            fee = fee.checked_add(taken).unwrap_or_else(|| panic_with_error!(&env, Error::Overflow));
        }
        env.events().publish((symbol_short!("bought"), buyer, post_id), (post.token, post.price, fee));
        fee
    }

    /// Anyone can keep a post, or one person's access to it, from running out
    /// of storage time. Changes nothing else.
    pub fn keep_alive(env: Env, post_id: BytesN<32>, user: Option<Address>) {
        get_config(&env);
        bump_post(&env, &post_id);
        if let Some(u) = user {
            bump_bought(&env, &post_id, &u);
        }
    }

    // ─────────────────────────────── views ───────────────────────────────

    /// True if `user` may open the post: its creator, a co-creator, or someone who bought it.
    pub fn has_access(env: Env, post_id: BytesN<32>, user: Address) -> bool {
        match get_post(&env, &post_id) {
            Some(post) => can_open(&env, &post_id, &post, &user),
            None => false,
        }
    }

    /// The id `list_post` will give this creator and salt.
    pub fn post_id_for(env: Env, creator: Address, salt: BytesN<32>) -> BytesN<32> {
        derive_post_id(&env, &creator, &salt)
    }

    pub fn get_post(env: Env, post_id: BytesN<32>) -> Option<Post> {
        get_post(&env, &post_id)
    }

    /// What each co-creator is paid from one sale before Senda's fee, in the order of the post's splits.
    pub fn shares_of(env: Env, post_id: BytesN<32>) -> Vec<i128> {
        let post = get_post(&env, &post_id).unwrap_or_else(|| panic_with_error!(&env, Error::PostNotFound));
        parts_of(&env, post.price, &post.splits)
    }

    pub fn get_config(env: Env) -> Config {
        get_config(&env)
    }

    pub fn pending_upgrade(env: Env) -> Option<PendingUpgrade> {
        get_pending_upgrade(&env)
    }

    // ──────────────────────────── governance ────────────────────────────
    // None of these can touch a post, a payment or anyone's access.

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
