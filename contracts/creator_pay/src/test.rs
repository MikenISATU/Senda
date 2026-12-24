#![cfg(test)]
extern crate std;

use super::*;
use fee_splitter::{FeeSplitter, FeeSplitterClient, Share};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec as svec, Address, BytesN, Env, IntoVal,
};

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct Ctx {
    env: Env,
    c: CreatorPayClient<'static>,
    id: Address,
    splitter: FeeSplitterClient<'static>,
    splitter_id: Address,
    token: Address,
    other_token: Address,
    admin: Address,
    treasury: Address,
    community: Address,
    /// Lists the post.
    writer: Address,
    photographer: Address,
    editor: Address,
    buyer: Address,
    buyer2: Address,
}

const START: u64 = 1_800_000_000;
const FUNDS: i128 = 1_000_000_000_000;
/// 10 units of a 7-decimal currency.
const PRICE: i128 = 100_000_000;

fn setup_with(platform_bps: u32) -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let community = Address::generate(&env);
    let writer = Address::generate(&env);
    let photographer = Address::generate(&env);
    let editor = Address::generate(&env);
    let buyer = Address::generate(&env);
    let buyer2 = Address::generate(&env);
    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer.clone()).address();
    let other_token = env.register_stellar_asset_contract_v2(issuer).address();
    for who in [&buyer, &buyer2, &writer] {
        StellarAssetClient::new(&env, &token).mint(who, &FUNDS);
        StellarAssetClient::new(&env, &other_token).mint(who, &FUNDS);
    }
    // The real fee splitter, set up as it is on testnet: 0.5% sends, 2.5% tips and sales, 80/20.
    let splitter_id = env.register(
        FeeSplitter,
        (
            admin.clone(),
            50u32,
            platform_bps,
            svec![&env, Share { to: treasury.clone(), bps: 8_000 }, Share { to: community.clone(), bps: 2_000 }],
            svec![&env, token.clone()],
        ),
    );
    let splitter = FeeSplitterClient::new(&env, &splitter_id);
    let splitter: FeeSplitterClient<'static> = unsafe { core::mem::transmute(splitter) };
    let id = env.register(CreatorPay, (admin.clone(), splitter_id.clone()));
    let c = CreatorPayClient::new(&env, &id);
    let c: CreatorPayClient<'static> = unsafe { core::mem::transmute(c) };
    Ctx { env, c, id, splitter, splitter_id, token, other_token, admin, treasury, community, writer, photographer, editor, buyer, buyer2 }
}

fn setup() -> Ctx {
    setup_with(250)
}

fn bal(x: &Ctx, who: &Address) -> i128 {
    TokenClient::new(&x.env, &x.token).balance(who)
}

