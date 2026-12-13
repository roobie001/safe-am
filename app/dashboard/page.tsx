"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Landmark,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  MessageCircle,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { formatNaira } from "@/lib/format";
import { NIGERIAN_BANKS, maskAccountNumber } from "@/lib/banks";
import { calculatePayoutAmounts } from "@/lib/fees";
import { BRAND_NAME, VAULT_NAME } from "@/lib/constants";
import {
  type EscrowOrder,
  type EscrowStatus,
  parsePayoutMetadata,
} from "@/lib/supabase";
import {
  type SellerProfile,
  getSavedSellerProfile,
  saveSellerProfile,
  getOrderPayoutInfo,
  getSavedOrderSellerPairs,
} from "@/lib/storage";
import { SafeamLogo } from "@/components/SafeamLogo";
import { SellerDashboard } from "@/components/SellerDashboard";
import {
  AiOrderAssistant,
  type AiOrderData,
} from "@/components/AiOrderAssistant";

interface CreateOrderResult {
  orderId: string;
  sellerKey?: string;
  itemTitle: string;
  buyerUrl: string;
  sellerUrl: string;
  totalAmount: number;
  sellerPhone: string;
  sellerName: string;
  socialHandle?: string;
  deliveryNote?: string;
}

interface RecentOrderRow {
  id: string;
  itemTitle: string;
  amount: number;
  status: EscrowStatus;
  buyerUrl: string;
  buyerName?: string | null;
  createdAt?: string;
}

const RECENT_ORDERS_KEY = "safeam_recent_orders";
const LEGACY_RECENT_ORDERS_KEY = "mediopoint_recent_orders";

