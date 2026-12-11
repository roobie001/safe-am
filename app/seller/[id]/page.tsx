"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ShieldCheck,
  Truck,
  Loader2,
  PackageSearch,
  TriangleAlert,
  Check,
  LayoutDashboard,
  Landmark,
  Lock,
  X,
  MapPin,
  Copy,
  PhoneCall,
  MessageCircle,
  ArrowLeft,
  Clock,
} from "lucide-react";
import { supabase, type EscrowOrder } from "@/lib/supabase";
import { maskAccountNumber } from "@/lib/banks";
import { PLATFORM_FEE_RATE } from "@/lib/fees";
import { BRAND_NAME } from "@/lib/constants";
import {
  type DispatchInfo,
  type BuyerProfile,
  type OrderDeliveryDetails,
  getOrderDispatchInfo,
  saveOrderDispatchInfo,
  getSavedBuyerProfile,
  getOrderDeliveryDetails,
  getOrderTimestamps,
  updateOrderTimestamps,
} from "@/lib/storage";
import { SafeamLogo } from "@/components/SafeamLogo";
import { HeroVaultCard } from "@/components/HeroVaultCard";
import { EscrowTracker } from "@/components/EscrowTracker";
import { DisputeDrawer } from "@/components/DisputeDrawer";
import { CompletedReceipt } from "@/components/CompletedReceipt";
import { SellerSettlementCard } from "@/components/SellerSettlementCard";
import { SellerDashboard } from "@/components/SellerDashboard";

