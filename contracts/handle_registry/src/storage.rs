use crate::{Config, HandleRecord};
use senda_shared::{PendingUpgrade, DAY_IN_LEDGERS, INSTANCE_BUMP, INSTANCE_THRESHOLD};
use soroban_sdk::{contracttype, Address, Env, String};

/// Handles are meant to last, so they are kept alive in long steps: topped up
/// to 90 days whenever one is used with less than 60 left. Anyone can top one
/// up with `keep_alive`. If one ever does run out it is archived, not
/// deleted, and can be restored.
pub const RECORD_BUMP: u32 = 90 * DAY_IN_LEDGERS;
pub const RECORD_THRESHOLD: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Config,
    PendingAdmin,
    PendingUpgrade,
    /// handle -> who owns it and where it points.
    Handle(String),
    /// owner -> their handle. One handle per owner.
    HandleOf(Address),
    /// handle -> true while nobody may claim it.
    Reserved(String),
    /// handle -> the time from which a released handle can be claimed again.
    FreeAt(String),
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

fn keep(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(key, RECORD_THRESHOLD, RECORD_BUMP);
}

pub fn get_config(env: &Env) -> Config {
    bump_instance(env);
    env.storage().instance().get(&DataKey::Config).expect("not initialized")
}

pub fn put_config(env: &Env, cfg: &Config) {
    env.storage().instance().set(&DataKey::Config, cfg);
    bump_instance(env);
}

pub fn get_record(env: &Env, handle: &String) -> Option<HandleRecord> {
    env.storage().persistent().get(&DataKey::Handle(handle.clone()))
}

pub fn put_record(env: &Env, handle: &String, rec: &HandleRecord) {
    let key = DataKey::Handle(handle.clone());
    env.storage().persistent().set(&key, rec);
    keep(env, &key);
}

pub fn remove_record(env: &Env, handle: &String) {
    env.storage().persistent().remove(&DataKey::Handle(handle.clone()));
}

pub fn get_handle_of(env: &Env, owner: &Address) -> Option<String> {
    env.storage().persistent().get(&DataKey::HandleOf(owner.clone()))
}

pub fn put_handle_of(env: &Env, owner: &Address, handle: &String) {
    let key = DataKey::HandleOf(owner.clone());
    env.storage().persistent().set(&key, handle);
    keep(env, &key);
}

pub fn remove_handle_of(env: &Env, owner: &Address) {
    env.storage().persistent().remove(&DataKey::HandleOf(owner.clone()));
}

pub fn is_reserved(env: &Env, handle: &String) -> bool {
    env.storage().persistent().get(&DataKey::Reserved(handle.clone())).unwrap_or(false)
}

pub fn set_reserved(env: &Env, handle: &String, reserved: bool) {
    let key = DataKey::Reserved(handle.clone());
    if reserved {
        env.storage().persistent().set(&key, &true);
        keep(env, &key);
    } else {
        env.storage().persistent().remove(&key);
    }
}

pub fn get_free_at(env: &Env, handle: &String) -> Option<u64> {
    env.storage().persistent().get(&DataKey::FreeAt(handle.clone()))
}

pub fn put_free_at(env: &Env, handle: &String, at: u64) {
    let key = DataKey::FreeAt(handle.clone());
    env.storage().persistent().set(&key, &at);
    keep(env, &key);
}

pub fn remove_free_at(env: &Env, handle: &String) {
    env.storage().persistent().remove(&DataKey::FreeAt(handle.clone()));
}

/// Tops up everything stored for a handle and its owner.
pub fn bump_handle(env: &Env, handle: &String) {
    for key in [DataKey::Handle(handle.clone()), DataKey::Reserved(handle.clone()), DataKey::FreeAt(handle.clone())] {
        if env.storage().persistent().has(&key) {
            keep(env, &key);
        }
    }
    if let Some(rec) = get_record(env, handle) {
        let key = DataKey::HandleOf(rec.owner);
        if env.storage().persistent().has(&key) {
            keep(env, &key);
        }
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
