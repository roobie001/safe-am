import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual } from "@/lib/crypto";
import { maskAccountNumber } from "@/lib/banks";
import { parsePayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let body: {
    sellerKey?: unknown;
    riderPhone?: unknown;
    trackingCode?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request body." },
      { status: 400 }
    );
  }

  const sellerKey =
    request.headers.get("x-seller-key")?.trim() ||
    (typeof body.sellerKey === "string" ? body.sellerKey.trim() : "");

  if (!sellerKey) {
    return NextResponse.json(
      { success: false, error: "Seller authorization is required." },
      { status: 403 }
    );
  }

  const rawRiderPhone =
    typeof body.riderPhone === "string" ? body.riderPhone.trim() : "";
  if (
    body.riderPhone !== undefined &&
    body.riderPhone !== null &&
    typeof body.riderPhone !== "string"
  ) {
    return NextResponse.json(
      { success: false, error: "Invalid rider phone number." },
      { status: 400 }
    );
  }
  const riderPhone = rawRiderPhone.length > 0 ? rawRiderPhone : null;
  const trackingCode =
    typeof body.trackingCode === "string" && body.trackingCode.trim().length > 0
      ? body.trackingCode.trim()
      : null;

  try {
    const admin = getSupabaseAdmin();
    const { data: secret, error: secretError } = await admin
      .from("escrow_order_secrets")
      .select("seller_secret_key")
      .eq("order_id", id)
      .maybeSingle();
    if (secretError) throw secretError;
    if (!secret || !safeEqual(sellerKey, secret.seller_secret_key)) {
      return NextResponse.json(
        { success: false, error: "Invalid seller authorization." },
        { status: 403 }
      );
    }

    const { data: order, error } = await admin
      .from("escrow_orders")
      .update({
        status: "DISPATCHED",
        rider_phone: riderPhone,
        tracking_code: trackingCode,
      })
      .eq("id", id)
      .eq("status", "HELD_IN_ESCROW")
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!order) {
      return NextResponse.json(
        { success: false, error: "Order is not ready to dispatch." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      order: {
        id: order.id,
        item_title: order.item_title,
        amount: order.amount,
        delivery_fee: order.delivery_fee ?? 0,
        delivery_note: order.delivery_note ?? null,
        seller_name: order.seller_name,
        seller_phone: order.seller_phone,
        seller_bank: order.seller_bank ?? null,
        seller_account_masked: order.seller_account_number
          ? maskAccountNumber(order.seller_account_number)
          : null,
        buyer_name: order.buyer_name ?? null,
        buyer_phone: order.buyer_phone ?? null,
        delivery_address: order.delivery_address ?? null,
        rider_phone: order.rider_phone ?? null,
        tracking_code: order.tracking_code ?? null,
        status: order.status,
        paystack_reference: order.paystack_reference ?? null,
        paid_at: order.paid_at ?? null,
        transfer_code: order.transfer_code ?? null,
        transfer_reference: order.transfer_reference ?? null,
        payout: parsePayoutMetadata(order),
        created_at: order.created_at,
      },
    });
  } catch (error) {
    console.error(`[dispatch] failed for order ${id}:`, error);
    return NextResponse.json(
      { success: false, error: "Unable to update order status." },
      { status: 500 }
    );
  }
}
