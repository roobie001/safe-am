import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  PaystackError,
  createTransferRecipient,
  initiateTransfer,
  verifyTransfer,
} from "@/lib/paystack";
import { safeEqual } from "@/lib/crypto";
import { BRAND_NAME } from "@/lib/constants";
import { parsePayoutMetadata, type PayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let body: { sellerKey?: string } = {};
  try {
    body = await request.json();
  } catch {
    // Optional when x-seller-key header is sent
  }

  const sellerKey =
    request.headers.get("x-seller-key")?.trim() ||
    (typeof body.sellerKey === "string" ? body.sellerKey.trim() : "");

  if (!sellerKey) {
    return NextResponse.json(
      { success: false, error: "Seller authorization key is required." },
      { status: 403 }
    );
  }

  let admin: ReturnType<typeof getSupabaseAdmin>;
  let order: {
    id: string;
    status: string;
    item_title: string;
    amount: number;
    delivery_fee: number;
    seller_bank_code: string | null;
    seller_account_number: string | null;
    seller_name: string | null;
    product_name: string | null;
    transfer_reference: string | null;
  };

  try {
    admin = getSupabaseAdmin();

    const { data: secretRow, error: secretError } = await admin
      .from("escrow_order_secrets")
      .select("seller_secret_key")
      .eq("order_id", id)
      .maybeSingle();

    if (
      secretError ||
      !secretRow?.seller_secret_key ||
      !safeEqual(sellerKey, secretRow.seller_secret_key)
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid seller authorization." },
        { status: 403 }
      );
    }

    const { data, error: fetchError } = await admin
      .from("escrow_orders")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (fetchError || !data) {
      return NextResponse.json(
        { success: false, error: "Order not found." },
        { status: 404 }
      );
    }
    order = data;
  } catch (error) {
    console.error("[retry-payout] server error:", error);
    return NextResponse.json(
      { success: false, error: "Server is not configured to process payouts yet." },
      { status: 500 }
    );
  }

  if (order.status !== "FUNDS_RELEASED") {
    return NextResponse.json(
      {
        success: false,
        error: "Payout retry is only allowed after buyer release.",
      },
      { status: 409 }
    );
  }

  const currentPayout = parsePayoutMetadata(order);
  if (!currentPayout || currentPayout.payout_status !== "FAILED") {
    return NextResponse.json(
      {
        success: false,
        error: "Payout can only be retried when its status is FAILED.",
      },
      { status: 409 }
    );
  }

  if (
    !order.seller_bank_code ||
    !order.seller_account_number ||
    !order.seller_name
  ) {
    return NextResponse.json(
      { success: false, error: "Seller payout details are incomplete." },
      { status: 422 }
    );
  }

  const grossAmount = Number(order.amount) + Number(order.delivery_fee || 0);
  const amountKobo = Math.round(grossAmount * 100);
  const transferReference =
    currentPayout.transfer_reference ||
    order.transfer_reference ||
    `payout_${order.id}`;

  // Atomic CAS claim on the exact FAILED product_name payload so concurrent
  // retry calls cannot trigger duplicate transfers.
  const processingMeta: PayoutMetadata = {
    payout_status: "PROCESSING",
    transfer_reference: transferReference,
    amount: grossAmount,
    updated_at: new Date().toISOString(),
  };

  let claimQuery = admin
    .from("escrow_orders")
    .update({
      transfer_reference: transferReference,
      product_name: JSON.stringify(processingMeta),
    })
    .eq("id", order.id)
    .eq("status", "FUNDS_RELEASED");

  if (order.product_name !== null) {
    claimQuery = claimQuery.eq("product_name", order.product_name);
  }

  const { data: claimedOrder, error: claimError } = await claimQuery
    .select("*")
    .maybeSingle();

  if (claimError) {
    console.error(
      `[retry-payout] atomic claim failed for ${order.id}:`,
      claimError.message
    );
    return NextResponse.json(
      { success: false, error: "Failed to claim payout retry." },
      { status: 500 }
    );
  }

  if (!claimedOrder) {
    return NextResponse.json(
      {
        success: false,
        error: "Payout retry is already in progress or completed.",
      },
      { status: 409 }
    );
  }

  // Check Paystack first in case an earlier timed-out request actually succeeded.
  try {
    const existing = await verifyTransfer(transferReference);
    const existingStatus = existing.data.status?.toLowerCase();
    if (existingStatus && existingStatus !== "failed" && existingStatus !== "reversed") {
      const resolvedStatus: PayoutMetadata["payout_status"] =
        existingStatus === "success" ? "SETTLED" : "PROCESSING";
      const existingMeta: PayoutMetadata = {
        payout_status: resolvedStatus,
        transfer_code: existing.data.transfer_code,
        transfer_reference: existing.data.reference ?? transferReference,
        amount: grossAmount,
        ...(resolvedStatus === "SETTLED"
          ? {
              settled_at:
                existing.data.transferred_at || new Date().toISOString(),
            }
          : {}),
        updated_at: new Date().toISOString(),
      };

      const { data: updated } = await admin
        .from("escrow_orders")
        .update({
          transfer_code: existing.data.transfer_code,
          transfer_reference: existingMeta.transfer_reference,
          product_name: JSON.stringify(existingMeta),
        })
        .eq("id", order.id)
        .select("*")
        .maybeSingle();

      return NextResponse.json({
        success: true,
        order: updated ?? claimedOrder,
        payout: existingMeta,
      });
    }
  } catch {
    // No existing non-failed transfer on Paystack; proceed to initiate transfer.
  }

  try {
    const recipient = await createTransferRecipient({
      name: order.seller_name,
      account_number: order.seller_account_number,
      bank_code: order.seller_bank_code,
    });

    const transfer = await initiateTransfer({
      amount: amountKobo,
      recipient: recipient.data.recipient_code,
      reference: transferReference,
      reason: `${BRAND_NAME} Escrow Payout - ${String(order.item_title)}`,
    });

    const transferCode = transfer.data.transfer_code;
    const finalTransferRef = transfer.data.reference ?? transferReference;

    const payoutMeta: PayoutMetadata = {
      payout_status: "PROCESSING",
      transfer_code: transferCode,
      transfer_reference: finalTransferRef,
      amount: grossAmount,
      updated_at: new Date().toISOString(),
    };

    const { data: updated } = await admin
      .from("escrow_orders")
      .update({
        transfer_code: transferCode,
        transfer_reference: finalTransferRef,
        product_name: JSON.stringify(payoutMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    return NextResponse.json({
      success: true,
      order: updated ?? claimedOrder,
      transfer_code: transferCode,
      transfer_reference: finalTransferRef,
      payout: payoutMeta,
    });
  } catch (error) {
    const message =
      error instanceof PaystackError
        ? error.message
        : error instanceof Error
        ? error.message
        : "Retry transfer failed.";

    const failedMeta: PayoutMetadata = {
      payout_status: "FAILED",
      transfer_reference: transferReference,
      amount: grossAmount,
      failure_reason: message,
      updated_at: new Date().toISOString(),
    };

    const { data: failedOrder } = await admin
      .from("escrow_orders")
      .update({
        product_name: JSON.stringify(failedMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    return NextResponse.json(
      {
        success: false,
        error: message,
        order: failedOrder ?? claimedOrder,
        payout: failedMeta,
      },
      { status: 502 }
    );
  }
}
