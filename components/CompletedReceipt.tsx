"use client";

import { useState } from "react";
import {
  Check,
  Share2,
  ShieldCheck,
  Landmark,
  MapPin,
  Clock,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { maskAccountNumber } from "@/lib/banks";
import { calculatePayoutAmounts } from "@/lib/fees";
import { BRAND_NAME, VAULT_NAME } from "@/lib/constants";
import { buildAppUrl } from "@/lib/app-url";
import { parsePayoutMetadata, type EscrowOrder } from "@/lib/supabase";
import type { BuyerProfile, OrderTimestamps } from "@/lib/storage";

interface CompletedReceiptProps {
  order: EscrowOrder;
  buyerProfile?: BuyerProfile | null;
  timestamps?: OrderTimestamps;
}

export function CompletedReceipt({
  order,
  buyerProfile,
  timestamps,
}: CompletedReceiptProps) {
  const [copied, setCopied] = useState(false);

  const { grossNaira, feeNaira, netNaira } = calculatePayoutAmounts(
    order.amount,
    order.delivery_fee
  );
  const payoutMeta = parsePayoutMetadata(order);
  const netPayout =
    typeof payoutMeta?.amount === "number" ? payoutMeta.amount : netNaira;

  const depositedTime =
    timestamps?.depositedAt ||
    order.paid_at ||
    new Date(order.created_at).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      day: "numeric",
      month: "short",
    });
  const dispatchedTime = timestamps?.dispatchedAt || "Confirmed";
  const releasedTime =
    timestamps?.releasedAt ||
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      day: "numeric",
      month: "short",
    });

  const receiptSummaryText = `
====================================
  ${BRAND_NAME.toUpperCase()} ESCROW RECEIPT
  Status: COMPLETED & SETTLED
====================================
Order ID: #${order.id.slice(0, 8).toUpperCase()}
Item: ${order.item_title}
Gross Amount: ${formatNaira(grossNaira)}
Platform Fee (1.5%): -${formatNaira(feeNaira)}
Net Payout: ${formatNaira(netPayout)}

MERCHANT DETAILS:
- Name: ${order.seller_name}
- Bank: ${order.seller_bank || "Bank"} (${order.seller_account_masked || (order.seller_account_number ? maskAccountNumber(order.seller_account_number) : "Saved")})
- Contact: ${order.seller_phone || "On file"}

BUYER DETAILS:
- Name: ${order.buyer_name || buyerProfile?.fullName || "Verified Buyer"}
- Phone: ${order.buyer_phone || buyerProfile?.phoneNumber || "On file"}
- Delivery: ${order.delivery_address || buyerProfile?.deliveryAddress || "Doorstep Delivery Verified"}

TIMELINE AUDIT:
- Deposited into Vault: ${depositedTime}
- Dispatched with Courier: ${dispatchedTime}
- Delivery Confirmed & Settled: ${releasedTime}

Rail: Instant NIP Interbank Settlement
Protected by ${VAULT_NAME}
====================================
`.trim();

  async function handleShare() {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: `${BRAND_NAME} Escrow Receipt - ${order.item_title}`,
          text: receiptSummaryText,
          url:
            typeof window !== "undefined"
              ? buildAppUrl(`${window.location.pathname}${window.location.search}`)
              : undefined,
        });
        return;
      } catch {
        // User cancelled or unsupported; fallback to copy
      }
    }

    try {
      await navigator.clipboard.writeText(receiptSummaryText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      console.warn("Failed to copy receipt text:", e);
    }
  }

  return (
    <div className="rounded-2xl border border-emerald-200 bg-white p-5 sm:p-6 shadow-xs text-zinc-950">
      {/* Top Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <Check className="h-5 w-5 stroke-[3]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-extrabold text-zinc-950">
                Escrow Settled &amp; Complete
              </h3>
              <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold">
                NIP RAIL
              </span>
            </div>
            <p className="text-xs text-zinc-500 font-mono">
              Order #{order.id.slice(0, 8).toUpperCase()}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleShare}
          className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white px-3.5 py-2 text-xs font-bold shadow-xs transition active:scale-[0.98]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Share2 className="h-3.5 w-3.5" />
          )}
          <span>{copied ? "Copied!" : "Share Receipt"}</span>
        </button>
      </div>

      {/* Main Details */}
      <div className="my-4 space-y-3 text-xs sm:text-sm">
        <div className="flex items-center justify-between">
          <span className="text-zinc-500">Item / Service</span>
          <span className="font-bold text-zinc-950">{order.item_title}</span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-zinc-500">Gross Escrow Paid</span>
          <span className="font-mono font-semibold text-zinc-800 tabular-nums">
            {formatNaira(grossNaira)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-zinc-500">Platform Fee (1.5%)</span>
          <span className="font-mono font-semibold text-zinc-600 tabular-nums">
            -{formatNaira(feeNaira)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-zinc-500 font-semibold">Net Seller Payout</span>
          <span className="font-mono text-lg font-extrabold text-emerald-700 tabular-nums">
            {formatNaira(netPayout)}
          </span>
        </div>

        <div className="border-t border-zinc-100 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl bg-zinc-50 p-3 border border-zinc-200/80">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1 mb-1">
              <Landmark className="h-3 w-3 text-emerald-600" />
              <span>Merchant Payout Account</span>
            </div>
            <div className="font-bold text-zinc-950 truncate">
              {order.seller_name}
            </div>
            <div className="text-zinc-600 font-mono text-[11px] tabular-nums">
              {order.seller_bank || "Bank"} &middot;{" "}
              {order.seller_account_masked ||
                (order.seller_account_number
                  ? maskAccountNumber(order.seller_account_number)
                  : "Saved")}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-50 p-3 border border-zinc-200/80">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1 mb-1">
              <MapPin className="h-3 w-3 text-emerald-600" />
              <span>Buyer Delivery Destination</span>
            </div>
            <div className="font-bold text-zinc-950 truncate">
              {order.buyer_name || buyerProfile?.fullName || "Verified Buyer"}
            </div>
            <div className="text-zinc-600 text-[11px] truncate">
              {order.delivery_address ||
                buyerProfile?.deliveryAddress ||
                "Doorstep delivery confirmed"}
            </div>
          </div>
        </div>

        {/* Timestamps Audit */}
        <div className="border-t border-zinc-100 pt-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1">
            <Clock className="h-3 w-3 text-zinc-400" />
            <span>Escrow Lifecycle Audit Timestamps</span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-[10px]">
            <div className="rounded-lg bg-zinc-50 p-2 border border-zinc-200/80">
              <div className="text-zinc-500 font-semibold">1. Deposited</div>
              <div className="font-mono text-zinc-900 mt-0.5 truncate">
                {depositedTime}
              </div>
            </div>
            <div className="rounded-lg bg-zinc-50 p-2 border border-zinc-200/80">
              <div className="text-zinc-500 font-semibold">2. Dispatched</div>
              <div className="font-mono text-zinc-900 mt-0.5 truncate">
                {dispatchedTime}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-50 p-2 border border-emerald-200">
              <div className="text-emerald-700 font-bold">3. Released</div>
              <div className="font-mono text-emerald-800 mt-0.5 truncate">
                {releasedTime}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer Pill */}
      <div className="mt-4 pt-3 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
        <span className="flex items-center gap-1 text-emerald-700 font-bold">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          Escrow Protected Transaction
        </span>
        <span className="font-mono text-zinc-500">
          Ref: {order.transfer_reference || `NIP-${order.id.slice(0, 6)}`}
        </span>
      </div>
    </div>
  );
}
