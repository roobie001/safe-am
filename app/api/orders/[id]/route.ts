import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual, sha256Hex } from "@/lib/crypto";
import { maskAccountNumber } from "@/lib/banks";
import { parsePayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { success: false, error: "Order not found." },
      { status: 404 }
    );
  }

  const buyerKey = request.headers.get("x-buyer-key")?.trim() || "";
  const sellerKey = request.headers.get("x-seller-key")?.trim() || "";

  try {
    const admin = getSupabaseAdmin();

    const { data: order, error: orderError } = await admin
      .from("escrow_orders")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (orderError) {
      console.error("[GET /api/orders/[id]] DB error:", orderError.message);
      return NextResponse.json(
        { success: false, error: "Unable to load order." },
        { status: 500 }
      );
    }

    if (!order) {
      return NextResponse.json(
        { success: false, error: "Order not found." },
        { status: 404 }
      );
    }

    let isSeller = false;
    let isBuyer = false;
    let buyerKeySaved = false;

    const { data: secrets, error: secretsError } = await admin
      .from("escrow_order_secrets")
      .select("seller_secret_key, buyer_key_hash")
      .eq("order_id", id)
      .maybeSingle();

    if (secretsError) {
      console.error("[GET /api/orders/[id]] secrets error:", secretsError.message);
      return NextResponse.json(
        { success: false, error: "Unable to load order." },
        { status: 500 }
      );
    }

    if (secrets) {
      buyerKeySaved = Boolean(secrets.buyer_key_hash);
      if (sellerKey && secrets.seller_secret_key) {
        isSeller = safeEqual(sellerKey, secrets.seller_secret_key);
      }
      if (buyerKey && secrets.buyer_key_hash) {
        const presentedHash = sha256Hex(buyerKey);
        isBuyer = safeEqual(
          presentedHash,
          secrets.buyer_key_hash.toLowerCase()
        );
      }
    }

    // Public view: strictly only what a buyer needs before paying.
    // Never return seller_account_number, seller_bank_code, or secrets.
    const baseOrder = {
      id: order.id,
      item_title: order.item_title,
      amount: order.amount,
      delivery_fee: order.delivery_fee ?? 0,
      delivery_note: order.delivery_note ?? null,
      seller_name: order.seller_name,
      status: order.status,
      created_at: order.created_at,
    };

    if (isSeller) {
      return NextResponse.json(
        {
          success: true,
          role: "seller",
          buyer_key_saved: buyerKeySaved,
          order: {
            ...baseOrder,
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
            paystack_reference: order.paystack_reference ?? null,
            paid_at: order.paid_at ?? null,
            transfer_code: order.transfer_code ?? null,
            transfer_reference: order.transfer_reference ?? null,
            payout: parsePayoutMetadata(order),
          },
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (isBuyer) {
      return NextResponse.json(
        {
          success: true,
          role: "buyer",
          buyer_key_saved: true,
          order: {
            ...baseOrder,
            buyer_name: order.buyer_name ?? null,
            buyer_phone: order.buyer_phone ?? null,
            delivery_address: order.delivery_address ?? null,
            rider_phone: order.rider_phone ?? null,
            tracking_code: order.tracking_code ?? null,
            paystack_reference: order.paystack_reference ?? null,
            paid_at: order.paid_at ?? null,
            transfer_reference: order.transfer_reference ?? null,
          },
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        role: "public",
        buyer_key_saved: buyerKeySaved,
        order: baseOrder,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[GET /api/orders/[id]] error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to load order." },
      { status: 500 }
    );
  }
}
