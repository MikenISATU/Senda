#![cfg(test)]
extern crate std;

use super::*;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    vec as svec, Address, BytesN, Env, IntoVal, String,
};

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct Ctx {
    env: Env,
    c: HandleRegistryClient<'static>,
    id: Address,
    admin: Address,
    amara: Address,
    ben: Address,
    chidi: Address,
}

const START: u64 = 1_800_000_000;
const DAY: u64 = 24 * 60 * 60;

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let admin = Address::generate(&env);
    let reserved = svec![&env, String::from_str(&env, "senda"), String::from_str(&env, "admin"), String::from_str(&env, "support")];
    let id = env.register(HandleRegistry, (admin.clone(), reserved));
    let c = HandleRegistryClient::new(&env, &id);
    let c: HandleRegistryClient<'static> = unsafe { core::mem::transmute(c) };
    let amara = Address::generate(&env);
    let ben = Address::generate(&env);
    let chidi = Address::generate(&env);
    Ctx { env, c, id, admin, amara, ben, chidi }
}

fn h(x: &Ctx, s: &str) -> String {
    String::from_str(&x.env, s)
}

/// Makes the next call carry exactly one signature: `who` approving `fn_name(args)`.
fn sign_as<A: IntoVal<Env, soroban_sdk::Vec<soroban_sdk::Val>>>(x: &Ctx, who: &Address, fn_name: &'static str, args: A) {
    x.env.set_auths(&[]);
    x.env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke { contract: &x.id, fn_name, args: args.into_val(&x.env), sub_invokes: &[] },
    }]);
}

// ─────────────────────────────── claim ───────────────────────────────

#[test]
fn claim_then_resolve() {
    let x = setup();
    assert_eq!(x.c.resolve(&h(&x, "amara_ng")), None);
    assert!(x.c.is_available(&h(&x, "amara_ng")));

    x.c.claim(&x.amara, &h(&x, "amara_ng"));

    assert_eq!(x.c.resolve(&h(&x, "amara_ng")), Some(x.amara.clone()));
    assert_eq!(x.c.owner_of(&h(&x, "amara_ng")), Some(x.amara.clone()));
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara_ng")));
    assert!(!x.c.is_available(&h(&x, "amara_ng")));
    let rec = x.c.get(&h(&x, "amara_ng")).unwrap();
    assert_eq!(rec, HandleRecord { owner: x.amara.clone(), claimed_at: START, updated_at: START, renamed_at: None });
    // Other people and other names are untouched.
    assert_eq!(x.c.handle_of(&x.ben), None);
    assert_eq!(x.c.resolve(&h(&x, "amara")), None);
}

#[test]
fn a_taken_handle_cannot_be_claimed_again() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    assert_eq!(x.c.try_claim(&x.ben, &h(&x, "amara")), Err(Ok(ce(Error::HandleTaken))));
    assert_eq!(x.c.resolve(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.handle_of(&x.ben), None);
}

#[test]
fn one_handle_per_account() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "amara2")), Err(Ok(ce(Error::AlreadyHasHandle))));
    assert_eq!(x.c.resolve(&h(&x, "amara2")), None);
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara")));
}

#[test]
fn only_valid_handles_are_accepted() {
    let x = setup();
    // Senda's username rule: 3 to 20 of a-z, 0-9 and underscore.
    for bad in [
        "", "a", "ab", "abcdefghijklmnopqrstu", "Amara", "AMARA", "amara ng", "amara-ng", "amara.ng", "amara@ng", "amara!", " amara", "amara\n",
        "am\u{e1}ra", "\u{430}mara", "amara\u{200b}", "\u{1F600}\u{1F600}",
    ] {
        assert_eq!(x.c.try_claim(&x.amara, &h(&x, bad)), Err(Ok(ce(Error::InvalidHandle))), "{bad:?} should be refused");
        assert!(!x.c.is_available(&h(&x, bad)));
    }
    assert_eq!(x.c.handle_of(&x.amara), None);
    for (i, good) in ["abc", "a_b", "___", "123", "amara_ng_2026", "abcdefghijklmnopqrst"].iter().enumerate() {
        let who = Address::generate(&x.env);
        x.c.claim(&who, &h(&x, good));
        assert_eq!(x.c.resolve(&h(&x, good)), Some(who), "case {i}");
    }
}

