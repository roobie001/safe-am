"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import confetti from "canvas-confetti";
import {
  X,
  LayoutDashboard,
  Wallet,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  Search,
  RefreshCw,
  Landmark,
  ShieldCheck,
  Check,
  Sparkles,
  Phone,
  Store,
  Loader2,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { maskAccountNumber } from "@/lib/banks";
import { PLATFORM_FEE_RATE } from "@/lib/fees";
import { BRAND_NAME } from "@/lib/constants";
import {
  supabase,
  type EscrowOrder,
  type PayoutMetadata,
  parsePayoutMetadata,
} from "@/lib/supabase";
import { getSavedSellerProfile, getOrderPayoutInfo, saveOrderPayoutInfo } from "@/lib/storage";

interface SellerDashboardProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SellerDashboard({ isOpen, onClose }: SellerDashboardProps) {
  const [phoneSearch, setPhoneSearch] = useState("");
  const [accountSearch, setAccountSearch] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [orders, setOrders] = useState<EscrowOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Initialize from saved seller profile
  useEffect(() => {
    if (!isOpen) return;
    const profile = getSavedSellerProfile();
    if (profile) {
      if (profile.whatsappNumber) setPhoneSearch(profile.whatsappNumber);
      if (profile.accountNumber) setAccountSearch(profile.accountNumber);
      if (profile.businessName) setSellerName(profile.businessName);
    }
  }, [isOpen]);

  // Fetch orders when query params change or on open
  useEffect(() => {
    if (!isOpen) return;
    loadOrders();
  }, [isOpen, phoneSearch, accountSearch]);

  async function loadOrders() {
    setLoading(true);
    try {
      let query = supabase
        .from("escrow_orders")
        .select("*")
        .order("created_at", { ascending: false });

      // Clean digits
      const phoneDigits = phoneSearch.replace(/\D/g, "");
      const accDigits = accountSearch.trim();

      if (phoneDigits && accDigits) {
        query = query.or(
          `seller_phone.ilike.%${phoneDigits}%,seller_account_number.eq.${accDigits}`
        );
      } else if (phoneDigits) {
        query = query.ilike("seller_phone", `%${phoneDigits}%`);
      } else if (accDigits) {
        query = query.eq("seller_account_number", accDigits);
      } else {
        // Fallback: limit to recent 10 if no phone or account specified yet
        query = query.limit(10);
      }

      const { data, error } = await query;
      if (!error && data) {
        setOrders(data);
      }
    } catch (err) {
      console.warn("Failed to load seller orders:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    await loadOrders();
  }

  async function handleConfirmReceipt(orderId: string) {
    setActionBusyId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manual: true }),
      });
      const json = await res.json();
      if (json.success && json.order) {
        setOrders((prev) =>
          prev.map((o) => (o.id === orderId ? json.order : o))
        );
        if (json.payout) {
          saveOrderPayoutInfo(orderId, json.payout);
        }
        confetti({
          particleCount: 100,
          spread: 70,
          origin: { y: 0.6 },
          colors: ["#10B981", "#34D399", "#EAB308"],
        });
      }
    } catch (err) {
      console.error("Failed to confirm receipt:", err);
    } finally {
      setActionBusyId(null);
    }
  }

  // Calculate Summary Metrics
  const { heldInEscrow, pendingSettlement, totalSettled } = useMemo(() => {
    let held = 0;
    let pending = 0;
    let settled = 0;

    for (const order of orders) {
      const gross = Number(order.amount) + Number(order.delivery_fee || 0);
      const net = gross * (1 - PLATFORM_FEE_RATE);

      if (order.status === "HELD_IN_ESCROW" || order.status === "DISPATCHED") {
        held += net;
      } else if (order.status === "FUNDS_RELEASED") {
        const payout = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
        if (payout?.payout_status === "SETTLED") {
          settled += net;
        } else {
          // If not marked settled, it is pending settlement / processing
          pending += net;
        }
      }
    }

    return {
      heldInEscrow: held,
      pendingSettlement: pending,
      totalSettled: settled,
    };
  }, [orders]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl max-h-[92vh] flex flex-col rounded-3xl border border-white/10 bg-[#0B1120] text-slate-100 shadow-2xl overflow-hidden">
        {/* Ambient Top Glow */}
        <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-40 bg-amber-500/15 blur-[80px] rounded-full" />

        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4 relative z-10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <LayoutDashboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <span>Seller Payout &amp; Balance Ledger</span>
                <span className="rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-2 py-0.2 text-[10px] font-bold">
                  LIVE
                </span>
              </h2>
              <p className="text-[11px] text-slate-400">
                {sellerName ? `${sellerName} • ` : ""}Vault lock through interbank settlement
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Refresh ledger"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin text-amber-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Vendor Quick Lookup Bar */}
          <div className="rounded-2xl bg-[#060A14] border border-white/10 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Store className="h-3.5 w-3.5 text-amber-400" />
                <span>Vendor Account Identification</span>
              </span>
              <span className="text-[10px] text-slate-400 font-mono">
                Auto-filtered
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                  Vendor Phone / WhatsApp
                </label>
                <div className="relative">
                  <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={phoneSearch}
                    onChange={(e) => setPhoneSearch(e.target.value)}
                    placeholder="08012345678"
                    className="w-full h-8 pl-8 pr-3 rounded-lg bg-slate-900/90 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                  NUBAN Account Number
                </label>
                <div className="relative">
                  <Landmark className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={accountSearch}
                    onChange={(e) => setAccountSearch(e.target.value)}
                    placeholder="10-digit Account"
                    className="w-full h-8 pl-8 pr-3 rounded-lg bg-slate-900/90 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3 Summary Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* 1. Held in Escrow */}
            <div className="rounded-2xl border border-amber-500/20 bg-gradient-to-b from-amber-500/10 to-[#0F172A] p-3.5 shadow-sm space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  Held in Escrow
                </span>
                <Clock className="h-3.5 w-3.5 text-amber-400" />
              </div>
              <div className="font-mono text-lg font-black text-white tabular-nums">
                {formatNaira(heldInEscrow)}
              </div>
              <p className="text-[10px] text-slate-400">Active deals in transit</p>
            </div>

            {/* 2. Pending Bank Settlement */}
            <div className="rounded-2xl border border-amber-500/20 bg-gradient-to-b from-amber-500/10 to-[#0F172A] p-3.5 shadow-sm space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  Pending Bank
                </span>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-400" />
                </span>
              </div>
              <div className="font-mono text-lg font-black text-amber-300 tabular-nums">
                {formatNaira(pendingSettlement)}
              </div>
              <p className="text-[10px] text-slate-400">Transferring to bank</p>
            </div>

            {/* 3. Total Settled Payouts */}
            <div className="rounded-2xl border border-emerald-500/20 bg-gradient-to-b from-emerald-500/10 to-[#0F172A] p-3.5 shadow-sm space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  Total Settled
                </span>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="font-mono text-lg font-black text-emerald-400 tabular-nums">
                {formatNaira(totalSettled)}
              </div>
              <p className="text-[10px] text-slate-400">Credited to bank account</p>
            </div>
          </div>

          {/* Payout Ledger List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Vendor Transactions ({orders.length})
              </h3>
              <span className="text-[11px] text-slate-400">
                Sorted by most recent
              </span>
            </div>

            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                <span className="text-xs">Loading transaction ledger...</span>
              </div>
            ) : orders.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.08] bg-[#060A14] p-8 text-center space-y-2">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 border border-white/10 text-slate-400">
                  <Wallet className="h-5 w-5" />
                </div>
                <h4 className="text-xs font-bold text-white">No Escrow Deals Found</h4>
                <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                  Create a deal link from the home screen to start receiving secure escrow payments.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {orders.map((order) => {
                  const gross = Number(order.amount) + Number(order.delivery_fee || 0);
                  const net = gross * (1 - PLATFORM_FEE_RATE);
                  const payout = parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
                  const isSettled =
                    order.status === "FUNDS_RELEASED" &&
                    payout?.payout_status === "SETTLED";
                  const isProcessing =
                    order.status === "FUNDS_RELEASED" &&
                    (!payout || payout.payout_status === "PROCESSING");
                  const isDisputed = order.status === "DISPUTED";
                  const isEscrow =
                    order.status === "HELD_IN_ESCROW" ||
                    order.status === "DISPATCHED";
                  const isPendingPay = order.status === "PENDING_PAYMENT";

                  const transferRef =
                    payout?.transfer_reference ||
                    order.transfer_reference ||
                    `payout_${order.id}`;

                  const dateStr = new Date(order.created_at).toLocaleDateString([], {
                    month: "short",
                    day: "numeric",
                  });

                  return (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-white/[0.08] bg-[#060A14] hover:border-white/15 transition p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-white">
                              {order.item_title}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              #{order.id.slice(0, 6)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Customer:{" "}
                            <span className="text-slate-200">
                              {order.buyer_name || "Awaiting details"}
                            </span>{" "}
                            &middot; {dateStr}
                          </p>
                        </div>

                        {/* Status Badge */}
                        <div>
                          {isSettled ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                              <Check className="h-2.5 w-2.5" />
                              <span>Settled</span>
                            </span>
                          ) : isProcessing ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                              <span className="relative flex h-1.5 w-1.5">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" />
                              </span>
                              <span>Transferring</span>
                            </span>
                          ) : isDisputed ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-400">
                              <span>Disputed</span>
                            </span>
                          ) : isEscrow ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-400">
                              <span>In Escrow</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-400">
                              <span>Unfunded</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs">
                        <div>
                          <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                            Net Payout
                          </span>
                          <span className="font-mono font-bold text-white">
                            {formatNaira(net)}
                          </span>
                        </div>

                        <div className="text-right">
                          <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                            Bank Destination
                          </span>
                          <span className="text-[11px] text-slate-300 font-mono">
                            {order.seller_bank || "Bank"} &middot; ••••{" "}
                            {order.seller_account_number?.slice(-4) || "0000"}
                          </span>
                        </div>
                      </div>

                      {/* Action Bar */}
                      <div className="flex items-center justify-between border-t border-white/[0.04] pt-2 text-[11px]">
                        <span className="font-mono text-slate-500 text-[10px] truncate max-w-[170px]">
                          Ref: {transferRef}
                        </span>

                        <div className="flex items-center gap-1.5">
                          {isProcessing && (
                            <button
                              type="button"
                              onClick={() => handleConfirmReceipt(order.id)}
                              disabled={actionBusyId === order.id}
                              className="h-7 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold transition flex items-center gap-1 active:scale-95 disabled:opacity-50"
                            >
                              {actionBusyId === order.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}
                              <span>Confirm Receipt</span>
                            </button>
                          )}

                          <Link
                            href={`/order/${order.id}`}
                            className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition flex items-center gap-1"
                          >
                            <span>View Order</span>
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="border-t border-white/[0.08] px-5 py-3 bg-[#060A14] flex items-center justify-between text-[11px] text-slate-400">
          <span className="flex items-center gap-1 text-emerald-400 font-semibold">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>NIP Settlement Protection</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold text-slate-300 hover:text-white"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