function getStatusBadgeConfig(
  orderStatus: EscrowStatus,
  isSettled: boolean
): { label: string; className: string } {
  if (isSettled || orderStatus === "FUNDS_RELEASED") {
    return {
      label: isSettled ? "Settled" : "Processing",
      className: isSettled
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  if (orderStatus === "HELD_IN_ESCROW") {
    return {
      label: "Held in Escrow",
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (orderStatus === "DISPATCHED") {
    return {
      label: "Dispatched",
      className: "border-sky-200 bg-sky-50 text-sky-700",
    };
  }
  if (orderStatus === "DISPUTED") {
    return {
      label: "Disputed",
      className: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }
  return {
    label: "Pending Payment",
    className: "border-zinc-200 bg-zinc-100 text-zinc-700",
  };
}

export default function DashboardPage() {
  // Manual form fields
  const [itemTitle, setItemTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [deliveryFee, setDeliveryFee] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");

  // Seller profile fields
  const [businessName, setBusinessName] = useState("");
  const [socialHandle, setSocialHandle] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [sellerBankCode, setSellerBankCode] = useState("");
  const [sellerAccountNumber, setSellerAccountNumber] = useState("");
  const [savedProfile, setSavedProfile] = useState<SellerProfile | null>(null);
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  // Bank resolution
  const [resolving, setResolving] = useState(false);
  const [resolvedAccountName, setResolvedAccountName] = useState<string | null>(
    null
  );
  const [accountVerified, setAccountVerified] = useState(false);
  const [accountIsTestFallback, setAccountIsTestFallback] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Order creation & workspace state
  const [showManualForm, setShowManualForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateOrderResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Orders & KPIs
  const [recentOrders, setRecentOrders] = useState<CreateOrderResult[]>([]);
  const [ledgerOrders, setLedgerOrders] = useState<EscrowOrder[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [showSellerDashboard, setShowSellerDashboard] = useState(false);

  const payoutCardRef = useRef<HTMLDivElement | null>(null);

  const loadLedger = useCallback(async () => {
    setLoadingLedger(true);
    try {
      const pairs = getSavedOrderSellerPairs();
      if (pairs.length === 0) {
        setLedgerOrders([]);
        return;
      }

      const res = await fetch("/api/orders/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orders: pairs }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && Array.isArray(json.orders)) {
        setLedgerOrders(json.orders);
      }
    } catch {
      // Gracefully keep local recent orders on transient network error
    } finally {
      setLoadingLedger(false);
    }
  }, []);

  // Hydrate saved profile & local recent deals on mount
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      const profile = getSavedSellerProfile();
      if (profile) {
        setSavedProfile(profile);
        setBusinessName(profile.businessName || "");
        setSocialHandle(profile.socialHandle || "");
        setWhatsappNumber(profile.whatsappNumber || "");
        setSellerBankCode(profile.bankCode || "");
        setSellerAccountNumber(profile.accountNumber || "");
        setResolvedAccountName(profile.accountName || null);
        setAccountVerified(Boolean(profile.accountVerified));
        setAccountIsTestFallback(Boolean(profile.accountIsTestFallback));
        setIsEditingProfile(false);
      } else {
        setIsEditingProfile(true);
      }

      try {
        const saved = JSON.parse(
          localStorage.getItem(RECENT_ORDERS_KEY) ??
            localStorage.getItem(LEGACY_RECENT_ORDERS_KEY) ??
            "[]"
        );
        if (Array.isArray(saved)) setRecentOrders(saved);
      } catch {
        localStorage.removeItem(RECENT_ORDERS_KEY);
      }

      void loadLedger();
    });

    return () => {
      active = false;
    };
  }, [loadLedger]);

  // Bank resolution effect (existing /api/resolve-account handler)
  useEffect(() => {
    let active = true;
    if (!sellerBankCode || sellerAccountNumber.trim().length !== 10) {
      return;
    }

    const timer = setTimeout(async () => {
      if (!active) return;
      setResolving(true);
      setResolveError(null);
      try {
        const params = new URLSearchParams({
          account_number: sellerAccountNumber.trim(),
          bank_code: sellerBankCode,
        });
        const res = await fetch(`/api/resolve-account?${params.toString()}`);
        const json = await res.json();
        if (!active) return;
        if (json.success) {
          setResolvedAccountName(json.account_name);
          setAccountVerified(Boolean(json.verified) && !json.isTestMode);
          setAccountIsTestFallback(Boolean(json.isTestMode));
        } else {
          setResolvedAccountName(null);
          setAccountVerified(false);
          setAccountIsTestFallback(false);
          setResolveError(json.error ?? "Could not verify this account.");
        }
      } catch {
        if (active) {
          setResolvedAccountName(null);
          setAccountVerified(false);
          setAccountIsTestFallback(false);
          setResolveError("Could not verify this account.");
        }
      } finally {
        if (active) setResolving(false);
      }
    }, 400);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sellerBankCode, sellerAccountNumber]);

  function focusPayoutSetup() {
    setIsEditingProfile(true);
    setTimeout(() => {
      payoutCardRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 50);
  }

  function handleSaveProfile(e?: FormEvent) {
    if (e) e.preventDefault();
    setProfileError(null);

    const activeSellerName = businessName.trim();
    const activeSellerPhone = whatsappNumber.trim();
    const activeBankCode = sellerBankCode.trim();
    const activeAccountNum = sellerAccountNumber.trim();

    if (
      !activeSellerName ||
      !activeSellerPhone ||
      !activeBankCode ||
      !/^\d{10}$/.test(activeAccountNum)
    ) {
      setProfileError(
        "Complete Store Name, WhatsApp Phone, Bank, and 10-digit Account Number."
      );
      return;
    }

    const bankName =
      NIGERIAN_BANKS.find((b) => b.code === activeBankCode)?.name || "Bank";
    const accountMatchesSaved =
      savedProfile?.bankCode === activeBankCode &&
      savedProfile?.accountNumber === activeAccountNum;
    const newProfile: SellerProfile = {
      businessName: activeSellerName,
      socialHandle: socialHandle.trim(),
      whatsappNumber: activeSellerPhone,
      bankCode: activeBankCode,
      bankName,
      accountNumber: activeAccountNum,
      accountName:
        resolvedAccountName ||
        (accountMatchesSaved ? savedProfile?.accountName : undefined),
      accountVerified: resolvedAccountName
        ? accountVerified
        : accountMatchesSaved
        ? Boolean(savedProfile?.accountVerified)
        : false,
      accountIsTestFallback: resolvedAccountName
        ? accountIsTestFallback
        : accountMatchesSaved
        ? Boolean(savedProfile?.accountIsTestFallback)
        : false,
    };

    saveSellerProfile(newProfile);
    setSavedProfile(newProfile);
    setIsEditingProfile(false);
    void loadLedger();
  }

  async function createEscrowOrder(input: {
    itemTitle: string;
    amount: number;
    deliveryFee: number;
    deliveryNote?: string;
    buyerName?: string;
    buyerPhone?: string;
  }) {
    setError(null);

    const activeSellerName =
      businessName.trim() || savedProfile?.businessName || "";
    const activeSellerPhone =
      whatsappNumber.trim() || savedProfile?.whatsappNumber || "";
    const activeBankCode =
      sellerBankCode.trim() || savedProfile?.bankCode || "";
    const activeAccountNum =
      sellerAccountNumber.trim() || savedProfile?.accountNumber || "";

    if (!input.itemTitle.trim()) {
      setError("Please enter the item or service name.");
      return;
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      setError("Please enter a valid item price.");
      return;
    }
    if (
      !activeSellerName ||
      !activeSellerPhone ||
      !activeBankCode ||
      !/^\d{10}$/.test(activeAccountNum)
    ) {
      setError("Please complete all seller payout details first.");
      focusPayoutSetup();
      return;
    }

    setLoading(true);
    try {
      const bankName =
        NIGERIAN_BANKS.find((b) => b.code === activeBankCode)?.name || "Bank";

      const accountMatchesSaved =
        savedProfile?.bankCode === activeBankCode &&
        savedProfile?.accountNumber === activeAccountNum;
      const newProfile: SellerProfile = {
        businessName: activeSellerName,
        socialHandle: socialHandle.trim(),
        whatsappNumber: activeSellerPhone,
        bankCode: activeBankCode,
        bankName,
        accountNumber: activeAccountNum,
        accountName:
          resolvedAccountName ||
          (accountMatchesSaved ? savedProfile?.accountName : undefined),
        accountVerified: resolvedAccountName
          ? accountVerified
          : accountMatchesSaved
          ? Boolean(savedProfile?.accountVerified)
          : false,
        accountIsTestFallback: resolvedAccountName
          ? accountIsTestFallback
          : accountMatchesSaved
          ? Boolean(savedProfile?.accountIsTestFallback)
          : false,
      };
      saveSellerProfile(newProfile);
      setSavedProfile(newProfile);

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_title: input.itemTitle.trim(),
          amount: input.amount,
          delivery_fee: input.deliveryFee,
          ...(input.deliveryNote?.trim()
            ? { delivery_note: input.deliveryNote.trim() }
            : {}),
          seller_name: activeSellerName,
          seller_phone: activeSellerPhone,
          seller_bank_code: activeBankCode,
          seller_account_number: activeAccountNum,
          ...(input.buyerName?.trim()
            ? { buyer_name: input.buyerName.trim() }
            : {}),
          ...(input.buyerPhone?.trim()
            ? { buyer_phone: input.buyerPhone.trim() }
            : {}),
        }),
      });
      const json = await res.json();

      if (!json.success) {
        setError(json.error ?? "Something went wrong. Try again.");
        return;
      }

      const savedOrder: CreateOrderResult = {
        orderId: json.id,
        sellerKey: json.sellerKey,
        itemTitle: input.itemTitle.trim(),
        buyerUrl: `${window.location.origin}/pay/${json.id}`,
        sellerUrl: `${window.location.origin}/seller/${json.id}?key=${json.sellerKey}`,
        totalAmount: json.total_amount,
        sellerPhone: activeSellerPhone,
        sellerName: activeSellerName,
        socialHandle: socialHandle.trim(),
        deliveryNote: input.deliveryNote?.trim(),
      };

      const nextRecentOrders = [
        savedOrder,
        ...recentOrders.filter((o) => o.orderId !== savedOrder.orderId),
      ];
      setRecentOrders(nextRecentOrders);
      try {
        localStorage.setItem(
          RECENT_ORDERS_KEY,
          JSON.stringify(nextRecentOrders)
        );
      } catch {
        // Ignore storage quota issues
      }

      setResult(savedOrder);
      void loadLedger();
    } catch {
      setError(
        "Something went wrong. Please check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    await createEscrowOrder({
      itemTitle,
      amount: Number(amount),
      deliveryFee: deliveryFee ? Number(deliveryFee) : 0,
      deliveryNote,
    });
  }

  async function handleAiOrderReady(orderData: AiOrderData) {
    if (
      !orderData.item_name ||
      !orderData.price_ngn ||
      orderData.price_ngn <= 0
    ) {
      setError("Missing item name or valid price from the AI order summary.");
      return;
    }

    await createEscrowOrder({
      itemTitle: orderData.item_name,
      amount: orderData.price_ngn,
      deliveryFee:
        typeof orderData.delivery_fee_ngn === "number" &&
        orderData.delivery_fee_ngn >= 0
          ? orderData.delivery_fee_ngn
          : 0,
      deliveryNote: orderData.delivery_note ?? undefined,
    });
  }

  function resetCreatedOrder() {
    setItemTitle("");
    setAmount("");
    setDeliveryFee("");
    setDeliveryNote("");
    setResult(null);
    setCopiedKey(null);
    setError(null);
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch (e) {
      console.error("Failed to copy:", e);
    }
  }

  // Profile completeness check for Prerequisite Gate
  const activeProfileStoreName = (savedProfile?.businessName || "").trim();
  const activeProfilePhone = (savedProfile?.whatsappNumber || "").trim();
  const activeProfileBankCode = (savedProfile?.bankCode || "").trim();
  const activeProfileAccountNumber = (savedProfile?.accountNumber || "").trim();

  const missingProfileFields: string[] = [];
  if (!activeProfileStoreName) missingProfileFields.push("Store Name");
  if (!activeProfilePhone) missingProfileFields.push("WhatsApp Phone");
  if (
    !activeProfileBankCode ||
    !/^\d{10}$/.test(activeProfileAccountNumber)
  ) {
    missingProfileFields.push(
      "Bank Payout Details (Bank & 10-digit NUBAN)"
    );
  }
  const hasCompletedProfile = missingProfileFields.length === 0;

  // KPI computations
  const { activeEscrowsCount, heldInEscrow, totalSettled } = useMemo(() => {
    let activeCount = 0;
    let held = 0;
    let settled = 0;

    if (ledgerOrders.length > 0) {
      for (const order of ledgerOrders) {
        const { netNaira } = calculatePayoutAmounts(
          order.amount,
          order.delivery_fee
        );

        if (
          order.status === "PENDING_PAYMENT" ||
          order.status === "HELD_IN_ESCROW" ||
          order.status === "DISPATCHED"
        ) {
          activeCount += 1;
        }

        if (order.status === "HELD_IN_ESCROW" || order.status === "DISPATCHED") {
          held += netNaira;
        } else if (order.status === "FUNDS_RELEASED") {
          const payout =
            parsePayoutMetadata(order) || getOrderPayoutInfo(order.id);
          const payoutNet =
            typeof payout?.amount === "number" ? payout.amount : netNaira;
          if (payout?.payout_status === "SETTLED") {
            settled += payoutNet;
          } else {
            held += payoutNet;
          }
        }
      }
    } else {
      activeCount = recentOrders.length;
    }

    return {
      activeEscrowsCount: activeCount,
      heldInEscrow: held,
      totalSettled: settled,
    };
  }, [ledgerOrders, recentOrders]);

  // Combined recent orders list (Supabase live rows + local created orders fallback)
  const combinedOrders: RecentOrderRow[] = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const map = new Map<string, RecentOrderRow>();

    for (const order of ledgerOrders) {
      map.set(order.id, {
        id: order.id,
        itemTitle: order.item_title,
        amount: Number(order.amount) + Number(order.delivery_fee || 0),
        status: order.status,
        buyerUrl: origin ? `${origin}/pay/${order.id}` : `/pay/${order.id}`,
        buyerName: order.buyer_name,
        createdAt: order.created_at,
      });
    }

    for (const local of recentOrders) {
      if (!map.has(local.orderId)) {
        map.set(local.orderId, {
          id: local.orderId,
          itemTitle: local.itemTitle,
          amount: local.totalAmount,
          status: "PENDING_PAYMENT",
          buyerUrl: local.buyerUrl,
        });
      }
    }

    return Array.from(map.values()).slice(0, 8);
  }, [ledgerOrders, recentOrders]);

  const manualTotal = (Number(amount) || 0) + (Number(deliveryFee) || 0);

  const formattedWhatsAppMsg = result
    ? `Hello! Here is your secure ${BRAND_NAME} escrow payment link for "${result.itemTitle}":\n\nTotal: ${formatNaira(result.totalAmount)}\nPayment Link: ${result.buyerUrl}\n\nYour money remains 100% protected in the ${VAULT_NAME} until you confirm doorstep delivery.`
    : "";

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-zinc-950">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link href="/" className="flex items-center gap-2.5">
              <SafeamLogo variant="fintech" className="h-9 w-9" />
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-zinc-950">
                  {BRAND_NAME}
                </span>
                <span className="hidden sm:inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Dashboard
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadLedger()}
              disabled={loadingLedger}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 px-3 text-xs font-semibold text-zinc-700 transition"
              title="Refresh ledger"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingLedger ? "animate-spin text-emerald-600" : ""}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>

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

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        {/* Top Summary Bar */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950">
                  {activeProfileStoreName
                    ? `Welcome back, ${activeProfileStoreName}`
                    : "Merchant Escrow Workspace"}
                </h1>

                {activeProfileStoreName && (
                  <span className="inline-flex items-center rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-xs font-bold text-zinc-700 shadow-xs">
                    {savedProfile?.socialHandle
                      ? `@${savedProfile.socialHandle}`
                      : activeProfileStoreName}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-zinc-600">
                Create protected Paystack escrow links from any chat, DM, typed
                agreement, or voice note.
              </p>
            </div>

            {hasCompletedProfile ? (
              savedProfile?.accountVerified ? (
                <div className="inline-flex items-center gap-2 self-start rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>Verified Payout Account</span>
                </div>
              ) : savedProfile?.accountIsTestFallback ? (
                <div className="inline-flex items-center gap-2 self-start rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-800">
                  <TriangleAlert className="h-4 w-4 text-amber-600" />
                  <span>Test account (not verified)</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 self-start rounded-full border border-zinc-200 bg-zinc-100 px-3.5 py-1.5 text-xs font-bold text-zinc-700">
                  <Landmark className="h-4 w-4 text-zinc-600" />
                  <span>Payout details saved</span>
                </div>
              )
            ) : (
              <button
                type="button"
                onClick={focusPayoutSetup}
                className="inline-flex items-center gap-2 self-start rounded-full border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3.5 py-1.5 text-xs font-bold text-amber-800 transition"
              >
                <TriangleAlert className="h-4 w-4 text-amber-600" />
                <span>Complete Bank Setup</span>
              </button>
            )}
          </div>

          {/* KPI Stat Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Active Escrows
              </span>
              <div className="font-mono text-2xl font-extrabold text-zinc-950 tabular-nums">
                {activeEscrowsCount}
              </div>
              <p className="text-xs text-zinc-500">
                Pending payment or in transit
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Funds Held in Escrow
              </span>
              <div className="font-mono text-2xl font-extrabold text-emerald-600 tabular-nums">
                {formatNaira(heldInEscrow)}
              </div>
              <p className="text-xs text-zinc-500">
                Net payout locked in {VAULT_NAME}
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Total Settled
              </span>
              <div className="font-mono text-2xl font-extrabold text-zinc-950 tabular-nums">
                {formatNaira(totalSettled)}
              </div>
              <p className="text-xs text-zinc-500">
                Credited to your bank account
              </p>
            </div>
          </div>
        </section>

        {/* 2-Column Main Workspace */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left / Primary Column (60% -> 7 cols): AI Order Assistant or Generated Share Card */}
          <div className="lg:col-span-7 space-y-4">
            {result ? (
              /* Post-Creation Share Card View */
              <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs space-y-5">
                <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                    <Check className="h-4 w-4 stroke-[3]" />
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-zinc-950">
                      Paystack Escrow Link Generated
                    </p>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      Share the buyer payment link below. Funds lock securely
                      before you dispatch.
                    </p>
                  </div>
                </div>

                {/* Deal Summary */}
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-zinc-200/80 pb-3">
                    <div className="min-w-0 pr-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Item / Deal
                      </span>
                      <p className="text-base font-bold text-zinc-950 truncate">
                        {result.itemTitle}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Buyer Pays
                      </span>
                      <p className="font-mono text-lg font-extrabold text-zinc-950 tabular-nums">
                        {formatNaira(result.totalAmount)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs text-zinc-600">
                    <span>Merchant</span>
                    <span className="font-semibold text-zinc-950">
                      {result.sellerName}
                    </span>
                  </div>
                  {result.deliveryNote && (
                    <div className="border-t border-zinc-200/70 pt-2 text-xs text-zinc-600">
                      <span className="font-semibold text-zinc-900">
                        Terms &amp; Delivery:{" "}
                      </span>
                      <span>{result.deliveryNote}</span>
                    </div>
                  )}
                </div>

                {/* Buyer Payment Link */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      Buyer Escrow Payment Link
                    </span>
                    <span className="rounded-full bg-white border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                      Share with Buyer
                    </span>
                  </div>

                  <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5">
                    <Link2 className="h-4 w-4 shrink-0 text-zinc-400" />
                    <span className="flex-1 truncate font-mono text-xs text-zinc-800">
                      {result.buyerUrl}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      onClick={() => copyText("result-buyer", result.buyerUrl)}
                      className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-950 transition"
                    >
                      {copiedKey === "result-buyer" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(
                        formattedWhatsAppMsg
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>Share to WhatsApp</span>
                    </a>
                  </div>
                </div>

                {/* Private Seller Link */}
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-zinc-500" />
                      Private Seller Console
                    </span>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Mark dispatched and track payout release.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyText("result-seller", result.sellerUrl)
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 px-3 text-xs font-semibold text-zinc-800 transition"
                    >
                      {copiedKey === "result-seller" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-zinc-500" />
                      )}
                      <span>
                        {copiedKey === "result-seller" ? "Copied" : "Copy"}
                      </span>
                    </button>

                    <a
                      href={result.sellerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 px-3 text-xs font-bold text-white transition"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={resetCreatedOrder}
                  className="w-full h-11 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 transition"
                >
                  + Create Another Escrow Link
                </button>
              </div>
            ) : !showManualForm ? (
              <div className="space-y-3">
                <AiOrderAssistant
                  storeName={activeProfileStoreName}
                  hasCompletedProfile={hasCompletedProfile}
                  missingProfileFields={missingProfileFields}
                  onRequireProfileSetup={focusPayoutSetup}
                  onOrderReady={handleAiOrderReady}
                  isSubmittingOrder={loading}
                  headerAction={
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setShowManualForm(true);
                      }}
                      className="text-xs font-semibold text-zinc-500 hover:text-zinc-950 underline underline-offset-4 transition"
                    >
                      Prefer manual form?
                    </button>
                  }
                />

                {error && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                )}
              </div>
            ) : (
              /* Classic Manual Form */
              <form
                onSubmit={handleManualSubmit}
                className="rounded-2xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-4"
              >
                <div className="flex items-center justify-between border-b border-zinc-100 pb-3.5">
                  <div>
                    <h2 className="text-base font-extrabold tracking-tight text-zinc-950">
                      Manual Escrow Order
                    </h2>
                    <p className="text-xs text-zinc-500">
                      Enter order details directly to generate a Paystack link.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setShowManualForm(false);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-800"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back to AI Assistant</span>
                  </button>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                    Item / Service Name
                  </label>
                  <input
                    type="text"
                    value={itemTitle}
                    onChange={(e) => setItemTitle(e.target.value)}
                    placeholder="e.g. Nike Dunk Low Retro (Size 43)"
                    className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                      Price (₦)
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-zinc-400">
                        ₦
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="35000"
                        className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-7 pr-3 text-sm font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                      Delivery Fee (₦)
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-zinc-400">
                        ₦
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={deliveryFee}
                        onChange={(e) => setDeliveryFee(e.target.value)}
                        placeholder="2000"
                        className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-7 pr-3 text-sm font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-zinc-700">
                    Optional Delivery Note
                  </label>
                  <input
                    type="text"
                    value={deliveryNote}
                    onChange={(e) => setDeliveryNote(e.target.value)}
                    placeholder="e.g. Express courier to Lekki Phase 1"
                    className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                  />
                </div>

                <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 flex items-center justify-between">
                  <div>
                    <span className="block text-xs font-bold text-zinc-700">
                      Buyer Pays Total
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 mt-0.5">
                      <Sparkles className="h-3 w-3" />
                      100% Locked in Escrow
                    </span>
                  </div>
                  <span className="font-mono text-lg font-extrabold text-zinc-950 tabular-nums">
                    {formatNaira(manualTotal)}
                  </span>
                </div>

                {error && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition active:scale-[0.99] disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Generating Escrow Link...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      <span>Generate Paystack Escrow Link</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>

          {/* Right Column (40% -> 5 cols): Merchant Payout Card + Recent Orders */}
          <div className="lg:col-span-5 space-y-5">
            {/* Merchant Payout Card */}
            <div
              ref={payoutCardRef}
              className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-4"
            >
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <Landmark className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-sm font-extrabold tracking-tight text-zinc-950">
                    Merchant Payout Profile
                  </h2>
                </div>

                {savedProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileError(null);
                      setIsEditingProfile(!isEditingProfile);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 px-2.5 py-1 text-xs font-bold text-zinc-700 transition"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>{isEditingProfile ? "Cancel" : "Edit"}</span>
                  </button>
                )}
              </div>

              {savedProfile && !isEditingProfile ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-zinc-500 font-medium">
                        Store Name
                      </span>
                      <span className="text-xs font-bold text-zinc-950">
                        {savedProfile.businessName}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-zinc-500 font-medium">
                        WhatsApp
                      </span>
                      <span className="font-mono text-xs font-semibold text-zinc-800">
                        {savedProfile.whatsappNumber}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-zinc-500 font-medium">
                        Payout Bank
                      </span>
                      <span className="font-mono text-xs font-bold text-zinc-950">
                        {savedProfile.bankName} &middot;{" "}
                        {maskAccountNumber(savedProfile.accountNumber)}
                      </span>
                    </div>

                    {savedProfile.accountName && (
                      <div className="border-t border-zinc-200/70 pt-2 flex items-center justify-between">
                        <span className="text-[11px] text-zinc-500 font-medium">
                          {savedProfile.accountVerified
                            ? "Verified Account"
                            : savedProfile.accountIsTestFallback
                            ? "Test account (not verified)"
                            : "Payout details saved"}
                        </span>
                        <span
                          className={`text-[11px] font-bold truncate max-w-[200px] ${
                            savedProfile.accountVerified
                              ? "text-emerald-700"
                              : savedProfile.accountIsTestFallback
                              ? "text-amber-700"
                              : "text-zinc-700"
                          }`}
                        >
                          {savedProfile.accountName}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveProfile} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-zinc-700">
                      Store or Brand Name
                    </label>
                    <input
                      type="text"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Lagos Drips Store"
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs sm:text-sm text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Social Handle
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-zinc-400">
                          @
                        </span>
                        <input
                          type="text"
                          value={socialHandle}
                          onChange={(e) =>
                            setSocialHandle(e.target.value.replace(/^@/, ""))
                          }
                          placeholder="ig_handle"
                          className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-7 pr-3 text-xs sm:text-sm text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        WhatsApp Phone
                      </label>
                      <input
                        type="tel"
                        value={whatsappNumber}
                        onChange={(e) => setWhatsappNumber(e.target.value)}
                        placeholder="08012345678"
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs sm:text-sm font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Payout Bank
                      </label>
                      <select
                        value={sellerBankCode}
                        onChange={(e) => {
                          setSellerBankCode(e.target.value);
                          setResolvedAccountName(null);
                          setAccountVerified(false);
                          setAccountIsTestFallback(false);
                          setResolveError(null);
                        }}
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-xs sm:text-sm text-zinc-950 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      >
                        <option value="" disabled>
                          Select Bank
                        </option>
                        {NIGERIAN_BANKS.map((b) => (
                          <option key={b.code} value={b.code}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-bold text-zinc-700">
                        Account Number
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        value={sellerAccountNumber}
                        onChange={(e) => {
                          setSellerAccountNumber(
                            e.target.value.replace(/\D/g, "")
                          );
                          setResolvedAccountName(null);
                          setAccountVerified(false);
                          setAccountIsTestFallback(false);
                          setResolveError(null);
                        }}
                        placeholder="10-digit NUBAN"
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs sm:text-sm font-mono tabular-nums text-zinc-950 placeholder:text-zinc-400 outline-none focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                      />
                    </div>
                  </div>

                  {sellerBankCode && sellerAccountNumber.length === 10 && (
                    <div>
                      {resolving && (
                        <div className="flex items-center gap-2 rounded-lg bg-zinc-50 border border-zinc-200 p-2 text-xs text-zinc-600">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                          <span>Verifying account with Paystack...</span>
                        </div>
                      )}
                      {!resolving && resolvedAccountName && (
                        accountVerified ? (
                          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-xs font-bold text-emerald-700">
                            <Check className="h-3.5 w-3.5 text-emerald-600 stroke-[3]" />
                            <span className="truncate">
                              VERIFIED: {resolvedAccountName}
                            </span>
                          </div>
                        ) : accountIsTestFallback ? (
                          <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs font-bold text-amber-800">
                            <TriangleAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                            <span className="truncate">
                              Test account (not verified)
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 rounded-lg bg-zinc-50 border border-zinc-200 p-2 text-xs font-bold text-zinc-700">
                            <Check className="h-3.5 w-3.5 text-zinc-600 stroke-[3]" />
                            <span className="truncate">
                              Payout details saved
                            </span>
                          </div>
                        )
                      )}
                      {!resolving && resolveError && (
                        <div className="flex items-center gap-2 rounded-lg bg-rose-50 border border-rose-200 p-2 text-xs text-rose-700">
                          <TriangleAlert className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                          <span>{resolveError}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {profileError && (
                    <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-700">
                      <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>{profileError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-xs font-bold text-white transition"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Save Payout Profile</span>
                  </button>
                </form>
              )}
            </div>

            {/* Recent Escrow Orders List */}
            <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-sm font-extrabold tracking-tight text-zinc-950">
                    Recent Escrow Orders
                  </h2>
                </div>
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-zinc-700">
                  {combinedOrders.length}
                </span>
              </div>

              {combinedOrders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 text-center space-y-1.5">
                  <p className="text-xs font-bold text-zinc-800">
                    No escrow orders yet
                  </p>
                  <p className="text-xs text-zinc-500">
                    Use the AI Order Assistant to generate your first Paystack
                    escrow link.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-100">
                  {combinedOrders.map((order) => {
                    const ledgerMatch = ledgerOrders.find(
                      (o) => o.id === order.id
                    );
                    const payout = ledgerMatch
                      ? parsePayoutMetadata(ledgerMatch) ||
                        getOrderPayoutInfo(ledgerMatch.id)
                      : null;
                    const isSettled =
                      order.status === "FUNDS_RELEASED" &&
                      payout?.payout_status === "SETTLED";
                    const badge = getStatusBadgeConfig(order.status, isSettled);
                    const copyId = `recent-${order.id}`;

                    return (
                      <div
                        key={order.id}
                        className="py-3 first:pt-0 last:pb-0 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-zinc-950 truncate">
                              {order.itemTitle}
                            </p>
                            <p className="text-[11px] text-zinc-500 mt-0.5">
                              {order.buyerName || "Awaiting buyer checkout"}{" "}
                              &middot;{" "}
                              <span className="font-mono">
                                #{order.id.slice(0, 6)}
                              </span>
                            </p>
                          </div>

                          <div className="text-right shrink-0 space-y-1">
                            <div className="font-mono text-xs font-extrabold text-zinc-950 tabular-nums">
                              {formatNaira(order.amount)}
                            </div>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyText(copyId, order.buyerUrl)}
                            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-bold text-zinc-800 transition"
                          >
                            {copiedKey === copyId ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span className="text-emerald-700">
                                  Copied Link
                                </span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3 text-zinc-500" />
                                <span>Copy Escrow Link</span>
                              </>
                            )}
                          </button>

                          {(() => {
                            const localMatch = recentOrders.find(
                              (r) => r.orderId === order.id
                            );
                            return localMatch?.sellerUrl ? (
                              <a
                                href={localMatch.sellerUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 px-3 text-[11px] font-bold text-zinc-700 transition"
                              >
                                <span>Seller Console</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Existing Seller Payout & Balance Ledger Drawer */}
      <SellerDashboard
        isOpen={showSellerDashboard}
        onClose={() => setShowSellerDashboard(false)}
      />
    </div>
  );
}
