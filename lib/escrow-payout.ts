import { NextResponse } from "next/server";
import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  PaystackError,
  createTransferRecipient,
  initiateTransfer,
  isPaystackTestMode,
  verifyTransfer,
} from "@/lib/paystack";
import { BRAND_NAME } from "@/lib/constants";
import { calculatePayoutAmounts } from "@/lib/fees";
import type { PayoutMetadata } from "@/lib/supabase";

type AdminClient = ReturnType<typeof getSupabaseAdmin>;

export interface PayoutOrderRecord {
  id: string;
  status: string;
  item_title: string;
  amount: number;
  delivery_fee: number;
  seller_bank_code: string | null;
  seller_account_number: string | null;
  seller_name: string | null;
  product_name?: string | null;
  transfer_code?: string | null;
  transfer_reference?: string | null;
}

function isStarterBusinessMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("starter business") ||
    lower.includes("third party payout") ||
    lower.includes("transfer_unavailable")
  );
}

function isTransferNotFoundError(error: unknown): boolean {
  return error instanceof PaystackError && error.status === 404;
}

export async function executeEscrowPayout(params: {
  admin: AdminClient;
  order: PayoutOrderRecord;
  claimedOrder: Record<string, unknown>;
  transferReference: string;
  verifyExistingFirst: boolean;
  preClaimProductName?: string | null;
  logPrefix: "[release]" | "[retry-payout]";
}): Promise<NextResponse> {
  const {
    admin,
    order,
    claimedOrder,
    transferReference,
    verifyExistingFirst,
    preClaimProductName,
    logPrefix,
  } = params;

  const { netKobo, netNaira } = calculatePayoutAmounts(
    order.amount,
    order.delivery_fee
  );

  // Paystack Test Mode: skip live transfer APIs (after auth + atomic claim).
  if (isPaystackTestMode()) {
    const transferCode = `TRF_test_${Date.now()}`;
    const payoutMeta: PayoutMetadata = {
      payout_status: "PROCESSING",
      transfer_code: transferCode,
      transfer_reference: transferReference,
      amount: netNaira,
      updated_at: new Date().toISOString(),
    };

    const { data: updated } = await admin
      .from("escrow_orders")
      .update({
        transfer_code: transferCode,
        transfer_reference: transferReference,
        product_name: JSON.stringify(payoutMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    return NextResponse.json({
      success: true,
      order: updated ?? claimedOrder,
      testMode: true,
      transfer_code: transferCode,
      transfer_reference: transferReference,
      payout: payoutMeta,
    });
  }

  // On recovery/retry, verify payout_<orderId> with Paystack BEFORE starting any transfer.
  if (verifyExistingFirst) {
    try {
      const existing = await verifyTransfer(transferReference);
      const existingStatus = existing.data.status?.toLowerCase();
      if (
        existingStatus &&
        existingStatus !== "failed" &&
        existingStatus !== "reversed"
      ) {
        const resolvedStatus: PayoutMetadata["payout_status"] =
          existingStatus === "success" ? "SETTLED" : "PROCESSING";
        const resolvedAmount =
          typeof existing.data.amount === "number" && existing.data.amount > 0
            ? Math.round(existing.data.amount) / 100
            : netNaira;

        const existingMeta: PayoutMetadata = {
          payout_status: resolvedStatus,
          transfer_code: existing.data.transfer_code,
          transfer_reference: existing.data.reference ?? transferReference,
          amount: resolvedAmount,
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
          transfer_code: existing.data.transfer_code,
          transfer_reference: existingMeta.transfer_reference,
          payout: existingMeta,
        });
      }
      // Paystack reports existing transfer failed/reversed — proceed to initiate transfer.
    } catch (verifyErr) {
      if (!isTransferNotFoundError(verifyErr)) {
        // Network / 5xx / non-404 error: NEVER treat as "none exists".
        // Restore pre-claim state so the payout remains safely recoverable.
        const fallbackMeta: PayoutMetadata = {
          payout_status: "PROCESSING",
          transfer_reference: transferReference,
          amount: netNaira,
          updated_at: new Date().toISOString(),
        };
        const restorePayload =
          preClaimProductName !== undefined
            ? preClaimProductName
            : JSON.stringify(fallbackMeta);

        await admin
          .from("escrow_orders")
          .update({
            transfer_code: null,
            transfer_reference: transferReference,
            product_name: restorePayload,
          })
          .eq("id", order.id);

        const message =
          verifyErr instanceof Error
            ? verifyErr.message
            : "Could not verify transfer status with Paystack.";
        console.error(
          `${logPrefix} verifyTransfer failed without 404 for ${order.id}:`,
          message
        );

        return NextResponse.json(
          {
            success: false,
            error:
              "Unable to verify existing transfer status with Paystack. Please retry shortly.",
          },
          { status: 502 }
        );
      }
      // 404 confirmed: no transfer exists yet for payout_<orderId>.
    }
  }

  try {
    const recipient = await createTransferRecipient({
      name: order.seller_name!,
      account_number: order.seller_account_number!,
      bank_code: order.seller_bank_code!,
    });

    const transfer = await initiateTransfer({
      amount: netKobo,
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
      amount: netNaira,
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
        `${logPrefix} transfer ${transferCode} initiated for order ${order.id} but DB update failed:`,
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

    // Starter Business accounts cannot initiate automated third-party transfers.
    // Keep FUNDS_RELEASED from the atomic claim and record manual-settlement PROCESSING state.
    if (isStarterBusinessMessage(message)) {
      console.warn(
        `${logPrefix} Starter Business restriction for order ${order.id}. Marking manual settlement PROCESSING.`
      );
      const manualCode = `MANUAL_${Date.now()}`;
      const payoutMeta: PayoutMetadata = {
        payout_status: "PROCESSING",
        manual_settlement: true,
        transfer_code: manualCode,
        transfer_reference: transferReference,
        amount: netNaira,
        failure_reason:
          "Paystack Starter Business restriction requires manual bank transfer.",
        updated_at: new Date().toISOString(),
      };

      const { data: updated } = await admin
        .from("escrow_orders")
        .update({
          transfer_code: manualCode,
          transfer_reference: transferReference,
          product_name: JSON.stringify(payoutMeta),
        })
        .eq("id", order.id)
        .select("*")
        .maybeSingle();

      return NextResponse.json({
        success: true,
        order: updated ?? claimedOrder,
        starterBusiness: true,
        transfer_code: manualCode,
        transfer_reference: transferReference,
        payout: payoutMeta,
        notice:
          "Escrow released. Paystack Starter Business tier requires manual bank transfer settlement or upgrading to a Registered Business with CAC.",
      });
    }

    // If transfer timed out or returned >= 500, check Paystack with payout_<orderId>
    // so we neither lose nor double-pay an accepted transfer.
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
        const resolvedAmount =
          typeof verified.data.amount === "number" && verified.data.amount > 0
            ? Math.round(verified.data.amount) / 100
            : netNaira;

        const recoveredMeta: PayoutMetadata = {
          payout_status: resolvedStatus,
          transfer_code: verified.data.transfer_code,
          transfer_reference: verified.data.reference ?? transferReference,
          amount: resolvedAmount,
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
      } catch (verifyErr) {
        if (!isTransferNotFoundError(verifyErr)) {
          // Do NOT mark FAILED when verification itself failed due to network/5xx;
          // leave PROCESSING with no transfer_code so retry-payout can verify safely.
          const pendingMeta: PayoutMetadata = {
            payout_status: "PROCESSING",
            transfer_reference: transferReference,
            amount: netNaira,
            updated_at: new Date().toISOString(),
          };

          const { data: pendingOrder } = await admin
            .from("escrow_orders")
            .update({
              transfer_code: null,
              transfer_reference: transferReference,
              product_name: JSON.stringify(pendingMeta),
            })
            .eq("id", order.id)
            .select("*")
            .maybeSingle();

          return NextResponse.json(
            {
              success: false,
              error:
                "Transfer status could not be confirmed due to a network error. Use Retry Payout to verify safely.",
              order: pendingOrder ?? claimedOrder,
              payout: pendingMeta,
            },
            { status: 502 }
          );
        }
        // 404 confirmed: transfer was never created, safe to mark FAILED below.
      }
    }

    const failedMeta: PayoutMetadata = {
      payout_status: "FAILED",
      transfer_reference: transferReference,
      amount: netNaira,
      failure_reason: message,
      updated_at: new Date().toISOString(),
    };

    const { data: failedOrder } = await admin
      .from("escrow_orders")
      .update({
        transfer_code: null,
        transfer_reference: transferReference,
        product_name: JSON.stringify(failedMeta),
      })
      .eq("id", order.id)
      .select("*")
      .maybeSingle();

    console.error(`${logPrefix} payout failed for order ${order.id}:`, message);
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
