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
const feesHelper = await jiti.import("../lib/fees.ts");
const dispatchRoute = await jiti.import("../app/api/orders/[id]/dispatch/route.ts");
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
    assert.equal(psState.calls.initiateTransfer[0].amount, 5220500);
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
        amount: 5220500,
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
        amount: 5220500,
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
    assert.equal(publicJson.buyer_key_saved, true);
    assert.equal(publicJson.order.seller_account_number, undefined);
    assert.equal(publicJson.order.buyer_phone, undefined);
    assert.equal(publicJson.order.delivery_address, undefined);
    assert.equal(publicJson.order.delivery_note, "Inspect before leaving");

    // When buyer_key_hash is NOT saved on server (even if DISPATCHED), GET never authorizes as buyer
    mockDb.seedMockOrder(makeBaseOrder({ id: ORDER_ID_2, status: "DISPATCHED" }), {
      seller_secret_key: "other_seller_key",
      buyer_key_hash: null,
    });
    const unkeyedGet = await orderGetRoute.GET(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}`, {
        method: "GET",
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(unkeyedGet.status, 200);
    const unkeyedJson = await unkeyedGet.json();
    assert.equal(unkeyedJson.role, "public");
    assert.equal(unkeyedJson.buyer_key_saved, false);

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

  it("8. verify-payment and charge.success reject failed/missing buyer_key_hash writes and backfill missing hashes on HELD_IN_ESCROW retries", async () => {
    const psState = mockPaystack.getPaystackMockState();

    // A) verify-payment fails when DB write of buyer_key_hash errors, and retry on HELD_IN_ESCROW backfills it when reference matches
    mockDb.seedMockOrder(
      makeBaseOrder({
        status: "PENDING_PAYMENT",
        paystack_reference: null,
        paid_at: null,
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: null }
    );
    psState.verifyTransactionImpl = async (reference) => ({
      status: true,
      message: "Verified",
      data: {
        reference,
        status: "success",
        amount: 5300000,
        currency: "NGN",
        paid_at: "2026-12-13T00:00:00.000Z",
        metadata: {
          order_id: ORDER_ID,
          buyer_key_hash: BUYER_KEY_HASH,
          buyer_name: "Ada",
          buyer_phone: "08011112222",
          delivery_address: "Lekki Phase 1",
        },
      },
    });

    mockDb.setFailNextSecretUpdate("simulated secret table write failure");
    const failedSecretWrite = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_paid_retry_1" },
      })
    );
    assert.equal(failedSecretWrite.status, 500);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.status, "HELD_IN_ESCROW");
    assert.equal(mockDb.getMockSecret(ORDER_ID)?.buyer_key_hash, null);

    // Retry with a different transaction reference must be rejected
    psState.verifyTransactionImpl = async (reference) => ({
      status: true,
      message: "Verified",
      data: {
        reference,
        status: "success",
        amount: 5300000,
        currency: "NGN",
        metadata: { order_id: ORDER_ID, buyer_key_hash: BUYER_KEY_HASH },
      },
    });
    const wrongRefRetry = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_other_tx" },
      })
    );
    assert.equal(wrongRefRetry.status, 409);
    assert.equal(mockDb.getMockSecret(ORDER_ID)?.buyer_key_hash, null);

    // Retry with the paying paystack_reference backfills missing buyer_key_hash
    const goodRetry = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_paid_retry_1" },
      })
    );
    assert.equal(goodRetry.status, 200);
    assert.equal(mockDb.getMockSecret(ORDER_ID)?.buyer_key_hash, BUYER_KEY_HASH);

    // Calling again when same hash is already stored updates 0 rows but succeeds (200)
    const idempotentRetry = await verifyPaymentRoute.POST(
      makeRequest("http://localhost/api/verify-payment", {
        body: { orderId: ORDER_ID, reference: "ref_paid_retry_1" },
      })
    );
    assert.equal(idempotentRetry.status, 200);

    // B) charge.success webhook returns 500 on failed secret write or missing secret row, and backfills HELD_IN_ESCROW retry
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        status: "PENDING_PAYMENT",
        paystack_reference: null,
        paid_at: null,
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: null }
    );
    const webhookBody = JSON.stringify({
      event: "charge.success",
      data: {
        reference: "ref_wh_retry_2",
        amount: 5300000,
        currency: "NGN",
        metadata: { order_id: ORDER_ID_2, buyer_key_hash: BUYER_KEY_HASH },
      },
    });

    mockDb.setFailNextSecretUpdate("simulated webhook secret DB error");
    const whFail = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(webhookBody, TEST_WEBHOOK_SECRET) },
        body: webhookBody,
      })
    );
    assert.equal(whFail.status, 500);
    assert.equal(mockDb.getMockSecret(ORDER_ID_2)?.buyer_key_hash, null);

    // Webhook retry with mismatched reference must fail (409)
    const wrongWhBody = JSON.stringify({
      event: "charge.success",
      data: {
        reference: "ref_wh_mismatch",
        amount: 5300000,
        currency: "NGN",
        metadata: { order_id: ORDER_ID_2, buyer_key_hash: BUYER_KEY_HASH },
      },
    });
    const whMismatch = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(wrongWhBody, TEST_WEBHOOK_SECRET) },
        body: wrongWhBody,
      })
    );
    assert.equal(whMismatch.status, 409);

    // Webhook retry with matching paystack_reference succeeds and fills missing hash
    const whRetry = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(webhookBody, TEST_WEBHOOK_SECRET) },
        body: webhookBody,
      })
    );
    assert.equal(whRetry.status, 200);
    assert.equal(mockDb.getMockSecret(ORDER_ID_2)?.buyer_key_hash, BUYER_KEY_HASH);

    // If secret row itself is deleted (0 rows updated and none stored), webhook returns 500
    mockDb.seedMockOrder(
      makeBaseOrder({ id: ORDER_ID_2, status: "PENDING_PAYMENT", paystack_reference: null }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: null }
    );
    mockDb.deleteMockSecret(ORDER_ID_2);
    const whMissingRow = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(webhookBody, TEST_WEBHOOK_SECRET) },
        body: webhookBody,
      })
    );
    assert.equal(whMissingRow.status, 500);
  });

  it("9. Restores Paystack test-mode branch and Starter Business fallback in release and retry-payout with auth + atomic claim", async () => {
    const psState = mockPaystack.getPaystackMockState();

    // A) Test mode in release: enforces auth + atomic claim, makes 0 transfer calls, sets PROCESSING
    psState.testMode = true;
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const unauthTestMode = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(unauthTestMode.status, 403);

    const [tm1, tm2] = await Promise.all([
      releaseRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
          headers: { "x-buyer-key": BUYER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
      releaseRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
          headers: { "x-buyer-key": BUYER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
    ]);
    assert.deepEqual([tm1.status, tm2.status].sort((a, b) => a - b), [200, 409]);
    const okTestRes = tm1.status === 200 ? tm1 : tm2;
    const okTestJson = await okTestRes.json();
    assert.equal(okTestJson.testMode, true);
    assert.equal(okTestJson.payout.payout_status, "PROCESSING");
    assert.equal(okTestJson.payout.amount, 52205);
    assert.equal(psState.calls.createTransferRecipient.length, 0);
    assert.equal(psState.calls.initiateTransfer.length, 0);

    // B) Test mode in retry-payout
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        status: "FUNDS_RELEASED",
        product_name: JSON.stringify({
          payout_status: "FAILED",
          transfer_reference: `payout_${ORDER_ID_2}`,
        }),
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const retryTestRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(retryTestRes.status, 200);
    const retryTestJson = await retryTestRes.json();
    assert.equal(retryTestJson.testMode, true);
    assert.equal(retryTestJson.payout.payout_status, "PROCESSING");
    assert.equal(psState.calls.verifyTransfer.length, 0);
    assert.equal(psState.calls.initiateTransfer.length, 0);

    // C) Starter Business fallback in live mode (release + retry-payout) with atomic claim
    psState.testMode = false;
    psState.initiateTransferImpl = async () => {
      throw new mockPaystack.PaystackError(
        "You cannot initiate third party payouts as a starter business",
        400
      );
    };
    mockDb.seedMockOrder(makeBaseOrder({ status: "DISPATCHED" }), {
      seller_secret_key: SELLER_KEY,
      buyer_key_hash: BUYER_KEY_HASH,
    });

    const [sb1, sb2] = await Promise.all([
      releaseRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
          headers: { "x-buyer-key": BUYER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
      releaseRoute.POST(
        makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
          headers: { "x-buyer-key": BUYER_KEY },
        }),
        { params: Promise.resolve({ id: ORDER_ID }) }
      ),
    ]);
    assert.deepEqual([sb1.status, sb2.status].sort((a, b) => a - b), [200, 409]);
    const starterJson = await (sb1.status === 200 ? sb1 : sb2).json();
    assert.equal(starterJson.starterBusiness, true);
    assert.equal(starterJson.payout.payout_status, "PROCESSING");
    assert.equal(starterJson.payout.manual_settlement, true);
    assert.equal(starterJson.payout.amount, 52205);

    // Starter Business fallback in retry-payout as well
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        status: "FUNDS_RELEASED",
        product_name: JSON.stringify({
          payout_status: "FAILED",
          transfer_reference: `payout_${ORDER_ID_2}`,
        }),
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const retryStarter = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(retryStarter.status, 200);
    const retryStarterJson = await retryStarter.json();
    assert.equal(retryStarterJson.starterBusiness, true);
    assert.equal(retryStarterJson.payout.payout_status, "PROCESSING");
    assert.equal(retryStarterJson.payout.manual_settlement, true);
  });

  it("10. PROCESSING payout with no transfer_code is recoverable: verifies payout_<orderId> first and never treats network error as none exists", async () => {
    const psState = mockPaystack.getPaystackMockState();

    // Seed stuck PROCESSING order with no transfer_code
    mockDb.seedMockOrder(
      makeBaseOrder({
        status: "FUNDS_RELEASED",
        transfer_code: null,
        transfer_reference: `payout_${ORDER_ID}`,
        product_name: JSON.stringify({
          payout_status: "PROCESSING",
          transfer_reference: `payout_${ORDER_ID}`,
          amount: 52205,
        }),
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );

    // A) Network error on verifyTransfer must NOT trigger initiateTransfer and must keep order recoverable
    psState.verifyTransferImpl = async () => {
      throw new Error("ECONNRESET");
    };
    const netErrRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(netErrRes.status, 502);
    assert.equal(psState.calls.verifyTransfer.length, 1);
    assert.equal(psState.calls.initiateTransfer.length, 0);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.transfer_code, null);
    assert.equal(
      JSON.parse(String(mockDb.getMockOrder(ORDER_ID)?.product_name)).payout_status,
      "PROCESSING"
    );

    // B) If Paystack reports an existing transfer, recover it without initiating a duplicate
    psState.verifyTransferImpl = async (reference) => ({
      status: true,
      message: "Found",
      data: {
        reference,
        transfer_code: "TRF_already_created_77",
        status: "pending",
        amount: 5220500,
      },
    });
    const recoveredRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(recoveredRes.status, 200);
    assert.equal(psState.calls.initiateTransfer.length, 0);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.transfer_code, "TRF_already_created_77");

    // C) Once transfer_code exists on a PROCESSING payout, retry-payout refuses duplicate recovery (409)
    const duplicateRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(duplicateRes.status, 409);

    // D) If Paystack confirms 404 (none exists) on stuck PROCESSING w/o transfer_code, start transfer
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        status: "FUNDS_RELEASED",
        transfer_code: null,
        transfer_reference: `payout_${ORDER_ID_2}`,
        product_name: JSON.stringify({
          payout_status: "PROCESSING",
          transfer_reference: `payout_${ORDER_ID_2}`,
          amount: 52205,
        }),
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    psState.verifyTransferImpl = async (reference) => {
      throw new mockPaystack.PaystackError(`Transfer ${reference} not found`, 404);
    };
    const createdRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(createdRes.status, 200);
    assert.equal(psState.calls.initiateTransfer.length, 1);
    assert.equal(psState.calls.initiateTransfer[0].reference, `payout_${ORDER_ID_2}`);
    assert.equal(mockDb.getMockOrder(ORDER_ID_2)?.transfer_code, "TRF_mock_001");
  });

  it("11. Net payout after PLATFORM_FEE_RATE rounded to whole kobo matches across release, retry-payout, settle, webhook, and receipts", async () => {
    const psState = mockPaystack.getPaystackMockState();
    // 1001 NGN gross -> 100100 kobo * 0.985 = 98598.5 -> 98599 whole kobo (985.99 Naira)
    const oddAmounts = feesHelper.calculatePayoutAmounts(1001, 0);
    assert.equal(oddAmounts.grossKobo, 100100);
    assert.equal(oddAmounts.netKobo, 98599);
    assert.equal(oddAmounts.netNaira, 985.99);

    mockDb.seedMockOrder(
      makeBaseOrder({ amount: 1001, delivery_fee: 0, status: "DISPATCHED" }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );

    const relRes = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(relRes.status, 200);
    const relJson = await relRes.json();
    assert.equal(psState.calls.initiateTransfer[0].amount, 98599);
    assert.equal(relJson.payout.amount, 985.99);

    // Retry-payout also transfers rounded whole kobo net amount (98599) and stores 985.99
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        amount: 1001,
        delivery_fee: 0,
        status: "FUNDS_RELEASED",
        product_name: JSON.stringify({
          payout_status: "FAILED",
          transfer_reference: `payout_${ORDER_ID_2}`,
          amount: 985.99,
        }),
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const retRes = await retryPayoutRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/retry-payout`, {
        headers: { "x-seller-key": SELLER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(retRes.status, 200);
    const retJson = await retRes.json();
    assert.equal(psState.calls.initiateTransfer[1].amount, 98599);
    assert.equal(retJson.payout.amount, 985.99);

    // Settle route agrees with netNaira even without prior payout metadata
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        amount: 1001,
        delivery_fee: 0,
        status: "FUNDS_RELEASED",
        product_name: null,
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const settleRes = await settleRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/settle`, {
        headers: { "x-admin-secret": TEST_ADMIN_SECRET },
        body: { manual: true },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(settleRes.status, 200);
    assert.equal((await settleRes.json()).payout.amount, 985.99);

    // transfer.success webhook agrees with netNaira (even if webhook omits amount)
    mockDb.seedMockOrder(
      makeBaseOrder({
        id: ORDER_ID_2,
        amount: 1001,
        delivery_fee: 0,
        status: "FUNDS_RELEASED",
        product_name: null,
      }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const whBody = JSON.stringify({
      event: "transfer.success",
      data: {
        reference: `payout_${ORDER_ID_2}`,
        transfer_code: "TRF_wh_odd",
      },
    });
    const whRes = await webhookRoute.POST(
      makeRequest("http://localhost/api/webhooks/paystack", {
        headers: { "x-paystack-signature": signWebhook(whBody, TEST_WEBHOOK_SECRET) },
        body: whBody,
      })
    );
    assert.equal(whRes.status, 200);
    assert.equal(
      JSON.parse(String(mockDb.getMockOrder(ORDER_ID_2)?.product_name)).amount,
      985.99
    );
  });

  it("12. Dispatch works with or without a rider phone while enforcing seller auth and HELD_IN_ESCROW status", async () => {
    // Unauthorized dispatch (missing key or buyer key) returns 403
    mockDb.seedMockOrder(
      makeBaseOrder({ status: "HELD_IN_ESCROW", rider_phone: null, tracking_code: null }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );

    const noKeyDispatch = await dispatchRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/dispatch`, {
        body: { riderPhone: null },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(noKeyDispatch.status, 403);

    const buyerKeyDispatch = await dispatchRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/dispatch`, {
        headers: { "x-seller-key": BUYER_KEY },
        body: { riderPhone: "08099887766" },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(buyerKeyDispatch.status, 403);

    // Non-HELD_IN_ESCROW status cannot be dispatched (409)
    mockDb.seedMockOrder(
      makeBaseOrder({ id: ORDER_ID_2, status: "PENDING_PAYMENT", rider_phone: null }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const pendingDispatch = await dispatchRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/dispatch`, {
        headers: { "x-seller-key": SELLER_KEY },
        body: { riderPhone: null },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(pendingDispatch.status, 409);

    // A) Dispatch WITHOUT rider phone (digital/service order) saves rider_phone: null
    const serviceDispatch = await dispatchRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/dispatch`, {
        headers: { "x-seller-key": SELLER_KEY },
        body: { riderPhone: "   ", trackingCode: "" },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(serviceDispatch.status, 200);
    const serviceJson = await serviceDispatch.json();
    assert.equal(serviceJson.success, true);
    assert.equal(serviceJson.order.status, "DISPATCHED");
    assert.equal(serviceJson.order.rider_phone, null);
    assert.equal(serviceJson.order.tracking_code, null);
    assert.equal(mockDb.getMockOrder(ORDER_ID)?.rider_phone, null);

    // Buyer can confirm delivery and release funds after no-rider dispatch
    const releaseAfterService = await releaseRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID}/release`, {
        headers: { "x-buyer-key": BUYER_KEY },
      }),
      { params: Promise.resolve({ id: ORDER_ID }) }
    );
    assert.equal(releaseAfterService.status, 200);

    // B) Dispatch WITH rider phone saves trimmed rider_phone and tracking_code
    mockDb.seedMockOrder(
      makeBaseOrder({ id: ORDER_ID_2, status: "HELD_IN_ESCROW", rider_phone: null, tracking_code: null }),
      { seller_secret_key: SELLER_KEY, buyer_key_hash: BUYER_KEY_HASH }
    );
    const riderDispatch = await dispatchRoute.POST(
      makeRequest(`http://localhost/api/orders/${ORDER_ID_2}/dispatch`, {
        headers: { "x-seller-key": SELLER_KEY },
        body: { riderPhone: " 08099887766 ", trackingCode: " GIG-78291 " },
      }),
      { params: Promise.resolve({ id: ORDER_ID_2 }) }
    );
    assert.equal(riderDispatch.status, 200);
    const riderJson = await riderDispatch.json();
    assert.equal(riderJson.success, true);
    assert.equal(riderJson.order.status, "DISPATCHED");
    assert.equal(riderJson.order.rider_phone, "08099887766");
    assert.equal(riderJson.order.tracking_code, "GIG-78291");
    assert.equal(mockDb.getMockOrder(ORDER_ID_2)?.rider_phone, "08099887766");
  });
});