fn salt(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

/// Writer 50%, photographer 30%, editor 20%.
fn three_way(x: &Ctx) -> Vec<Split> {
    svec![
        &x.env,
        Split { to: x.writer.clone(), bps: 5_000 },
        Split { to: x.photographer.clone(), bps: 3_000 },
        Split { to: x.editor.clone(), bps: 2_000 },
    ]
}

fn list(x: &Ctx, n: u8) -> BytesN<32> {
    x.c.list_post(&x.writer, &salt(&x.env, n), &x.token, &PRICE, &three_way(x))
}

// ─────────────────────────────── purchase ───────────────────────────────

#[test]
fn split_purchase_pays_every_co_creator_and_the_fee_in_one_go() {
    let x = setup();
    let post = list(&x, 1);
    let writer_before = bal(&x, &x.writer);

    let fee = x.c.purchase(&x.buyer, &post);

    // 10.0 at 2.5%: 0.25 fee in total, taken from each share.
    assert_eq!(fee, 2_500_000);
    assert_eq!(bal(&x, &x.buyer), FUNDS - PRICE);
    assert_eq!(bal(&x, &x.writer) - writer_before, 50_000_000 - 1_250_000);
    assert_eq!(bal(&x, &x.photographer), 30_000_000 - 750_000);
    assert_eq!(bal(&x, &x.editor), 20_000_000 - 500_000);
    // The fee is split 80/20 by the fee splitter.
    assert_eq!(bal(&x, &x.treasury), 2_000_000);
    assert_eq!(bal(&x, &x.community), 500_000);
    assert_eq!(x.splitter.total_collected(&x.token), 2_500_000);
    // Neither contract is left holding anything.
    assert_eq!(bal(&x, &x.id), 0);
    assert_eq!(bal(&x, &x.splitter_id), 0);
    assert_eq!(x.c.get_post(&post).unwrap().sold, 1);
}

#[test]
fn access_is_for_buyers_creators_and_co_creators_only() {
    let x = setup();
    let post = list(&x, 1);
    let stranger = Address::generate(&x.env);
    assert!(x.c.has_access(&post, &x.writer));
    assert!(x.c.has_access(&post, &x.photographer));
    assert!(x.c.has_access(&post, &x.editor));
    assert!(!x.c.has_access(&post, &x.buyer));
    assert!(!x.c.has_access(&post, &stranger));

    x.c.purchase(&x.buyer, &post);
    assert!(x.c.has_access(&post, &x.buyer));
    assert!(!x.c.has_access(&post, &x.buyer2));
    assert!(!x.c.has_access(&post, &stranger));
    // Buying one post gives no access to another, and a post that does not exist is open to nobody.
    let second = list(&x, 2);
    assert!(!x.c.has_access(&second, &x.buyer));
    assert!(!x.c.has_access(&salt(&x.env, 99), &x.buyer));
    assert!(!x.c.has_access(&salt(&x.env, 99), &x.writer));
}

#[test]
fn a_post_is_paid_for_once_and_creators_cannot_buy_their_own() {
    let x = setup();
    let post = list(&x, 1);
    x.c.purchase(&x.buyer, &post);
    let after_first = bal(&x, &x.buyer);
    assert_eq!(x.c.try_purchase(&x.buyer, &post), Err(Ok(ce(Error::AlreadyOwned))));
    assert_eq!(bal(&x, &x.buyer), after_first);
    assert_eq!(x.c.try_purchase(&x.writer, &post), Err(Ok(ce(Error::AlreadyOwned))));
    assert_eq!(x.c.try_purchase(&x.editor, &post), Err(Ok(ce(Error::AlreadyOwned))));
    // A second buyer pays the same price.
    x.c.purchase(&x.buyer2, &post);
    assert_eq!(bal(&x, &x.buyer2), FUNDS - PRICE);
    assert_eq!(x.c.get_post(&post).unwrap().sold, 2);
}

#[test]
fn one_creator_keeping_everything_also_works() {
    let x = setup();
    let post = x.c.list_post(&x.photographer, &salt(&x.env, 1), &x.token, &PRICE, &svec![&x.env, Split { to: x.photographer.clone(), bps: 10_000 }]);
    assert_eq!(x.c.purchase(&x.buyer, &post), 2_500_000);
    assert_eq!(bal(&x, &x.photographer), 97_500_000);
}

#[test]
fn the_lister_does_not_have_to_be_paid_but_still_has_access() {
    let x = setup();
    // A manager lists on behalf of two artists and takes nothing.
    let manager = Address::generate(&x.env);
    let post = x.c.list_post(
        &manager,
        &salt(&x.env, 1),
        &x.token,
        &PRICE,
        &svec![&x.env, Split { to: x.photographer.clone(), bps: 6_000 }, Split { to: x.editor.clone(), bps: 4_000 }],
    );
    x.c.purchase(&x.buyer, &post);
    assert_eq!(bal(&x, &manager), 0);
    assert_eq!(bal(&x, &x.photographer) + bal(&x, &x.editor) + bal(&x, &x.treasury) + bal(&x, &x.community), PRICE);
    assert!(x.c.has_access(&post, &manager));
}

#[test]
fn rounding_dust_goes_to_the_last_co_creator_and_nothing_is_lost() {
    let x = setup();
    // 0.0000101 split in thirds does not divide evenly.
    let price = 101;
    let thirds = svec![
        &x.env,
        Split { to: x.writer.clone(), bps: 3_333 },
        Split { to: x.photographer.clone(), bps: 3_333 },
        Split { to: x.editor.clone(), bps: 3_334 },
    ];
    let post = x.c.list_post(&x.writer, &salt(&x.env, 1), &x.token, &price, &thirds);
    assert_eq!(x.c.shares_of(&post), svec![&x.env, 33i128, 33, 35]);
    let writer_before = bal(&x, &x.writer);
    let fee = x.c.purchase(&x.buyer, &post);
    let paid_out = (bal(&x, &x.writer) - writer_before) + bal(&x, &x.photographer) + bal(&x, &x.editor);
    assert_eq!(paid_out + fee, price);
    assert_eq!(bal(&x, &x.treasury) + bal(&x, &x.community), fee);
    assert_eq!(bal(&x, &x.buyer), FUNDS - price);
}

#[test]
fn nothing_is_charged_when_a_purchase_cannot_complete() {
    let x = setup();
    let post = list(&x, 1);
    // A buyer who cannot afford it: no partial payment to the first co-creators.
    let broke = Address::generate(&x.env);
    StellarAssetClient::new(&x.env, &x.token).mint(&broke, &(PRICE - 1));
    let writer_before = bal(&x, &x.writer);
    assert!(x.c.try_purchase(&broke, &post).is_err());
    assert_eq!(bal(&x, &broke), PRICE - 1);
    assert_eq!(bal(&x, &x.writer), writer_before);
    assert_eq!(bal(&x, &x.photographer), 0);
    assert_eq!(bal(&x, &x.treasury), 0);
    assert!(!x.c.has_access(&post, &broke));
    assert_eq!(x.c.get_post(&post).unwrap().sold, 0);
}

#[test]
fn the_fee_splitter_decides_the_fee_and_can_pause_sales() {
    let x = setup();
    let post = list(&x, 1);
    // Pausing the splitter stops purchases; nothing moves and no access is given.
    x.splitter.pause();
    assert!(x.c.try_purchase(&x.buyer, &post).is_err());
    assert_eq!(bal(&x, &x.buyer), FUNDS);
    assert!(!x.c.has_access(&post, &x.buyer));
    x.splitter.unpause();
    // A new fee rate applies to the next sale. The buyer still pays exactly the price.
    x.splitter.set_fees(&50, &500);
    assert_eq!(x.c.purchase(&x.buyer, &post), 5_000_000);
    assert_eq!(bal(&x, &x.buyer), FUNDS - PRICE);
    // With no fee at all, the co-creators share the whole price.
    x.splitter.set_fees(&0, &0);
    let editor_before = bal(&x, &x.editor);
    assert_eq!(x.c.purchase(&x.buyer2, &post), 0);
    assert_eq!(bal(&x, &x.editor) - editor_before, 20_000_000);
}

// ─────────────────────────────── listing ───────────────────────────────

#[test]
fn bad_listings_are_refused() {
    let x = setup();
    let s = |n| salt(&x.env, n);
    let one = |to: &Address, bps| Split { to: to.clone(), bps };
    let list = |splits: &Vec<Split>, price: i128| x.c.try_list_post(&x.writer, &s(1), &x.token, &price, splits);
    let bad = Err(Ok(ce(Error::InvalidSplits)));
    // Splits must total exactly 100%.
    assert_eq!(list(&svec![&x.env, one(&x.writer, 5_000), one(&x.editor, 4_999)], PRICE), bad);
    assert_eq!(list(&svec![&x.env, one(&x.writer, 5_000), one(&x.editor, 5_001)], PRICE), bad);
    assert_eq!(list(&svec![&x.env, one(&x.writer, 10_001)], PRICE), bad);
    assert_eq!(list(&svec![&x.env, one(&x.writer, u32::MAX), one(&x.editor, 10_001)], PRICE), bad);
    // Nobody with a zero share, nobody twice, at least one and at most five people.
    assert_eq!(list(&svec![&x.env, one(&x.writer, 10_000), one(&x.editor, 0)], PRICE), bad);
    assert_eq!(list(&svec![&x.env, one(&x.writer, 5_000), one(&x.writer, 5_000)], PRICE), bad);
    assert_eq!(list(&svec![&x.env], PRICE), bad);
    let mut six = svec![&x.env];
    for _ in 0..5 {
        six.push_back(one(&Address::generate(&x.env), 1_666));
    }
    six.push_back(one(&Address::generate(&x.env), 1_670));
    assert_eq!(list(&six, PRICE), bad);
    // Price must be positive, and big enough that every co-creator is owed something.
    let fine = three_way(&x);
    assert_eq!(list(&fine, 0), Err(Ok(ce(Error::InvalidPrice))));
    assert_eq!(list(&fine, -5), Err(Ok(ce(Error::InvalidPrice))));
    assert_eq!(list(&fine, 3), Err(Ok(ce(Error::InvalidPrice))));
    // Only currencies the fee splitter allows.
    assert_eq!(x.c.try_list_post(&x.writer, &s(1), &x.other_token, &PRICE, &fine), Err(Ok(ce(Error::TokenNotAllowed))));
    // None of the refusals left a post behind.
    assert!(x.c.get_post(&x.c.post_id_for(&x.writer, &s(1))).is_none());
    // Exactly five people is allowed.
    let mut five = svec![&x.env];
    for _ in 0..5 {
        five.push_back(one(&Address::generate(&x.env), 2_000));
    }
    x.c.list_post(&x.writer, &s(2), &x.token, &PRICE, &five);
}

#[test]
fn a_post_id_belongs_to_its_creator() {
    let x = setup();
    let post = list(&x, 7);
    assert_eq!(post, x.c.post_id_for(&x.writer, &salt(&x.env, 7)));
    // The same creator cannot list the same id twice.
    assert_eq!(x.c.try_list_post(&x.writer, &salt(&x.env, 7), &x.token, &(PRICE * 2), &three_way(&x)), Err(Ok(ce(Error::AlreadyListed))));
    // Someone else using the same salt gets a different id, so they cannot take or block the writer's.
    let other = x.c.list_post(&x.editor, &salt(&x.env, 7), &x.token, &PRICE, &svec![&x.env, Split { to: x.editor.clone(), bps: 10_000 }]);
    assert_ne!(other, post);
    // The refused second listing did not change the price.
    assert_eq!(x.c.get_post(&post).unwrap().price, PRICE);
    assert_eq!(x.c.get_post(&post).unwrap().creator, x.writer);
    assert_eq!(x.c.get_post(&post).unwrap().splits, three_way(&x));
    assert_eq!(x.c.get_post(&post).unwrap().listed_at, START);
}

#[test]
fn stopping_a_sale_keeps_access_already_bought() {
    let x = setup();
    let post = list(&x, 1);
    x.c.purchase(&x.buyer, &post);
    x.c.set_active(&post, &false);
    assert_eq!(x.c.try_purchase(&x.buyer2, &post), Err(Ok(ce(Error::NotForSale))));
    assert_eq!(bal(&x, &x.buyer2), FUNDS);
    assert!(x.c.has_access(&post, &x.buyer));
    x.c.set_active(&post, &true);
    x.c.purchase(&x.buyer2, &post);
    assert!(x.c.has_access(&post, &x.buyer2));
    assert_eq!(x.c.try_set_active(&salt(&x.env, 50), &false), Err(Ok(ce(Error::PostNotFound))));
    assert_eq!(x.c.try_purchase(&x.buyer, &salt(&x.env, 50)), Err(Ok(ce(Error::PostNotFound))));
}

// ───────────────────────────── authorisation ─────────────────────────────

#[test]
fn only_the_right_person_can_authorise_each_action() {
    let x = setup();
    let post = list(&x, 1);
    // The record of who signed what.
    x.c.purchase(&x.buyer, &post);
    let auths = x.env.auths();
    assert_eq!(auths.len(), 1, "one signature: the buyer's");
    assert_eq!(auths[0].0, x.buyer);
    x.c.set_active(&post, &false);
    assert_eq!(x.env.auths()[0].0, x.writer);
    x.c.list_post(&x.editor, &salt(&x.env, 2), &x.token, &PRICE, &svec![&x.env, Split { to: x.editor.clone(), bps: 10_000 }]);
    assert_eq!(x.env.auths()[0].0, x.editor);

    // With no signatures at all, nothing that needs one goes through.
    x.c.set_active(&post, &true);
    x.env.set_auths(&[]);
    assert!(x.c.try_purchase(&x.buyer2, &post).is_err());
    assert!(x.c.try_set_active(&post, &false).is_err());
    assert!(x.c.try_list_post(&x.writer, &salt(&x.env, 3), &x.token, &PRICE, &three_way(&x)).is_err());
    assert!(x.c.try_propose_admin(&x.buyer).is_err());
    assert!(x.c.try_propose_upgrade(&salt(&x.env, 4)).is_err());
    assert_eq!(bal(&x, &x.buyer2), FUNDS);
    assert!(x.c.get_post(&post).unwrap().active);
    // Reading needs no signature.
    assert!(x.c.has_access(&post, &x.buyer));
}

#[test]
fn a_co_creator_cannot_stop_the_sale_only_the_lister_can() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let x = setup();
    let post = list(&x, 1);
    // The photographer signs a "stop the sale" call. It is not theirs to stop.
    x.env.set_auths(&[]);
    x.env.mock_auths(&[MockAuth {
        address: &x.photographer,
        invoke: &MockAuthInvoke { contract: &x.id, fn_name: "set_active", args: (post.clone(), false).into_val(&x.env), sub_invokes: &[] },
    }]);
    assert!(x.c.try_set_active(&post, &false).is_err());
    assert!(x.c.get_post(&post).unwrap().active);
    // The lister signing the same call works.
    x.env.mock_auths(&[MockAuth {
        address: &x.writer,
        invoke: &MockAuthInvoke { contract: &x.id, fn_name: "set_active", args: (post.clone(), false).into_val(&x.env), sub_invokes: &[] },
    }]);
    x.c.set_active(&post, &false);
    assert!(!x.c.get_post(&post).unwrap().active);
}

