use crate::{Config, Post};
use senda_shared::{PendingUpgrade, DAY_IN_LEDGERS, INSTANCE_BUMP, INSTANCE_THRESHOLD};
use soroban_sdk::{contracttype, Address, BytesN, Env};

/// Posts and access records are meant to last, so they are kept alive in long
/// steps: topped up to 90 days whenever one is used with less than 60 left.
/// Anyone can top one up with `keep_alive`. If one ever does run out it is
/// archived, not deleted, and can be restored.
pub const RECORD_BUMP: u32 = 90 * DAY_IN_LEDGERS;
pub const RECORD_THRESHOLD: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    PendingAdmin,
    PendingUpgrade,
    Post(BytesN<32>),
    /// (post, buyer) -> true once the buyer has paid.
    Access(BytesN<32>, Address),
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

pub fn get_config(env: &Env) -> Config {
    bump_instance(env);
    env.storage().instance().get(&DataKey::Config).expect("not initialized")
}

pub fn put_config(env: &Env, cfg: &Config) {
    env.storage().instance().set(&DataKey::Config, cfg);
    bump_instance(env);
}

pub fn get_post(env: &Env, id: &BytesN<32>) -> Option<Post> {
    env.storage().persistent().get(&DataKey::Post(id.clone()))
}

pub fn put_post(env: &Env, id: &BytesN<32>, post: &Post) {
    let key = DataKey::Post(id.clone());
    env.storage().persistent().set(&key, post);
    env.storage().persistent().extend_ttl(&key, RECORD_THRESHOLD, RECORD_BUMP);
}

pub fn bump_post(env: &Env, id: &BytesN<32>) {
    let key = DataKey::Post(id.clone());
    if env.storage().persistent().has(&key) {
        env.storage().persistent().extend_ttl(&key, RECORD_THRESHOLD, RECORD_BUMP);
    }
}

pub fn has_bought(env: &Env, id: &BytesN<32>, who: &Address) -> bool {
    env.storage().persistent().get(&DataKey::Access(id.clone(), who.clone())).unwrap_or(false)
}

pub fn set_bought(env: &Env, id: &BytesN<32>, who: &Address) {
    let key = DataKey::Access(id.clone(), who.clone());
    env.storage().persistent().set(&key, &true);
    env.storage().persistent().extend_ttl(&key, RECORD_THRESHOLD, RECORD_BUMP);
}

pub fn bump_bought(env: &Env, id: &BytesN<32>, who: &Address) {
    let key = DataKey::Access(id.clone(), who.clone());
    if env.storage().persistent().has(&key) {
        env.storage().persistent().extend_ttl(&key, RECORD_THRESHOLD, RECORD_BUMP);
    }
}

pub fn get_pending_admin(env: &Env) -> Option<Address> {
    env.storage().instance().get(&DataKey::PendingAdmin)
}
pub fn set_pending_admin(env: &Env, a: &Address) {
    env.storage().instance().set(&DataKey::PendingAdmin, a);
}
pub fn clear_pending_admin(env: &Env) {
    env.storage().instance().remove(&DataKey::PendingAdmin);
}

pub fn get_pending_upgrade(env: &Env) -> Option<PendingUpgrade> {
    env.storage().instance().get(&DataKey::PendingUpgrade)
}
pub fn set_pending_upgrade(env: &Env, p: &PendingUpgrade) {
    env.storage().instance().set(&DataKey::PendingUpgrade, p);
}
pub fn clear_pending_upgrade(env: &Env) {
    env.storage().instance().remove(&DataKey::PendingUpgrade);
}
