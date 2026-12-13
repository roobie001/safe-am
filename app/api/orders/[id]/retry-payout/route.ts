import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual } from "@/lib/crypto";
import { calculatePayoutAmounts } from "@/lib/fees";
import { executeEscrowPayout, type PayoutOrderRecord } from "@/lib/escrow-payout";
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
  let order: Record<string, unknown> & PayoutOrderRecord;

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
  const hasTransferCode = Boolean(
    currentPayout?.transfer_code?.trim() || order.transfer_code?.trim()
  );
  const isRecoverable =
    currentPayout?.payout_status === "FAILED" ||
    (currentPayout?.payout_status === "PROCESSING" && !hasTransferCode);

  if (!isRecoverable) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Payout can only be retried when FAILED or stuck PROCESSING without a transfer code.",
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
  const transferReference =
    currentPayout?.transfer_reference ||
    order.transfer_reference ||
    `payout_${order.id}`;

  // Atomic CAS claim on exact pre-claim product_name so concurrent retry/recovery
  // calls cannot trigger duplicate Paystack checks or transfers.
  const claimNonce = randomBytes(6).toString("hex");
  const processingMeta: PayoutMetadata & { claim_nonce: string } = {
    payout_status: "PROCESSING",
    transfer_reference: transferReference,
    amount: netNaira,
    updated_at: new Date().toISOString(),
    claim_nonce: claimNonce,
  };

  let claimQuery = admin
    .from("escrow_orders")
    .update({
      transfer_reference: transferReference,
      product_name: JSON.stringify(processingMeta),
    })
    .eq("id", order.id)
    .eq("status", "FUNDS_RELEASED");

  if (order.product_name != null) {
    claimQuery = claimQuery.eq("product_name", order.product_name);
  } else {
    claimQuery = claimQuery.is("product_name", null);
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

  return executeEscrowPayout({
    admin,
    order,
    claimedOrder,
    transferReference,
    verifyExistingFirst: true,
    preClaimProductName: order.product_name ?? null,
    logPrefix: "[retry-payout]",
  });
}
