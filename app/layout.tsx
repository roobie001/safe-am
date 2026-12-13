import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { BRAND_NAME } from "@/lib/constants";
import { getAppBaseUrl } from "@/lib/app-url";

const plusJakartaSans = Plus_Jakarta_Sans({
  weight: ["500", "600", "700", "800"],
  subsets: ["latin"],
  variable: "--font-sans",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

const title = `${BRAND_NAME} — AI-Powered Escrow for Peer-to-Peer & Social Commerce`;
const description =
  `Turn any chat, DM, or voice note into a protected Paystack escrow in seconds. ${BRAND_NAME} locks buyer funds safely until delivery or milestone completion.`;

export const metadata: Metadata = {
  metadataBase: new URL(getAppBaseUrl()),
  title: {
    template: `%s | ${BRAND_NAME}`,
    default: title,
  },
  description,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title,
    description,
    url: "/",
    siteName: BRAND_NAME,
    type: "website",
    locale: "en_NG",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#FAFAFA] text-zinc-950 antialiased selection:bg-emerald-500/15 selection:text-emerald-900">
        {children}
      </body>
    </html>
  );
}
