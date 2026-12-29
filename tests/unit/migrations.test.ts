import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const A = "00000000-0000-0000-0000-000000000001";
const B = "00000000-0000-0000-0000-000000000002";

async function freshDb() {
  const db = new PGlite({ extensions: { citext, pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create publication supabase_realtime;
    grant usage on schema auth to anon, authenticated; grant execute on function auth.jwt() to anon, authenticated;
    -- Supabase default privileges: new public tables are granted to client roles.
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;`);
  for (const f of readdirSync("supabase/migrations").sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, "utf8"));
  return db;
}

describe("supabase migrations", () => {
  it("apply cleanly and grant a purchase entitlement exactly once", async () => {
    const db = await freshDb();
    await db.exec(`
      insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body, is_premium) values ('00000000-0000-0000-0000-0000000000a1','${A}','teaser',true);
      insert into post_premium_content (post_id, body) values ('00000000-0000-0000-0000-0000000000a1','secret');
      insert into products (id, post_id, seller_id, price, asset) values ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1','${A}',5,'USDC');
      insert into purchases (product_id, buyer_id, seller_id, intent_id, amount, fee, asset) values ('00000000-0000-0000-0000-0000000000b1','${B}','${A}','00000000-0000-0000-0000-0000000000c1',5,0.125,'USDC');`);
    for (let i = 0; i < 3; i++) await db.query(`select confirm_purchase('00000000-0000-0000-0000-0000000000c1','hash')`);
    expect((await db.query<{ n: number }>("select count(*)::int n from entitlements")).rows[0].n).toBe(1);
    expect((await db.query<{ n: number }>("select count(*)::int n from notifications")).rows[0].n).toBe(1);
    await db.exec(`update posts set status = 'removed' where id = '00000000-0000-0000-0000-0000000000a1'`);

    // RLS: a buyer keeps purchased content after creator removal; a stranger
    // cannot read it; nobody reads private identity; no client writes.
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${B}"}', false);`);
    expect((await db.query<{ n: number }>("select count(*)::int n from post_premium_content")).rows[0].n).toBe(1);
    expect((await db.query<{ n: number }>("select count(*)::int n from profile_private")).rows[0].n).toBe(0);
    await db.exec(`select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000009"}', false);`);
    expect((await db.query<{ n: number }>("select count(*)::int n from post_premium_content")).rows[0].n).toBe(0);
    expect((await db.query<{ n: number }>("select count(*)::int n from entitlements")).rows[0].n).toBe(0);
    await expect(db.exec(`insert into likes values ('00000000-0000-0000-0000-0000000000a1','${B}')`)).rejects.toThrow(/permission denied/);
  });

  it("payment requests: request messages allowed, clients cannot read or write requests", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into conversations (id, kind, dm_key) values ('00000000-0000-0000-0000-0000000000e1','dm','k');
      insert into messages (id, conversation_id, sender_id, kind, body) values ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e1','${A}','request','lunch');
      insert into payment_requests (conversation_id, message_id, requester_id, payer_id, asset, amount) values ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2','${A}','${B}','USDC',12.5);`);
    await expect(db.exec(`insert into payment_requests (conversation_id, requester_id, payer_id, asset, amount) values ('00000000-0000-0000-0000-0000000000e1','${A}','${A}','USDC',1)`)).rejects.toThrow();
    await expect(db.exec(`insert into payment_requests (conversation_id, requester_id, payer_id, asset, amount) values ('00000000-0000-0000-0000-0000000000e1','${A}','${B}','USDC',0)`)).rejects.toThrow();
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${B}"}', false);`);
    await expect(db.query("select * from payment_requests")).rejects.toThrow(/permission denied/);
  });

  it("tracks message request payments as their own workflow", async () => {
    const db = await freshDb();
    await db.exec(`insert into workflow_runs (workflow_key, provider, status) values ('REQUEST', 'stellar', 'prepared')`);
    expect((await db.query<{ workflow_key: string }>("select workflow_key from workflow_runs")).rows[0].workflow_key).toBe("REQUEST");
    await expect(db.exec(`insert into workflow_runs (workflow_key, provider) values ('UNKNOWN', 'stellar')`)).rejects.toThrow();
  });

  it("tips confirm once and rate limiter counts per window", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into tips (from_id, to_id, intent_id, amount, fee, asset) values ('${B}','${A}','00000000-0000-0000-0000-0000000000d1',1,0.025,'USDC');`);
    const first = await db.query<{ id: string | null }>(`select confirm_tip('00000000-0000-0000-0000-0000000000d1','h') id`);
    const second = await db.query<{ id: string | null }>(`select confirm_tip('00000000-0000-0000-0000-0000000000d1','h') id`);
    expect(first.rows[0].id).not.toBeNull();
    expect(second.rows[0].id).toBeNull();
    const r = await db.query<{ a: boolean; b: boolean; c: boolean }>("select rate_limit_hit('k',60,2) a, rate_limit_hit('k',60,2) b, rate_limit_hit('k',60,2) c");
    expect(r.rows[0]).toEqual({ a: true, b: true, c: false });
  });
});

describe("milestone jobs", () => {
  it("keeps milestones and their escrow server-only, and allows the new signed step", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice');
      insert into jobs (id, client_id, title, description, budget, asset, deadline, escrow_provider) values ('00000000-0000-0000-0000-0000000000f1','${A}','Logo design','Three logo concepts and a final file',300,'USDC', now() + interval '7 days','trustless_work');
      insert into job_milestones (job_id, idx, description, amount) values ('00000000-0000-0000-0000-0000000000f1',0,'Concepts',100),('00000000-0000-0000-0000-0000000000f1',1,'Final files',200);
      insert into tw_escrows (job_id, client_address, freelancer_address, amount) values ('00000000-0000-0000-0000-0000000000f1','GA','GB',300);
      insert into tx_intents (profile_id, kind, provider, network, source_address, tx_hash, xdr, expires_at) values ('${A}','milestone_escrow','soroban','testnet','G','h9','X', now());`);
    expect((await db.query<{ p: string }>("select escrow_provider p from jobs")).rows[0].p).toBe("trustless_work");
    await expect(db.exec(`update jobs set escrow_provider = 'someone_else'`)).rejects.toThrow();
    await expect(db.exec(`insert into job_milestones (job_id, idx, description, amount) values ('00000000-0000-0000-0000-0000000000f1',2,'Free work',0)`)).rejects.toThrow();
    await expect(db.exec(`update tw_escrows set contract_id = 'not-a-contract'`)).rejects.toThrow();
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${A}"}', false);`);
    await expect(db.query("select * from job_milestones")).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from tw_escrows")).rejects.toThrow(/permission denied/);
  });

  it("can be run twice without errors", async () => {
    const db = await freshDb();
    await db.exec(readFileSync("supabase/migrations/20261205000009_milestone_jobs.sql", "utf8"));
    expect((await db.query<{ p: string }>("select column_default p from information_schema.columns where table_name = 'jobs' and column_name = 'escrow_provider'")).rows[0].p).toContain("senda");
  });
});