#[test]
fn reserved_names_cannot_be_claimed() {
    let x = setup();
    assert!(x.c.is_reserved(&h(&x, "senda")));
    assert!(!x.c.is_available(&h(&x, "senda")));
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "senda")), Err(Ok(ce(Error::HandleReserved))));
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "support")), Err(Ok(ce(Error::HandleReserved))));
    // Not even by the admin.
    assert_eq!(x.c.try_claim(&x.admin, &h(&x, "admin")), Err(Ok(ce(Error::HandleReserved))));
    // The admin can reserve another free name, and free one again.
    x.c.set_reserved(&h(&x, "treasury"), &true);
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "treasury")), Err(Ok(ce(Error::HandleReserved))));
    x.c.set_reserved(&h(&x, "treasury"), &false);
    x.c.claim(&x.amara, &h(&x, "treasury"));
    assert_eq!(x.c.try_set_reserved(&h(&x, "Bad Name"), &true), Err(Ok(ce(Error::InvalidHandle))));
}

// ─────────────────────────────── update ───────────────────────────────

#[test]
fn the_owner_can_rename_their_handle() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara_ng"));
    x.c.claim(&x.ben, &h(&x, "ben_shop"));
    x.env.ledger().set_timestamp(START + 500);

    // A rename follows the rules of a claim.
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "amara_ng")), Err(Ok(ce(Error::SameHandle))));
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "Amara")), Err(Ok(ce(Error::InvalidHandle))));
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "am")), Err(Ok(ce(Error::InvalidHandle))));
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "senda")), Err(Ok(ce(Error::HandleReserved))));
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "ben_shop")), Err(Ok(ce(Error::HandleTaken))));
    assert_eq!(x.c.try_update(&h(&x, "nobody"), &h(&x, "somebody")), Err(Ok(ce(Error::HandleNotFound))));
    // None of the refusals changed anything.
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara_ng")));
    assert_eq!(x.c.get(&h(&x, "amara_ng")).unwrap().renamed_at, None);
    assert_eq!(x.c.handle_of(&x.ben), Some(h(&x, "ben_shop")));

    // The first rename can come straight after the claim.
    x.c.update(&h(&x, "amara_ng"), &h(&x, "amara"));

    // The new name is Amara's and pays Amara.
    assert_eq!(x.c.resolve(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara")));
    assert_eq!(x.c.get(&h(&x, "amara")).unwrap(), HandleRecord { owner: x.amara.clone(), claimed_at: START, updated_at: START + 500, renamed_at: Some(START + 500) });
    // The old name pays nobody and belongs to nobody.
    assert_eq!(x.c.resolve(&h(&x, "amara_ng")), None);
    assert_eq!(x.c.get(&h(&x, "amara_ng")), None);
    assert!(!x.c.is_available(&h(&x, "amara_ng")));
    assert_eq!(x.c.try_update(&h(&x, "amara_ng"), &h(&x, "amara_2")), Err(Ok(ce(Error::HandleNotFound))));
    // Nobody can pick the old name up for 30 days.
    assert_eq!(x.c.try_claim(&x.chidi, &h(&x, "amara_ng")), Err(Ok(ce(Error::CoolingDown))));

    // The next rename has to wait 7 days from the last one.
    assert_eq!(x.c.try_update(&h(&x, "amara"), &h(&x, "amara_2")), Err(Ok(ce(Error::RenameTooSoon))));
    x.env.ledger().set_timestamp(START + 500 + 7 * DAY - 1);
    assert_eq!(x.c.try_update(&h(&x, "amara"), &h(&x, "amara_2")), Err(Ok(ce(Error::RenameTooSoon))));
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara")));
    assert!(x.c.is_available(&h(&x, "amara_2")));
    x.env.ledger().set_timestamp(START + 500 + 7 * DAY);
    // Going back to the first name is still not possible: it is locked for 30 days, for Amara too.
    assert_eq!(x.c.try_update(&h(&x, "amara"), &h(&x, "amara_ng")), Err(Ok(ce(Error::CoolingDown))));
    x.c.update(&h(&x, "amara"), &h(&x, "amara_2"));
    // Still one handle per account: renaming again leaves one name, not two.
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara_2")));
    assert_eq!(x.c.resolve(&h(&x, "amara")), None);
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "amara_3")), Err(Ok(ce(Error::AlreadyHasHandle))));
    assert_eq!(
        x.c.get(&h(&x, "amara_2")).unwrap(),
        HandleRecord { owner: x.amara.clone(), claimed_at: START, updated_at: START + 500 + 7 * DAY, renamed_at: Some(START + 500 + 7 * DAY) }
    );
    // And the wait starts again from this rename.
    assert_eq!(x.c.try_update(&h(&x, "amara_2"), &h(&x, "amara_3")), Err(Ok(ce(Error::RenameTooSoon))));

    // Each old name is free again 30 days after it was left, counted from that rename.
    x.env.ledger().set_timestamp(START + 500 + 30 * DAY - 1);
    assert_eq!(x.c.try_claim(&x.chidi, &h(&x, "amara_ng")), Err(Ok(ce(Error::CoolingDown))));
    x.env.ledger().set_timestamp(START + 500 + 30 * DAY);
    assert!(x.c.is_available(&h(&x, "amara_ng")));
    assert!(!x.c.is_available(&h(&x, "amara")));
    x.c.claim(&x.chidi, &h(&x, "amara_ng"));
    assert_eq!(x.c.resolve(&h(&x, "amara_ng")), Some(x.chidi.clone()));
    // Amara is where she renamed to, untouched by someone else taking her first name.
    assert_eq!(x.c.resolve(&h(&x, "amara_2")), Some(x.amara.clone()));
}

