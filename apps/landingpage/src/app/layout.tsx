import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { WhatsAppFloating } from "@/components/whatsapp-floating";
import { FlashSalePopup } from "@/components/flash-sale-popup";
import { LivePurchaseNotification } from "@/components/live-purchase-notification";
import Script from "next/script";
import { headers } from "next/headers";
import { extractTenantFromHost, fetchServerSettings } from "@/lib/server-api";
import { sanitizeThemeCss } from "@/lib/sanitize";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta-sans",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const headersList = await headers();
  const host = headersList.get("host") || "";
  const tenantId = extractTenantFromHost(host);

  // Default SEO fallback
  let title = "Digital Premium — Premium Streaming Voucher System";
  let description = "Dapatkan akses premium untuk Netflix, Spotify, Disney+, dan layanan streaming lainnya dengan harga terjangkau dan proses instan.";
  let favicon = "/favicon.ico";

  const data = await fetchServerSettings(tenantId, host);
  if (data.SITE_TITLE) title = data.SITE_TITLE;
  if (data.SITE_DESCRIPTION) description = data.SITE_DESCRIPTION;
  if (data.SITE_FAVICON) favicon = data.SITE_FAVICON;

  return {
    title,
    description,
    keywords: ["streaming voucher", "netflix premium", "spotify premium", "digital premium"],
    icons: {
      icon: favicon,
    },
    openGraph: {
      title,
      description,
      type: "website",
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const headersList = await headers();
  const host = headersList.get("host") || "";
  const tenantId = extractTenantFromHost(host);

  // Fetch theme CSS server-side to eliminate Flash of Unstyled Content (FOUC)
  const settingsData = await fetchServerSettings(tenantId, host);
  const serverThemeCss = sanitizeThemeCss(settingsData.LANDING_THEME_CSS);

  return (
    <html lang="id" className={`${plusJakartaSans.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/*
          Blocking script: runs synchronously before first paint.
          Reads localStorage and applies dark/light class to <html> BEFORE
          React or next-themes hydrate — this is the only reliable fix for
          next-themes FOUC in Next.js App Router.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('theme');if(t==='light'){document.documentElement.classList.remove('dark')}else{document.documentElement.classList.add('dark')}}catch(e){}})();`,
          }}
        />
        {/* Inject tenant theme CSS server-side to prevent color-flash */}
        {serverThemeCss && (
          <style id="tenant-theme-css" dangerouslySetInnerHTML={{ __html: serverThemeCss }} />
        )}
      </head>
      <body className="min-h-full flex flex-col font-sans">
        <Providers tenantId={tenantId} hostname={host}>
          {children}
          <WhatsAppFloating />
          <FlashSalePopup />
          <LivePurchaseNotification />
          {/* DOKU Checkout Scripts */}
          {
            // @ts-ignore Next.js Script types are incomplete in this version
            <Script src="https://sandbox.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js" strategy="lazyOnload" />
          }
          {
            // @ts-ignore Next.js Script types are incomplete in this version
            <Script src="https://doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js" strategy="lazyOnload" />
          }
        </Providers>
      </body>
    </html>
  );
}
