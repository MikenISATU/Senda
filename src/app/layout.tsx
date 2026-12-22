import type { Metadata, Viewport } from "next";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/manrope";
import "./globals.css";
import { RouteProgress } from "@/components/ui/RouteProgress";
import { THEME_INIT_SCRIPT } from "@/lib/client/theme";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL, X_HANDLE } from "@/lib/site";
import { ConsentAnalytics } from "@/components/ConsentAnalytics";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: "%s | Senda" },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: ["Senda", "Senda Stellar", "social wallet", "Stellar wallet", "send money by username", "tip creators", "paid posts", "freelance payments", "USDC", "XLM"],
  openGraph: { type: "website", siteName: SITE_NAME, locale: "en_US", url: "/", title: SITE_TITLE, description: SITE_DESCRIPTION },
  twitter: { card: "summary_large_image", site: X_HANDLE, creator: X_HANDLE, title: SITE_TITLE, description: SITE_DESCRIPTION },
};

export const viewport: Viewport = { themeColor: "#101B2D", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <RouteProgress />
        {children}
        <ConsentAnalytics />
      </body>
    </html>
  );
}
