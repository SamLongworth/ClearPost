import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { connection } from "next/server";
import { appEnv } from "@/lib/env/appEnv";
import { PRODUCT_NAME } from "@/lib/config";
import { ICONS } from "@/lib/marketing/metadata";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap" });
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: `%s | ${PRODUCT_NAME}` },
  description: "Accounts payable automation for Xero.",
  robots: { index: false, follow: false },
  // The Clearpost icon in the browser tab on every page (the marketing pages set the same).
  icons: ICONS,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every page is rendered per request, so Next.js can put the request's Content Security Policy nonce on its
  // scripts (proxy.ts). A page built ahead of time would have no nonce, and its scripts would be blocked.
  await connection();
  const staging = appEnv() === "staging";
  return (
    <html lang="en-GB" className={`${inter.variable} ${jetbrains.variable}`}>
      <body>
        {staging && (
          <div role="note" aria-label="Environment" className="bg-[#7a4b00] px-4 py-1 print:hidden text-center text-[12px] font-medium text-white">
            Staging: fake data only. Never upload a real invoice or connect a real Xero organisation here.
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
