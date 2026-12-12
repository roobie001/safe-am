import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual } from "@/lib/crypto";
import { maskAccountNumber } from "@/lib/banks";
import { parsePayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PAIRS = 50;

interface OrderKeyPair {
  orderId?: unknown;
  sellerKey?: unknown;
}

export async function POST(request: NextRequest) {
  let body: { orders?: OrderKeyPair[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const rawPairs = Array.isArray(body?.orders) ? body.orders : [];
  const candidates = rawPairs
    .slice(0, MAX_PAIRS)
    .filter(
      (item): item is { orderId: string; sellerKey: string } =>
        Boolean(item) &&
        typeof item.orderId === "string" &&
        UUID_REGEX.test(item.orderId.trim()) &&
        typeof item.sellerKey === "string" &&
        item.sellerKey.trim().length > 0
    )
    .map((item) => ({
      orderId: item.orderId.trim(),
      sellerKey: item.sellerKey.trim(),
    }));

  if (candidates.length === 0) {
    return NextResponse.json({ success: true, orders: [] });
  }

  try {
    const admin = getSupabaseAdmin();
    const orderIds = Array.from(new Set(candidates.map((c) => c.orderId)));

    const { data: secrets, error: secretsError } = await admin
      .from("escrow_order_secrets")
      .select("order_id, seller_secret_key")
      .in("order_id", orderIds);

    if (secretsError) {
      console.error("[orders/list] secrets lookup error:", secretsError.message);
      return NextResponse.json(
        { success: false, error: "Unable to validate orders." },
        { status: 500 }
      );
    }

    const secretMap = new Map<string, string>();
    for (const row of secrets ?? []) {
      if (row.order_id && row.seller_secret_key) {
        secretMap.set(row.order_id, row.seller_secret_key);
      }
    }

    const authorizedIds = candidates
      .filter((pair) => {
        const expected = secretMap.get(pair.orderId);
        return Boolean(expected && safeEqual(pair.sellerKey, expected));
      })
      .map((pair) => pair.orderId);

    if (authorizedIds.length === 0) {
      return NextResponse.json({ success: true, orders: [] });
    }

    const { data: orders, error: ordersError } = await admin
      .from("escrow_orders")
      .select("*")
      .in("id", authorizedIds)
      .order("created_at", { ascending: false });

    if (ordersError) {
      console.error("[orders/list] orders lookup error:", ordersError.message);
      return NextResponse.json(
        { success: false, error: "Unable to load orders." },
        { status: 500 }
      );
    }

    const safeOrders = (orders ?? []).map((order) => ({
      id: order.id,
      item_title: order.item_title,
      amount: order.amount,
      delivery_fee: order.delivery_fee ?? 0,
      delivery_note: order.delivery_note ?? null,
      seller_name: order.seller_name,
      seller_bank: order.seller_bank ?? null,
      seller_account_masked: order.seller_account_number
        ? maskAccountNumber(order.seller_account_number)
        : null,
      buyer_name: order.buyer_name ?? null,
      status: order.status,
      paystack_reference: order.paystack_reference ?? null,
      paid_at: order.paid_at ?? null,
      transfer_reference: order.transfer_reference ?? null,
      payout: parsePayoutMetadata(order),
      created_at: order.created_at,
    }));

    return NextResponse.json({ success: true, orders: safeOrders });
  } catch (error) {
    console.error("[orders/list] error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to load orders." },
      { status: 500 }
    );
  }
}
