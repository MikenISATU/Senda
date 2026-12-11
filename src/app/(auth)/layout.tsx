import type { Metadata } from "next";
import { Providers } from "@/components/Providers";

// Sign-in and setup pages add nothing to search results.
export const metadata: Metadata = { robots: { index: false, follow: true } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <Providers>{children}</Providers>;
}