#[test]
fn update_is_owner_only() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    let args = (h(&x, "amara"), h(&x, "ben_now"));

    // Ben signs a call that would rename Amara's handle.
    sign_as(&x, &x.ben, "update", args.clone());
    assert!(x.c.try_update(&h(&x, "amara"), &h(&x, "ben_now")).is_err());
    // The admin cannot either.
    sign_as(&x, &x.admin, "update", args.clone());
    assert!(x.c.try_update(&h(&x, "amara"), &h(&x, "ben_now")).is_err());
    // Nobody signing at all.
    x.env.set_auths(&[]);
    assert!(x.c.try_update(&h(&x, "amara"), &h(&x, "ben_now")).is_err());

    // Amara signing for one new name cannot be replayed for another.
    sign_as(&x, &x.amara, "update", (h(&x, "amara"), h(&x, "amara_a")));
    assert!(x.c.try_update(&h(&x, "amara"), &h(&x, "amara_b")).is_err());
    // Nothing moved, and nothing was locked.
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara")));
    for free in ["ben_now", "amara_a", "amara_b"] {
        assert!(x.c.is_available(&h(&x, free)));
    }

    // Her own signature, for exactly this rename, is the only thing that works.
    sign_as(&x, &x.amara, "update", (h(&x, "amara"), h(&x, "amara_a")));
    x.c.update(&h(&x, "amara"), &h(&x, "amara_a"));
    assert_eq!(x.env.auths()[0].0, x.amara);
    assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "amara_a")));
}

// ────────────────────────────── transfer ──────────────────────────────

#[test]
fn transfer_moves_the_handle_and_who_it_pays() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara_shop"));
    x.c.update(&h(&x, "amara_shop"), &h(&x, "shop"));
    x.env.ledger().set_timestamp(START + 900);

    x.c.transfer(&h(&x, "shop"), &x.ben);

    assert_eq!(x.c.owner_of(&h(&x, "shop")), Some(x.ben.clone()));
    // It now pays Ben, not the old owner.
    assert_eq!(x.c.resolve(&h(&x, "shop")), Some(x.ben.clone()));
    assert_eq!(x.c.handle_of(&x.ben), Some(h(&x, "shop")));
    assert_eq!(x.c.handle_of(&x.amara), None);
    assert_eq!(x.c.get(&h(&x, "shop")).unwrap(), HandleRecord { owner: x.ben.clone(), claimed_at: START, updated_at: START + 900, renamed_at: Some(START) });
    // Amara has no say any more, and is free to claim a new one.
    sign_as(&x, &x.amara, "update", (h(&x, "shop"), h(&x, "my_shop")));
    assert!(x.c.try_update(&h(&x, "shop"), &h(&x, "my_shop")).is_err());
    x.env.mock_all_auths();
    x.c.claim(&x.amara, &h(&x, "amara"));
    assert_eq!(x.c.resolve(&h(&x, "shop")), Some(x.ben.clone()));
    // The wait after Amara's rename moved with the handle, so passing a handle between accounts is not a way around it.
    assert_eq!(x.c.try_update(&h(&x, "shop"), &h(&x, "ben_shop")), Err(Ok(ce(Error::RenameTooSoon))));
    x.env.ledger().set_timestamp(START + 7 * DAY);
    x.c.update(&h(&x, "shop"), &h(&x, "ben_shop"));
    assert_eq!(x.c.handle_of(&x.ben), Some(h(&x, "ben_shop")));
}

