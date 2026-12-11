"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  MessageSquare,
  Mic,
  ShieldCheck,
  Sparkles,
  Landmark,
  AlertTriangle,
} from "lucide-react";
import { BRAND_NAME } from "@/lib/constants";
import { SafeamLogo } from "@/components/SafeamLogo";

type PreviewScenarioKey = "dm" | "voice" | "service";

interface PreviewScenario {
  label: string;
  sourceTag: string;
  inputText: string;
  item: string;
  amount: string;
  buyer: string;
  timeline: string;
  riskLabel: string;
  isWarning?: boolean;
  milestone: string;
}

const PREVIEW_SCENARIOS: Record<PreviewScenarioKey, PreviewScenario> = {
  dm: {
    label: "Paste Chat / DM",
    sourceTag: "Pasted Chat / DM (WhatsApp, IG, Jiji, X)",
    inputText:
      "Send 2 Nike Dunks size 43 to Lekki, ₦85,000 total, delivery Friday",
    item: "2x Nike Dunks (Size 43)",
    amount: "₦85,000.00",
    buyer: "Tunde A. • Lekki Phase 1",
    timeline: "Delivery Friday",
    riskLabel: "AI Risk Check: Low Risk",
    milestone: "Locked Until Delivery",
  },
  voice: {
    label: "Voice Note",
    sourceTag: "Voice Note (English or Pidgin)",
    inputText:
      "“Abeg send that iPhone 13 128GB UK used for 450k give Chinedu, 08031234567, Ikeja tomorrow.”",
    item: "iPhone 13 128GB (UK Used)",
    amount: "₦450,000.00",
    buyer: "Chinedu • 08031234567",
    timeline: "Tomorrow • Ikeja",
    riskLabel: "Add 24hr inspection clause",
    isWarning: true,
    milestone: "Locked Until Inspection",
  },
  service: {
    label: "Freelance / Deal",
    sourceTag: "Typed Agreement / Service Deal",
    inputText:
      "Landing page redesign for Tobi (08098765432), ₦150,000 total, 5-day delivery with Figma handoff.",
    item: "Landing Page Redesign (Figma Handoff)",
    amount: "₦150,000.00",
    buyer: "Tobi • 08098765432",
    timeline: "5-Day Delivery",
    riskLabel: "AI Risk Check: Low Risk",
    milestone: "Locked Until Handoff",
  },
};

