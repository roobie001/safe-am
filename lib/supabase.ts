export type EscrowStatus =
  | "PENDING_PAYMENT"
  | "HELD_IN_ESCROW"
  | "DISPATCHED"
  | "FUNDS_RELEASED"
  | "DISPUTED";

export type PayoutSettlementStatus = "PROCESSING" | "SETTLED" | "FAILED";

export interface PayoutMetadata {
  payout_status: PayoutSettlementStatus;
  transfer_reference?: string;
  transfer_code?: string;
  settled_at?: string;
  failure_reason?: string;
  amount?: number;
  manual_settlement?: boolean;
  updated_at?: string;
}

export type EscrowOrder = {
  id: string;
  item_title: string;
  amount: number;
  delivery_fee: number;
  delivery_note?: string | null;
  delivery_address?: string | null;
  rider_phone?: string | null;
  tracking_code?: string | null;
  seller_name: string;
  seller_phone?: string;
  seller_bank?: string | null;
  seller_bank_code?: string | null;
  seller_account_number?: string | null;
  seller_account_masked?: string | null;
  seller_account_name?: string | null;
  buyer_name?: string | null;
  buyer_phone?: string | null;
  status: EscrowStatus;
  product_name?: string | null;
  payout?: PayoutMetadata | null;
  paystack_reference?: string | null;
  paid_at?: string | null;
  transfer_code?: string | null;
  transfer_reference?: string | null;
  created_at: string;
};

export function parsePayoutMetadata(
  order: Pick<EscrowOrder, "product_name" | "payout">
): PayoutMetadata | null {
  if (order.payout && order.payout.payout_status) {
    return order.payout;
  }
  if (order.product_name) {
    try {
      const parsed = JSON.parse(order.product_name);
      if (parsed && typeof parsed === "object" && parsed.payout_status) {
        return parsed as PayoutMetadata;
      }
    } catch {
      // not JSON format
    }
  }
  return null;
}
