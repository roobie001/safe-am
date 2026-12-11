"use client";

import { ShieldCheck, Truck, Wallet, TriangleAlert, Clock, Lock } from "lucide-react";
import { formatNaira } from "@/lib/format";
import { VAULT_NAME } from "@/lib/constants";
import type { EscrowStatus } from "@/lib/supabase";

interface HeroVaultCardProps {
  amount: number;
  status: EscrowStatus;
  itemTitle: string;
  sellerName?: string;
  isSeller?: boolean;
  netPayout?: number;
  isDisputed?: boolean;
}

export function HeroVaultCard({
  amount,
  status,
  itemTitle,
  sellerName,
  isSeller = false,
  netPayout,
  isDisputed = false,
}: HeroVaultCardProps) {
  const getBadgeConfig = () => {
    if (isDisputed || status === "DISPUTED") {
      return {
        label: "ESCROW PAYOUT PAUSED",
        classes: "bg-rose-50 text-rose-700 border-rose-200",
        dotClasses: "bg-rose-600",
        icon: TriangleAlert,
      };
    }
    switch (status) {
      case "HELD_IN_ESCROW":
        return {
          label: "FUNDS IN ESCROW",
          classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
          dotClasses: "bg-emerald-600",
          icon: Lock,
        };
      case "DISPATCHED":
        return {
          label: "DISPATCHED / IN TRANSIT",
          classes: "bg-sky-50 text-sky-700 border-sky-200",
          dotClasses: "bg-sky-600",
          icon: Truck,
        };
      case "FUNDS_RELEASED":
        return {
          label: "DELIVERY CONFIRMED",
          classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
          dotClasses: "bg-emerald-600",
          icon: Wallet,
        };
      case "PENDING_PAYMENT":
      default:
        return {
          label: "AWAITING DEPOSIT",
          classes: "bg-zinc-100 text-zinc-700 border-zinc-200",
          dotClasses: "bg-zinc-500",
          icon: Clock,
        };
    }
  };

  const badge = getBadgeConfig();
  const BadgeIcon = badge.icon;

  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs">
      {/* Vault Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-950 text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
                {VAULT_NAME}
              </span>
              <span className="rounded bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 text-[9px] font-bold text-zinc-600">
                P2P ESCROW
              </span>
            </div>
            <p className="text-[11px] text-zinc-500">Protected Escrow Account</p>
          </div>
        </div>

        {/* Status Badge */}
        <div
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold tracking-wide ${badge.classes}`}
        >
          <span className={`h-2 w-2 rounded-full ${badge.dotClasses}`} />
          <BadgeIcon className="h-3 w-3" />
          <span>{badge.label}</span>
        </div>
      </div>

      {/* Locked Naira Amount Display */}
      <div className="py-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            {status === "FUNDS_RELEASED"
              ? "Total Settled Amount"
              : isSeller
              ? "Funds Locked for this Order"
              : "Funds Held in Escrow"}
          </span>
          {isSeller && netPayout !== undefined && (
            <span className="text-xs font-mono tabular-nums text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
              Net Payout: {formatNaira(netPayout)}
            </span>
          )}
        </div>

        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="font-mono text-3xl font-extrabold tracking-tight text-zinc-950 tabular-nums sm:text-4xl">
            {formatNaira(amount)}
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
          <span className="font-semibold text-zinc-900">{itemTitle}</span>
          {sellerName && (
            <>
              <span className="text-zinc-300">&middot;</span>
              <span>Merchant: {sellerName}</span>
            </>
          )}
        </div>
      </div>

      {/* 24h Auto-Release Protection Window Pill */}
      {status !== "FUNDS_RELEASED" && !isDisputed && (
        <div className="flex items-start gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-600">
          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <p className="leading-snug">
            {isSeller ? (
              <>
                <strong className="font-bold text-zinc-950">24h Seller Guarantee:</strong> Funds
                auto-disburse to your bank 24 hours after dispatch if the buyer is unresponsive.
              </>
            ) : (
              <>
                <strong className="font-bold text-zinc-950">24h Auto-Release Window:</strong>{" "}
                Inspect your package upon arrival. Funds release to the merchant 24 hours post-dispatch
                unless you raise a dispute.
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
