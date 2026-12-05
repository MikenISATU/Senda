"use client";

import { ArrowDownLeft, ArrowUpRight, Check, Copy, DollarSign, Droplets, ExternalLink, Eye, EyeOff, Repeat, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { PriceSource } from "@/components/app/FiatValue";
import { shortAddr, timeAgo } from "@/components/ui/bits";
import { Skeleton } from "@/components/ui/Loading";
import { useCurrency, usePrices } from "@/lib/client/prices";
import { formatFiat, valueIn } from "@/lib/prices";

export type WalletData = { address: string; balances: { exists: boolean; xlm: string; usdc: string | null; xlmAvailable: string }; network: string; explorer: string };
export type WalletAction = "send" | "receive" | "swap" | "faucet";

const HIDE_KEY = "senda.hideBalances";
const money = (v: string | number) => Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The balance card at the top of the Wallet page.
 *
 * One number first (everything you hold, at the market price), then what you
 * can do, then what it is made of. Amounts can be hidden with one tap for when
 * someone is looking over your shoulder; the choice is remembered on this device.
 */
export function WalletCard({ data, showFaucet, onAction }: { data: WalletData | undefined; showFaucet: boolean; onAction: (a: WalletAction) => void }) {
  const sheet = usePrices();
  const [currency] = useCurrency(sheet);
  const [hidden, setHidden] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { try { setHidden(localStorage.getItem(HIDE_KEY) === "1"); } catch { /* private mode: balances stay visible */ } }, []);
  const toggle = () => setHidden((h) => { try { localStorage.setItem(HIDE_KEY, h ? "0" : "1"); } catch { /* applies for this visit */ } return !h; });

  const b = data?.balances;
  const usdcValue = b ? valueIn(sheet, "USDC", b.usdc ?? "0", currency) : null;
  const xlmValue = b ? valueIn(sheet, "XLM", b.xlm, currency) : null;
  const total = usdcValue !== null && xlmValue !== null ? usdcValue + xlmValue : null;
  const totalText = total !== null ? formatFiat(total, currency) : "";
  // Long totals (some currencies run to millions) step down in size on phones so the number never breaks across lines.
  const totalSize = totalText.length <= 10 ? "text-4xl" : totalText.length <= 14 ? "text-3xl" : "text-2xl";
  const mask = (text: string) => (hidden ? <><span aria-hidden>••••</span><span className="sr-only">Hidden</span></> : text);

  const actions: { id: WalletAction; label: string; icon: React.ReactNode }[] = [
    { id: "send", label: "Send", icon: <ArrowUpRight size={20} aria-hidden /> },
    { id: "receive", label: "Receive", icon: <ArrowDownLeft size={20} aria-hidden /> },
    { id: "swap", label: "Swap", icon: <Repeat size={19} aria-hidden /> },
    ...(showFaucet ? [{ id: "faucet" as const, label: "Test money", icon: <Droplets size={19} aria-hidden /> }] : []),
  ];

  return (
    <section aria-label="Balances" className="hero-card relative overflow-hidden rounded-[1.75rem] p-5 sm:p-6 md:p-8">
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-snow/10 blur-3xl" />
      <div className="relative">
        {!b ? (
          <div role="status" className="space-y-5">
            <span className="sr-only">Loading your balance</span>
            <div className="space-y-2"><Skeleton className="h-4 w-28 opacity-40" /><Skeleton className="h-12 w-56 opacity-40" /></div>
            <div className="grid gap-3 sm:grid-cols-2"><Skeleton className="h-20 opacity-30" /><Skeleton className="h-20 opacity-30" /></div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-x-2">
              <div className="flex min-w-0 items-center">
                <p className="whitespace-nowrap text-sm font-semibold text-snow/75">{total !== null ? "Total balance" : "Your balances"}</p>
                <button type="button" onClick={toggle} aria-pressed={hidden} aria-label={hidden ? "Show balances" : "Hide balances"} className="tap grid size-11 place-items-center rounded-full text-snow/75 hover:bg-snow/10 hover:text-snow">
                  {hidden ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                </button>
              </div>
              <PriceSource />
            </div>

            {total !== null && (
              <>
                <p className={`tabular mt-1 break-words font-display font-semibold leading-tight sm:text-5xl ${hidden ? "text-4xl" : totalSize}`}>{mask(totalText)}</p>
                <p className="mt-1 text-sm text-snow/70">At the market price{sheet?.updatedAt ? `, updated ${timeAgo(sheet.updatedAt)} ago` : ""}</p>
              </>
            )}

            <div className={`mt-5 grid gap-2 ${actions.length === 4 ? "grid-cols-4" : "grid-cols-3"} sm:flex sm:flex-wrap`}>
              {actions.map((a) => (
                <button key={a.id} type="button" onClick={() => onAction(a.id)} className="tap flex flex-col items-center gap-1.5 rounded-2xl bg-snow/10 px-2 py-3 text-xs font-semibold ring-1 ring-snow/15 transition-colors hover:bg-snow/20 sm:flex-row sm:gap-2 sm:rounded-full sm:px-5 sm:py-2.5 sm:text-sm">
                  {a.icon}{a.label}
                </button>
              ))}
            </div>

            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-snow/10 p-4 ring-1 ring-snow/15">
                <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-snow/20"><DollarSign size={20} /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">Dollars</p>
                  <p className="truncate text-sm text-snow/70">{b.usdc === null ? "Not turned on" : "USDC"}</p>
                </div>
                <p className="tabular shrink-0 font-display text-xl font-semibold sm:text-2xl">{mask(money(b.usdc ?? "0"))}</p>
                {usdcValue !== null && currency !== "USD" && b.usdc !== null && <p className="tabular basis-full break-words text-right text-sm text-snow/70">{mask(`about ${formatFiat(usdcValue, currency)}`)}</p>}
              </li>
              <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-snow/10 p-4 ring-1 ring-snow/15">
                <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-snow/20"><Star size={19} /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">XLM</p>
                  <p className="truncate text-sm text-snow/70 max-[359px]:hidden">Stellar</p>
                </div>
                <p className="tabular shrink-0 font-display text-xl font-semibold sm:text-2xl">{mask(money(b.xlm))}</p>
                {!hidden && (
                  <p className="tabular flex basis-full flex-wrap justify-between gap-x-3 text-sm text-snow/70">
                    <span>{money(b.xlmAvailable)} free to use</span>
                    {xlmValue !== null && <span>about {formatFiat(xlmValue, currency)}</span>}
                  </p>
                )}
              </li>
            </ul>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-snow/80">
              <button type="button" onClick={() => { navigator.clipboard?.writeText(data.address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => null); }} className="tap -ml-2 inline-flex items-center gap-2 rounded-full px-2 hover:bg-snow/10 hover:text-snow" aria-label="Copy your wallet address">
                <span className="tabular">{shortAddr(data.address)}</span>
                {copied ? <><Check size={15} aria-hidden /> Copied</> : <Copy size={15} aria-hidden />}
              </button>
              <a href={data.explorer} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-snow hover:underline">See the public record <ExternalLink size={13} aria-hidden /></a>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
