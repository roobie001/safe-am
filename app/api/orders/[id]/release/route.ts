import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual, sha256Hex } from "@/lib/crypto";
import { calculatePayoutAmounts } from "@/lib/fees";
import { executeEscrowPayout, type PayoutOrderRecord } from "@/lib/escrow-payout";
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
  let order: Record<string, unknown> & PayoutOrderRecord;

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

  const { netNaira } = calculatePayoutAmounts(order.amount, order.delivery_fee);
  const transferReference = `payout_${order.id}`;

  // Atomically claim the order BEFORE running test-mode or Paystack transfer logic
  // so two simultaneous release requests can trigger at most one payout.
  const claimMeta: PayoutMetadata = {
    payout_status: "PROCESSING",
    transfer_reference: transferReference,
    amount: netNaira,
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

  return executeEscrowPayout({
    admin,
    order,
    claimedOrder,
    transferReference,
    verifyExistingFirst: false,
    logPrefix: "[release]",
  });
}
