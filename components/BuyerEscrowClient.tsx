"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import PaystackPop from "@paystack/inline-js";
import confetti from "canvas-confetti";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Lock,
  Mail,
  MapPin,
  PackageSearch,
  Phone,
  ShieldCheck,
  TriangleAlert,
  User,
} from "lucide-react";
import type { EscrowOrder } from "@/lib/supabase";
import { formatNaira } from "@/lib/format";
import { calculatePayoutAmounts } from "@/lib/fees";
import { BRAND_NAME } from "@/lib/constants";
import { buildAppUrl } from "@/lib/app-url";
import {
  type BuyerProfile,
  getBuyerOrderSecret,
  getOrderTimestamps,
  getSavedBuyerProfile,
  saveBuyerOrderSecret,
  saveBuyerProfile,
  updateOrderTimestamps,
} from "@/lib/storage";
import { SafeamLogo } from "@/components/SafeamLogo";
import { DisputeDrawer } from "@/components/DisputeDrawer";
import { EscrowTracker } from "@/components/EscrowTracker";

const PAYSTACK_PUBLIC_KEY = process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || "";

function generateRandomBuyerKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256HexClient(raw: string): Promise<string> {
  const encoded = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

function parseKeyFromHash(hash: string): string | null {
  if (!hash) return null;
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);
  const candidate = params.get("key")?.trim() || "";
  return /^[0-9a-f]{64}$/i.test(candidate) ? candidate.toLowerCase() : null;
}

interface BuyerEscrowClientProps {
  orderId: string;
}