#[test]
fn a_buyer_cannot_be_charged_by_someone_else_signing() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let x = setup();
    let post = list(&x, 1);
    // buyer2 signs a purchase that names buyer as the one who pays.
    x.env.set_auths(&[]);
    x.env.mock_auths(&[MockAuth {
        address: &x.buyer2,
        invoke: &MockAuthInvoke { contract: &x.id, fn_name: "purchase", args: (x.buyer.clone(), post.clone()).into_val(&x.env), sub_invokes: &[] },
    }]);
    assert!(x.c.try_purchase(&x.buyer, &post).is_err());
    assert_eq!(bal(&x, &x.buyer), FUNDS);
    assert!(!x.c.has_access(&post, &x.buyer));
}

// ────────────────────────────── governance ──────────────────────────────

#[test]
fn the_admin_has_only_handover_and_a_timelocked_upgrade() {
    let x = setup();
    let cfg = x.c.get_config();
    assert_eq!(cfg.admin, x.admin);
    assert_eq!(cfg.fee_splitter, x.splitter_id);
    // Handover takes two steps.
    assert_eq!(x.c.try_accept_admin(), Err(Ok(ce(Error::NoPendingAdmin))));
    let next = Address::generate(&x.env);
    x.c.propose_admin(&next);
    assert_eq!(x.c.get_config().admin, x.admin);
    x.c.accept_admin();
    assert_eq!(x.c.get_config().admin, next);
    assert_eq!(x.c.get_config().fee_splitter, x.splitter_id);
    // An upgrade has to wait seven days.
    assert_eq!(x.c.try_execute_upgrade(), Err(Ok(ce(Error::NoPendingUpgrade))));
    let hash = salt(&x.env, 9);
    x.c.propose_upgrade(&hash);
    assert_eq!(x.c.pending_upgrade().unwrap().eta, START + 7 * 24 * 60 * 60);
    assert_eq!(x.c.try_execute_upgrade(), Err(Ok(ce(Error::UpgradeNotReady))));
    x.env.ledger().set_timestamp(START + 7 * 24 * 60 * 60 - 1);
    assert_eq!(x.c.try_execute_upgrade(), Err(Ok(ce(Error::UpgradeNotReady))));
    x.c.cancel_upgrade();
    assert!(x.c.pending_upgrade().is_none());
}

