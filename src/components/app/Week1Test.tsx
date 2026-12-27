"use client";

import { Check, Copy, ExternalLink, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { PageHeader } from "@/components/app/AppShell";
import { Amount, Notice, shortAddr } from "@/components/ui/bits";
import { PageSkeleton } from "@/components/ui/Loading";
import { HandleTools, TakeHandle } from "@/components/app/Week1HandleTools";
import { useSession } from "@/lib/client/session";
import type { IntentStatus, PreparedIntent } from "@/lib/client/types";
import { useTx } from "@/lib/client/useTx";
import { handleProblem, MAX_CREATORS, sharesProblem, tidyHandle, type ShareInput, type Week1Handle, type Week1Post, type Week1State, type Week1Version, WEEK1_TABS } from "@/lib/week1";

const isPostId = (s: string) => /^[0-9a-f]{64}$/.test(s);
type Done = { what: string; url: string | null };

/** Waits a moment after typing stops, so the network is asked once and not on every key. */
function useSettled(value: string, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/**
 * The Week 1 test page. Not part of the product: a plain screen for trying the two Week 1
 * contracts on the test network with real Senda accounts.
 *   1. handle_registry: claim a handle and read it back, then use `update`, hand it to someone or give it up
 *   2. creator_pay: list a post whose price is shared between people
 *   3. creator_pay: buy it from another account and see who was paid and who has access
 * Every step is signed by the person's own wallet, through the same review screen as a payment.
 *
 * A switch at the top picks the handle registry the page calls:
 *   version 2, the registry in use: `update` renames a handle (the page opens on this one)
 *   version 1, the first registry: `update` points a handle at another wallet (forwarding)
 * A handle claimed on one registry does not exist on the other. creator_pay is the same for both.
 */
export function Week1Test({ version, onVersion }: { version: Week1Version; onVersion?: (v: Week1Version) => void }) {
  const { api, profile } = useSession();
  const API = `/api/week1?v=${version}`;
  const title = "Week 1 test";
  /** The switch between the two handle registries. Shown in every state, so a registry that is not set up can be left again. */
  const tabs = onVersion && (
    <div role="group" aria-label="Handle registry to test" className="mx-4 mb-4 grid grid-cols-2 gap-1 rounded-full bg-white p-1 ring-1 ring-line md:mx-6" data-week1-switch>
      {WEEK1_TABS.map((t) => (
        <button key={t.version} type="button" aria-pressed={version === t.version} onClick={() => onVersion(t.version)}
          className={`min-h-12 rounded-full px-3 py-1 text-sm font-semibold leading-tight transition-colors ${version === t.version ? "grad text-night" : "text-slate hover:text-ink"}`}>
          <span className="block">{t.name}</span>
          <span className="block text-xs font-normal">{t.does}</span>
        </button>
      ))}
    </div>
  );
  const { run } = useTx();
  const state = useSWR(API, (u: string) => api<Week1State>(u));
  const [done, setDone] = useState<Done[]>([]);
  const record = (what: string) => (s: IntentStatus) => setDone((d) => [{ what, url: s.explorerUrl }, ...d]);

  // ── 1. handle ──
  const [handle, setHandle] = useState("");
  useEffect(() => { if (profile?.username) setHandle((h) => h || profile.username || ""); }, [profile?.username]);
  const typedHandle = tidyHandle(handle);
  const handleBad = handle.trim() ? handleProblem(handle) : null;
  const settledHandle = useSettled(typedHandle);
  const lookup = useSWR(state.data?.enabled && settledHandle && !handleProblem(settledHandle) ? `${API}&handle=${encodeURIComponent(settledHandle)}` : null, (u: string) => api<Week1Handle>(u));
  const found = lookup.data?.handle === typedHandle ? lookup.data : undefined;
  const mine = state.data?.me?.handle ?? null;

  // ── 2. list ──
  const [asset, setAsset] = useState<"XLM" | "USDC">("XLM");
  const [price, setPrice] = useState("10");
  const [shares, setShares] = useState<ShareInput[]>([{ username: "", percent: "60" }, { username: "", percent: "40" }]);
  useEffect(() => { if (profile?.username) setShares((s) => (s[0].username ? s : [{ ...s[0], username: profile.username || "" }, ...s.slice(1)])); }, [profile?.username]);
  const sharesBad = sharesProblem(shares);
  const pending = useRef<string | null>(null);
  const [listed, setListed] = useState<string | null>(null);

  // ── 3. buy ──
  const [buyId, setBuyId] = useState("");
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("post")?.toLowerCase() ?? ""; if (isPostId(q)) setBuyId(q); }, []);
  const typedId = buyId.trim().toLowerCase();
  const post = useSWR(state.data?.enabled && isPostId(typedId) ? `${API}&post=${typedId}` : null, (u: string) => api<Week1Post>(u), { shouldRetryOnError: false });
  const [copied, setCopied] = useState(false);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the ID stays on screen to copy by hand */ } };

  if (!state.data) return <PageSkeleton label="Loading the Week 1 test page" />;
  if (!state.data.enabled) {
    return (
      <div className="mx-auto w-full max-w-[760px]">
        <PageHeader title={title} />
        {tabs}
        <div className="px-4 md:px-6"><Notice tone="info">{state.data.reason ?? "This page is switched off."}</Notice></div>
      </div>
    );
  }
  const { contracts, explorer, me } = state.data;
  const contractLink = (id: string, name: string) => (
    <a href={`${explorer}/contract/${id}`} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">{name} <ExternalLink size={14} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a>
  );
  const claimBlock = mine ? `Your wallet already holds @${mine}. One wallet holds one handle.` : handleBad ?? (found && !found.available ? (found.reserved ? "That handle is reserved." : found.owner ? "That handle is taken." : "That handle was given up recently and is not free yet.") : null);
  const handleChanged = () => { state.mutate(); lookup.mutate(); };

  return (
    <div className="mx-auto w-full max-w-[760px] pb-10" data-week1>
      <PageHeader title={title} />
      {tabs}
      <div className="space-y-4 px-4 md:px-6">
        <Notice tone="info">
          Test network only, with free test money. This page calls the two Week 1 contracts directly: {contracts && contractLink(contracts.handleRegistry, "handle_registry")} and {contracts && contractLink(contracts.creatorPay, "creator_pay")}. The rest of Senda does not use them yet.
        </Notice>
        <Notice tone="info">
          {version === 1
            ? <>You are on the <b>first handle registry</b>, where <span className="tabular">update</span> points a handle at another wallet (forwarding). </>
            : <>You are on the <b>handle registry in use</b>, where <span className="tabular">update</span> renames a handle. </>}
          Use the switch above for the other one. A handle claimed on one registry does not exist on the other.
        </Notice>
        <p className="text-sm text-slate">Signed in as <b className="text-ink">@{me?.username}</b>{me?.wallet ? <>, wallet <span className="tabular">{shortAddr(me.wallet)}</span></> : ", with no wallet yet"}.</p>

        {/* ───────── 1 ───────── */}
        <section className="sheet space-y-4 p-5" aria-labelledby="w1-handle">
          <div>
            <h2 id="w1-handle" className="text-xl font-semibold">1. Claim a handle</h2>
            <p className="mt-1 text-sm text-slate">Your username, held by your wallet on the handle registry. One wallet holds one handle. Once you hold one you can {version === 1 ? "point it at another wallet" : "rename it"}, hand it to someone or give it up.</p>
          </div>
          {mine && <Notice tone="success">Your wallet holds <b>@{mine}</b> on the registry.</Notice>}
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (claimBlock || !typedHandle) return; run(() => api<PreparedIntent>("/api/week1", { body: { v: version, action: "claim", handle: typedHandle } }), { onConfirmed: (s) => { record(`Claimed @${typedHandle}`)(s); state.mutate(); lookup.mutate(); } }); }}>
            <label className="label" htmlFor="w1-h">Handle</label>
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-0 flex-1 basis-56">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate">@</span>
                <input id="w1-h" className="field" style={{ paddingLeft: "2rem" }} value={handle} onChange={(e) => setHandle(e.target.value)} maxLength={21} autoCapitalize="none" autoComplete="off" spellCheck={false} aria-invalid={!!handleBad} aria-describedby="w1-h-help" />
              </div>
              <button className="btn-primary" disabled={!!claimBlock || !typedHandle || !found}>Claim handle</button>
            </div>
            <p id="w1-h-help" className={`hint ${handleBad ? "text-danger" : ""}`} role="status">
              {handleBad ?? (!typedHandle ? "3 to 20 letters, numbers or underscores." : !found ? "Checking the registry..." : found.available ? <>@{found.handle} is free.</> : found.reserved ? <>@{found.handle} is reserved and cannot be claimed.</> : !found.owner ? <>@{found.handle} was given up recently and is not free yet.</> : <>@{found.handle} is held by {found.ownerUsername ? <b className="text-ink">@{found.ownerUsername}</b> : "wallet"} <span className="tabular">{shortAddr(found.owner)}</span>{version === 1 && found.target && found.target !== found.owner ? <> and points to <span className="tabular">{shortAddr(found.target)}</span></> : null}.</>)}
            </p>
          </form>
          {/* A wallet without a handle can accept one from someone. */}
          {!mine && <TakeHandle version={version} record={record} onChanged={handleChanged} />}
          {/* Update, transfer and release are always shown, switched off until this wallet holds a handle on this registry. */}
          {me?.wallet && <HandleTools version={version} handle={mine ?? null} wallet={me.wallet} renameAt={me.renameAt ?? null} pointsTo={me.pointsTo ?? null} pointsToUsername={me.pointsToUsername ?? null} record={record} onChanged={handleChanged} />}
        </section>

        {/* ───────── 2 ───────── */}
        <section className="sheet space-y-4 p-5" aria-labelledby="w1-list">
          <div>
            <h2 id="w1-list" className="text-xl font-semibold">2. List a post that pays several people</h2>
            <p className="mt-1 text-sm text-slate">Set a price and say who shares it. When someone buys, each person is paid their share in the same transaction.</p>
          </div>
          <form className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            if (sharesBad || !price.trim()) return;
            run(async () => { const r = await api<PreparedIntent & { postId: string }>("/api/week1", { body: { v: version, action: "list", asset, price: price.trim(), shares } }); pending.current = r.postId; return r; },
              { onConfirmed: (s) => { record("Listed a post")(s); setListed(pending.current); if (pending.current) setBuyId(pending.current); } });
          }}>
            <div className="flex flex-wrap items-end gap-4">
              <div className="w-40"><label className="label" htmlFor="w1-p">Price</label><input id="w1-p" className="field tabular" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} required /></div>
              <fieldset>
                <legend className="label">Paid in</legend>
                <div className="inline-grid grid-cols-2 gap-1 rounded-full bg-cloud p-1">
                  {(["XLM", "USDC"] as const).map((code) => (
                    <label key={code} className={`min-h-10 cursor-pointer rounded-full px-5 text-center text-sm font-semibold leading-10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt ${asset === code ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate hover:text-ink"}`}>
                      <input type="radio" name="w1-asset" value={code} checked={asset === code} onChange={() => setAsset(code)} className="sr-only" />{code}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            {asset === "USDC" && <p className="hint">Everyone paid must already hold USDC in their wallet. XLM needs no setup.</p>}
            <fieldset className="space-y-2">
              <legend className="label">Who shares the price</legend>
              {shares.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-0 flex-1 basis-44">
                    <label className="sr-only" htmlFor={`w1-u${i}`}>Username of person {i + 1}</label>
                    <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate">@</span>
                    <input id={`w1-u${i}`} className="field" style={{ paddingLeft: "2rem" }} placeholder="username" value={s.username} autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={(e) => setShares(shares.map((x, j) => (j === i ? { ...x, username: e.target.value } : x)))} />
                  </div>
                  <div className="relative w-28">
                    <label className="sr-only" htmlFor={`w1-s${i}`}>Share of person {i + 1}, in percent</label>
                    <input id={`w1-s${i}`} className="field tabular" style={{ paddingRight: "2rem" }} inputMode="decimal" value={s.percent} onChange={(e) => setShares(shares.map((x, j) => (j === i ? { ...x, percent: e.target.value.replace(/[^0-9.]/g, "") } : x)))} />
                    <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-slate">%</span>
                  </div>
                  <button type="button" className="icon-btn" disabled={shares.length <= 1} onClick={() => setShares(shares.filter((_, j) => j !== i))} aria-label={`Remove person ${i + 1}`}><X size={18} aria-hidden /></button>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" className="btn-outline" disabled={shares.length >= MAX_CREATORS} onClick={() => setShares([...shares, { username: "", percent: "" }])}><Plus size={16} aria-hidden /> Add a person</button>
                <p className={`text-sm ${sharesBad ? "text-danger" : "text-mint-deep"}`} role="status">{sharesBad ?? "The shares add up to 100%."}</p>
              </div>
            </fieldset>
            <button className="btn-primary" disabled={!!sharesBad || !price.trim()}>List the post</button>
          </form>
          {listed && (
            <Notice tone="success">
              <b>Listed.</b> Post ID:
              <span className="tabular mt-1 block break-all text-sm" data-post-id>{listed}</span>
              <button type="button" className="btn-outline mt-2" onClick={() => copy(listed)}>{copied ? <><Check size={16} aria-hidden /> Copied</> : <><Copy size={16} aria-hidden /> Copy the ID</>}</button>
              <span className="mt-2 block text-sm">To buy it, sign in as a person who is not in the list above and paste this ID in step 3.</span>
            </Notice>
          )}
        </section>

        {/* ───────── 3 ───────── */}
        <section className="sheet space-y-4 p-5" aria-labelledby="w1-buy">
          <div>
            <h2 id="w1-buy" className="text-xl font-semibold">3. Buy the post from another account</h2>
            <p className="mt-1 text-sm text-slate">The buyer pays once. The contract shares the price and gives the buyer access.</p>
          </div>
          <div><label className="label" htmlFor="w1-id">Post ID</label><input id="w1-id" className="field tabular" value={buyId} onChange={(e) => setBuyId(e.target.value)} placeholder="Paste the 64-character ID from step 2" autoCapitalize="none" autoComplete="off" spellCheck={false} /></div>
          {typedId && !isPostId(typedId) && <p className="hint text-danger">A post ID is 64 characters, using 0 to 9 and a to f.</p>}
          {isPostId(typedId) && post.error && <Notice tone="warn">{(post.error as Error).message || "That post could not be read."}</Notice>}
          {isPostId(typedId) && !post.data && !post.error && <p className="hint" role="status">Reading the post from the contract...</p>}
          {post.data && (
            <div className="space-y-3 rounded-2xl border border-line p-4" data-post>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                <div><dt className="text-slate">Price</dt><dd className="font-semibold"><Amount value={post.data.price} asset={post.data.asset} /></dd></div>
                <div><dt className="text-slate">Listed by</dt><dd className="font-semibold">{post.data.creatorUsername ? `@${post.data.creatorUsername}` : shortAddr(post.data.creator)}</dd></div>
                <div><dt className="text-slate">Times bought</dt><dd className="font-semibold" data-sold>{post.data.sold}</dd></div>
                <div><dt className="text-slate">You have access</dt><dd className={`font-semibold ${post.data.access ? "text-mint-deep" : ""}`} data-access>{post.data.access ? "Yes" : "No"}</dd></div>
              </dl>
              <table className="w-full text-sm">
                <caption className="sr-only">Who is paid when this post is bought</caption>
                <thead><tr className="text-left text-slate"><th scope="col" className="py-1 font-normal">Paid to</th><th scope="col" className="py-1 text-right font-normal">Share</th><th scope="col" className="py-1 text-right font-normal">Amount</th></tr></thead>
                <tbody>
                  {post.data.shares.map((s) => (
                    <tr key={s.address} className="border-t border-line">
                      <td className="py-2 font-semibold">{s.username ? `@${s.username}` : <span className="tabular">{shortAddr(s.address)}</span>}</td>
                      <td className="tabular py-2 text-right">{s.percent}%</td>
                      <td className="tabular py-2 text-right"><Amount value={s.amount} asset={post.data!.asset} decimals={7} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="hint">Amounts are before Senda&apos;s fee, which the fee contract takes from each share.</p>
              {post.data.mine ? <Notice tone="info">You are one of the people this post pays, so you already have access. Sign in as someone else to buy it.</Notice>
                : post.data.access ? <Notice tone="success">You bought this post. Your access is recorded on the contract.</Notice>
                : !post.data.active ? <Notice tone="warn">This post is not for sale.</Notice>
                : <button type="button" className="btn-primary" onClick={() => run(() => api<PreparedIntent>("/api/week1", { body: { v: version, action: "buy", postId: typedId } }), { onConfirmed: (s) => { record("Bought the post")(s); post.mutate(); } })}>Buy for <Amount value={post.data.price} asset={post.data.asset} /></button>}
            </div>
          )}
        </section>

        {done.length > 0 && (
          <section className="sheet space-y-2 p-5" aria-labelledby="w1-done">
            <h2 id="w1-done" className="text-xl font-semibold">Confirmed on Stellar</h2>
            <ul className="space-y-1.5">
              {done.map((d, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-2 font-semibold"><Check size={16} className="text-mint-deep" aria-hidden />{d.what}</span>
                  {d.url && <a href={d.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">See the transaction <ExternalLink size={14} aria-hidden /><span className="sr-only">(opens in a new tab)</span></a>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
