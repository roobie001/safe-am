import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isSha256Hex } from "@/lib/crypto";
import {
  ensureHeldOrderBuyerKeyHash,
  persistBuyerKeyHash,
} from "@/lib/escrow-payment";
import { calculatePayoutAmounts } from "@/lib/fees";
import type { PayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

interface PaystackWebhookEvent {
  event: string;
  data: {
    reference?: string;
    paid_at?: string | null;
    transferred_at?: string | null;
    transfer_code?: string;
    amount?: number;
    currency?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      buyer_name?: string;
      buyer_phone?: string;
      delivery_address?: string;
      buyer_key_hash?: string;
    } | null;
  };
}

function isValidSignature(rawBody: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");
  const signatureBuffer = Buffer.from(signature, "utf8");
  if (expectedBuffer.length !== signatureBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, signatureBuffer);
}

export async function POST(request: NextRequest) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    console.error("[paystack webhook] PAYSTACK_SECRET_KEY is not configured.");
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature");

  if (!signature || !isValidSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: PaystackWebhookEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();

  // 1. Charge Success (Buyer Paid into Escrow Vault)
  if (event.event === "charge.success") {
    const { reference, paid_at, amount, currency, metadata } = event.data;
    const orderId = metadata?.order_id;

    if (!orderId) {
      console.warn(
        `[paystack webhook] charge.success with no metadata.order_id (ref=${reference})`
      );
      return NextResponse.json({ received: true }, { status: 200 });
    }

    try {
      const { data: order, error: orderFetchError } = await admin
        .from("escrow_orders")
        .select("id, amount, delivery_fee, status, paystack_reference")
        .eq("id", orderId)
        .maybeSingle();

      if (orderFetchError) {
        console.error(`[paystack webhook] charge.success load error (${orderId}):`, orderFetchError.message);
        return NextResponse.json({ error: "Unable to load order" }, { status: 500 });
      }
      if (!order) {
        console.warn(`[paystack webhook] charge.success order not found (${orderId})`);
        return NextResponse.json({ received: true }, { status: 200 });
      }

      const expectedKobo = Math.round(
        (Number(order.amount) + Number(order.delivery_fee || 0)) * 100
      );

      if (currency !== "NGN" || amount !== expectedKobo) {
        console.warn(
          `[paystack webhook] charge.success mismatch for order ${orderId}: currency=${currency} amount=${amount} expected=${expectedKobo}`
        );
        return NextResponse.json({ received: true }, { status: 200 });
      }

      if (order.status === "HELD_IN_ESCROW") {
        const heldResult = await ensureHeldOrderBuyerKeyHash(
          admin,
          order,
          reference,
          metadata?.buyer_key_hash
        );
        if (!heldResult.ok) {
          return NextResponse.json(
            { error: heldResult.error },
            { status: heldResult.status }
          );
        }
        return NextResponse.json({ received: true }, { status: 200 });
      }

      if (order.status !== "PENDING_PAYMENT") {
        return NextResponse.json({ received: true }, { status: 200 });
      }

      const buyerKeyHashRaw = metadata?.buyer_key_hash;
      if (!isSha256Hex(buyerKeyHashRaw)) {
        console.warn(
          `[paystack webhook] charge.success missing valid buyer_key_hash for order ${orderId}`
        );
        return NextResponse.json(
          { error: "Verified transaction is missing buyer authorization metadata" },
          { status: 409 }
        );
      }
      const buyerKeyHash = buyerKeyHashRaw.toLowerCase();

      const metaBuyerName =
        typeof metadata?.buyer_name === "string"
          ? metadata.buyer_name.trim() || null
          : null;
      const metaBuyerPhone =
        typeof metadata?.buyer_phone === "string"
          ? metadata.buyer_phone.trim() || null
          : null;
      const metaDeliveryAddress =
        typeof metadata?.delivery_address === "string"
          ? metadata.delivery_address.trim() || null
          : null;

      const { data, error } = await admin
        .from("escrow_orders")
        .update({
          status: "HELD_IN_ESCROW",
          paystack_reference: reference || null,
          paid_at: paid_at || new Date().toISOString(),
          ...(metaBuyerName ? { buyer_name: metaBuyerName } : {}),
          ...(metaBuyerPhone ? { buyer_phone: metaBuyerPhone } : {}),
          ...(metaDeliveryAddress ? { delivery_address: metaDeliveryAddress } : {}),
        })
        .eq("id", orderId)
        .eq("status", "PENDING_PAYMENT")
        .select("id")
        .maybeSingle();

      if (error) {
        console.error(`[paystack webhook] failed to update order ${orderId}:`, error.message);
        return NextResponse.json({ error: "Unable to update order" }, { status: 500 });
      }
      if (!data) {
        const { data: latest } = await admin
          .from("escrow_orders")
          .select("id, status, paystack_reference")
          .eq("id", orderId)
          .maybeSingle();

        if (latest?.status === "HELD_IN_ESCROW") {
          const heldResult = await ensureHeldOrderBuyerKeyHash(
            admin,
            latest,
            reference,
            buyerKeyHash
          );
          if (!heldResult.ok) {
            return NextResponse.json(
              { error: heldResult.error },
              { status: heldResult.status }
            );
          }
          return NextResponse.json({ received: true }, { status: 200 });
        }
        return NextResponse.json({ received: true }, { status: 200 });
      }

      const secretResult = await persistBuyerKeyHash(admin, orderId, buyerKeyHash);
      if (!secretResult.ok) {
        console.error(
          `[paystack webhook] failed to store buyer_key_hash for ${orderId}: ${secretResult.error}`
        );
        return NextResponse.json(
          { error: secretResult.error },
          { status: secretResult.status }
        );
      }

      console.log(
        `[paystack webhook] order ${orderId} funded. ref=${reference} paid_at=${paid_at ?? "unknown"}`
      );
    } catch (error) {
      console.error(`[paystack webhook] server error updating order ${orderId}:`, error);
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }
  }

  // 2. Transfer Success (Seller Payout Settled to Bank via NIP)
  if (event.event === "transfer.success") {
    const { reference, transfer_code, transferred_at, amount } = event.data;
    const ref = reference || "";

    // Payout reference format is payout_${orderId}
    const orderId = ref.startsWith("payout_") ? ref.replace("payout_", "") : null;

    try {
      let orderQuery = admin.from("escrow_orders").select("*");
      if (orderId) {
        orderQuery = orderQuery.eq("id", orderId);
      } else if (ref) {
        orderQuery = orderQuery.ilike("product_name", `%${ref}%`);
      }

      const { data: order, error } = await orderQuery.maybeSingle();

      if (error || !order) {
        console.warn(
          `[paystack webhook] transfer.success: no matching order found for ref=${ref}`
        );
        return NextResponse.json({ received: true }, { status: 200 });
      }

      let existingMeta: Partial<PayoutMetadata> = {};
      if (order.product_name) {
        try {
          existingMeta = JSON.parse(order.product_name);
        } catch {}
      }

      const { netKobo, netNaira } = calculatePayoutAmounts(
        order.amount,
        order.delivery_fee
      );
      if (typeof amount === "number" && Number.isFinite(amount) && amount !== netKobo) {
        console.warn(
          `[paystack webhook] transfer.success amount mismatch for order ${order.id}: got=${amount} expected=${netKobo}`
        );
      }
      const payoutAmountNaira =
        typeof amount === "number" && Number.isFinite(amount)
          ? Math.round(amount) / 100
          : netNaira;

      const updatedPayout: PayoutMetadata = {
        ...existingMeta,
        payout_status: "SETTLED",
        transfer_code: transfer_code || existingMeta.transfer_code,
        transfer_reference: ref || existingMeta.transfer_reference,
        amount: payoutAmountNaira,
        settled_at: transferred_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      await admin
        .from("escrow_orders")
        .update({
          product_name: JSON.stringify(updatedPayout),
        })
        .eq("id", order.id);

      console.log(`[paystack webhook] order ${order.id} payout SETTLED via webhook.`);
    } catch (err) {
      console.error("[paystack webhook] transfer.success error:", err);
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }
  }

  // 3. Transfer Failed / Reversed
  if (event.event === "transfer.failed" || event.event === "transfer.reversed") {
    const { reference, transfer_code, reason } = event.data;
    const ref = reference || "";
    const orderId = ref.startsWith("payout_") ? ref.replace("payout_", "") : null;

    try {
      let orderQuery = admin.from("escrow_orders").select("*");
      if (orderId) {
        orderQuery = orderQuery.eq("id", orderId);
      } else if (ref) {
        orderQuery = orderQuery.ilike("product_name", `%${ref}%`);
      }

      const { data: order } = await orderQuery.maybeSingle();

      if (order) {
        let existingMeta: Partial<PayoutMetadata> = {};
        if (order.product_name) {
          try {
            existingMeta = JSON.parse(order.product_name);
          } catch {}
        }

        const { netNaira } = calculatePayoutAmounts(
          order.amount,
          order.delivery_fee
        );

        const updatedPayout: PayoutMetadata = {
          ...existingMeta,
          payout_status: "FAILED",
          transfer_code: transfer_code || existingMeta.transfer_code,
          transfer_reference: ref || existingMeta.transfer_reference,
          amount: existingMeta.amount ?? netNaira,
          failure_reason: reason || "Transfer failed or was reversed by bank.",
          updated_at: new Date().toISOString(),
        };

        await admin
          .from("escrow_orders")
          .update({
            product_name: JSON.stringify(updatedPayout),
          })
          .eq("id", order.id);

        console.warn(`[paystack webhook] order ${order.id} payout marked FAILED: ${reason}`);
      }
    } catch (err) {
      console.error("[paystack webhook] transfer failed handler error:", err);
    }
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
