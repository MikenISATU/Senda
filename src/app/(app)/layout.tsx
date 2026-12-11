import { AppShell } from "@/components/app/AppShell";
import type { Metadata } from "next";
import { Providers } from "@/components/Providers";

// Signed-in pages are private, so search engines are asked not to list them.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="senda-app">
      <Providers>
        <AppShell>{children}</AppShell>
      </Providers>
    </div>
  );
}