#[test]
fn transfer_needs_both_signatures() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    let args = (h(&x, "amara"), x.ben.clone());

    // Ben alone: he cannot take it.
    sign_as(&x, &x.ben, "transfer", args.clone());
    assert!(x.c.try_transfer(&h(&x, "amara"), &x.ben).is_err());
    // Amara alone: she cannot push it onto someone who did not agree.
    sign_as(&x, &x.amara, "transfer", args.clone());
    assert!(x.c.try_transfer(&h(&x, "amara"), &x.ben).is_err());
    // The admin alone: no.
    sign_as(&x, &x.admin, "transfer", args.clone());
    assert!(x.c.try_transfer(&h(&x, "amara"), &x.ben).is_err());
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.handle_of(&x.ben), None);

    // Both sign: it goes through, and those are the only two signatures used.
    x.env.set_auths(&[]);
    x.env.mock_auths(&[
        MockAuth { address: &x.amara, invoke: &MockAuthInvoke { contract: &x.id, fn_name: "transfer", args: args.clone().into_val(&x.env), sub_invokes: &[] } },
        MockAuth { address: &x.ben, invoke: &MockAuthInvoke { contract: &x.id, fn_name: "transfer", args: args.into_val(&x.env), sub_invokes: &[] } },
    ]);
    x.c.transfer(&h(&x, "amara"), &x.ben);
    let signers: std::vec::Vec<Address> = x.env.auths().iter().map(|a| a.0.clone()).collect();
    assert_eq!(signers.len(), 2);
    assert!(signers.contains(&x.amara) && signers.contains(&x.ben));
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.ben.clone()));
}

#[test]
fn transfer_refusals() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    x.c.claim(&x.ben, &h(&x, "ben"));
    // Ben already has a handle.
    assert_eq!(x.c.try_transfer(&h(&x, "amara"), &x.ben), Err(Ok(ce(Error::AlreadyHasHandle))));
    assert_eq!(x.c.try_transfer(&h(&x, "amara"), &x.amara), Err(Ok(ce(Error::SameOwner))));
    assert_eq!(x.c.try_transfer(&h(&x, "nobody"), &x.chidi), Err(Ok(ce(Error::HandleNotFound))));
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.amara.clone()));
    assert_eq!(x.c.owner_of(&h(&x, "ben")), Some(x.ben.clone()));
    assert_eq!(x.c.handle_of(&x.chidi), None);
}

// ─────────────────────────────── release ───────────────────────────────

#[test]
fn a_released_handle_waits_thirty_days() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    x.c.release(&h(&x, "amara"));
    assert_eq!(x.c.resolve(&h(&x, "amara")), None);
    assert_eq!(x.c.handle_of(&x.amara), None);
    assert!(!x.c.is_available(&h(&x, "amara")));
    // Nobody can pick it up straight away, not even the person who released it.
    assert_eq!(x.c.try_claim(&x.ben, &h(&x, "amara")), Err(Ok(ce(Error::CoolingDown))));
    assert_eq!(x.c.try_claim(&x.amara, &h(&x, "amara")), Err(Ok(ce(Error::CoolingDown))));
    // Amara can take a different one in the meantime.
    x.c.claim(&x.amara, &h(&x, "amara_new"));
    x.env.ledger().set_timestamp(START + 30 * DAY - 1);
    assert_eq!(x.c.try_claim(&x.ben, &h(&x, "amara")), Err(Ok(ce(Error::CoolingDown))));
    x.env.ledger().set_timestamp(START + 30 * DAY);
    assert!(x.c.is_available(&h(&x, "amara")));
    x.c.claim(&x.ben, &h(&x, "amara"));
    assert_eq!(x.c.resolve(&h(&x, "amara")), Some(x.ben.clone()));
    assert_eq!(x.c.get(&h(&x, "amara")).unwrap().claimed_at, START + 30 * DAY);
}