#[test]
fn keep_alive_changes_nothing() {
    let x = setup();
    let post = list(&x, 1);
    x.c.purchase(&x.buyer, &post);
    let before = x.c.get_post(&post).unwrap();
    x.c.keep_alive(&post, &Some(x.buyer.clone()));
    x.c.keep_alive(&post, &Some(x.buyer2.clone()));
    x.c.keep_alive(&post, &None);
    x.c.keep_alive(&salt(&x.env, 77), &None);
    assert_eq!(x.c.get_post(&post).unwrap(), before);
    assert!(x.c.has_access(&post, &x.buyer));
    assert!(!x.c.has_access(&post, &x.buyer2), "keeping alive never grants access");
    assert!(x.c.get_post(&salt(&x.env, 77)).is_none());
}

// ─────────────────────────────── property ───────────────────────────────

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// Whatever the price, the fee rate and the way it is shared: the buyer
    /// loses exactly the price, the co-creators and fee recipients gain
    /// exactly that in total, each co-creator gets their share minus the fee
    /// on it, and neither contract keeps anything.
    #[test]
    fn prop_purchase_conserves_value(
        price in 10_000i128..=500_000_000_000,
        platform_bps in 0u32..=1_000,
        cuts in proptest::collection::vec(1u32..=10_000, 1..=5),
    ) {
        let x = setup_with(platform_bps);
        // Turn the random weights into shares that total exactly 100%.
        let weight: u32 = cuts.iter().sum();
        let mut bps: std::vec::Vec<u32> = cuts.iter().map(|c| (c * 10_000 / weight).max(1)).collect();
        let total: u32 = bps.iter().sum();
        let last = bps.len() - 1;
        prop_assume!(total - bps[last] < 10_000);
        bps[last] = 10_000 - (total - bps[last]);
        let people: std::vec::Vec<Address> = bps.iter().map(|_| Address::generate(&x.env)).collect();
        let mut splits = svec![&x.env];
        for (p, b) in people.iter().zip(bps.iter()) {
            splits.push_back(Split { to: p.clone(), bps: *b });
        }
        let post = x.c.list_post(&x.writer, &salt(&x.env, 1), &x.token, &price, &splits);
        let parts = x.c.shares_of(&post);
        prop_assert_eq!(parts.iter().sum::<i128>(), price);

        let fee = x.c.purchase(&x.buyer, &post);

        prop_assert_eq!(bal(&x, &x.buyer), FUNDS - price);
        let mut paid = 0i128;
        let mut expected_fee = 0i128;
        for (i, p) in people.iter().enumerate() {
            let part = parts.get(i as u32).unwrap();
            let part_fee = part * platform_bps as i128 / 10_000;
            prop_assert_eq!(bal(&x, p), part - part_fee);
            paid += bal(&x, p);
            expected_fee += part_fee;
        }
        prop_assert_eq!(fee, expected_fee);
        prop_assert!(fee <= price * platform_bps as i128 / 10_000);
        prop_assert_eq!(bal(&x, &x.treasury) + bal(&x, &x.community), fee);
        prop_assert_eq!(paid + fee, price);
        prop_assert_eq!(bal(&x, &x.id), 0);
        prop_assert_eq!(bal(&x, &x.splitter_id), 0);
        prop_assert!(x.c.has_access(&post, &x.buyer));
    }
}
