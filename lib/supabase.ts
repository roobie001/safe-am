import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    "Missing Supabase env vars: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) in .env.local"
  );
}

export const supabase = createClient(supabaseUrl, supabaseKey);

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
  seller_name: string;
  seller_phone: string;
  seller_bank: string | null;
  seller_bank_code: string | null;
  seller_account_number: string | null;
  seller_account_name?: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  status: EscrowStatus;
  product_name?: string | null; // Stores JSON serialized PayoutMetadata
  paystack_reference?: string | null;
  paid_at?: string | null;
  transfer_code?: string | null;
  transfer_reference?: string | null;
  created_at: string;
};

export function parsePayoutMetadata(order: EscrowOrder): PayoutMetadata | null {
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