#[test]
fn release_is_owner_only() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    sign_as(&x, &x.ben, "release", (h(&x, "amara"),));
    assert!(x.c.try_release(&h(&x, "amara")).is_err());
    sign_as(&x, &x.admin, "release", (h(&x, "amara"),));
    assert!(x.c.try_release(&h(&x, "amara")).is_err());
    assert_eq!(x.c.owner_of(&h(&x, "amara")), Some(x.amara.clone()));
    x.env.mock_all_auths();
    assert_eq!(x.c.try_release(&h(&x, "nobody")), Err(Ok(ce(Error::HandleNotFound))));
}

// ───────────────────────────── authorisation ─────────────────────────────

#[test]
fn nobody_can_claim_for_someone_else() {
    let x = setup();
    // Ben signs a claim that names Amara as the owner.
    sign_as(&x, &x.ben, "claim", (x.amara.clone(), h(&x, "amara")));
    assert!(x.c.try_claim(&x.amara, &h(&x, "amara")).is_err());
    x.env.set_auths(&[]);
    assert!(x.c.try_claim(&x.amara, &h(&x, "amara")).is_err());
    assert_eq!(x.c.resolve(&h(&x, "amara")), None);
    // Amara signing for one name cannot be used for another.
    sign_as(&x, &x.amara, "claim", (x.amara.clone(), h(&x, "amara")));
    assert!(x.c.try_claim(&x.amara, &h(&x, "other")).is_err());
    sign_as(&x, &x.amara, "claim", (x.amara.clone(), h(&x, "amara")));
    x.c.claim(&x.amara, &h(&x, "amara"));
    assert_eq!(x.env.auths()[0].0, x.amara);
    assert_eq!(x.c.resolve(&h(&x, "amara")), Some(x.amara.clone()));
}

#[test]
fn the_admin_cannot_touch_a_handle_someone_owns() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    let before = x.c.get(&h(&x, "amara")).unwrap();
    // Reserving a name that is taken is refused, so it cannot be used to lock an owner out.
    assert_eq!(x.c.try_set_reserved(&h(&x, "amara"), &true), Err(Ok(ce(Error::HandleTaken))));
    assert_eq!(x.c.get(&h(&x, "amara")).unwrap(), before);
    assert!(!x.c.is_reserved(&h(&x, "amara")));
    // Only the admin can reserve.
    sign_as(&x, &x.ben, "set_reserved", (h(&x, "ben_shop"), true));
    assert!(x.c.try_set_reserved(&h(&x, "ben_shop"), &true).is_err());
    assert!(!x.c.is_reserved(&h(&x, "ben_shop")));
    x.env.set_auths(&[]);
    assert!(x.c.try_propose_admin(&x.ben).is_err());
    assert!(x.c.try_propose_upgrade(&BytesN::from_array(&x.env, &[1; 32])).is_err());
}

// ────────────────────────────── governance ──────────────────────────────

#[test]
fn admin_handover_and_timelocked_upgrade() {
    let x = setup();
    assert_eq!(x.c.get_config().admin, x.admin);
    assert_eq!(x.c.try_accept_admin(), Err(Ok(ce(Error::NoPendingAdmin))));
    x.c.propose_admin(&x.ben);
    assert_eq!(x.c.get_config().admin, x.admin);
    x.c.accept_admin();
    assert_eq!(x.c.get_config().admin, x.ben);

    assert_eq!(x.c.try_execute_upgrade(), Err(Ok(ce(Error::NoPendingUpgrade))));
    x.c.propose_upgrade(&BytesN::from_array(&x.env, &[9; 32]));
    assert_eq!(x.c.pending_upgrade().unwrap().eta, START + 7 * DAY);
    x.env.ledger().set_timestamp(START + 7 * DAY - 1);
    assert_eq!(x.c.try_execute_upgrade(), Err(Ok(ce(Error::UpgradeNotReady))));
    x.c.cancel_upgrade();
    assert!(x.c.pending_upgrade().is_none());
}

