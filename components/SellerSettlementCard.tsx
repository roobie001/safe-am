"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Copy,
  Check,
  AlertTriangle,
  ShieldCheck,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { maskAccountNumber } from "@/lib/banks";
import { calculatePayoutAmounts } from "@/lib/fees";
import {
  type EscrowOrder,
  type PayoutMetadata,
  parsePayoutMetadata,
} from "@/lib/supabase";
import { getOrderPayoutInfo, saveOrderPayoutInfo } from "@/lib/storage";

interface SellerSettlementCardProps {
  order: EscrowOrder;
  sellerKey?: string;
  onSettled?: (updatedOrder: EscrowOrder) => void;
}

export function SellerSettlementCard({
  order,
  sellerKey,
  onSettled,
}: SellerSettlementCardProps) {
  const initialMeta = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
  const [payout, setPayout] = useState<PayoutMetadata | null>(initialMeta);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  // Sync when parent order updates (e.g. from Supabase Realtime or Paystack webhook)
  useEffect(() => {
    const updated = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
    if (updated) {
      Promise.resolve().then(() => setPayout(updated));
    }
  }, [order]);

  const currentStatus = payout?.payout_status || "PROCESSING";
  const transferRef =
    payout?.transfer_reference ||
    order.transfer_reference ||
    `payout_${order.id}`;

  const { netNaira } = calculatePayoutAmounts(order.amount, order.delivery_fee);
  const netPayout =
    typeof payout?.amount === "number" ? payout.amount : netNaira;
  const hasTransferCode = Boolean(
    payout?.transfer_code?.trim() || order.transfer_code?.trim()
  );

  const bankName = order.seller_bank || "Bank";
  const maskedAcc =
    order.seller_account_masked ||
    (order.seller_account_number
      ? maskAccountNumber(order.seller_account_number)
      : "•••• Saved");
  const accountHolder = order.seller_account_name || order.seller_name;

  async function handleRetryPayout() {
    setBusy(true);
    setError(null);
    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        ...(sellerKey ? { "x-seller-key": sellerKey } : {}),
      };
      const res = await fetch(`/api/orders/${order.id}/retry-payout`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (json.payout) {
        setPayout(json.payout);
        saveOrderPayoutInfo(order.id, json.payout);
      }
      if (onSettled && json.order) {
        onSettled(json.order);
      }
      if (!res.ok || !json.success) {
        setError(json.error || "Retry failed.");
        return;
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
    : "Confirmed via Paystack";

  return (
    <div
      className={`rounded-2xl border bg-white p-5 sm:p-6 shadow-xs transition-all ${
        currentStatus === "SETTLED"
          ? "border-emerald-200"
          : currentStatus === "FAILED"
          ? "border-rose-200"
          : "border-zinc-200/80"
      }`}
    >
      {/* Header Status Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3.5 mb-4">
        <div className="flex items-center gap-2.5">
          {currentStatus === "SETTLED" ? (
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          ) : currentStatus === "FAILED" ? (
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600 border border-rose-200">
              <AlertTriangle className="h-4 w-4" />
            </div>
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-200">
              <Clock className="h-4 w-4" />
            </div>
          )}

          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
              Seller Settlement Status
            </h3>
            <p className="text-[11px] text-zinc-500">
              Two-Stage Vault-to-Bank Tracking
            </p>
          </div>
        </div>

        {currentStatus === "SETTLED" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
            <Check className="h-3 w-3" />
            <span>Settled to Bank Account</span>
          </span>
        ) : currentStatus === "FAILED" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
            <span>Payout Delayed</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
            </span>
            <span>Payout Initiated &bull; Transferring</span>
          </span>
        )}
      </div>

      {/* State A: PROCESSING */}
      {currentStatus === "PROCESSING" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Net Payout Amount
              </span>
              <span className="font-mono text-base font-extrabold text-zinc-950 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-zinc-200/70 pt-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Transferring To
              </span>
              <span className="font-semibold text-zinc-950">
                {bankName} &middot;{" "}
                <span className="font-mono">{maskedAcc}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-zinc-500 text-[11px]">
              <span>Beneficiary</span>
              <span className="text-zinc-900 font-medium">{accountHolder}</span>
            </div>

            <div className="border-t border-zinc-200/70 pt-2 flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Paystack Transfer Ref</span>
              <button
                type="button"
                onClick={handleCopyRef}
                className="inline-flex items-center gap-1 font-mono font-semibold text-zinc-900 hover:text-emerald-700 transition"
              >
                <span>{transferRef}</span>
                {copiedRef ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3 text-zinc-400" />
                )}
              </button>
            </div>
          </div>

          <p className="text-xs text-zinc-500 leading-relaxed">
            Buyer confirmed delivery. Paystack payout is processing via NIP
            interbank settlement and will update automatically upon webhook
            confirmation.
          </p>

          {!hasTransferCode && sellerKey && (
            <button
              type="button"
              onClick={handleRetryPayout}
              disabled={busy}
              className="w-full h-11 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-xs shadow-xs transition flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Verifying Payout...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" />
                  <span>Verify / Complete Payout Transfer</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* State B: SETTLED */}
      {currentStatus === "SETTLED" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Credited to Account
              </span>
              <span className="font-mono text-base font-extrabold text-emerald-700 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-zinc-200/70 pt-2 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Bank Destination
              </span>
              <span className="font-semibold text-zinc-950">
                {bankName} &middot;{" "}
                <span className="font-mono">{maskedAcc}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-zinc-500 text-[11px]">
              <span>Beneficiary Name</span>
              <span className="text-zinc-900 font-medium">{accountHolder}</span>
            </div>

            <div className="border-t border-zinc-200/70 pt-2 flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Settlement Timestamp</span>
              <span className="font-mono text-zinc-800">{settledTimeStr}</span>
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Transfer Reference</span>
              <button
                type="button"
                onClick={handleCopyRef}
                className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:text-emerald-800 transition"
              >
                <span>{transferRef}</span>
                {copiedRef ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3 text-zinc-400" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-emerald-800 font-semibold bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              Bank settlement confirmed. Escrow funds cleared to your account.
            </span>
          </div>
        </div>
      )}

      {/* State C: FAILED */}
      {currentStatus === "FAILED" && (
        <div className="space-y-3">
          <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
                Attempted Payout
              </span>
              <span className="font-mono text-base font-extrabold text-rose-800 tabular-nums">
                {formatNaira(netPayout)}
              </span>
            </div>

            <div className="border-t border-rose-200 pt-2 text-rose-700 text-xs">
              <span className="font-bold">Reason: </span>
              {payout?.failure_reason ||
                "Temporary interbank delay or destination account restriction."}
            </div>
          </div>

          <button
            type="button"
            onClick={handleRetryPayout}
            disabled={busy}
            className="w-full h-11 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-xs shadow-xs transition flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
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
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
