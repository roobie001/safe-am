import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  PaystackError,
  createTransferRecipient,
  initiateTransfer,
  verifyTransfer,
} from "@/lib/paystack";
import { safeEqual, sha256Hex } from "@/lib/crypto";
import { BRAND_NAME } from "@/lib/constants";
import type { PayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

const RELEASABLE_STATUSES = ["DISPATCHED", "DISPUTED"];

interface ReleaseBody {
  buyerKey?: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let body: ReleaseBody = {};
  try {
    body = await request.json();
  } catch {
    // Body is optional when x-buyer-key header is provided
  }

  const buyerKey =
    request.headers.get("x-buyer-key")?.trim() ||
    (typeof body.buyerKey === "string" ? body.buyerKey.trim() : "");

  if (!buyerKey) {
    return NextResponse.json(
      { success: false, error: "Buyer authorization key is required." },
      { status: 403 }
    );
  }

  let admin: ReturnType<typeof getSupabaseAdmin>;
  let order: Record<string, unknown> & {
    id: string;
    status: string;
    item_title: string;
    amount: number;
    delivery_fee: number;
    seller_bank_code: string | null;
    seller_account_number: string | null;
    seller_name: string | null;
  };

  try {
    admin = getSupabaseAdmin();

    const { data: secretRow, error: secretError } = await admin
      .from("escrow_order_secrets")
      .select("buyer_key_hash")
      .eq("order_id", id)
      .maybeSingle();

    if (secretError || !secretRow?.buyer_key_hash) {
      return NextResponse.json(
        { success: false, error: "Invalid buyer authorization key." },
        { status: 403 }
      );
    }

    const presentedHash = sha256Hex(buyerKey);
    if (!safeEqual(presentedHash, secretRow.buyer_key_hash.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Invalid buyer authorization key." },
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
    console.error("[release] server error:", error);
    return NextResponse.json(
      { success: false, error: "Server is not configured to process payouts yet." },
      { status: 500 }
    );
  }

  if (!RELEASABLE_STATUSES.includes(order.status)) {
    return NextResponse.json(
      {
        success: false,
        error: `Order cannot be released from status ${order.status}.`,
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
  const transferReference = `payout_${order.id}`;

  // Atomically claim the order BEFORE calling Paystack transfer so two
  // simultaneous release requests can trigger at most one payout.
  const claimMeta: PayoutMetadata = {
    payout_status: "PROCESSING",
    transfer_reference: transferReference,
    amount: grossAmount,
    updated_at: new Date().toISOString(),
  };

  const { data: claimedOrder, error: claimError } = await admin
    .from("escrow_orders")
    .update({
      status: "FUNDS_RELEASED",
      transfer_reference: transferReference,
      product_name: JSON.stringify(claimMeta),
    })
    .eq("id", order.id)
    .in("status", RELEASABLE_STATUSES)
    .select("*")
    .maybeSingle();

  if (claimError) {
    console.error(`[release] atomic claim failed for ${order.id}:`, claimError.message);
    return NextResponse.json(
      { success: false, error: "Failed to claim order for release." },
      { status: 500 }
    );
  }

  if (!claimedOrder) {
    return NextResponse.json(
      {
        success: false,
        error: "Order release is already in progress or has completed.",
      },
      { status: 409 }
    );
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

    const { data: updated, error: updateError } = await admin
      .from("escrow_orders")
      .update({
        transfer_code: transferCode,
        transfer_reference: finalTransferRef,
        product_name: JSON.stringify(payoutMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    if (updateError || !updated) {
      console.error(
        `[release] transfer ${transferCode} initiated for order ${order.id} but DB update failed:`,
        updateError?.message
      );
      return NextResponse.json({
        success: true,
        order: claimedOrder,
        transfer_code: transferCode,
        transfer_reference: finalTransferRef,
        payout: payoutMeta,
      });
    }

    return NextResponse.json({
      success: true,
      order: updated,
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
        : "Failed to initiate payout.";

    // If transfer timed out or returned a 5xx, check Paystack with the deterministic
    // payout_<orderId> reference so we neither lose nor repeat an accepted transfer.
    const isAmbiguousTimeout =
      !(error instanceof PaystackError) || error.status >= 500;

    if (isAmbiguousTimeout) {
      try {
        const verified = await verifyTransfer(transferReference);
        const existingStatus = verified.data.status?.toLowerCase();
        const resolvedStatus: PayoutMetadata["payout_status"] =
          existingStatus === "success"
            ? "SETTLED"
            : existingStatus === "failed" || existingStatus === "reversed"
            ? "FAILED"
            : "PROCESSING";

        const recoveredMeta: PayoutMetadata = {
          payout_status: resolvedStatus,
          transfer_code: verified.data.transfer_code,
          transfer_reference: verified.data.reference ?? transferReference,
          amount: grossAmount,
          ...(resolvedStatus === "SETTLED"
            ? {
                settled_at:
                  verified.data.transferred_at || new Date().toISOString(),
              }
            : {}),
          ...(resolvedStatus === "FAILED"
            ? { failure_reason: "Paystack transfer failed or was reversed." }
            : {}),
          updated_at: new Date().toISOString(),
        };

        const { data: recoveredOrder } = await admin
          .from("escrow_orders")
          .update({
            transfer_code: verified.data.transfer_code,
            transfer_reference: recoveredMeta.transfer_reference,
            product_name: JSON.stringify(recoveredMeta),
          })
          .eq("id", order.id)
          .select("*")
          .maybeSingle();

        if (resolvedStatus !== "FAILED") {
          return NextResponse.json({
            success: true,
            order: recoveredOrder ?? claimedOrder,
            transfer_code: verified.data.transfer_code,
            transfer_reference: recoveredMeta.transfer_reference,
            payout: recoveredMeta,
          });
        }
      } catch {
        // verifyTransfer failed or 404'd — mark FAILED below so seller can retry safely
      }
    }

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
        transfer_reference: transferReference,
        product_name: JSON.stringify(failedMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    console.error(`[release] payout failed for order ${order.id}:`, message);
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
