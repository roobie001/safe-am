import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual, sha256Hex } from "@/lib/crypto";

export const runtime = "nodejs";

const DISPUTABLE_STATUSES = ["HELD_IN_ESCROW", "DISPATCHED"];

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let body: { buyerKey?: string } = {};
  try {
    body = await request.json();
  } catch {
    // Optional when x-buyer-key header is sent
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

  try {
    const admin = getSupabaseAdmin();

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

    const { data: existing, error: fetchError } = await admin
      .from("escrow_orders")
      .select("id, status")
      .eq("id", id)
      .maybeSingle();

    if (fetchError || !existing) {
      return NextResponse.json(
        { success: false, error: "Order not found." },
        { status: 404 }
      );
    }

    if (existing.status === "DISPUTED") {
      const { data: currentOrder } = await admin
        .from("escrow_orders")
        .select(
          "id, item_title, amount, delivery_fee, delivery_note, seller_name, buyer_name, buyer_phone, delivery_address, rider_phone, tracking_code, status, paystack_reference, paid_at, transfer_reference, created_at"
        )
        .eq("id", id)
        .maybeSingle();

      return NextResponse.json({ success: true, order: currentOrder });
    }

    if (!DISPUTABLE_STATUSES.includes(existing.status)) {
      return NextResponse.json(
        {
          success: false,
          error: `Order cannot be disputed from status ${existing.status}.`,
        },
        { status: 409 }
      );
    }

    const { data: updated, error: updateError } = await admin
      .from("escrow_orders")
      .update({ status: "DISPUTED" })
      .eq("id", id)
      .in("status", DISPUTABLE_STATUSES)
      .select(
        "id, item_title, amount, delivery_fee, delivery_note, seller_name, buyer_name, buyer_phone, delivery_address, rider_phone, tracking_code, status, paystack_reference, paid_at, transfer_reference, created_at"
      )
      .maybeSingle();

    if (updateError) {
      console.error(`[dispute] failed for ${id}:`, updateError.message);
      return NextResponse.json(
        { success: false, error: "Unable to pause payout for dispute." },
        { status: 500 }
      );
    }

    if (!updated) {
      return NextResponse.json(
        { success: false, error: "Order status changed before dispute could be opened." },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true, order: updated });
  } catch (error) {
    console.error(`[dispute] server error for ${id}:`, error);
    return NextResponse.json(
      { success: false, error: "Unable to raise dispute." },
      { status: 500 }
    );
  }
}