export default function LandingPage() {
  const [activePreview, setActivePreview] =
    useState<PreviewScenarioKey>("dm");
  const scenario = PREVIEW_SCENARIOS[activePreview];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-zinc-950">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <SafeamLogo variant="fintech" className="h-9 w-9" />
            <div className="flex items-center gap-2">
              <span className="text-lg font-extrabold tracking-tight text-zinc-950">
                {BRAND_NAME}
              </span>
              <span
                className="inline-flex h-2 w-2 rounded-full bg-emerald-600"
                title="Paystack Escrow Active"
              />
            </div>
          </Link>

          <nav className="flex items-center gap-3 sm:gap-5">
            <Link
              href="/dashboard"
              className="text-sm font-semibold text-zinc-600 hover:text-zinc-950 transition"
            >
              Dashboard
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition active:scale-[0.98]"
            >
              <span>Create Order</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {/* Hero Section */}
        <section className="mx-auto max-w-6xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-24 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-12">
            {/* Left Column */}
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-700">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600" />
                </span>
                <span>AI-Powered Escrow for P2P &amp; Social Commerce</span>
              </div>

              <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight text-zinc-950 leading-[1.06]">
                Turn any chat, DM, or voice note into a protected Paystack
                escrow in seconds.
              </h1>

              <p className="max-w-xl text-base sm:text-lg text-zinc-600 leading-relaxed">
                Closing a deal on WhatsApp, Instagram, Jiji, X, freelance chat,
                or in person? Paste any conversation, record a voice note in
                English or Pidgin, or chat with AI—{BRAND_NAME} locks buyer funds
                safely via Paystack until delivery or milestone completion.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 px-7 py-4 text-base font-bold text-white shadow-sm transition active:scale-[0.99]"
                >
                  <span>Create Order</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>

                <a
                  href="#how-it-works"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-zinc-600 hover:text-zinc-950 transition"
                >
                  <span>How it works ↓</span>
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs font-semibold text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Paystack Verified Transfers
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Landmark className="h-4 w-4 text-emerald-600" />
                  Instant NUBAN Resolution
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Mic className="h-4 w-4 text-emerald-600" />
                  Pidgin &amp; English Voice AI
                </span>
              </div>
            </div>

            {/* Right Column: Interactive Visual Preview Card */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                {/* Preview Mode Switcher */}
                <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-3.5">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-emerald-600" />
                    <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      Live Extraction Preview
                    </span>
                  </div>

                  <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1">
                    {(
                      Object.keys(PREVIEW_SCENARIOS) as PreviewScenarioKey[]
                    ).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActivePreview(key)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                          activePreview === key
                            ? "bg-white text-zinc-950 shadow-xs"
                            : "text-zinc-500 hover:text-zinc-900"
                        }`}
                      >
                        {PREVIEW_SCENARIOS[key].label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Source Input Mockup */}
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-500">
                    <span className="inline-flex items-center gap-1.5">
                      <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
                      {scenario.sourceTag}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400">
                      INPUT
                    </span>
                  </div>
                  <p className="text-sm font-medium text-zinc-900 leading-snug">
                    {scenario.inputText}
                  </p>
                </div>

                {/* Transform Indicator */}
                <div className="flex items-center justify-center gap-2 text-[11px] font-bold text-emerald-700">
                  <span className="h-px flex-1 bg-zinc-200" />
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1">
                    <Sparkles className="h-3 w-3" />
                    Verified into Paystack Escrow
                  </span>
                  <span className="h-px flex-1 bg-zinc-200" />
                </div>

                {/* Verified Paystack Escrow Output Card */}
                <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
                  <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-3.5">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Paystack Escrow Card
                      </span>
                      <h3 className="text-base font-bold text-zinc-950 mt-0.5">
                        {scenario.item}
                      </h3>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {scenario.buyer}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 block">
                        Escrow Total
                      </span>
                      <span className="font-mono text-xl font-extrabold text-zinc-950 tabular-nums">
                        {scenario.amount}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
                        scenario.isWarning
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {scenario.isWarning ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                      {scenario.riskLabel}
                    </span>

                    <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-950 px-2.5 py-1 text-[11px] font-bold text-white">
                      <Lock className="h-3 w-3 text-emerald-400" />
                      {scenario.milestone}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 text-xs">
                    <span className="text-zinc-500 font-medium">
                      Timeline: <strong className="text-zinc-900">{scenario.timeline}</strong>
                    </span>
                    <span className="font-mono font-semibold text-emerald-700">
                      Paystack Ready
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3-Step Trust Strip */}
        <section
          id="how-it-works"
          className="border-t border-zinc-200/80 bg-white py-16 sm:py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-10">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                How {BRAND_NAME} Works
              </span>
              <h2 className="mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950">
                Built for Nigerian peer-to-peer deals, marketplaces, and
                freelance trades.
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="rounded-2xl border border-zinc-200/80 bg-[#FAFAFA] p-6 shadow-xs space-y-3">
                <span className="inline-flex font-mono text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  01
                </span>
                <h3 className="text-lg font-bold text-zinc-950">
                  Set Up Payouts Once
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Verify your Nigerian bank account via Paystack. Your store or
                  service profile and NUBAN payout details stay ready for every
                  deal.
                </p>
              </div>

              <div className="rounded-2xl border border-zinc-200/80 bg-[#FAFAFA] p-6 shadow-xs space-y-3">
                <span className="inline-flex font-mono text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  02
                </span>
                <h3 className="text-lg font-bold text-zinc-950">
                  Paste, Speak, or Chat
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  AI extracts product or service specs, Naira price, and
                  delivery terms from social DMs, marketplace chats, typed
                  agreements, or Pidgin/English voice notes.
                </p>
              </div>

              <div className="rounded-2xl border border-zinc-200/80 bg-[#FAFAFA] p-6 shadow-xs space-y-3">
                <span className="inline-flex font-mono text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  03
                </span>
                <h3 className="text-lg font-bold text-zinc-950">
                  Protected Settlement
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Buyer pays via Paystack; funds release only when agreed
                  delivery or service conditions are met.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-200/80 bg-[#FAFAFA] py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-2 font-semibold text-zinc-800">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            <span>{BRAND_NAME} Neutral Escrow Bridge</span>
          </div>
          <p>
            Protected Paystack checkout &amp; verified NUBAN bank settlement.
          </p>
        </div>
      </footer>
    </div>
  );
}
