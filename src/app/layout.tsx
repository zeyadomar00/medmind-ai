import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic, Inter } from "next/font/google";
import Script from "next/script";
import { Providers } from "@/components/layout/providers";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const plexArabic = IBM_Plex_Sans_Arabic({ subsets: ["arabic"], weight: ["400", "500", "600", "700"], variable: "--font-plex-arabic", display: "swap" });

export const metadata: Metadata = {
  title: { default: "MedMind AI — Clinic CRM", template: "%s · MedMind AI" },
  description: "AI-powered CRM for medical clinics: leads, conversations, bookings and patient relationships.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f8f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0f11" },
  ],
};

/** Apply persisted language/direction before first paint */
const bootScript = `try{var s=JSON.parse(localStorage.getItem('medmind.ui')||'{}');var l=(s.state&&s.state.locale)||'en';document.documentElement.lang=l;document.documentElement.dir=l==='ar'?'rtl':'ltr';}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning className={`${inter.variable} ${plexArabic.variable}`}>
      <head>
        <Script id="medmind-boot" strategy="beforeInteractive">{bootScript}</Script>
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
