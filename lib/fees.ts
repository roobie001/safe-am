// Shared across payout routes, webhooks, receipts, and seller UI so every
// Naira & kobo figure matches what Paystack transfers.
export const PLATFORM_FEE_RATE = 0.015; // 1.5% Safeam platform fee

export interface PayoutAmounts {
  grossKobo: number;
  grossNaira: number;
  netKobo: number;
  netNaira: number;
  feeKobo: number;
  feeNaira: number;
}

export function calculatePayoutAmounts(
  amount: number | string | null | undefined,
  deliveryFee: number | string | null | undefined = 0
): PayoutAmounts {
  const itemNaira = Number(amount) || 0;
  const deliveryNaira = Number(deliveryFee || 0) || 0;
  const grossKobo = Math.round((itemNaira + deliveryNaira) * 100);
  const netKobo = Math.round(grossKobo * (1 - PLATFORM_FEE_RATE));
  const feeKobo = grossKobo - netKobo;
  return {
    grossKobo,
    grossNaira: grossKobo / 100,
    netKobo,
    netNaira: netKobo / 100,
    feeKobo,
    feeNaira: feeKobo / 100,
  };
}
