"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import {
  X,
  LayoutDashboard,
  Wallet,
  Clock,
  CheckCircle2,
  Copy,
  RefreshCw,
  Landmark,
  ShieldCheck,
  Check,
  Phone,
  Store,
  Loader2,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { PLATFORM_FEE_RATE } from "@/lib/fees";
import {
  supabase,
  type EscrowOrder,
  parsePayoutMetadata,
} from "@/lib/supabase";
import { getSavedSellerProfile, getOrderPayoutInfo } from "@/lib/storage";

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
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Initialize from saved seller profile
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      const profile = getSavedSellerProfile();
      if (profile) {
        if (profile.whatsappNumber) setPhoneSearch(profile.whatsappNumber);
        if (profile.accountNumber) setAccountSearch(profile.accountNumber);
        if (profile.businessName) setSellerName(profile.businessName);
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      let query = supabase
        .from("escrow_orders")
        .select("*")
        .order("created_at", { ascending: false });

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
  }, [phoneSearch, accountSearch]);

  // Fetch orders when query params change or on open
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadOrders();
    });
    return () => {
      active = false;
    };
  }, [isOpen, loadOrders]);

  async function handleRefresh() {
    setRefreshing(true);
    await loadOrders();
  }

  async function handleCopyEscrowLink(orderId: string) {
    try {
      const url = `${window.location.origin}/pay/${orderId}`;
      await navigator.clipboard.writeText(url);
      setCopiedId(orderId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard failures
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
        const payout =
          parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
        if (payout?.payout_status === "SETTLED") {
          settled += net;
        } else {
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-zinc-200 bg-white text-zinc-950 shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 bg-white px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-950 text-white">
              <LayoutDashboard className="h-4 w-4 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
                <span>Seller Payout &amp; Balance Ledger</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  LIVE
                </span>
              </h2>
              <p className="text-xs text-zinc-500">
                {sellerName ? `${sellerName} • ` : ""}Paystack escrow through
                interbank settlement
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="p-2 rounded-xl border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-950 hover:bg-zinc-50 transition"
              title="Refresh ledger"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin text-emerald-600" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-950 hover:bg-zinc-50 transition"
              title="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto bg-[#FAFAFA] px-5 py-4 space-y-4">
          {/* Vendor Quick Lookup Bar */}
          <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold uppercase tracking-wider text-zinc-600 flex items-center gap-1.5">
                <Store className="h-3.5 w-3.5 text-emerald-600" />
                <span>Vendor Account Filter</span>
              </span>
              <span className="text-[10px] text-zinc-400 font-mono">
                Auto-filtered
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] uppercase tracking-wider font-bold text-zinc-500 block mb-1">
                  Vendor Phone
                </label>
                <div className="relative">
                  <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                  <input
                    type="text"
                    value={phoneSearch}
                    onChange={(e) => setPhoneSearch(e.target.value)}
                    placeholder="08012345678"
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-zinc-50 border border-zinc-200 text-xs font-mono text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-950 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] uppercase tracking-wider font-bold text-zinc-500 block mb-1">
                  NUBAN Account Number
                </label>
                <div className="relative">
                  <Landmark className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                  <input
                    type="text"
                    value={accountSearch}
                    onChange={(e) => setAccountSearch(e.target.value)}
                    placeholder="10-digit Account"
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-zinc-50 border border-zinc-200 text-xs font-mono text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-950 focus:bg-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3 Summary Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Held in Escrow
                </span>
                <Clock className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="font-mono text-lg font-extrabold text-zinc-950 tabular-nums">
                {formatNaira(heldInEscrow)}
              </div>
              <p className="text-[11px] text-zinc-500">Active deals in transit</p>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Pending Bank
                </span>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
                </span>
              </div>
              <div className="font-mono text-lg font-extrabold text-amber-700 tabular-nums">
                {formatNaira(pendingSettlement)}
              </div>
              <p className="text-[11px] text-zinc-500">Transferring to bank</p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                  Total Settled
                </span>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="font-mono text-lg font-extrabold text-emerald-700 tabular-nums">
                {formatNaira(totalSettled)}
              </div>
              <p className="text-[11px] text-emerald-800/80">
                Credited to bank account
              </p>
            </div>
          </div>

          {/* Payout Ledger List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                Vendor Transactions ({orders.length})
              </h3>
              <span className="text-[11px] text-zinc-500">
                Sorted by most recent
              </span>
            </div>

            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-zinc-500">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                <span className="text-xs font-medium">
                  Loading transaction ledger...
                </span>
              </div>
            ) : orders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 bg-white p-8 text-center space-y-2">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-50 border border-zinc-200 text-zinc-400">
                  <Wallet className="h-5 w-5" />
                </div>
                <h4 className="text-xs font-bold text-zinc-950">
                  No Escrow Deals Found
                </h4>
                <p className="text-xs text-zinc-500 max-w-xs mx-auto">
                  Create an escrow link from the dashboard to start receiving
                  protected payments.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {orders.map((order) => {
                  const gross =
                    Number(order.amount) + Number(order.delivery_fee || 0);
                  const net = gross * (1 - PLATFORM_FEE_RATE);
                  const payout =
                    parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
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

                  const transferRef =
                    payout?.transfer_reference ||
                    order.transfer_reference ||
                    `payout_${order.id}`;

                  const dateStr = new Date(order.created_at).toLocaleDateString(
                    [],
                    {
                      month: "short",
                      day: "numeric",
                    }
                  );

                  return (
                    <div
                      key={order.id}
                      className="rounded-xl border border-zinc-200/80 bg-white p-4 shadow-xs space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-zinc-950">
                              {order.item_title}
                            </span>
                            <span className="text-[10px] text-zinc-400 font-mono">
                              #{order.id.slice(0, 6)}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 mt-0.5">
                            Customer:{" "}
                            <span className="text-zinc-800 font-medium">
                              {order.buyer_name || "Awaiting checkout"}
                            </span>{" "}
                            &middot; {dateStr}
                          </p>
                        </div>

                        <div>
                          {isSettled ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              <Check className="h-2.5 w-2.5" />
                              <span>Settled</span>
                            </span>
                          ) : isProcessing ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                              <span className="relative flex h-1.5 w-1.5">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-500" />
                              </span>
                              <span>Transferring</span>
                            </span>
                          ) : isDisputed ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700">
                              <span>Disputed</span>
                            </span>
                          ) : isEscrow ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              <span>In Escrow</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-100 px-2.5 py-0.5 text-[10px] font-bold text-zinc-600">
                              <span>Pending Payment</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-zinc-100 pt-2.5 text-xs">
                        <div>
                          <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                            Net Payout
                          </span>
                          <span className="font-mono font-extrabold text-zinc-950 tabular-nums">
                            {formatNaira(net)}
                          </span>
                        </div>

                        <div className="text-right">
                          <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                            Bank Destination
                          </span>
                          <span className="text-[11px] text-zinc-700 font-mono">
                            {order.seller_bank || "Bank"} &middot; ••••{" "}
                            {order.seller_account_number?.slice(-4) || "0000"}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-[11px]">
                        <span className="font-mono text-zinc-400 text-[10px] truncate max-w-[200px]">
                          Ref: {transferRef}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleCopyEscrowLink(order.id)}
                          className="h-7 px-2.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 text-[11px] font-bold transition flex items-center gap-1"
                        >
                          {copiedId === order.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              <span className="text-emerald-700">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3 text-zinc-500" />
                              <span>Copy Escrow Link</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="border-t border-zinc-200/80 px-5 py-3 bg-white flex items-center justify-between text-xs text-zinc-500">
          <span className="flex items-center gap-1.5 text-emerald-700 font-bold">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>NIP Settlement Protection</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-bold text-zinc-700 hover:text-zinc-950"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
