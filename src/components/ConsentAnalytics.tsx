"use client";

import { Analytics } from "@vercel/analytics/next";
import { filterVisit } from "@/lib/client/consent";

/** Anonymous visit counts. Each one is checked against the visitor's cookie choice before it is sent. */
export function ConsentAnalytics() {
  return <Analytics beforeSend={(event) => filterVisit(event)} />;
}
