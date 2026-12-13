import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { safeEqual } from "@/lib/crypto";
import { calculatePayoutAmounts } from "@/lib/fees";
import type { PayoutMetadata } from "@/lib/supabase";

export const runtime = "nodejs";

function extractAdminSecret(request: NextRequest): string {
  const headerSecret = request.headers.get("x-admin-secret")?.trim();
  if (headerSecret) return headerSecret;
  const authHeader = request.headers.get("authorization")?.trim() || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const configuredSecret = process.env.ADMIN_SECRET?.trim() || "";
  const presentedSecret = extractAdminSecret(request);

  if (
    !configuredSecret ||
    !presentedSecret ||
    !safeEqual(presentedSecret, configuredSecret)
  ) {
    return NextResponse.json(
      { success: false, error: "Admin authorization required." },
      { status: 403 }
    );
  }

  const { id } = await params;

  let body: { manual?: boolean; bankSessionRef?: string } = {};
  try {
    body = await request.json();
  } catch {
    // Body is optional
  }

  try {
    const admin = getSupabaseAdmin();

    const { data: order, error: fetchError } = await admin
      .from("escrow_orders")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (fetchError || !order) {
      return NextResponse.json(
        { success: false, error: "Order not found." },
        { status: 404 }
      );
    }

    if (order.status !== "FUNDS_RELEASED") {
      return NextResponse.json(
        {
          success: false,
          error:
            "Escrow funds must be released by the buyer before bank settlement can be confirmed.",
        },
        { status: 409 }
      );
    }

    let existingMeta: Partial<PayoutMetadata> = {};
    if (order.product_name) {
      try {
        const parsed = JSON.parse(order.product_name);
        if (parsed && typeof parsed === "object") {
          existingMeta = parsed;
        }
      } catch {
        // Not JSON
      }
    }

    const { netNaira } = calculatePayoutAmounts(
      order.amount,
      order.delivery_fee
    );

    const updatedPayout: PayoutMetadata = {
      ...existingMeta,
      payout_status: "SETTLED",
      transfer_code:
        existingMeta.transfer_code ||
        `TRF_${order.id.slice(0, 8).toUpperCase()}`,
      transfer_reference:
        body.bankSessionRef ||
        existingMeta.transfer_reference ||
        `payout_${order.id}`,
      amount: netNaira,
      settled_at: new Date().toISOString(),
      manual_settlement: body.manual !== false,
      updated_at: new Date().toISOString(),
    };

    const { data: updated, error: updateError } = await admin
      .from("escrow_orders")
      .update({
        product_name: JSON.stringify(updatedPayout),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    if (updateError || !updated) {
      console.error(
        "[settle] failed to update order settlement:",
        updateError?.message
      );
      return NextResponse.json(
        { success: false, error: "Failed to record bank settlement." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      order: updated,
      payout: updatedPayout,
    });
  } catch (error) {
    console.error("[settle] server error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "An unexpected error occurred while settling payout.",
      },
      { status: 500 }
    );
  }
}
