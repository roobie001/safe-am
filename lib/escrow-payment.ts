import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isSha256Hex, safeEqual } from "@/lib/crypto";

type AdminClient = ReturnType<typeof getSupabaseAdmin>;

export type BuyerKeyHashResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Writes `buyer_key_hash` into `escrow_order_secrets` only when currently NULL.
 * Returns an error if the DB update fails or updates 0 rows, unless the exact
 * same hash is already stored for the order.
 */
export async function persistBuyerKeyHash(
  admin: AdminClient,
  orderId: string,
  buyerKeyHash: string
): Promise<BuyerKeyHashResult> {
  const normalizedHash = buyerKeyHash.toLowerCase();

  const { data: updatedSecret, error: updateError } = await admin
    .from("escrow_order_secrets")
    .update({ buyer_key_hash: normalizedHash })
    .eq("order_id", orderId)
    .is("buyer_key_hash", null)
    .select("buyer_key_hash")
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      status: 500,
      error: "Failed to store buyer authorization key.",
    };
  }

  if (updatedSecret?.buyer_key_hash) {
    return { ok: true };
  }

  const { data: existingSecret, error: fetchError } = await admin
    .from("escrow_order_secrets")
    .select("buyer_key_hash")
    .eq("order_id", orderId)
    .maybeSingle();

  if (fetchError) {
    return {
      ok: false,
      status: 500,
      error: "Failed to verify buyer authorization key.",
    };
  }

  if (
    existingSecret?.buyer_key_hash &&
    safeEqual(existingSecret.buyer_key_hash.toLowerCase(), normalizedHash)
  ) {
    return { ok: true };
  }

  if (existingSecret?.buyer_key_hash) {
    return {
      ok: false,
      status: 409,
      error: "A different buyer authorization key is already recorded for this order.",
    };
  }

  return {
    ok: false,
    status: 500,
    error: "Buyer authorization record could not be updated.",
  };
}

/**
 * Handles retries when an order is already HELD_IN_ESCROW.
 * If `buyer_key_hash` is missing in `escrow_order_secrets`, backfills it from
 * the Paystack-verified metadata of the transaction that actually paid the order
 * (`order.paystack_reference === reference`).
 */
export async function ensureHeldOrderBuyerKeyHash(
  admin: AdminClient,
  order: { id: string; paystack_reference: string | null },
  reference: string | undefined,
  rawBuyerKeyHash: unknown
): Promise<BuyerKeyHashResult> {
  const { data: secretRow, error: secretFetchError } = await admin
    .from("escrow_order_secrets")
    .select("buyer_key_hash")
    .eq("order_id", order.id)
    .maybeSingle();

  if (secretFetchError) {
    return {
      ok: false,
      status: 500,
      error: "Unable to check buyer authorization record.",
    };
  }

  if (secretRow?.buyer_key_hash) {
    if (order.paystack_reference && reference && order.paystack_reference !== reference) {
      return {
        ok: false,
        status: 409,
        error: "Transaction reference does not match the payment that funded this order.",
      };
    }
    if (
      isSha256Hex(rawBuyerKeyHash) &&
      !safeEqual(
        rawBuyerKeyHash.toLowerCase(),
        secretRow.buyer_key_hash.toLowerCase()
      )
    ) {
      return {
        ok: false,
        status: 409,
        error: "Transaction buyer authorization does not match this order.",
      };
    }
    return { ok: true };
  }

  if (!order.paystack_reference || !reference || order.paystack_reference !== reference) {
    return {
      ok: false,
      status: 409,
      error: "Transaction reference does not match the payment that funded this order.",
    };
  }

  if (!isSha256Hex(rawBuyerKeyHash)) {
    return {
      ok: false,
      status: 409,
      error: "Verified transaction is missing buyer authorization metadata.",
    };
  }

  return persistBuyerKeyHash(admin, order.id, rawBuyerKeyHash.toLowerCase());
}
