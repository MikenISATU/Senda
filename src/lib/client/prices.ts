"use client";

import { useCallback, useEffect, useState } from "react";
import useSWR from "swr";
import { currencies, valueIn, type PricedAsset, type PriceSheet } from "@/lib/prices";
import { useSession } from "./session";

const KEY = "senda.currency";
const EVENT = "senda:currency";

/** Live market prices, refreshed every 30 seconds while the app is open. Undefined while loading or when prices are off. */
export function usePrices() {
  const { api, config } = useSession();
  const { data } = useSWR(config?.prices ? "/api/prices" : null, (u: string) => api<PriceSheet>(u), { refreshInterval: 30_000, shouldRetryOnError: false, revalidateOnFocus: true, dedupingInterval: 10_000 });
  return data;
}

/** The currency the person likes to see values in. Remembered on this device. */
export function useCurrency(sheet: PriceSheet | undefined): [string, (c: string) => void] {
  const [c, setC] = useState("USD");
  useEffect(() => {
    const read = () => { try { setC(localStorage.getItem(KEY) || "USD"); } catch { /* private mode: keep USD */ } };
    read();
    window.addEventListener(EVENT, read);
    return () => window.removeEventListener(EVENT, read);
  }, []);
  const set = useCallback((next: string) => {
    try { localStorage.setItem(KEY, next); } catch { /* still applies for this visit */ }
    setC(next);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  // Fall back to dollars if the oracle stops listing the chosen currency.
  return [sheet && !currencies(sheet).includes(c) ? "USD" : c, set];
}

export function useValue(asset: PricedAsset, amount: string | number | null | undefined) {
  const sheet = usePrices();
  const [currency] = useCurrency(sheet);
  if (amount === null || amount === undefined || amount === "") return { value: null, currency };
  return { value: valueIn(sheet, asset, amount, currency), currency };
}
