"use client";

import { currencies, formatFiat, type PricedAsset } from "@/lib/prices";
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

/** Lets a person pick the currency values are shown in, and says where prices come from. */
export function PriceSource({ className = "" }: { className?: string }) {
  const sheet = usePrices();
  const [currency, setCurrency] = useCurrency(sheet);
  if (!sheet || sheet.stale) return null;
  const list = currencies(sheet);
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      <span>Values in</span>
      <select aria-label="Show values in" value={currency} onChange={(e) => setCurrency(e.target.value)} className="tap rounded-full bg-snow/15 px-2.5 py-0.5 font-semibold text-inherit outline-none ring-1 ring-snow/25">
        {list.map((c) => <option key={c} value={c} className="text-ink">{c}</option>)}
      </select>
      <a href="https://reflector.network" target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">Prices by Reflector</a>
    </span>
  );
}
