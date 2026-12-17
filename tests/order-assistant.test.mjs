import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const jiti = createJiti(import.meta.url, {
  alias: {
    "@": rootDir,
  },
});

const orderAssistantRoute = await jiti.import("../app/api/order-assistant/route.ts");

const EXPECTED_WHISPER_PROMPT =
  "Nigerian English and Pidgin sales note. Words: charger head, naira, delivery fee, five hundred, three thousand, 3k, Lekki, Nsukka.";

function makeMultipartRequest(fields) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Blob) {
      formData.append(key, value, "voice-note.webm");
    } else if (value !== undefined) {
      formData.append(key, String(value));
    }
  }
  return new NextRequest("http://localhost/api/order-assistant", {
    method: "POST",
    body: formData,
  });
}

describe("AI Order Assistant transcription, ambiguity & delivery-fee rules", () => {
  const originalFetch = globalThis.fetch;
  const originalGroqKey = process.env.GROQ_API_KEY;

  beforeEach(() => {
    process.env.GROQ_API_KEY = "gsk_test_mock_key";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGroqKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalGroqKey;
    }
  });

  it("uses whisper-large-v3 with language=en and the sales context prompt, returning editable transcript when transcribeOnly=true", async () => {
    let capturedWhisperForm = null;
    let chatCalls = 0;

    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/audio/transcriptions")) {
        capturedWhisperForm = init?.body;
        return new Response(
          JSON.stringify({ text: "Chaja 80, 3000, delivery fee, 500." }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (String(url).includes("/chat/completions")) {
        chatCalls += 1;
      }
      return new Response("Unexpected fetch call", { status: 500 });
    };

    const audioBlob = new Blob(["mock-audio"], { type: "audio/webm" });
    const res = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        transcribeOnly: "true",
        audio: audioBlob,
      })
    );

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.transcript, "Chaja 80, 3000, delivery fee, 500.");
    assert.equal(chatCalls, 0);

    assert.ok(capturedWhisperForm instanceof FormData);
    assert.equal(capturedWhisperForm.get("model"), "whisper-large-v3");
    assert.equal(capturedWhisperForm.get("language"), "en");
    assert.equal(capturedWhisperForm.get("prompt"), EXPECTED_WHISPER_PROMPT);
  });

  it('asks for clarification on "Chaja 80, 3000, delivery fee, 500." and does not mark the order ready', async () => {
    // Even if the LLM overconfidently attempts status: "complete", server guards reject ambiguity
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply: "Charger 80 for 3000 plus 500 delivery.",
                    risk_flag: "Low Risk",
                    orderData: {
                      item_name: "Chaja 80",
                      price_ngn: 3000,
                      delivery_fee_ngn: 500,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const res = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        messages: JSON.stringify([
          { role: "user", text: "Chaja 80, 3000, delivery fee, 500." },
        ]),
      })
    );

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.status, "needs_info");
    assert.match(json.reply, /\?/);
    assert.match(json.reply, /80/);

    // Follow-up clarification resolves cleanly to "complete"
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply: "Ready to lock Charger head for ₦3,500.",
                    risk_flag: "Low Risk",
                    orderData: {
                      item_name: "Charger head",
                      price_ngn: 3000,
                      delivery_fee_ngn: 500,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const turn2 = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        messages: JSON.stringify([
          { role: "user", text: "Chaja 80, 3000, delivery fee, 500." },
          { role: "assistant", text: json.reply },
          { role: "user", text: "Charger head, price is 3000, delivery fee is 500." },
        ]),
      })
    );
    assert.equal(turn2.status, 200);
    const turn2Json = await turn2.json();
    assert.equal(turn2Json.status, "complete");
    assert.equal(turn2Json.orderData.item_name, "Charger head");
    assert.equal(turn2Json.orderData.price_ngn, 3000);
    assert.equal(turn2Json.orderData.delivery_fee_ngn, 500);
  });

  it('asks for clarification on "Cha Cha Head Price 3000 delivery fee iPhone Red." and never assumes free delivery', async () => {
    // Even if the LLM assumes delivery_fee_ngn: 0 and status: "complete", server rejects & asks
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply: "Ready to lock Cha Cha Head for 3000 with free delivery.",
                    risk_flag: "Low Risk",
                    orderData: {
                      item_name: "Cha Cha Head",
                      price_ngn: 3000,
                      delivery_fee_ngn: 0,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const res = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        messages: JSON.stringify([
          { role: "user", text: "Cha Cha Head Price 3000 delivery fee iPhone Red." },
        ]),
      })
    );

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.status, "needs_info");
    assert.equal(json.orderData.delivery_fee_ngn, null);
    assert.match(json.reply, /delivery fee/i);
    assert.match(json.reply, /\?/);
  });

  it("allows 0 delivery fee only when seller explicitly says free or never mentions delivery fee", async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply: "Ready to lock Charger head for ₦3,000.",
                    risk_flag: "Low Risk",
                    orderData: {
                      item_name: "Charger head",
                      price_ngn: 3000,
                      delivery_fee_ngn: null,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    // Never mentions delivery -> defaults to 0 and completes
    const noMentionRes = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        messages: JSON.stringify([
          { role: "user", text: "Charger head 3000" },
        ]),
      })
    );
    const noMentionJson = await noMentionRes.json();
    assert.equal(noMentionJson.status, "complete");
    assert.equal(noMentionJson.orderData.delivery_fee_ngn, 0);

    // Explicitly free delivery -> 0 and completes
    const freeRes = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Gadget Hub",
        messages: JSON.stringify([
          { role: "user", text: "Charger head 3000, free delivery" },
        ]),
      })
    );
    const freeJson = await freeRes.json();
    assert.equal(freeJson.status, "complete");
    assert.equal(freeJson.orderData.delivery_fee_ngn, 0);
  });

  it('completes with price 82000 and fee 3000 for "Send those 2 Nike Dunks size 43 to Lekki, 85k total including 3k delivery, deliver by Friday"', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply:
                      "Ready to lock 2 Nike Dunks (size 43) for ₦85,000 total (₦82,000 + ₦3,000 delivery to Lekki by Friday).",
                    risk_flag: "Warning: No return policy specified for shoe size",
                    orderData: {
                      item_name: "2 Nike Dunks size 43",
                      price_ngn: 82000,
                      delivery_fee_ngn: 3000,
                      delivery_note: "Deliver to Lekki by Friday",
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const res = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Kicks",
        messages: JSON.stringify([
          {
            role: "user",
            text: "Send those 2 Nike Dunks size 43 to Lekki, 85k total including 3k delivery, deliver by Friday",
          },
        ]),
      })
    );

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.status, "complete");
    assert.equal(json.orderData.price_ngn, 82000);
    assert.equal(json.orderData.delivery_fee_ngn, 3000);
    assert.equal(json.orderData.item_name, "2 Nike Dunks size 43");
  });

  it('completes with price 24000 and fee 2000 for "2 nike shoes, 24,000 naira  delivery fee 2k" and allows currency words with total', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply:
                      "Ready to lock 2 nike shoes for ₦26,000 total (₦24,000 + ₦2,000 delivery).",
                    risk_flag: "Warning: No return policy specified for shoe size",
                    orderData: {
                      item_name: "2 nike shoes",
                      price_ngn: 24000,
                      delivery_fee_ngn: 2000,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const res = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Kicks",
        messages: JSON.stringify([
          {
            role: "user",
            text: "2 nike shoes, 24,000 naira  delivery fee 2k",
          },
        ]),
      })
    );

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.status, "complete");
    assert.equal(json.orderData.price_ngn, 24000);
    assert.equal(json.orderData.delivery_fee_ngn, 2000);

    // Also verifies TOTAL_AFTER_RE and TOTAL_BEFORE_RE accept currency words/symbols
    globalThis.fetch = async (url) => {
      if (String(url).includes("/chat/completions")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "complete",
                    reply: "Ready to lock 2 nike shoes for ₦24,000 total.",
                    risk_flag: "Low Risk",
                    orderData: {
                      item_name: "2 nike shoes",
                      price_ngn: 22000,
                      delivery_fee_ngn: 2000,
                      delivery_note: null,
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const nairaTotalRes = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Kicks",
        messages: JSON.stringify([
          {
            role: "user",
            text: "2 nike shoes, 24,000 naira total including delivery fee 2k",
          },
        ]),
      })
    );
    const nairaTotalJson = await nairaTotalRes.json();
    assert.equal(nairaTotalJson.status, "complete");
    assert.equal(nairaTotalJson.orderData.price_ngn, 22000);
    assert.equal(nairaTotalJson.orderData.delivery_fee_ngn, 2000);

    const beforeTotalRes = await orderAssistantRoute.POST(
      makeMultipartRequest({
        storeName: "Safeam Kicks",
        messages: JSON.stringify([
          {
            role: "user",
            text: "2 nike shoes, total of ₦24,000 including delivery fee 2k",
          },
        ]),
      })
    );
    const beforeTotalJson = await beforeTotalRes.json();
    assert.equal(beforeTotalJson.status, "complete");
    assert.equal(beforeTotalJson.orderData.price_ngn, 22000);
    assert.equal(beforeTotalJson.orderData.delivery_fee_ngn, 2000);
  });
});