describe("reactions", () => {
  const POST = "00000000-0000-0000-0000-0000000000a1";
  const CONV = "00000000-0000-0000-0000-0000000000e1";
  const MSG = "00000000-0000-0000-0000-0000000000e2";
  const C = "00000000-0000-0000-0000-000000000003";

  it("old likes become hearts, a like carries one known reaction, and the count still follows", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body) values ('${POST}','${A}','hello');
      insert into likes (post_id, profile_id) values ('${POST}','${A}');
      insert into likes (post_id, profile_id, reaction) values ('${POST}','${B}','fire');`);
    expect((await db.query<{ reaction: string }>(`select reaction from likes order by reaction`)).rows.map((r) => r.reaction)).toEqual(["fire", "love"]);
    expect((await db.query<{ n: number }>(`select like_count n from posts where id = '${POST}'`)).rows[0].n).toBe(2);
    await db.exec(`update likes set reaction = 'haha' where profile_id = '${B}'`);
    expect((await db.query<{ n: number }>(`select like_count n from posts where id = '${POST}'`)).rows[0].n).toBe(2);
    await expect(db.exec(`update likes set reaction = 'angry' where profile_id = '${B}'`)).rejects.toThrow();
    await expect(db.exec(`insert into likes (post_id, profile_id, reaction) values ('${POST}','${B}','wow')`)).rejects.toThrow(); // one per person per post
  });

  it("chat reactions: one per person per message, read only by people in that chat, never written from the browser", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice'),('${B}','bob'),('${C}','carol');
      insert into conversations (id, kind, dm_key) values ('${CONV}','dm','k');
      insert into conversation_members (conversation_id, profile_id) values ('${CONV}','${A}'),('${CONV}','${B}');
      insert into messages (id, conversation_id, sender_id, body) values ('${MSG}','${CONV}','${A}','hi');
      insert into message_reactions (message_id, profile_id, conversation_id, reaction) values ('${MSG}','${B}','${CONV}','like');`);
    await expect(db.exec(`insert into message_reactions (message_id, profile_id, conversation_id, reaction) values ('${MSG}','${B}','${CONV}','wow')`)).rejects.toThrow();
    await expect(db.exec(`update message_reactions set reaction = 'angry'`)).rejects.toThrow();
    await db.exec(`update message_reactions set reaction = null`); // taking a reaction back keeps the row
    await db.exec(`update message_reactions set reaction = 'fire'`);

    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${A}"}', false);`);
    expect((await db.query<{ reaction: string }>("select reaction from message_reactions")).rows).toEqual([{ reaction: "fire" }]);
    await expect(db.exec(`insert into message_reactions (message_id, profile_id, conversation_id, reaction) values ('${MSG}','${A}','${CONV}','love')`)).rejects.toThrow(/permission denied/);
    await expect(db.exec(`update message_reactions set reaction = 'sad'`)).rejects.toThrow(/permission denied/);
    await expect(db.exec(`delete from message_reactions`)).rejects.toThrow(/permission denied/);
    // Someone who is not in the chat sees nothing.
    await db.exec(`select set_config('request.jwt.claims', '{"sub":"${C}"}', false);`);
    expect((await db.query("select * from message_reactions")).rows).toHaveLength(0);
    await db.exec(`reset role; set role anon;`);
    await expect(db.query("select * from message_reactions")).rejects.toThrow(/permission denied/);
  });

  it("can be run twice without errors and is part of the one-file setup", async () => {
    const db = await freshDb();
    await db.exec(readFileSync("supabase/migrations/20261212000010_reactions.sql", "utf8"));
    const live = await db.query<{ n: number }>("select count(*)::int n from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'message_reactions'");
    expect(live.rows[0].n).toBe(1);
    expect(readFileSync("supabase/RUN_THIS_IN_SUPABASE.sql", "utf8")).toContain(readFileSync("supabase/migrations/20261212000010_reactions.sql", "utf8").trim());
  });
});