export function BuyerEscrowClient({ orderId }: BuyerEscrowClientProps) {
  const searchParams = useSearchParams();
  const referenceParam =
    searchParams.get("reference") ?? searchParams.get("trxref");

  const [order, setOrder] = useState<EscrowOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // Buyer Checkout Inputs
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [saveDetails, setSaveDetails] = useState(true);
  const [savedBuyer, setSavedBuyer] = useState<BuyerProfile | null>(null);

  // Action states
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showDisputeDrawer, setShowDisputeDrawer] = useState(false);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [buyerKey, setBuyerKey] = useState<string | null>(null);
  const [buyerAuthorized, setBuyerAuthorized] = useState(false);
  const [serverBuyerKeySaved, setServerBuyerKeySaved] = useState(false);
  const [lastPaystackRef, setLastPaystackRef] = useState<string | null>(null);
  const [retryingVerify, setRetryingVerify] = useState(false);
  const [copiedPrivateLink, setCopiedPrivateLink] = useState(false);

  // Hydrate saved buyer profile, dispatch info, and buyer secret on mount
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;

      const hashKey = parseKeyFromHash(window.location.hash);
      if (hashKey) {
        saveBuyerOrderSecret(orderId, hashKey);
        setBuyerKey(hashKey);
      } else {
        const storedKey = getBuyerOrderSecret(orderId);
        if (storedKey) setBuyerKey(storedKey);
      }

      const profile = getSavedBuyerProfile();
      if (profile) {
        setSavedBuyer(profile);
        setBuyerName(profile.fullName || "");
        setBuyerEmail(profile.email || "");
        setBuyerPhone(profile.phoneNumber || "");
        setDeliveryAddress(profile.deliveryAddress || "");
      }

      try {
        const trackingUrl = buildAppUrl(`/pay/${orderId}`);
        const storageKey = "safeam_buyer_tracking_links";
        const legacyKey = "mediopoint_buyer_tracking_links";
        const saved = JSON.parse(
          localStorage.getItem(storageKey) ??
            localStorage.getItem(legacyKey) ??
            "[]"
        );
        const links = Array.isArray(saved)
          ? saved.filter((url): url is string => typeof url === "string")
          : [];
        localStorage.setItem(
          storageKey,
          JSON.stringify(
            [trackingUrl, ...links.filter((url) => url !== trackingUrl)].slice(
              0,
              50
            )
          )
        );
      } catch {
        // Ignore storage errors
      }
    });

    return () => {
      active = false;
    };
  }, [orderId]);

  const fetchOrder = useCallback(
    async (explicitBuyerKey?: string | null) => {
      try {
        const activeKey =
          explicitBuyerKey ?? buyerKey ?? getBuyerOrderSecret(orderId);
        const headers: HeadersInit = activeKey
          ? { "x-buyer-key": activeKey }
          : {};
        const res = await fetch(`/api/orders/${orderId}`, {
          headers,
          cache: "no-store",
        });
        if (res.status === 404) {
          setNotFound(true);
          return null;
        }
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && json.order) {
          setOrder(json.order);
          setBuyerAuthorized(json.role === "buyer");
          setServerBuyerKeySaved(Boolean(json.buyer_key_saved));
          setNotFound(false);
          return json.order as EscrowOrder;
        }
      } catch (err) {
        console.error("Failed to fetch order:", err);
      }
      return null;
    },
    [orderId, buyerKey]
  );

  // Verify payment if returning with a Paystack ?reference= parameter
  useEffect(() => {
    if (!referenceParam) return;
    let active = true;

    async function verifyFromUrl() {
      try {
        const res = await fetch("/api/verify-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, reference: referenceParam }),
        });
        if (!active) return;
        if (res.ok) {
          await fetchOrder();
        }
      } catch (err) {
        console.error("Failed to verify Paystack payment from URL:", err);
      }
    }

    void verifyFromUrl();
    return () => {
      active = false;
    };
  }, [orderId, referenceParam, fetchOrder]);

  // Load order and poll GET /api/orders/[id] every 3s for automatic live updates
  useEffect(() => {
    let active = true;

    async function load() {
      await fetchOrder();
      if (active) setLoading(false);
    }

    void load();

    let pollInFlight = false;
    const poll = setInterval(async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        if (active) await fetchOrder();
      } finally {
        pollInFlight = false;
      }
    }, 3000);

    return () => {
      active = false;
      clearInterval(poll);
    };
  }, [fetchOrder]);

  async function handlePay(e: FormEvent) {
    e.preventDefault();
    if (!order) return;
    setError(null);

    const activeName = buyerName.trim();
    const activeEmail = buyerEmail.trim();
    const activePhone = buyerPhone.trim();
    const activeAddress = deliveryAddress.trim() || "Delivery address as agreed";

    if (!activeName) {
      setError("Please enter your full name.");
      return;
    }
    if (!activeEmail || !activeEmail.includes("@")) {
      setError("Please enter a valid email address for your escrow receipt.");
      return;
    }
    if (!activePhone) {
      setError("Please enter your phone number.");
      return;
    }
    if (!PAYSTACK_PUBLIC_KEY) {
      setError("Payments are not configured yet. Missing Paystack public key.");
      return;
    }

    if (saveDetails) {
      const profileToSave: BuyerProfile = {
        fullName: activeName,
        phoneNumber: activePhone,
        email: activeEmail,
        deliveryAddress: activeAddress,
        saveDetails: true,
      };
      saveBuyerProfile(profileToSave);
      setSavedBuyer(profileToSave);
    }

    setPaying(true);

    let activeKey = buyerKey || getBuyerOrderSecret(order.id);
    if (!activeKey) {
      activeKey = generateRandomBuyerKey();
      saveBuyerOrderSecret(order.id, activeKey);
      setBuyerKey(activeKey);
    }

    let buyerKeyHash: string;
    try {
      buyerKeyHash = await sha256HexClient(activeKey);
    } catch {
      setError("Your browser does not support Web Crypto SHA-256.");
      setPaying(false);
      return;
    }

    const total = Number(order.amount) + Number(order.delivery_fee || 0);
    const paystack = new PaystackPop();

    paystack.newTransaction({
      key: PAYSTACK_PUBLIC_KEY,
      email: activeEmail,
      amount: Math.round(total * 100),
      currency: "NGN",
      metadata: {
        order_id: order.id,
        buyer_name: activeName,
        buyer_phone: activePhone,
        delivery_address: activeAddress,
        buyer_key_hash: buyerKeyHash,
      },
      onSuccess: async (response) => {
        const reference = response.reference || response.trxref;
        try {
          if (typeof window !== "undefined" && activeKey) {
            window.history.replaceState(null, "", `#key=${activeKey}`);
          }
          if (reference) {
            setLastPaystackRef(reference);
            const verification = await fetch("/api/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: order.id, reference }),
              signal: AbortSignal.timeout(10000),
            });
            if (!verification.ok) {
              const errJson = await verification.json().catch(() => null);
              setError(
                errJson?.error ||
                  "Payment verification failed on the server. Escrow protection is not confirmed yet."
              );
            }
          }

          updateOrderTimestamps(order.id, {
            depositedAt: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              day: "numeric",
              month: "short",
            }),
          });

          await fetchOrder(activeKey);
        } catch (err) {
          console.error("Failed to verify Paystack payment:", err);
          setError("Could not confirm payment verification. Please refresh.");
        } finally {
          setPaying(false);
        }
      },
      onCancel: () => {
        setPaying(false);
      },
    });
  }

  async function handleRetryVerification() {
    if (!order) return;
    const activeRef = lastPaystackRef || referenceParam || order.paystack_reference;
    if (!activeRef) {
      setError("Missing Paystack payment reference to verify this order.");
      return;
    }

    setRetryingVerify(true);
    setError(null);
    try {
      const res = await fetch("/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, reference: activeRef }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(
          json?.error ||
            "Server could not verify payment and save your buyer key yet."
        );
      }
      await fetchOrder(buyerKey || getBuyerOrderSecret(order.id));
    } catch {
      setError("Network error retrying payment verification.");
    } finally {
      setRetryingVerify(false);
    }
  }

  async function handleReleaseFunds() {
    if (!order) return;
    const activeKey = buyerKey || getBuyerOrderSecret(order.id);
    if (!activeKey) {
      setActionError(
        "Missing private buyer authorization key. Open your saved private tracking link (#key=...) to release funds."
      );
      return;
    }

    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/release`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-buyer-key": activeKey,
        },
        body: JSON.stringify({}),
      });
      const json = await res.json();

      if (!json.success) {
        setActionError(json.error ?? "Failed to release escrow funds.");
        return;
      }

      updateOrderTimestamps(order.id, {
        releasedAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          day: "numeric",
          month: "short",
        }),
      });

      setOrder(json.order);
      confetti({
        particleCount: 120,
        spread: 80,
        origin: { y: 0.6 },
        colors: ["#059669", "#10B981", "#09090B"],
      });
    } catch {
      setActionError("Failed to release escrow funds. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRaiseDispute() {
    if (!order) return;
    const activeKey = buyerKey || getBuyerOrderSecret(order.id);
    if (!activeKey) {
      setActionError(
        "Missing private buyer authorization key. Open your saved private tracking link (#key=...) to raise a dispute."
      );
      return;
    }

    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/dispute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-buyer-key": activeKey,
        },
        body: JSON.stringify({}),
      });
      const json = await res.json();

      if (!res.ok || !json.success || !json.order) {
        setActionError(
          json.error ?? "Could not pause payout for dispute. Please try again."
        );
        return;
      }
      setOrder(json.order);
      setShowDisputeDrawer(true);
    } catch {
      setActionError("Network error while raising dispute.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyReceipt(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedReceipt(true);
      setTimeout(() => setCopiedReceipt(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAFAFA] text-zinc-950 px-4">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-600 mb-3" />
        <p className="text-xs font-semibold text-zinc-500">
          Loading protected Paystack escrow...
        </p>
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-zinc-950">
        <MinimalBuyerHeader />
        <div className="flex-1 flex flex-col items-center justify-center px-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-200 bg-white text-zinc-400 shadow-xs mb-3">
            <PackageSearch className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-extrabold text-zinc-950">
            Escrow Order Not Found
          </h1>
          <p className="text-sm text-zinc-500 max-w-xs mt-1">
            This escrow payment link does not exist or may have been removed.
          </p>
        </div>
      </div>
    );
  }

  const itemPrice = Number(order.amount);
  const deliveryFee = Number(order.delivery_fee || 0);
  const { grossNaira: total, netNaira } = calculatePayoutAmounts(
    order.amount,
    order.delivery_fee
  );
  const escrowReference =
    order.paystack_reference || `#${order.id.slice(0, 8).toUpperCase()}`;

  const termsNote =
    order.delivery_note?.trim() ||
    (deliveryFee > 0
      ? "Courier delivery included. Funds remain locked in Paystack escrow until you confirm receipt."
      : "Funds remain locked in Paystack escrow until agreed delivery or service terms are fulfilled.");

  const riderDetails =
    order.rider_phone || order.tracking_code
      ? {
          riderPhone: order.rider_phone ?? "",
          trackingCode: order.tracking_code ?? undefined,
          dispatchedAt: "",
        }
      : null;

  const isDisputed = order.status === "DISPUTED";
  const isSettled = order.status === "FUNDS_RELEASED";
  const isOrderPaidStatus =
    order.status === "HELD_IN_ESCROW" ||
    order.status === "DISPATCHED" ||
    isDisputed;
  const isProtectedByServer =
    isOrderPaidStatus && serverBuyerKeySaved && buyerAuthorized;
  const isMissingServerKeyHash = isOrderPaidStatus && !serverBuyerKeySaved;
  const isMissingBrowserKey =
    isOrderPaidStatus && serverBuyerKeySaved && !buyerAuthorized;
  const timestamps = getOrderTimestamps(order.id);

  const receiptText = [
    `${BRAND_NAME.toUpperCase()} ESCROW RECEIPT`,
    `Reference: ${escrowReference}`,
    `Status: Funds Released & Settled`,
    `Item: ${order.item_title}`,
    `Total Paid: ${formatNaira(total)}`,
    `Seller Net Payout: ${formatNaira(netNaira)}`,
    `Seller: ${order.seller_name}`,
    `Buyer: ${order.buyer_name || savedBuyer?.fullName || "Verified Buyer"}`,
    `Released: ${timestamps.releasedAt || "Confirmed"}`,
  ].join("\n");

  const privateTrackingLink =
    buyerKey && typeof window !== "undefined"
      ? buildAppUrl(`/pay/${order.id}#key=${buyerKey}`)
      : null;

  async function handleCopyPrivateLink() {
    if (!privateTrackingLink) return;
    try {
      await navigator.clipboard.writeText(privateTrackingLink);
      setCopiedPrivateLink(true);
      setTimeout(() => setCopiedPrivateLink(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-zinc-950">
      <MinimalBuyerHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Column: Order Summary Card */}
          <section className="lg:col-span-5 rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs space-y-5">
            <div className="space-y-3 border-b border-zinc-100 pb-5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>Verified Seller: {order.seller_name}</span>
              </div>

              <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950 leading-tight">
                {order.item_title}
              </h1>

              <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                {termsNote}
              </p>
            </div>

            {/* Itemized Financial Breakdown */}
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between text-zinc-600">
                <span>Item Price</span>
                <span className="font-mono font-semibold text-zinc-950 tabular-nums">
                  {formatNaira(itemPrice)}
                </span>
              </div>

              <div className="flex items-center justify-between text-zinc-600">
                <span>Delivery Fee</span>
                <span className="font-mono font-semibold text-zinc-950 tabular-nums">
                  {formatNaira(deliveryFee)}
                </span>
              </div>

              <div className="border-t border-zinc-100 pt-3 flex items-center justify-between">
                <div>
                  <span className="block text-sm font-bold text-zinc-950">
                    {isMissingServerKeyHash
                      ? "Order Total"
                      : "Total Protected Amount"}
                  </span>
                  <span
                    className={`text-[11px] font-medium ${
                      isMissingServerKeyHash ? "text-amber-700" : "text-emerald-700"
                    }`}
                  >
                    {isMissingServerKeyHash
                      ? "Server buyer key hash not saved yet"
                      : "Locked until delivery is confirmed"}
                  </span>
                </div>
                <span className="font-mono text-2xl font-extrabold text-zinc-950 tabular-nums">
                  {formatNaira(total)}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-500">Escrow Reference</span>
              <span className="font-mono font-bold text-zinc-900">
                {escrowReference}
              </span>
            </div>
          </section>

          {/* Right Column: Buyer Checkout & Action Card */}
          <section className="lg:col-span-7">
            {/* State 1: Unpaid (PENDING_PAYMENT) */}
            {order.status === "PENDING_PAYMENT" && (
              <form
                onSubmit={handlePay}
                className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs space-y-5"
              >
                <div className="border-b border-zinc-100 pb-4">
                  <h2 className="text-lg font-extrabold tracking-tight text-zinc-950">
                    Pay into Paystack Escrow
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
                    Enter your contact details for your escrow receipt and
                    delivery updates.
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                      <input
                        type="text"
                        required
                        value={buyerName}
                        onChange={(e) => setBuyerName(e.target.value)}
                        placeholder="e.g. Chioma Adeyemi"
                        className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                        Email Address
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                        <input
                          type="email"
                          required
                          value={buyerEmail}
                          onChange={(e) => setBuyerEmail(e.target.value)}
                          placeholder="you@email.com"
                          className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                        Phone Number
                      </label>
                      <div className="relative">
                        <Phone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                        <input
                          type="tel"
                          required
                          value={buyerPhone}
                          onChange={(e) => setBuyerPhone(e.target.value)}
                          placeholder="08012345678"
                          className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-sm font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                      Delivery Address / Note{" "}
                      <span className="font-normal text-zinc-400">
                        (Optional for services)
                      </span>
                    </label>
                    <div className="relative">
                      <MapPin className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                      <input
                        type="text"
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="e.g. 14 Admiralty Way, Lekki Phase 1, Lagos"
                        className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveDetails}
                      onChange={(e) => setSaveDetails(e.target.checked)}
                      className="rounded border-zinc-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <span>Save my details for faster checkout next time</span>
                  </label>
                </div>

                {error && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={paying}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {paying ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Connecting to Paystack...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 text-emerald-400" />
                      <span>Pay {formatNaira(total)} into Escrow</span>
                    </>
                  )}
                </button>

                <p className="text-center text-[11px] text-zinc-500">
                  Secured by Paystack Checkout. {order.seller_name} only
                  receives funds after you confirm delivery.
                </p>
              </form>
            )}

            {/* State 2A: Paid & Server Confirmed buyer_key_hash + Matching Buyer Key */}
            {isProtectedByServer && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 mb-1">
                      <Lock className="h-3 w-3" />
                      <span>
                        {isDisputed
                          ? "Escrow Paused • Under Review"
                          : order.status === "DISPATCHED"
                            ? order.rider_phone
                              ? "Dispatched / Out for Delivery"
                              : "Marked as delivered / sent"
                            : "Funds Held Safely in Escrow"}
                      </span>
                    </div>
                    <h2 className="text-lg font-extrabold tracking-tight text-zinc-950">
                      Order Protection Active
                    </h2>
                  </div>

                  <div className="text-right">
                    <span className="text-[11px] font-medium text-zinc-500 block">
                      Escrow Ref
                    </span>
                    <span className="font-mono text-xs font-bold text-zinc-900">
                      {escrowReference}
                    </span>
                  </div>
                </div>

                <EscrowTracker
                  status={order.status}
                  role="buyer"
                  amount={total}
                  storeName={order.seller_name}
                  riderDetails={riderDetails}
                />

                {privateTrackingLink && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2 shadow-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 text-amber-700" />
                        <span>Save This Private Tracking Link</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyPrivateLink}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 px-3 text-xs font-bold text-amber-900 transition"
                      >
                        {copiedPrivateLink ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span className="text-emerald-700">Saved</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Private Link</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      This URL fragment holds your private buyer key required to
                      confirm delivery or raise a dispute. Save or bookmark it—it
                      is never sent to the seller.
                    </p>
                  </div>
                )}

                {isDisputed && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 space-y-2.5 shadow-xs">
                    <div className="flex items-center gap-2 text-xs font-bold text-rose-800">
                      <TriangleAlert className="h-4 w-4 text-rose-600 shrink-0" />
                      <span>
                        Escrow Payout Paused &bull; Ref #{order.id.slice(0, 8).toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-rose-700 leading-relaxed">
                      A dispute has been logged on this order. Payout remains
                      frozen until resolved.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowDisputeDrawer(true)}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-rose-300 bg-white hover:bg-rose-50 px-3.5 text-xs font-bold text-rose-700 transition"
                    >
                      Open Dispute &amp; Evidence Panel
                    </button>
                  </div>
                )}

                {actionError && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{actionError}</span>
                  </div>
                )}

                {!isDisputed && (
                  <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-3">
                    {order.status === "HELD_IN_ESCROW" && (
                      <div className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3 text-xs font-semibold text-zinc-700">
                        <Clock className="h-4 w-4 shrink-0 text-emerald-600" />
                        <span>
                          Waiting for {order.seller_name} to dispatch your order...
                        </span>
                      </div>
                    )}

                    {order.status === "DISPATCHED" && (
                      <button
                        type="button"
                        onClick={handleReleaseFunds}
                        disabled={busy}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:opacity-60"
                      >
                        {busy ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Releasing Escrow Funds...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Confirm Delivery &amp; Release Funds</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleRaiseDispute}
                      disabled={busy}
                      className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white hover:border-rose-300 hover:bg-rose-50 text-xs font-bold text-zinc-600 hover:text-rose-700 transition disabled:opacity-60"
                    >
                      <TriangleAlert className="h-3.5 w-3.5" />
                      <span>Report Issue / Dispute</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* State 2B: Order status moved past PENDING_PAYMENT, but server has NO saved buyer_key_hash */}
            {isMissingServerKeyHash && (
              <div className="rounded-2xl border border-amber-300 bg-white p-6 shadow-xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 mb-1.5">
                      <TriangleAlert className="h-3.5 w-3.5 text-amber-600" />
                      <span>Verification Incomplete &bull; Not Protected</span>
                    </div>
                    <h2 className="text-lg font-extrabold tracking-tight text-zinc-950">
                      Buyer Authorization Not Recorded on Server
                    </h2>
                  </div>
                  <span className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-[11px] font-bold text-zinc-700">
                    {order.status}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                  This order&apos;s status is{" "}
                  <span className="font-mono font-bold text-zinc-900">
                    {order.status}
                  </span>
                  , but the server has not saved a buyer authorization key hash
                  for it yet. Escrow protection, delivery confirmation, and
                  release are disabled until server payment verification
                  succeeds.
                </p>

                {error && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                )}

                {(lastPaystackRef || referenceParam || order.paystack_reference) && (
                  <button
                    type="button"
                    onClick={handleRetryVerification}
                    disabled={retryingVerify}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs sm:text-sm font-bold shadow-xs transition disabled:opacity-60"
                  >
                    {retryingVerify ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Verifying Payment with Server...</span>
                      </>
                    ) : (
                      <span>Retry Server Payment Verification</span>
                    )}
                  </button>
                )}
              </div>
            )}

            {/* State 2C: Server saved buyer_key_hash, but this browser lacks the matching #key=... */}
            {isMissingBrowserKey && (
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs space-y-3">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  <Lock className="h-3.5 w-3.5 text-amber-700" />
                  <span>Private Buyer Link Required</span>
                </div>
                <h2 className="text-lg font-extrabold tracking-tight text-zinc-950">
                  Open Your Saved Private Tracking Link
                </h2>
                <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                  This order has a buyer authorization key registered on the
                  server, but this browser does not have the matching private
                  key. Open the full{" "}
                  <span className="font-mono text-zinc-900">#key=...</span> link
                  saved after checkout to confirm delivery or manage disputes.
                </p>
              </div>
            )}

            {/* State 3: Settled / Completed (FUNDS_RELEASED) */}
            {isSettled && (
              <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs space-y-5">
                <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                      <Check className="h-5 w-5 stroke-[3]" />
                    </div>
                    <div>
                      <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Escrow Completed
                      </span>
                      <h2 className="text-lg font-extrabold tracking-tight text-zinc-950 mt-1">
                        Funds Released to Seller
                      </h2>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyReceipt(receiptText)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 px-3 text-xs font-bold text-zinc-800 transition"
                  >
                    {copiedReceipt ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-zinc-500" />
                        <span>Copy Receipt</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 divide-y divide-zinc-200/70 text-xs">
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">Item / Service</span>
                    <span className="font-bold text-zinc-950">
                      {order.item_title}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">Total Paid</span>
                    <span className="font-mono text-sm font-extrabold text-emerald-700 tabular-nums">
                      {formatNaira(total)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">
                      Seller Net Payout
                    </span>
                    <span className="font-mono font-bold text-zinc-900 tabular-nums">
                      {formatNaira(netNaira)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">Seller</span>
                    <span className="font-semibold text-zinc-900">
                      {order.seller_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">Buyer</span>
                    <span className="font-semibold text-zinc-900">
                      {order.buyer_name || savedBuyer?.fullName || "Verified Buyer"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-zinc-500 font-medium">Reference</span>
                    <span className="font-mono font-bold text-zinc-800">
                      {order.transfer_reference || escrowReference}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>
                    Delivery was confirmed and Paystack escrow funds have been
                    released.
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      <DisputeDrawer
        orderId={order.id}
        itemTitle={order.item_title}
        isOpen={showDisputeDrawer}
        onClose={() => setShowDisputeDrawer(false)}
        onResolveAndRelease={handleReleaseFunds}
        currentUserRole="buyer"
      />
    </div>
  );
}

function MinimalBuyerHeader() {
  return (
    <header className="border-b border-zinc-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <SafeamLogo variant="fintech" className="h-8 w-8" />
          <span className="text-base font-extrabold tracking-tight text-zinc-950">
            {BRAND_NAME} AI
          </span>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
          <span className="h-2 w-2 rounded-full bg-emerald-600" />
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>Protected by Paystack Escrow</span>
        </div>
      </div>
    </header>
  );
}
