import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const jiti = createJiti(import.meta.url, {
  alias: {
    "@/lib/supabase-admin": path.resolve(rootDir, "tests/helpers/mock-supabase.ts"),
    "@/lib/paystack": path.resolve(rootDir, "tests/helpers/mock-paystack.ts"),
    "@": rootDir,
  },
});

const mockDb = await jiti.import("./helpers/mock-supabase.ts");
const mockPaystack = await jiti.import("./helpers/mock-paystack.ts");
const releaseRoute = await jiti.import("../app/api/orders/[id]/release/route.ts");
const retryPayoutRoute = await jiti.import("../app/api/orders/[id]/retry-payout/route.ts");
const verifyPaymentRoute = await jiti.import("../app/api/verify-payment/route.ts");
const webhookRoute = await jiti.import("../app/api/webhooks/paystack/route.ts");
const settleRoute = await jiti.import("../app/api/orders/[id]/settle/route.ts");
const disputeRoute = await jiti.import("../app/api/orders/[id]/dispute/route.ts");
const orderGetRoute = await jiti.import("../app/api/orders/[id]/route.ts");
const ordersListRoute = await jiti.import("../app/api/orders/list/route.ts");

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID_2 = "22222222-2222-4222-8222-222222222222";
const SELLER_KEY = "seller_secret_test_key_001";
const BUYER_KEY = randomBytes(32).toString("hex");
const BUYER_KEY_HASH = createHash("sha256").update(BUYER_KEY).digest("hex");
const TEST_WEBHOOK_SECRET = "sk_test_webhook_secret_key";
const TEST_ADMIN_SECRET = "admin_test_secret_123";

function makeBaseOrder(overrides = {}) {
  return {
    id: ORDER_ID,
    item_title: "iPhone 15 Pro",
    amount: 50000,
    delivery_fee: 3000,
    delivery_note: "Inspect before leaving",
    seller_name: "Lagos Drips Store",
    seller_phone: "08012345678",
    seller_bank: "Guaranty Trust Bank",
    seller_bank_code: "058",
    seller_account_number: "0123456789",
    buyer_name: "Chidi Okafor",
    buyer_phone: "08098765432",
    delivery_address: "12 Admiralty Way, Lekki",
    rider_phone: "08055551111",
    tracking_code: "WAY-001",
    status: "DISPATCHED",
    paystack_reference: "ref_paid_001",
    paid_at: "2026-12-12T10:00:00.000Z",
    transfer_code: null,
    transfer_reference: null,
    product_name: null,
    created_at: "2026-12-12T09:00:00.000Z",
    ...overrides,
  };
}

function makeRequest(url, { method = "POST", headers = {}, body } = {}) {
  const init = {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined
      ? { body: typeof body === "string" ? body : JSON.stringify(body) }
      : {}),
  };
  return new NextRequest(url, init);
}

function signWebhook(rawBody, secret) {
  return createHmac("sha512", secret).update(rawBody).digest("hex");
}