export default function SellerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const searchParams = useSearchParams();
  const sellerKeyParam = searchParams.get("key");

  const [order, setOrder] = useState<EscrowOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [isSeller, setIsSeller] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [showSellerDashboard, setShowSellerDashboard] = useState(false);

  // Dispatch details state
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [riderPhone, setRiderPhone] = useState("");
  const [trackingCode, setTrackingCode] = useState("");
  const [dispatchInfo, setDispatchInfo] = useState<DispatchInfo | null>(null);

  // Dispute & Receipts
  const [showDisputeDrawer, setShowDisputeDrawer] = useState(false);
  const [savedBuyer, setSavedBuyer] = useState<BuyerProfile | null>(null);
  const [orderDelivery, setOrderDelivery] =
    useState<OrderDeliveryDetails | null>(null);
  const [copiedAddress, setCopiedAddress] = useState(false);

  async function handleCopyAddress(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2000);
    } catch (err) {
      console.error("Failed to copy address:", err);
    }
  }

  // Verify seller secret key server-side
  useEffect(() => {
    let active = true;
    (async () => {
      if (!sellerKeyParam) {
        if (active) setIsSeller(false);
        return;
      }
      try {
        const res = await fetch(
          `/api/orders/${id}/verify-seller?key=${encodeURIComponent(sellerKeyParam)}`
        );
        const json = await res.json();
        if (active) setIsSeller(Boolean(json.isSeller));
      } catch {
        if (active) setIsSeller(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [id, sellerKeyParam]);

  // Load dispatch and buyer info
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      const dInfo = getOrderDispatchInfo(id);
      if (dInfo) setDispatchInfo(dInfo);

      const bProfile = getSavedBuyerProfile();
      if (bProfile) setSavedBuyer(bProfile);

      const dDetails = getOrderDeliveryDetails(id);
      if (dDetails) setOrderDelivery(dDetails);
    });
    return () => {
      active = false;
    };
  }, [id]);

  // Load and poll order data
  useEffect(() => {
    let active = true;

    async function load() {
      const { data } = await supabase
        .from("escrow_orders")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (!active) return;
      if (!data) {
        setNotFound(true);
      } else {
        setOrder(data);
      }
      setLoading(false);
    }

    void load();

    let pollInFlight = false;
    const poll = setInterval(async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        const { data } = await supabase
          .from("escrow_orders")
          .select("*")
          .eq("id", id)
          .maybeSingle();
        if (!active || !data) return;
        setOrder(data);
      } catch (error) {
        console.error("Failed to refresh seller dashboard status:", error);
      } finally {
        pollInFlight = false;
      }
    }, 3000);

    const channel = supabase
      .channel(`seller_escrow_orders:${id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "escrow_orders",
          filter: `id=eq.${id}`,
        },
        (payload) => {
          if (active) setOrder(payload.new as EscrowOrder);
        }
      )
      .subscribe();

    return () => {
      active = false;
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [id]);

  async function handleDispatchSubmit() {
    if (!order) return;
    if (!riderPhone.trim()) {
      setActionError("Please provide the dispatch rider's phone number.");
      return;
    }

    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerKey: sellerKeyParam }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setActionError(json.error ?? "Unable to mark order as dispatched.");
        return;
      }

      const info: DispatchInfo = {
        riderPhone: riderPhone.trim(),
        trackingCode: trackingCode.trim() || undefined,
        dispatchedAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          day: "numeric",
          month: "short",
        }),
      };
      saveOrderDispatchInfo(order.id, info);
      setDispatchInfo(info);

      updateOrderTimestamps(order.id, {
        dispatchedAt: info.dispatchedAt,
      });

      setOrder(json.order);
      setShowDispatchModal(false);
    } catch {
      setActionError("Unable to update order status. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center min-h-screen bg-[#FAFAFA]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
          <p className="text-xs font-semibold text-zinc-500">
            Authenticating seller console...
          </p>
        </div>
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center min-h-screen bg-[#FAFAFA] px-4 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white border border-zinc-200 text-zinc-400 shadow-xs mb-3">
          <PackageSearch className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-extrabold text-zinc-950">Order Not Found</h2>
        <p className="text-sm text-zinc-500 max-w-xs mt-1">
          This escrow deal does not exist or was removed.
        </p>
      </div>
    );
  }

  if (!isSeller) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center min-h-screen bg-[#FAFAFA] px-4 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 mb-3">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-extrabold text-zinc-950">
          Seller Authorization Required
        </h2>
        <p className="text-sm text-zinc-500 max-w-sm mt-1 leading-relaxed">
          This is a private seller management console. Please use the full
          private seller link generated for this order.
        </p>
        <Link
          href={`/pay/${order.id}`}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 px-4 py-2 text-xs font-bold text-white transition"
        >
          <span>View public buyer link</span>
        </Link>
      </div>
    );
  }

  const total = Number(order.amount) + Number(order.delivery_fee || 0);
  const netPayout = total * (1 - PLATFORM_FEE_RATE);
  const isDisputed = order.status === "DISPUTED";
  const timestamps = getOrderTimestamps(order.id);

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-zinc-950">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/dashboard" className="flex items-center gap-2.5">
              <SafeamLogo variant="fintech" className="h-8 w-8" />
              <span className="text-base font-extrabold tracking-tight text-zinc-950">
                {BRAND_NAME} AI
              </span>
            </Link>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
              Private Seller Console
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 px-3 text-xs font-semibold text-zinc-700 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Workspace</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowSellerDashboard(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 px-3.5 text-xs font-bold text-white shadow-xs transition active:scale-[0.98]"
            >
              <LayoutDashboard className="h-3.5 w-3.5 text-emerald-400" />
              <span>Payout Ledger</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        {/* Order Title Header */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950">
              {order.item_title}
            </h1>
            <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
              Customer:{" "}
              <span className="font-semibold text-zinc-900">
                {order.buyer_name || "Awaiting buyer checkout"}
              </span>{" "}
              &middot;{" "}
              <span className="font-mono">#{order.id.slice(0, 8).toUpperCase()}</span>
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600" />
            </span>
            <span>Live Sync Active</span>
          </div>
        </header>

        {/* Dispute Warning */}
        {isDisputed && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:p-5 text-rose-800 space-y-2.5">
            <div className="flex items-center gap-2 font-bold text-xs sm:text-sm">
              <TriangleAlert className="h-4 w-4 text-rose-600 shrink-0" />
              <span>
                Escrow Payout Paused: Ref #{order.id.slice(0, 8).toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-rose-700 leading-relaxed">
              Customer initiated dispute mediation. Review notes and proof in
              the panel below.
            </p>
            <button
              type="button"
              onClick={() => setShowDisputeDrawer(true)}
              className="inline-flex h-9 items-center justify-center rounded-xl border border-rose-300 bg-white hover:bg-rose-50 px-3.5 text-xs font-bold text-rose-700 transition"
            >
              Open Dispute &amp; Evidence Panel
            </button>
          </div>
        )}

        {/* 2-Column Seller Console Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (7 cols): Vault Summary + Timeline/Settlement */}
          <div className="lg:col-span-7 space-y-5">
            <HeroVaultCard
              amount={total}
              status={order.status}
              itemTitle={order.item_title}
              sellerName={order.seller_name}
              isSeller={true}
              netPayout={netPayout}
              isDisputed={isDisputed}
            />

            {order.status === "FUNDS_RELEASED" ? (
              <div className="space-y-5">
                <SellerSettlementCard
                  order={order}
                  onSettled={(updatedOrder) => setOrder(updatedOrder)}
                />
                <CompletedReceipt
                  order={order}
                  buyerProfile={savedBuyer}
                  timestamps={timestamps}
                />
              </div>
            ) : (
              <EscrowTracker
                status={order.status}
                role="seller"
                amount={total}
                storeName={order.seller_name}
                riderDetails={dispatchInfo}
              />
            )}

            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{actionError}</span>
              </div>
            )}

            {!isDisputed && order.status === "HELD_IN_ESCROW" && (
              <button
                type="button"
                onClick={() => setShowDispatchModal(true)}
                disabled={busy}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-sm shadow-xs transition active:scale-[0.99] disabled:opacity-60"
              >
                <Truck className="h-4 w-4 text-emerald-400" />
                <span>Mark as Dispatched (Enter Rider Details)</span>
              </button>
            )}

            {!isDisputed && order.status === "DISPATCHED" && (
              <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 text-xs font-bold text-emerald-800">
                <span className="inline-flex items-center gap-2">
                  <Clock className="h-4 w-4 text-emerald-600" />
                  <span>Awaiting buyer delivery confirmation</span>
                </span>
                <span className="rounded-full bg-white border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                  Dispatched
                </span>
              </div>
            )}
          </div>

          {/* Right Column (5 cols): Buyer Destination + Courier Info + Payout Bank */}
          <div className="lg:col-span-5 space-y-5">
            {order.status !== "PENDING_PAYMENT" ? (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-3.5">
                <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-emerald-600" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
                      Buyer Delivery Destination
                    </h3>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                    Funds Locked
                  </span>
                </div>

                <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                      Recipient
                    </span>
                    <span className="text-xs font-bold text-zinc-950">
                      {order.buyer_name ||
                        orderDelivery?.fullName ||
                        savedBuyer?.fullName ||
                        "Verified Customer"}
                    </span>
                  </div>

                  <div className="border-t border-zinc-200/70 pt-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Doorstep Address &amp; Landmark
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyAddress(
                            `${orderDelivery?.deliveryAddress || savedBuyer?.deliveryAddress || "Doorstep Address on file with Escrow"}${
                              orderDelivery?.landmark || savedBuyer?.landmark
                                ? ` (Landmark: ${orderDelivery?.landmark || savedBuyer?.landmark})`
                                : ""
                            }`
                          )
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 transition"
                      >
                        {copiedAddress ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            <span>Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy Address</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-zinc-800 font-medium leading-relaxed">
                      {orderDelivery?.deliveryAddress ||
                        savedBuyer?.deliveryAddress ||
                        "Doorstep Address on file with Escrow"}
                    </p>
                    {(orderDelivery?.landmark || savedBuyer?.landmark) && (
                      <p className="text-[11px] text-zinc-500 mt-1 font-mono">
                        Landmark:{" "}
                        {orderDelivery?.landmark || savedBuyer?.landmark}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <a
                    href={
                      order.buyer_phone ||
                      orderDelivery?.phoneNumber ||
                      savedBuyer?.phoneNumber
                        ? `tel:${(
                            order.buyer_phone ||
                            orderDelivery?.phoneNumber ||
                            savedBuyer?.phoneNumber
                          )?.replace(/\D/g, "")}`
                        : "#"
                    }
                    className="flex-1 h-10 rounded-xl bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-xs font-bold text-zinc-900 transition flex items-center justify-center gap-1.5"
                  >
                    <PhoneCall className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Call Buyer</span>
                  </a>

                  <a
                    href={(() => {
                      const rawDigits = (
                        order.buyer_phone ||
                        orderDelivery?.phoneNumber ||
                        savedBuyer?.phoneNumber ||
                        ""
                      ).replace(/\D/g, "");
                      const intlPhone = rawDigits.startsWith("0")
                        ? `234${rawDigits.slice(1)}`
                        : rawDigits;
                      return intlPhone
                        ? `https://wa.me/${intlPhone}?text=${encodeURIComponent(
                            `Hello ${
                              order.buyer_name ||
                              orderDelivery?.fullName ||
                              savedBuyer?.fullName ||
                              "Customer"
                            }, regarding your order for "${order.item_title}" on ${BRAND_NAME} Escrow:`
                          )}`
                        : "#";
                    })()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs text-xs text-zinc-600 flex items-center gap-2.5">
                <Lock className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  Buyer delivery address &amp; contact unlock once buyer locks
                  funds into Paystack escrow.
                </span>
              </div>
            )}

            {order.status === "DISPATCHED" && (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Truck className="h-4 w-4 text-emerald-600" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
                      Courier Handover &amp; Transit
                    </h3>
                  </div>
                  <span className="text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
                    In Transit
                  </span>
                </div>

                {dispatchInfo?.riderPhone && (
                  <div className="flex items-center justify-between rounded-xl bg-zinc-50 border border-zinc-200/80 p-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                        Rider Contact
                      </span>
                      <span className="font-mono font-bold text-zinc-950 tabular-nums">
                        {dispatchInfo.riderPhone}
                      </span>
                      {dispatchInfo.trackingCode && (
                        <span className="text-[11px] text-zinc-500 block font-mono mt-0.5">
                          Waybill: {dispatchInfo.trackingCode}
                        </span>
                      )}
                    </div>
                    <a
                      href={`tel:${dispatchInfo.riderPhone.replace(/\D/g, "")}`}
                      className="h-8 px-3 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-xs font-bold text-white flex items-center gap-1 transition"
                    >
                      <PhoneCall className="h-3 w-3" />
                      <span>Call Rider</span>
                    </a>
                  </div>
                )}

                <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900 leading-relaxed">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-zinc-950">
                      4-Digit Delivery Handover PIN Active
                    </p>
                    <p className="text-[11px] text-emerald-800 mt-0.5">
                      The buyer has a unique 4-digit PIN to share upon parcel
                      handover, after which they confirm delivery to release
                      your payout.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Payout Destination Card */}
            <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <Landmark className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-950">
                    Payout Destination Bank
                  </h2>
                </div>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  Verified
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-zinc-50 border border-zinc-200/80 p-3 text-xs">
                <span className="text-zinc-500 font-medium">
                  Destination Account
                </span>
                <span className="font-mono font-bold text-zinc-950 tabular-nums">
                  {order.seller_bank && order.seller_account_number
                    ? `${order.seller_bank} ${maskAccountNumber(order.seller_account_number)}`
                    : "Verified"}
                </span>
              </div>

              {order.status !== "FUNDS_RELEASED" && (
                <p className="mt-2.5 text-[11px] text-zinc-500 leading-relaxed">
                  Funds disburse automatically to this verified account once the
                  buyer confirms delivery or the 24h auto-release window
                  completes.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Modal: Seller Inline Dispatch Details Input */}
        {showDispatchModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-extrabold text-zinc-950">
                    Enter Dispatch Details
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDispatchModal(false)}
                  className="text-zinc-400 hover:text-zinc-950"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-700">
                  Dispatch Rider Phone Number *
                </label>
                <input
                  type="tel"
                  value={riderPhone}
                  onChange={(e) => setRiderPhone(e.target.value)}
                  placeholder="e.g. 08099887766"
                  className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-zinc-700">
                  Tracking Code (Optional)
                </label>
                <input
                  type="text"
                  value={trackingCode}
                  onChange={(e) => setTrackingCode(e.target.value)}
                  placeholder="e.g. GIG-78291"
                  className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs font-mono text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDispatchModal(false)}
                  className="h-11 flex-1 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDispatchSubmit}
                  disabled={busy}
                  className="h-11 flex-1 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-xs shadow-xs transition flex items-center justify-center gap-1.5"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4 stroke-[3]" />
                  )}
                  <span>Confirm Dispatch</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Dispute Drawer */}
        <DisputeDrawer
          orderId={order.id}
          itemTitle={order.item_title}
          isOpen={showDisputeDrawer}
          onClose={() => setShowDisputeDrawer(false)}
          onResolveAndRelease={async () => setShowDisputeDrawer(false)}
          currentUserRole="seller"
        />

        {/* Seller Payout & Balance Ledger Dashboard Drawer */}
        <SellerDashboard
          isOpen={showSellerDashboard}
          onClose={() => setShowSellerDashboard(false)}
        />
      </main>
    </div>
  );
}
