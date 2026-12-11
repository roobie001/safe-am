"use client";

import { useEffect, useState } from "react";
import confetti from "canvas-confetti";
import {
  CheckCircle2,
  Clock,
  Landmark,
  Loader2,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { maskAccountNumber } from "@/lib/banks";
import { PLATFORM_FEE_RATE } from "@/lib/fees";
import {
  type EscrowOrder,
  type PayoutMetadata,
  parsePayoutMetadata,
} from "@/lib/supabase";
import { getOrderPayoutInfo, saveOrderPayoutInfo } from "@/lib/storage";

interface SellerSettlementCardProps {
  order: EscrowOrder;
  isSeller: boolean;
  onSettled?: (updatedOrder: EscrowOrder) => void;
}

export function SellerSettlementCard({
  order,
  isSeller,
  onSettled,
}: SellerSettlementCardProps) {
  // Payout Metadata resolution
  const initialMeta = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
  const [payout, setPayout] = useState<PayoutMetadata | null>(initialMeta);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Auto-settlement countdown for demo/test mode
  const [countdown, setCountdown] = useState<number | null>(null);

  // Sync when parent order updates (e.g. from Supabase Realtime)
  useEffect(() => {
    const updated = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
    if (updated) {
      setPayout(updated);
    }
  }, [order]);

  // Determine current payout status: defaults to PROCESSING if order is released
  const currentStatus = payout?.payout_status || "PROCESSING";
  const transferRef =
    payout?.transfer_reference ||
    order.transfer_reference ||
    `payout_${order.id}`;
  const transferCode =
    payout?.transfer_code ||
    order.transfer_code ||
    `TRF_${order.id.slice(0, 8).toUpperCase()}`;

  const grossAmount = Number(order.amount) + Number(order.delivery_fee || 0);
  const netPayout = grossAmount * (1 - PLATFORM_FEE_RATE);

  const bankName = order.seller_bank || "Bank";
  const maskedAcc = order.seller_account_number
    ? maskAccountNumber(order.seller_account_number)
    : "•••• Verified";
  const accountHolder = order.seller_account_name || order.seller_name;

  // Auto-settlement simulation for test references
  const isTestTransfer =
    transferCode.startsWith("TRF_test_") ||
    transferRef.startsWith("payout_");

  useEffect(() => {
    // Only auto-countdown if in PROCESSING status and not already settled
    if (currentStatus === "PROCESSING" && isTestTransfer && countdown === null) {
      setCountdown(4);
    }
  }, [currentStatus, isTestTransfer, countdown]);

  useEffect(() => {
    if (countdown === null || countdown <= 0 || currentStatus !== "PROCESSING") return;

    const timer = setTimeout(() => {
      if (countdown === 1) {
        handleConfirmSettlement(false);
        setCountdown(null);
      } else {
        setCountdown(countdown - 1);
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [countdown, currentStatus]);

  async function handleConfirmSettlement(manual = true) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manual }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Failed to confirm bank settlement.");
        return;
      }

      setPayout(json.payout);
      saveOrderPayoutInfo(order.id, json.payout);
      if (onSettled && json.order) {
        onSettled(json.order);
      }

      confetti({
        particleCount: 120,
        spread: 80,
        origin: { y: 0.65 },
        colors: ["#10B981", "#34D399", "#EAB308"],
      });
    } catch {
      setError("Network error confirming settlement.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryPayout() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || "Retry failed.");
        return;
      }
      if (json.payout) {
        setPayout(json.payout);
        saveOrderPayoutInfo(order.id, json.payout);
      }
      if (onSettled && json.order) {
        onSettled(json.order);
      }
    } catch {
      setError("Network error retrying payout.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyRef() {
    try {
      await navigator.clipboard.writeText(transferRef);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2000);
    } catch {}
  }

  const settledTimeStr = payout?.settled_at
    ? new Date(payout.settled_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        day: "numeric",
        month: "short",
      })
    : new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        day: "numeric",
        month: "short",
      });

  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 shadow-2xl transition-all ${
        currentStatus === "SETTLED"
          ? "border-emerald-500/30 bg-gradient-to-b from-emerald-500/10 via-[#0B1120] to-[#0B1120]"
          : currentStatus === "FAILED"
          ? "border-rose-500/30 bg-gradient-to-b from-rose-500/10 via-[#0B1120] to-[#0B1120]"
          : "border-amber-500/30 bg-gradient-to-b from-amber-500/10 via-[#0B1120] to-[#0B1120]"
      }`}
    >
      {/* Header Status Pill */}
      <div className="flex items-center justify-between border-b border-white/[0.08] pb-3 mb-3.5">
        <div className="flex items-center gap-2">
          {currentStatus === "SETTLED" ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          ) : currentStatus === "FAILED" ? (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/20 text-rose-400 border border-rose-500/30">
              <AlertTriangle className="h-4 w-4" />
            </div>
          ) : (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30">
              <Clock className="h-4 w-4 animate-spin" />
            </div>
          )}

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Seller Settlement Status
            </h3>
            <p className="text-[11px] text-slate-400">Two-Stage Vault-to-Bank Tracking</p>
          </div>
        </div>

        {/* Live Badge */}
        {currentStatus === "SETTLED" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
            <Check className="h-3 w-3" />
            <span>Settled to Bank Account</span>
          </span>
        ) : currentStatus === "FAILED" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-rose-300">
            <span>Payout Delayed</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-400" />
            </span>
            <span>Payout Initiated • Transferring</span>
          </span>
        )}
      </div>

      {/* State A: PROCESSING */}
      {currentStatus === "PROCESSING" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#060A14] border border-white/10 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Net Payout Amount
              </span>
              <span className="font-mono text-base font-extrabold text-amber-300 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-white/[0.06] pt-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Transferring To
              </span>
              <span className="font-semibold text-white">
                {bankName} &middot; <span className="font-mono">{maskedAcc}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-400 text-[11px]">
              <span>Beneficiary</span>
              <span className="text-slate-200">{accountHolder}</span>
            </div>

            <div className="border-t border-white/[0.06] pt-2 flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Paystack Transfer Ref</span>
              <button
                type="button"
                onClick={handleCopyRef}
                className="inline-flex items-center gap-1 font-mono text-amber-400 hover:text-amber-300 transition"
              >
                <span>{transferRef}</span>
                {copiedRef ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Buyer confirmed receipt. Payout is processing via NIP interbank network to your registered account (typically 1–5 minutes).
          </p>

          {/* Action Controls */}
          <div className="pt-1 flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => handleConfirmSettlement(true)}
              disabled={busy}
              className="flex-1 min-h-[44px] h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shadow-lg shadow-amber-500/20 transition flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Confirming...</span>
                </>
              ) : (
                <>
                  <Check className="h-4 w-4 stroke-[3]" />
                  <span>Confirm Bank Receipt</span>
                </>
              )}
            </button>

            {countdown !== null && countdown > 0 && (
              <div className="flex items-center justify-center px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] font-medium text-amber-300">
                <Sparkles className="h-3 w-3 mr-1 text-amber-400" />
                <span>Auto-settling in {countdown}s</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* State B: SETTLED */}
      {currentStatus === "SETTLED" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#060A14] border border-white/10 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Credited to Account
              </span>
              <span className="font-mono text-base font-extrabold text-emerald-400 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-white/[0.06] pt-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Bank Destination
              </span>
              <span className="font-semibold text-white">
                {bankName} &middot; <span className="font-mono">{maskedAcc}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-400 text-[11px]">
              <span>Beneficiary Name</span>
              <span className="text-slate-200">{accountHolder}</span>
            </div>

            <div className="border-t border-white/[0.06] pt-2 flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Settlement Timestamp</span>
              <span className="font-mono text-slate-200">{settledTimeStr}</span>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Transfer Reference</span>
              <button
                type="button"
                onClick={handleCopyRef}
                className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:text-emerald-300 transition"
              >
                <span>{transferRef}</span>
                {copiedRef ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-emerald-300 font-semibold bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-2.5">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>Bank settlement confirmed. Escrow funds successfully cleared to your account.</span>
          </div>
        </div>
      )}

      {/* State C: FAILED */}
      {currentStatus === "FAILED" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#060A14] border border-rose-500/20 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Attempted Payout
              </span>
              <span className="font-mono text-base font-extrabold text-rose-300 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-rose-500/10 pt-2 text-rose-300 text-[11px]">
              <span className="font-bold">Reason: </span>
              {payout?.failure_reason || "Temporary interbank delay or destination account restriction."}
            </div>
          </div>

          <button
            type="button"
            onClick={handleRetryPayout}
            disabled={busy}
            className="w-full min-h-[44px] h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shadow-lg transition flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Retrying Payout...</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                <span>Retry Payout Transfer</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