#[test]
fn keep_alive_changes_nothing() {
    let x = setup();
    x.c.claim(&x.amara, &h(&x, "amara"));
    let before = x.c.get(&h(&x, "amara")).unwrap();
    x.c.keep_alive(&h(&x, "amara"));
    x.c.keep_alive(&h(&x, "senda"));
    x.c.keep_alive(&h(&x, "nobody"));
    assert_eq!(x.c.get(&h(&x, "amara")).unwrap(), before);
    assert_eq!(x.c.resolve(&h(&x, "nobody")), None);
    assert!(x.c.is_reserved(&h(&x, "senda")));
}

// ─────────────────────────────── property ───────────────────────────────

proptest! {
    #![proptest_config(ProptestConfig::with_cases(96))]

    /// The on-chain check agrees with Senda's username rule for any text at all.
    #[test]
    fn prop_validation_matches_the_username_rule(s in "[ -~\u{80}-\u{2ff}]{0,24}") {
        let x = setup();
        let ok = (3..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
        let reserved = ["senda", "admin", "support"].contains(&s.as_str());
        let r = x.c.try_claim(&x.amara, &h(&x, &s));
        if !ok {
            prop_assert_eq!(r, Err(Ok(ce(Error::InvalidHandle))));
        } else if reserved {
            prop_assert_eq!(r, Err(Ok(ce(Error::HandleReserved))));
        } else {
            prop_assert!(r.is_ok());
            prop_assert_eq!(x.c.resolve(&h(&x, &s)), Some(x.amara.clone()));
        }
    }

    /// Any valid handle: first claim wins, and the two lookups always agree.
    #[test]
    fn prop_one_owner_one_handle(a in "[a-z0-9_]{3,20}", b in "[a-z0-9_]{3,20}") {
        prop_assume!(!["senda", "admin", "support"].contains(&a.as_str()));
        prop_assume!(!["senda", "admin", "support"].contains(&b.as_str()));
        let x = setup();
        x.c.claim(&x.amara, &h(&x, &a));
        // A second account going for the same name loses; for a different name it wins.
        let second = x.c.try_claim(&x.ben, &h(&x, &b));
        if a == b {
            prop_assert_eq!(second, Err(Ok(ce(Error::HandleTaken))));
        } else {
            prop_assert!(second.is_ok());
            prop_assert_eq!(x.c.handle_of(&x.ben), Some(h(&x, &b)));
            prop_assert_eq!(x.c.owner_of(&h(&x, &b)), Some(x.ben.clone()));
        }
        prop_assert_eq!(x.c.owner_of(&h(&x, &a)), Some(x.amara.clone()));
        prop_assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, &a)));
        // The first owner cannot collect a second handle.
        prop_assert!(x.c.try_claim(&x.amara, &h(&x, "zz_spare_name_1")).is_err());
        // Renaming to the other name works only when nobody holds it, and never leaves an account with two names or none.
        let renamed = x.c.try_update(&h(&x, &a), &h(&x, &b));
        if a == b {
            prop_assert_eq!(renamed, Err(Ok(ce(Error::SameHandle))));
            prop_assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, &a)));
        } else {
            prop_assert_eq!(renamed, Err(Ok(ce(Error::HandleTaken))));
            prop_assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, &a)));
            prop_assert_eq!(x.c.owner_of(&h(&x, &b)), Some(x.ben.clone()));
            x.c.update(&h(&x, &a), &h(&x, "zz_spare_name_1"));
            prop_assert_eq!(x.c.handle_of(&x.amara), Some(h(&x, "zz_spare_name_1")));
            prop_assert_eq!(x.c.owner_of(&h(&x, "zz_spare_name_1")), Some(x.amara.clone()));
            prop_assert_eq!(x.c.owner_of(&h(&x, &a)), None);
            prop_assert!(!x.c.is_available(&h(&x, &a)));
            // And not again straight away, whatever the names are.
            prop_assert_eq!(x.c.try_update(&h(&x, "zz_spare_name_1"), &h(&x, "zz_spare_name_2")), Err(Ok(ce(Error::RenameTooSoon))));
        }
    }
}