describe("review fixes", () => {
  it("hides tx XDR and Privy wallet ids from clients", async () => {
    const db = await freshDb();
    await db.exec(`insert into profiles (id, username) values ('${A}','alice');
      insert into linked_wallets (profile_id, address, network, privy_wallet_id) values ('${A}','GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR','testnet','pw_1');
      insert into tx_intents (profile_id, kind, network, source_address, tx_hash, xdr, expires_at) values ('${A}','payment','testnet','G','h1','SECRETXDR', now());`);
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${A}"}', false);`);
    expect((await db.query<{ status: string }>("select status from tx_intents")).rows[0].status).toBe("prepared");
    await expect(db.query("select xdr from tx_intents")).rejects.toThrow(/permission denied/);
    expect((await db.query<{ address: string }>("select address from linked_wallets")).rows).toHaveLength(1);
    await expect(db.query("select privy_wallet_id from linked_wallets")).rejects.toThrow(/permission denied/);
  });

  it("records a second paid purchase as a duplicate instead of failing forever", async () => {
    const db = await freshDb();
    await db.exec(`
      insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body, is_premium) values ('00000000-0000-0000-0000-0000000000a1','${A}','t',true);
      insert into products (id, post_id, seller_id, price, asset) values ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1','${A}',5,'USDC');
      insert into purchases (product_id, buyer_id, seller_id, intent_id, amount, fee, asset) values
        ('00000000-0000-0000-0000-0000000000b1','${B}','${A}','00000000-0000-0000-0000-0000000000c1',5,0,'USDC'),
        ('00000000-0000-0000-0000-0000000000b1','${B}','${A}','00000000-0000-0000-0000-0000000000c2',5,0,'USDC');`);
    await db.query(`select confirm_purchase('00000000-0000-0000-0000-0000000000c1','h1')`);
    await db.query(`select confirm_purchase('00000000-0000-0000-0000-0000000000c2','h2')`);
    const st = await db.query<{ status: string }>("select status from purchases order by intent_id");
    expect(st.rows.map((r) => r.status)).toEqual(["confirmed", "duplicate"]);
    expect((await db.query<{ n: number }>("select count(*)::int n from entitlements")).rows[0].n).toBe(1);
  });

  it("confirms a purchase that was marked failed during indexer lag", async () => {
    const db = await freshDb();
    await db.exec(`
      insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body, is_premium) values ('00000000-0000-0000-0000-0000000000a1','${A}','t',true);
      insert into products (id, post_id, seller_id, price, asset) values ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1','${A}',5,'USDC');
      insert into purchases (product_id, buyer_id, seller_id, intent_id, amount, fee, asset, status) values
        ('00000000-0000-0000-0000-0000000000b1','${B}','${A}','00000000-0000-0000-0000-0000000000c1',5,0,'USDC','failed');`);
    await db.query(`select confirm_purchase('00000000-0000-0000-0000-0000000000c1','h1')`);
    expect((await db.query<{ n: number }>("select count(*)::int n from entitlements")).rows[0].n).toBe(1);
  });
  it("0013: replies and comment reactions can be run twice, are in the one-file setup, and are read-only from the browser", async () => {
    const db = await freshDb();
    const sql = readFileSync("supabase/migrations/20261227000013_comment_replies_reactions.sql", "utf8");
    await db.exec(sql);
    expect(readFileSync("supabase/RUN_THIS_IN_SUPABASE.sql", "utf8")).toContain(sql.trim());
    const P = "00000000-0000-0000-0000-0000000000a1", C1 = "00000000-0000-0000-0000-0000000000c1", C2 = "00000000-0000-0000-0000-0000000000c2";
    await db.exec(`
      insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body) values ('${P}','${A}','hello');
      insert into comments (id, post_id, author_id, body) values ('${C1}','${P}','${A}','first');
      insert into comments (id, post_id, author_id, body, parent_id) values ('${C2}','${P}','${B}','a reply','${C1}');
      insert into comment_reactions (comment_id, profile_id, post_id, reaction) values ('${C1}','${B}','${P}','haha');`);
    // One reaction per person per comment, and only from the list.
    await expect(db.exec(`insert into comment_reactions (comment_id, profile_id, post_id, reaction) values ('${C1}','${B}','${P}','love')`)).rejects.toThrow(/duplicate key/);
    await expect(db.exec(`insert into comment_reactions (comment_id, profile_id, post_id, reaction) values ('${C2}','${A}','${P}','angry')`)).rejects.toThrow(/check constraint/);
    // The browser can read reactions and cannot write them.
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${B}"}', false);`);
    expect((await db.query<{ n: number }>("select count(*)::int n from comment_reactions")).rows[0].n).toBe(1);
    await expect(db.exec(`insert into comment_reactions (comment_id, profile_id, post_id, reaction) values ('${C2}','${B}','${P}','love')`)).rejects.toThrow(/permission denied/);
    await expect(db.exec(`update comment_reactions set reaction = 'fire'`)).rejects.toThrow(/permission denied/);
    await db.exec(`reset role`);
    // Removing a comment takes its replies and its reactions with it.
    await db.exec(`delete from comments where id = '${C1}'`);
    expect((await db.query<{ n: number }>("select count(*)::int n from comments")).rows[0].n).toBe(0);
    expect((await db.query<{ n: number }>("select count(*)::int n from comment_reactions")).rows[0].n).toBe(0);
  });
  it("0014: the profile banner can be run twice, is in the one-file setup, starts empty, and cannot be written from the browser", async () => {
    const db = await freshDb();
    const sql = readFileSync("supabase/migrations/20261229000014_profile_banner.sql", "utf8");
    await db.exec(sql);
    expect(readFileSync("supabase/RUN_THIS_IN_SUPABASE.sql", "utf8")).toContain(sql.trim());
    await db.exec(`insert into profiles (id, username) values ('${A}','alice'),('${B}','bob')`);
    const banner = async (id: string) => (await db.query<{ banner_url: string | null }>(`select banner_url from profiles where id = '${id}'`)).rows[0].banner_url;
    // People who joined before banners have none; nothing else about them changes.
    expect(await banner(A)).toBeNull();
    await db.exec(`update profiles set banner_url = 'https://files.test/avatars/${A}/b.jpg' where id = '${A}'`);
    // The browser can read a banner and cannot set one, its own included.
    await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"${B}"}', false);`);
    expect(await banner(A)).toBe(`https://files.test/avatars/${A}/b.jpg`);
    await db.exec(`update profiles set banner_url = 'https://evil.test/x.jpg'`).catch(() => undefined);
    await db.exec(`reset role`);
    expect(await banner(A)).toBe(`https://files.test/avatars/${A}/b.jpg`);
    expect(await banner(B)).toBeNull();
  });
  it("counts a share when it is made and takes it off when the share is taken back", async () => {
    const db = await freshDb();
    const P = "00000000-0000-0000-0000-0000000000d1";
    const count = async () => (await db.query<{ n: number }>(`select repost_count n from posts where id = '${P}'`)).rows[0].n;
    await db.exec(`
      insert into profiles (id, username) values ('${A}','alice'),('${B}','bob');
      insert into posts (id, author_id, body) values ('${P}','${A}','hello');
      insert into posts (author_id, body, repost_of) values ('${A}','', '${P}'), ('${B}','', '${P}');`);
    expect(await count()).toBe(2);
    // Exactly what the app runs when alice takes her share back: her own share of that post, nothing else.
    await db.exec(`delete from posts where author_id = '${A}' and repost_of = '${P}'`);
    expect(await count()).toBe(1);
    // The post itself and bob's share are still there.
    expect((await db.query<{ n: number }>(`select count(*)::int n from posts where id = '${P}' or (author_id = '${B}' and repost_of = '${P}')`)).rows[0].n).toBe(2);
    // Taking back a share that is not there changes nothing, and the count never goes below zero.
    await db.exec(`delete from posts where author_id = '${A}' and repost_of = '${P}'`);
    expect(await count()).toBe(1);
  });
});
