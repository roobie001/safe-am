export class PaystackError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "PaystackError";
    this.status = status;
  }
}

export interface VerifiedTransaction {
  reference: string;
  status: string;
  amount: number;
  currency: string;
  metadata?: {
    order_id?: string;
    buyer_name?: string;
    buyer_phone?: string;
    delivery_address?: string;
    buyer_key_hash?: string;
  } | null;
  paid_at?: string | null;
}

export interface MockPaystackState {
  testMode: boolean;
  verifyTransactionImpl: (reference: string) => Promise<{
    status: boolean;
    message: string;
    data: VerifiedTransaction;
  }>;
  createTransferRecipientImpl: (input: {
    name: string;
    account_number: string;
    bank_code: string;
  }) => Promise<{
    status: boolean;
    message: string;
    data: { recipient_code: string; active: boolean };
  }>;
  initiateTransferImpl: (input: {
    amount: number;
    recipient: string;
    reference: string;
    reason: string;
  }) => Promise<{
    status: boolean;
    message: string;
    data: { transfer_code: string; reference: string; status: string };
  }>;
  verifyTransferImpl: (reference: string) => Promise<{
    status: boolean;
    message: string;
    data: {
      reference: string;
      transfer_code: string;
      status: string;
      amount: number;
      transferred_at?: string | null;
    };
  }>;
  calls: {
    verifyTransaction: string[];
    createTransferRecipient: Array<Record<string, unknown>>;
    initiateTransfer: Array<Record<string, unknown>>;
    verifyTransfer: string[];
  };
}

function defaultState(): MockPaystackState {
  return {
    testMode: false,
    verifyTransactionImpl: async (reference: string) => {
      throw new PaystackError(`Unmocked transaction ${reference}`, 404);
    },
    createTransferRecipientImpl: async () => ({
      status: true,
      message: "Recipient created",
      data: { recipient_code: "RCP_mock_001", active: true },
    }),
    initiateTransferImpl: async (input) => ({
      status: true,
      message: "Transfer has been queued",
      data: {
        transfer_code: "TRF_mock_001",
        reference: input.reference,
        status: "pending",
      },
    }),
    verifyTransferImpl: async (reference) => {
      throw new PaystackError(`Transfer ${reference} not found`, 404);
    },
    calls: {
      verifyTransaction: [],
      createTransferRecipient: [],
      initiateTransfer: [],
      verifyTransfer: [],
    },
  };
}

export function getPaystackMockState(): MockPaystackState {
  const g = globalThis as unknown as { __safeamMockPaystack?: MockPaystackState };
  if (!g.__safeamMockPaystack) {
    g.__safeamMockPaystack = defaultState();
  }
  return g.__safeamMockPaystack;
}

export function resetMockPaystack() {
  const g = globalThis as unknown as { __safeamMockPaystack?: MockPaystackState };
  g.__safeamMockPaystack = defaultState();
}

export function isPaystackTestMode() {
  return getPaystackMockState().testMode;
}

export function getSecretKey() {
  return process.env.PAYSTACK_SECRET_KEY || "sk_test_mock_secret";
}

export async function verifyTransaction(reference: string) {
  const state = getPaystackMockState();
  state.calls.verifyTransaction.push(reference);
  return state.verifyTransactionImpl(reference);
}

export async function createTransferRecipient(input: {
  name: string;
  account_number: string;
  bank_code: string;
}) {
  const state = getPaystackMockState();
  state.calls.createTransferRecipient.push({ ...input });
  return state.createTransferRecipientImpl(input);
}

export async function initiateTransfer(input: {
  amount: number;
  recipient: string;
  reference: string;
  reason: string;
}) {
  const state = getPaystackMockState();
  state.calls.initiateTransfer.push({ ...input });
  return state.initiateTransferImpl(input);
}

export async function verifyTransfer(reference: string) {
  const state = getPaystackMockState();
  state.calls.verifyTransfer.push(reference);
  return state.verifyTransferImpl(reference);
}
