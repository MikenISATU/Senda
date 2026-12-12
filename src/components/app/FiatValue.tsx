"use client";

import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { timeAgo } from "@/components/ui/bits";
import { Modal } from "@/components/ui/Modal";
import { currencies, formatFiat, PRICE_SOURCE_URL, valueIn, type PricedAsset, type PriceSheet } from "@/lib/prices";
import { useCurrency, usePrices, useValue } from "@/lib/client/prices";

/** "about $12.34" next to an amount. Renders nothing when there is no price to show. */
export function FiatValue({ asset, amount, className = "", hideUsdForUsdc = false }: { asset: PricedAsset | string; amount: string | number | null | undefined; className?: string; hideUsdForUsdc?: boolean }) {
  const known = asset === "XLM" || asset === "USDC";
  const { value, currency } = useValue(known ? (asset as PricedAsset) : "XLM", known ? amount : null);
  if (value === null || !(Number(amount) > 0)) return null;
  // "2.00 USDC, about $2.00" says the same thing twice.
  if (hideUsdForUsdc && asset === "USDC" && currency === "USD") return null;
  return <span className={`tabular ${className}`}>about {formatFiat(value, currency)}</span>;
}

const symbolOf = (code: string) => {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")?.value ?? code; } catch { return code; }
};
const nameOf = (code: string) => {
  try { return new Intl.DisplayNames(undefined, { type: "currency" }).of(code) ?? code; } catch { return code; }
};

/** The button on the wallet card that shows the chosen currency and opens the list. */
export function PriceSource({ className = "" }: { className?: string }) {
  const sheet = usePrices();
  const [currency, setCurrency] = useCurrency(sheet);
  const [open, setOpen] = useState(false);
  if (!sheet || sheet.stale) return null;
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={`Values shown in ${nameOf(currency)}. Change currency`} onClick={() => setOpen(true)} className={`tap inline-flex items-center gap-2 rounded-full bg-snow/10 py-1.5 pl-1.5 pr-3 text-sm ring-1 ring-snow/25 transition-colors hover:bg-snow/20 ${className}`}>
        <span aria-hidden className="grid h-7 min-w-7 place-items-center rounded-full bg-snow/20 px-1.5 text-xs font-bold text-snow">{symbolOf(currency)}</span>
        <span className="hidden text-snow/75 sm:inline">Values in</span>
        <span className="font-semibold text-snow">{currency}</span>
        <ChevronDown size={16} aria-hidden className="text-snow/75" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Show values in">
        <CurrencyChoices sheet={sheet} currency={currency} onPick={(c) => { setCurrency(c); setOpen(false); }} />
      </Modal>
    </>
  );
}

/** The list inside the pop-up: every currency the oracle offers, with today's rate. */
export function CurrencyChoices({ sheet, currency, onPick }: { sheet: PriceSheet; currency: string; onPick: (code: string) => void }) {
  const list = currencies(sheet);
  return (
    <div>
      <p className="text-sm text-slate">Choose the currency your balances and amounts are shown in. This only changes what you see. Your money stays in USDC and XLM.</p>
      <ul role="radiogroup" aria-label="Currency" className="mt-4 space-y-1.5">
        {list.map((c) => {
          const on = c === currency;
          const one = valueIn(sheet, "USDC", 1, c);
          return (
            <li key={c}>
              <button type="button" role="radio" aria-checked={on} onClick={() => onPick(c)} className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 transition-colors ${on ? "bg-cobalt-soft ring-cobalt" : "ring-line hover:bg-cloud"}`}>
                <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold ${on ? "grad" : "bg-cloud text-ink ring-1 ring-line"}`}>{symbolOf(c)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{nameOf(c)}</span>
                  <span className="tabular block text-sm text-slate">{c}{one !== null ? `, 1 USDC is ${formatFiat(one, c)}` : ""}</span>
                </span>
                {on && <Check size={20} aria-hidden className="shrink-0 text-cobalt-deep" />}
              </button>
            </li>
          );
        })}
        {!list.includes("PHP") && (
          <li aria-disabled className="flex items-center gap-3 rounded-2xl border border-dashed border-line px-3 py-2.5 opacity-70">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-cloud text-sm font-bold text-slate ring-1 ring-line">{symbolOf("PHP")}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{nameOf("PHP")}</span>
              <span className="block text-sm text-slate">PHP, not on Reflector's test network yet</span>
            </span>
          </li>
        )}
      </ul>
      <p className="mt-4 text-sm text-slate">
        Live prices by <a className="link" href={PRICE_SOURCE_URL[sheet.source]} target="_blank" rel="noreferrer">{sheet.source}</a>{sheet.updatedAt ? `, updated ${timeAgo(sheet.updatedAt)} ago` : ""}. New currencies show up here as soon as Reflector lists them.
      </p>
    </div>
  );
}
