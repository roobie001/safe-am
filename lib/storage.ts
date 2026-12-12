import type { PayoutMetadata } from "@/lib/supabase";

export interface SellerProfile {
  businessName: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  socialHandle: string;
  whatsappNumber: string;
  accountName?: string;
  accountVerified?: boolean;
  accountIsTestFallback?: boolean;
}

export interface BuyerProfile {
  fullName: string;
  phoneNumber: string;
  email: string;
  deliveryAddress: string;
  landmark?: string;
  refundBank?: string;
  refundAccountNumber?: string;
  saveDetails: boolean;
}

export interface DispatchInfo {
  riderPhone: string;
  trackingCode?: string;
  dispatchedAt: string;
}

export interface DisputeMessage {
  id: string;
  sender: "buyer" | "seller";
  text: string;
  timestamp: string;
}

export interface DisputeInfo {
  reason: string;
  notes: DisputeMessage[];
  evidenceImages: string[]; // base64 data URLs
  pausedAt: string;
  isResolved?: boolean;
}

export interface OrderTimestamps {
  depositedAt?: string;
  dispatchedAt?: string;
  releasedAt?: string;
}

export interface OrderDeliveryDetails {
  fullName: string;
  phoneNumber: string;
  deliveryAddress: string;
  landmark?: string;
}

const SELLER_PROFILE_KEY = "safeam_seller_profile";
const LEGACY_MEDIOPOINT_SELLER_PROFILE_KEY = "mediopoint_seller_profile";
const LEGACY_SELLER_PROFILE_KEY = "trustpay_seller_profile";
const BUYER_PROFILE_KEY = "safeam_buyer_profile";
const LEGACY_MEDIOPOINT_BUYER_PROFILE_KEY = "mediopoint_buyer_profile";
const LEGACY_BUYER_PROFILE_KEY = "trustpay_buyer_profile";

export function getSavedSellerProfile(): SellerProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(SELLER_PROFILE_KEY) ||
      localStorage.getItem(LEGACY_MEDIOPOINT_SELLER_PROFILE_KEY) ||
      localStorage.getItem(LEGACY_SELLER_PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSellerProfile(profile: SellerProfile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SELLER_PROFILE_KEY, JSON.stringify(profile));
  } catch (e) {
    console.warn("Failed to save seller profile:", e);
  }
}

export function getSavedBuyerProfile(): BuyerProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(BUYER_PROFILE_KEY) ||
      localStorage.getItem(LEGACY_MEDIOPOINT_BUYER_PROFILE_KEY) ||
      localStorage.getItem(LEGACY_BUYER_PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveBuyerProfile(profile: BuyerProfile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(BUYER_PROFILE_KEY, JSON.stringify(profile));
  } catch (e) {
    console.warn("Failed to save buyer profile:", e);
  }
}

export function saveOrderDeliveryDetails(orderId: string, details: OrderDeliveryDetails): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`safeam_delivery_${orderId}`, JSON.stringify(details));
  } catch (e) {
    console.warn("Failed to save order delivery details:", e);
  }
}

export function getOrderDeliveryDetails(orderId: string): OrderDeliveryDetails | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(`safeam_delivery_${orderId}`) ||
      localStorage.getItem(`mediopoint_delivery_${orderId}`) ||
      localStorage.getItem(`trustpay_delivery_${orderId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getOrderDispatchInfo(orderId: string): DispatchInfo | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(`safeam_dispatch_${orderId}`) ||
      localStorage.getItem(`mediopoint_dispatch_${orderId}`) ||
      localStorage.getItem(`trustpay_dispatch_${orderId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveOrderDispatchInfo(orderId: string, info: DispatchInfo): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`safeam_dispatch_${orderId}`, JSON.stringify(info));
  } catch (e) {
    console.warn("Failed to save dispatch info:", e);
  }
}

export function getOrderDisputeInfo(orderId: string): DisputeInfo | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(`safeam_dispute_${orderId}`) ||
      localStorage.getItem(`mediopoint_dispute_${orderId}`) ||
      localStorage.getItem(`trustpay_dispute_${orderId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveOrderDisputeInfo(orderId: string, info: DisputeInfo): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`safeam_dispute_${orderId}`, JSON.stringify(info));
  } catch (e) {
    console.warn("Failed to save dispute info:", e);
  }
}

export function getOrderTimestamps(orderId: string): OrderTimestamps {
  if (typeof window === "undefined") return {};
  try {
    const raw =
      localStorage.getItem(`safeam_timestamps_${orderId}`) ||
      localStorage.getItem(`mediopoint_timestamps_${orderId}`) ||
      localStorage.getItem(`trustpay_timestamps_${orderId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function updateOrderTimestamps(orderId: string, updates: Partial<OrderTimestamps>): void {
  if (typeof window === "undefined") return;
  try {
    const current = getOrderTimestamps(orderId);
    const updated = { ...current, ...updates };
    localStorage.setItem(`safeam_timestamps_${orderId}`, JSON.stringify(updated));
  } catch (e) {
    console.warn("Failed to update timestamps:", e);
  }
}

export function saveOrderPayoutInfo(orderId: string, info: PayoutMetadata): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`safeam_payout_${orderId}`, JSON.stringify(info));
  } catch (e) {
    console.warn("Failed to save order payout info:", e);
  }
}

export function getOrderPayoutInfo(orderId: string): PayoutMetadata | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(`safeam_payout_${orderId}`) ||
      localStorage.getItem(`mediopoint_payout_${orderId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveBuyerOrderSecret(orderId: string, secret: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`safeam_buyer_key_${orderId}`, secret);
  } catch (e) {
    console.warn("Failed to save buyer secret:", e);
  }
}

export function getBuyerOrderSecret(orderId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(`safeam_buyer_key_${orderId}`);
  } catch {
    return null;
  }
}

export interface StoredOrderKeyPair {
  orderId: string;
  sellerKey: string;
}

export function getSavedOrderSellerPairs(): StoredOrderKeyPair[] {
  if (typeof window === "undefined") return [];
  try {
    const raw =
      localStorage.getItem("safeam_recent_orders") ||
      localStorage.getItem("mediopoint_recent_orders") ||
      "[]";
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const pairs: StoredOrderKeyPair[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const orderId =
        typeof entry.orderId === "string" ? entry.orderId.trim() : "";
      let sellerKey =
        typeof entry.sellerKey === "string" ? entry.sellerKey.trim() : "";
      if (!sellerKey && typeof entry.sellerUrl === "string") {
        try {
          sellerKey =
            new URL(entry.sellerUrl, window.location.origin).searchParams.get(
              "key"
            )?.trim() || "";
        } catch {
          sellerKey = "";
        }
      }
      if (orderId && sellerKey) {
        pairs.push({ orderId, sellerKey });
      }
    }
    return pairs;
  } catch {
    return [];
  }
}