describe("SafeAm escrow security & integrity guarantees", () => {
  beforeEach(() => {
    mockDb.resetMockDb();
    mockPaystack.resetMockPaystack();
    process.env.PAYSTACK_SECRET_KEY = TEST_WEBHOOK_SECRET;
    process.env.ADMIN_SECRET = TEST_ADMIN_SECRET;
  });

  it("1. Release with no key, a wrong key, or the seller key returns 403", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const ctx = { params: Promise.resolve({ id: ORDER_ID }) };

    const resNoKey = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, { body: {} }),
      ctx
    );
    assert.equal(resNoKey.status, 403);

    const resWrongKey = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": "wrong_key_attempt" },
      }),
      ctx
    );
    assert.equal(resWrongKey.status, 403);

    const resSellerKey = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": SELLER_KEY },
      }),
      ctx
    );
    assert.equal(resSellerKey.status, 403);

    assert.equal(mockPaystack.getPaystackMockState().calls.initiateTransfer.length, 0);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "DISPATCHED");
  });

  it("2. Release before dispatch (HELD_IN_ESCROW or PENDING_PAYMENT) is rejected with 409", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "HELD_IN_ESCROW" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const res = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(res.status, 409);
    const json = await res.json();
    assert.equal(json.success, false);
    assert.equal(mockPaystack.getPaystackMockState().calls.initiateTransfer.length, 0);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "HELD_IN_ESCROW");
  });

  it("3. Two simultaneous releases trigger at most one Paystack transfer", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const psState = mockPaystack.getPaystackMockState();
    psState.initiateTransferImpl = async (input) => {
      await new Promise((r) => setTimeout(r, 20));
      return {
        status: true,
        message: "Transfer queued",
        data: {
          transfer_code: "TRF_single_001",
          reference: input.reference,
          status: "pending",
        },
      };
    };

    const req1 = releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    const req2 = releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );

    const [r1, r2] = await Promise.all([req1, req2]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(psState.calls.initiateTransfer.length, 1);
    assert.equal(psState.calls.initiateTransfer[0].reference, `payout_${ORDER_ID}`);
    assert.equal(psState.calls.initiateTransfer[0].amount, 5300000);
  });

  it("3b. Failed transfer marks payout FAILED and seller retry-payout triggers at most one transfer", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const psState = mockPaystack.getPaystackMockState();
    psState.initiateTransferImpl = async () => {
      throw new mockPaystack.PaystackError("Paystack transfer error", 502);
    };

    const releaseRes = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(releaseRes.status, 502);
    const afterFailure = mockDb.getMockOrder(ORDER_ID);
    assert.equal(afterFailure?.status, "FUNDS_RELEASED");
    assert.equal(JSON.parse(String(afterFailure?.product_name)).payout_status, "FAILED");

    // Unauthorized retry with buyer key must return 403
    const unauthRetry = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
        headers: { "x-seller-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(unauthRetry.status, 403);

    // Authorized simultaneous retries must send at most 1 transfer
    psState.calls.initiateTransfer = [];
    psState.initiateTransferImpl = async (input) => {
      await new Promise((r) => setTimeout(r, 15));
      return {
        status: true,
        message: "Queued",
        data: {
          transfer_code: "TRF_retry_001",
          reference: input.reference,
          status: "pending",
        },
      };
    };

    const [rt1, rt2] = await Promise.all([
      retryPayoutRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
          headers: { "x-seller-key": SELLER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
      retryPayoutRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
          headers: { "x-seller-key": SELLER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
    ]);

    assert.deepEqual([rt1.status, rt2.status].sort((a, b) => a - b), [200, 409]);
    assert.equal(psState.calls.initiateTransfer.length, 1);

    // Ambiguous 500 where Paystack already recorded the transfer keeps PROCESSING (never resets to FAILED)
    mockDb.seedMockOrder(makeBaseOrder({ id: ORDER_ID_2, status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });
    psState.initiateTransferImpl = async () => {
      throw new mockPaystack.PaystackError("Upstream timeout", 500);
    };
    psState.verifyTransferImpl = async (reference) => ({
      status: true,
      message: "Found",
      data: {
        reference,
        transfer_code: "TRF_recovered_002",
        status: "pending",
        amount: 5300000,
      },
    });
    const timeoutRes = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(timeoutRes.status, 200);
    const recoveredOrder = mockDb.getMockOrder(ORDER_ID_2);
    assert.equal(recoveredOrder?.status, "FUNDS_RELEASED");
    assert.equal(JSON.parse(String(recoveredOrder?.product_name)).payout_status, "PROCESSING");
  });

  it("4. Order cannot become paid without exact verified Paystack amount, currency, and buyer key hash", async () => {
    mockDb.seedMockOrder(
      makeBaseOrder({
        status: "PENDING_PAYMENT",
        buyer_name: null,
        buyer_phone: null,
        delivery_address: null,
        paystack_reference: null,
        paid_at: null,
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: null }
    );

    const psState = mockPaystack.getPaystackMockState();

    // Case A: Underpaid transaction in verify-payment
    psState.verifyTransactionImpl = async (reference) => ({
      status: true,
      message: "Verified",
      data: {
        reference,
        status: "success",
        amount: 500000, // underpaid vs 5300000 kobo
        currency: "NGN",
        metadata: { order_id: ORDER_ID, buyer_key_hash: BUYER_KEY_HASH },
      },
    });
    const underpaidRes = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_underpaid" },
      })
    );
    assert.equal(underpaidRes.status, 409);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "PENDING_PAYMENT");

    // Case B: Wrong currency in webhook charge.success
    const wrongCurrencyBody = JSON.stringify({
      event: "charge.success",
      data: {
        reference: "ref_usd",
        amount: 5300000,
        currency: "USD",
        metadata: { order_id: ORDER_ID, buyer_key_hash: BUYER_KEY_HASH },
      },
    });
    const webhookWrongCurrency = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(wrongCurrencyBody, TEST_WEBHOOK_SECRET) },
        body: wrongCurrencyBody,
      })
    );
    assert.equal(webhookWrongCurrency.status, 200);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "PENDING_PAYMENT");

    // Case C: Missing buyer_key_hash in verify-payment
    psState.verifyTransactionImpl = async (reference) => ({
      status: true,
      message: "Verified",
      data: {
        reference,
        status: "success",
        amount: 5300000,
        currency: "NGN",
        metadata: { order_id: ORDER_ID },
      },
    });
    const missingHashRes = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_no_hash" },
      })
    );
    assert.equal(missingHashRes.status, 409);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "PENDING_PAYMENT");

    // Case D: Valid exact payment succeeds and writes buyer_key_hash & metadata without overwriting
    psState.verifyTransactionImpl = async (reference) => ({
      status: true,
      message: "Verified",
      data: {
        reference,
        status: "success",
        amount: 5300000,
        currency: "NGN",
        paid_at: "2026-12-12T12:00:00.000Z",
        metadata: {
          order_id: ORDER_ID,
          buyer_key_hash: BUYER_KEY_HASH,
          buyer_name: "Ada Lovelace",
          buyer_phone: "08011112222",
          delivery_address: "5 Victoria Island",
        },
      },
    });
    const validRes = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_exact_001" },
      })
    );
    assert.equal(validRes.status, 200);
    const updated = mockDb.getMockOrder(ORDER_ID);
    assert.equal(updated?.status, "HELD_IN_ESCROW");
    assert.equal(updated?.buyer_name, "Ada Lovelace");
    assert.equal(updated?.delivery_address, "5 Victoria Island");
    assert.equal(mockDb.getMockSecret(ORDER_ID)?.buyer_key_hash, BUYER_KEY_HASH);
  });

  it("5. Settle endpoint cannot be called publicly without server ADMIN_SECRET", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "FUNDS_RELEASED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });
    const ctx = { params: Promise.resolve({ id: ORDER_ID }) };

    const publicRes = await settleRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/settle`, { body: { manual: true } }),
      ctx
    );
    assert.equal(publicRes.status, 403);

    const wrongSecretRes = await settleRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/settle`, {
        headers: { "x-admin-secret": "wrong_secret" },
        body: { manual: true },
      }),
      ctx
    );
    assert.equal(wrongSecretRes.status, 403);

    delete process.env.ADMIN_SECRET;
    const unsetSecretRes = await settleRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/settle`, {
        headers: { "x-admin-secret": TEST_ADMIN_SECRET },
      }),
      ctx
    );
    assert.equal(unsetSecretRes.status, 403);

    // Authorized call with valid ADMIN_SECRET succeeds
    process.env.ADMIN_SECRET = TEST_ADMIN_SECRET;
    const adminRes = await settleRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/settle`, {
        headers: { "x-admin-secret": TEST_ADMIN_SECRET },
        body: { manual: true },
      }),
      ctx
    );
    assert.equal(adminRes.status, 200);

    // Signed transfer.success webhook marks payout SETTLED
    mockDb.seedMockOrder(makeBaseOrder({ id: ORDER_ID_2, status: "FUNDS_RELEASED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });
    const transferBody = JSON.stringify({
      event: "transfer.success",
      data: {
        reference: `payout_${ORDER_ID_2}`,
        transfer_code: "TRF_wh_002",
        amount: 5300000,
        transferred_at: "2026-12-12T13:00:00.000Z",
      },
    });
    const transferWhRes = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(transferBody, TEST_WEBHOOK_SECRET) },
        body: transferBody,
      })
    );
    assert.equal(transferWhRes.status, 200);
    assert.equal(
      JSON.parse(String(mockDb.getMockOrder(ORDER_ID_2)?.product_name)).payout_status,
      "SETTLED"
    );
  });

  it("6. Public GET strips account numbers & private PII; seller list validates pairs; dispute requires buyer key", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "HELD_IN_ESCROW" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });
    mockDb.seedMockOrder(makeBaseOrder({ id: ORDER_ID_2, status: "HELD_IN_ESCROW" }), {
      seller_secret_key: "other_seller_key",
      buyer_key_hash: BUYER_KEY_HASH,
    });

    // Public GET must strip seller_account_number, seller_phone, buyer_phone, delivery_address
    const publicGet = await orderGetRoute.GET(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}`, { method: "GET" }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(publicGet.status, 200);
    const publicJson = await publicGet.json();
    assert.equal(publicJson.role, "public");
    assert.equal(publicJson.order.seller_account_number, undefined);
    assert.equal(publicJson.order.buyer_phone, undefined);
    assert.equal(publicJson.order.delivery_address, undefined);
    assert.equal(publicJson.order.delivery_note, "Inspect before leaving");

    // Seller GET returns masked account only, never full seller_account_number
    const sellerGet = await orderGetRoute.GET(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}`, {
        method: "GET",
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    const sellerJson = await sellerGet.json();
    assert.equal(sellerJson.role, "seller");
    assert.equal(sellerJson.order.seller_account_number, undefined);
    assert.equal(sellerJson.order.seller_account_masked, "•••• 6789");

    // POST /api/orders/list only returns authorized {orderId, sellerKey} pairs
    const listRes = await ordersListRoute.POST(
      makeRequest("http://localhost/api/orders/list", {
        body: {
          orders: [
            { orderId: ORDER_ID, sellerKey: SELLER_KEY },
            { orderId: ORDER_ID_2, sellerKey: "wrong_key" },
          ],
        },
      })
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.orders.length, 1);
    assert.equal(listJson.orders[0].id, ORDER_ID);
    assert.equal(listJson.orders[0].seller_account_number, undefined);

    // Dispute without buyer key returns 403
    const badDispute = await disputeRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/dispute`, {
        headers: { "x-buyer-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(badDispute.status, 403);
  });

  it("7. Buyer with valid raw key can log a dispute and then resolve it by releasing funds", async () => {
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });
    const ctx = { params: Promise.resolve({ id: ORDER_ID }) };

    const disputeRes = await disputeRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/dispute`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      ctx
    );
    assert.equal(disputeRes.status, 200);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "DISPUTED");

    const resolveReleaseRes = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      ctx
    );
    assert.equal(resolveReleaseRes.status, 200);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "FUNDS_RELEASED");
    assert.equal(mockPaystack.getPaystackMockState().calls.initiateTransfer.length, 1);
  });
});
