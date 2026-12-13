"use client";

import {
  Check,
  Clock,
  PackageCheck,
  PhoneCall,
  ShieldCheck,
  TriangleAlert,
  Truck,
  Wallet,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import type { EscrowStatus } from "@/lib/supabase";
import type { DispatchInfo } from "@/lib/storage";

export type EscrowTrackerStatus =
  | EscrowStatus
  | "pending"
  | "paid"
  | "held"
  | "dispatched"
  | "settled"
  | "completed"
  | "disputed";

export interface EscrowTrackerProps {
  status: EscrowTrackerStatus;
  role: "buyer" | "seller";
  amount: number;
  storeName: string;
  riderDetails?: DispatchInfo | null;
}

export function normalizeEscrowStage(status: EscrowTrackerStatus): {
  stageIndex: number;
  isDisputed: boolean;
  isSettled: boolean;
} {
  const normalized = String(status).trim().toUpperCase();

  if (normalized === "DISPUTED") {
    return { stageIndex: 1, isDisputed: true, isSettled: false };
  }
  if (
    normalized === "FUNDS_RELEASED" ||
    normalized === "SETTLED" ||
    normalized === "COMPLETED"
  ) {
    return { stageIndex: 3, isDisputed: false, isSettled: true };
  }
  if (normalized === "DISPATCHED") {
    return { stageIndex: 2, isDisputed: false, isSettled: false };
  }
  if (
    normalized === "HELD_IN_ESCROW" ||
    normalized === "PAID" ||
    normalized === "HELD"
  ) {
    return { stageIndex: 1, isDisputed: false, isSettled: false };
  }
  return { stageIndex: 0, isDisputed: false, isSettled: false };
}

export function EscrowTracker({
  status,
  role,
  amount,
  storeName,
  riderDetails,
}: EscrowTrackerProps) {
  const { stageIndex, isDisputed, isSettled } = normalizeEscrowStage(status);
  const formattedAmount = formatNaira(amount);
  const sellerLabel = storeName.trim() || "the seller";
  const hasRider = Boolean(riderDetails?.riderPhone?.trim());
  const isFulfilledWithoutRider = stageIndex >= 2 && !hasRider;

  const stages = [
    {
      num: 1,
      title: "Awaiting Deposit",
      sellerSubtext: "Awaiting buyer escrow deposit via Paystack checkout",
      buyerSubtext: "Complete Paystack checkout to lock funds safely",
      icon: Clock,
    },
    {
      num: 2,
      title: "Funds Held Safely in Escrow",
      sellerSubtext:
        "Payment verified in escrow vault. Safe to deliver or dispatch",
      buyerSubtext: `Your ${formattedAmount} deposit is locked safely. Waiting for seller to deliver or dispatch`,
      icon: ShieldCheck,
    },
    {
      num: 3,
      title: isFulfilledWithoutRider
        ? "Marked as delivered / sent"
        : "Dispatched / Out for Delivery",
      sellerSubtext: isFulfilledWithoutRider
        ? "Marked as delivered / sent — awaiting buyer confirmation"
        : "Order handed over to dispatch courier",
      buyerSubtext: isFulfilledWithoutRider
        ? `${sellerLabel} marked this order as delivered / sent. Inspect and confirm below`
        : `Order is on the way from ${sellerLabel}. Inspect upon arrival`,
      icon: Truck,
    },
    {
      num: 4,
      title: "Delivery Confirmed & Funds Released",
      sellerSubtext: "Paystack NIP bank settlement initiated to your account",
      buyerSubtext: `Delivery confirmed. Escrow funds released to ${sellerLabel}`,
      icon: PackageCheck,
    },
  ];

  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs">
      <div className="mb-4 flex items-center justify-between border-b border-zinc-100 pb-3">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-emerald-600" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-800">
            Escrow Progress Tracker
          </h3>
        </div>

        {isDisputed ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
            <TriangleAlert className="h-3 w-3" />
            <span>Payout Paused</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            <span>Stage {isSettled ? 4 : stageIndex + 1} of 4</span>
          </span>
        )}
      </div>

      <ol className="relative space-y-6">
        {stages.map((stage, index) => {
          const Icon = stage.icon;
          const isCompleted = !isDisputed && (isSettled || index < stageIndex);
          const isCurrentActive =
            !isDisputed && !isSettled && index === stageIndex;
          const isLast = index === stages.length - 1;

          return (
            <li key={stage.num} className="relative flex gap-3.5">
              {!isLast && (
                <div
                  className={`absolute left-[15px] top-8 h-[calc(100%+8px)] w-[2px] transition-colors duration-300 ${
                    isCompleted ? "bg-emerald-600" : "bg-zinc-200"
                  }`}
                />
              )}

              <div
                className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all duration-300 ${
                  isCompleted
                    ? "bg-emerald-600 text-white"
                    : isCurrentActive
                      ? "border-2 border-zinc-950 bg-zinc-950 text-white"
                      : "border border-zinc-200 bg-zinc-50 text-zinc-400"
                }`}
              >
                {isCompleted ? (
                  <Check className="h-4 w-4 stroke-[3]" />
                ) : (
                  <Icon className="h-3.5 w-3.5" />
                )}
              </div>

              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    className={`text-sm font-bold ${
                      isCompleted
                        ? "text-emerald-700"
                        : isCurrentActive
                          ? "text-zinc-950"
                          : "text-zinc-400"
                    }`}
                  >
                    {stage.num}. {stage.title}
                  </p>

                  {isCurrentActive && !isDisputed && (
                    <span className="inline-flex items-center rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-800">
                      Current Stage
                    </span>
                  )}
                </div>

                <p
                  className={`mt-0.5 text-xs leading-relaxed ${
                    isCompleted || isCurrentActive
                      ? "text-zinc-600"
                      : "text-zinc-400"
                  }`}
                >
                  {role === "seller" ? stage.sellerSubtext : stage.buyerSubtext}
                </p>

                {stage.num === 3 && stageIndex >= 2 && hasRider && riderDetails && (
                  <div className="mt-2.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                        Dispatch Rider
                      </span>
                      <span className="font-mono font-bold text-zinc-950 tabular-nums">
                        {riderDetails.riderPhone}
                      </span>
                      {riderDetails.trackingCode && (
                        <span className="block font-mono text-[11px] text-zinc-500 mt-0.5">
                          Waybill: {riderDetails.trackingCode}
                        </span>
                      )}
                    </div>

                    <a
                      href={`tel:${riderDetails.riderPhone.replace(/\D/g, "")}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 px-3 text-xs font-bold text-white transition"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      <span>Call Rider</span>
                    </a>
                  </div>
                )}

                {stage.num === 3 &&
                  stageIndex >= 2 &&
                  !hasRider &&
                  riderDetails?.trackingCode && (
                    <div className="mt-2.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                        Delivery Reference / Link
                      </span>
                      <span className="font-mono font-semibold text-zinc-950">
                        {riderDetails.trackingCode}
                      </span>
                    </div>
                  )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
