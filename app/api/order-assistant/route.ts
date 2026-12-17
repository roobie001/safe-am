import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

function getGroqApiKey(): string {
  const fromEnv = process.env.GROQ_API_KEY?.trim();
  if (fromEnv) return fromEnv;

  try {
    const cwd = process.cwd();
    for (const filename of [".env.local", ".env"]) {
      const envPath = path.resolve(cwd, filename);
      if (!fs.existsSync(/*turbopackIgnore: true*/ envPath)) continue;
      const content = fs.readFileSync(/*turbopackIgnore: true*/ envPath, "utf8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) continue;
        if (trimmed.slice(0, eqIdx).trim() === "GROQ_API_KEY") {
          const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "").trim();
          if (val) return val;
        }
      }
    }
  } catch {
    // Ignore disk read errors and report missing configuration
  }
  return "";
}

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB safeguard

interface IncomingMessage {
  role: "user" | "assistant";
  text: string;
}

export interface OrderDataPayload {
  item_name: string | null;
  price_ngn: number | null;
  delivery_fee_ngn: number | null;
  delivery_note: string | null;
}

const WHISPER_PROMPT =
  "Nigerian English and Pidgin sales note. Words: charger head, naira, delivery fee, five hundred, three thousand, 3k, Lekki, Nsukka.";

export interface OrderAssistantResponse {
  status: "needs_info" | "complete";
  reply: string;
  risk_flag: string;
  orderData: OrderDataPayload;
}

interface GroqMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function buildSystemInstruction(storeName: string): string {
  const merchantLabel = storeName
    ? `for merchant/provider "${storeName}"`
    : "for a Nigerian peer-to-peer merchant or service provider";

  return [
    `You are the AI Order Assistant ${merchantLabel} on Safeam, a Nigerian Paystack escrow platform for all peer-to-peer and social commerce.`,
    "Your job is to extract structured escrow order details from any kind of trade (physical products, marketplace listings, freelance/service milestones, or phone/walk-in agreements):",
    "1) A guided multi-turn chat or plain typed deal description,",
    "2) Pasted chats, DMs, or message threads from any platform (WhatsApp, Instagram, Jiji, X, Facebook, SMS, or email), or",
    "3) Transcribed voice notes in Nigerian English or Pidgin.",
    "",
    "You MUST respond with a single valid JSON object matching this exact structure:",
    "{",
    '  "status": "needs_info" | "complete",',
    '  "reply": "string (concise conversational message under 3 sentences)",',
    '  "risk_flag": "string (brief Nigerian P2P & social-commerce risk assessment)",',
    '  "orderData": {',
    '    "item_name": "string or null",',
    '    "price_ngn": number or null,',
    '    "delivery_fee_ngn": number or null (0 ONLY if explicitly free or delivery fee is never mentioned; null if mentioned without a clear amount),',
    '    "delivery_note": "string or null"',
    "  }",
    "}",
    "",
    "Rules:",
    "- NEVER ask the seller for buyer details (buyer name, phone number, or email). The buyer enters those themselves when opening the generated Paystack escrow link.",
    "- NEVER invent or guess missing fields. Leave unknown item_name, price_ngn, delivery_fee_ngn, or delivery_note as null.",
    "- NEVER assume free delivery (0). Set delivery_fee_ngn to 0 ONLY if the seller explicitly says delivery is free (e.g. 'free delivery', 'no delivery fee') OR if delivery/shipping/dispatch fee is never mentioned at all. If delivery fee / dispatch / shipping is mentioned without a clear numeric amount (or has garbled words instead of an amount), set delivery_fee_ngn to null, set status to 'needs_info', and ask for the delivery fee.",
    "- Ambiguity & garbled-transcript rule: If there are several possible prices, a standalone number with no clear meaning (e.g., an unexplained extra number next to the item or price), or garbled/nonsense words near the item, price, or delivery fee, set status to 'needs_info' and ask a short clarifying question. Do NOT guess or mark the order ready.",
    "- Convert Nigerian shorthand amounts accurately into plain numbers (no commas or currency symbols): e.g., '45k' -> 45000, '45.5k' -> 45500, '1.2m' -> 1200000, '₦120k' -> 120000, 'thirty five thousand' -> 35000.",
    "- If item/service price and delivery fee are stated separately (e.g. 'bag is 25k, dispatch 3k'), set price_ngn to 25000 and delivery_fee_ngn to 3000. If a total explicitly includes delivery (e.g. '85k total including 3k delivery'), subtract the delivery fee so price_ngn is 82000 and delivery_fee_ngn is 3000. If the seller writes 'X total, delivery fee Y' (e.g. '24,000 naira total, delivery fee 2k') without making clear whether X already includes Y or excludes Y, do NOT guess: set status to 'needs_info' and ask the seller whether X includes the delivery fee. If only one price is mentioned without a delivery fee mention, put it in price_ngn and set delivery_fee_ngn to 0.",
    "- Set status to 'complete' ONLY when item_name is clear, price_ngn (> 0) is unambiguous, delivery_fee_ngn is resolved (a number >= 0), and no unexplained numbers or garbled price/fee words remain.",
    "- If anything required is missing, ambiguous, or garbled, set status to 'needs_info' and ask 1-2 short, natural clarifying questions in reply (strictly under 3 sentences).",
    "- When status is 'complete', summarize the confirmed deal in reply (strictly under 3 sentences) and tell the seller they can click 'Generate Paystack Escrow Link'.",
    "- Always provide a brief, practical Nigerian P2P & social-commerce risk_flag focused on the deal terms without blocking link generation. Examples: 'Low Risk' (when condition, timeline, or acceptance/return terms are clear), 'Warning: No return policy specified for clothing/shoe size', 'Warning: High-value gadget without inspection or warranty terms', 'Warning: No revision or acceptance criteria specified for freelance service', 'Warning: No delivery timeline or terms specified'.",
    "- Preserve previously extracted fields across conversation turns unless the seller updates or corrects them.",
  ].join("\n");
}

function normalizeStringField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseNumericCandidate(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const cleaned = value.replace(/[₦,\s]/g, "");
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizePositiveAmount(value: unknown): number | null {
  const num = parseNumericCandidate(value);
  if (num !== null && num > 0) {
    return Math.round(num * 100) / 100;
  }
  return null;
}

function normalizeNullableNonNegativeAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = parseNumericCandidate(value);
  if (num !== null && num >= 0) {
    return Math.round(num * 100) / 100;
  }
  return null;
}

const DELIVERY_FEE_PHRASE_RE =
  /\b(?:delivery\s*fee|dispatch\s*fee|shipping\s*fee|waybill\s*fee|courier\s*fee|delivery\s+charge)\b/i;

const FREE_DELIVERY_RE =
  /\b(?:free\s*(?:delivery|shipping|dispatch|courier)|(?:delivery|shipping|dispatch|courier)\s*(?:fee\s*)?(?:is\s*)?(?:free|zero|0|none|nil)|no\s*(?:delivery|shipping|dispatch|courier)\s*fee)\b/i;

const AMOUNT_TOKEN_RE = /(?:₦|ngn)?\s*\b(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(k|m))?\b/gi;

const WORD_AMOUNT_RE =
  /\b(?:free|zero|hundred|thousand|million|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|one|two|three|four|five|six|seven|eight|nine)\b/i;

const SAFE_NUMBER_PREFIX_RE =
  /\b(?:size|sz|qty|quantity|iphone|galaxy|samsung|pixel|redmi|tecno|infinix|series|gen|ps|playstation|xbox|model|tier|pack|set|batch|no|number|#)\s*$/i;

const SAFE_NUMBER_SUFFIX_RE =
  /^\s*(?:pcs|pieces|piece|pairs|pair|units|unit|packs|pack|cartons|carton|bags|bag|yards|yard|kg|g|ml|l|gb|tb|ram|w|watt|watts|v|volt|volts|mah|hz|inch|inches|ft|cm|mm|pm|am|pro|plus|max|ultra|mini|air|x)\b/i;

function parseShorthandToken(numStr: string, suffix?: string): number {
  const base = Number(numStr.replace(/,/g, ""));
  if (!Number.isFinite(base)) return NaN;
  const mult =
    suffix?.toLowerCase() === "k"
      ? 1000
      : suffix?.toLowerCase() === "m"
      ? 1000000
      : 1;
  return Math.round(base * mult * 100) / 100;
}

function deliveryPhraseHasClearAmount(text: string): boolean {
  if (FREE_DELIVERY_RE.test(text)) return true;

  const match = DELIVERY_FEE_PHRASE_RE.exec(text);
  if (!match) return true;

  const start = match.index;
  const end = start + match[0].length;
  const afterWindow = text.slice(end, end + 32);
  const beforeWindow = text.slice(Math.max(0, start - 20), start);

  // Clear amount directly after "delivery fee" (e.g. "delivery fee, 500" or "delivery fee is five hundred")
  const afterNumberMatch = /^[\s,:-]*(?:is\s+|of\s+|at\s+)?(?:₦|ngn\s*)?(\d+(?:,\d{3})*(?:\.\d+)?\s*(?:k|m)?)\b/i.exec(
    afterWindow
  );
  if (afterNumberMatch) return true;

  const afterWordsOnly = /^[\s,:-]*(?:is\s+|of\s+|at\s+)?([a-z\s]{1,28})/i.exec(afterWindow);
  if (afterWordsOnly && WORD_AMOUNT_RE.test(afterWordsOnly[1])) {
    return true;
  }

  // Clear amount immediately before "delivery fee" (e.g. "500 delivery fee", not "Price 3000 delivery fee")
  const beforeClean = beforeWindow.replace(/\b(?:price|amount|cost)\s+\d+(?:,\d{3})*(?:\.\d+)?\s*(?:k|m)?\s*$/i, "");
  if (/(?:₦|ngn\s*)?\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:k|m)?[\s,:-]*$/i.test(beforeClean)) {
    return true;
  }

  return false;
}

const ITEM_QUANTITY_SUFFIX_RE =
  /^\s+(?!(?:ngn|naira|kobo|only|total|each|per|delivery|dispatch|shipping|fee|price|cost|amount|or|and|to|from|at|by|in|on|with)\b)[a-z]{2,}/i;

const TOTAL_BEFORE_RE =
  /\b(?:grand\s+)?total(?:\s+(?:is|of|price|amount|cost))?\s*[:=-]?\s*(?:(?:naira|ngn)\s+|₦\s*)?$/i;

const TOTAL_AFTER_RE =
  /^\s*(?:(?:naira|ngn)\s+|₦\s*)?(?:all\s+together|altogether|in\s+total|total)\b/i;

function findUnexplainedNumbers(
  text: string,
  orderData: OrderDataPayload
): string[] {
  const unexplained: string[] = [];
  const matches = text.matchAll(AMOUNT_TOKEN_RE);

  for (const m of matches) {
    const rawNum = m[1];
    const suffix = m[2];
    const idx = m.index ?? 0;
    const matchEnd = idx + m[0].length;
    const hasCurrencyPrefix = /(?:₦|ngn)/i.test(m[0]);

    // Ignore phone-like sequences or dates/times
    const digitsOnly = rawNum.replace(/,/g, "");
    if (!suffix && digitsOnly.length >= 7 && digitsOnly.startsWith("0")) {
      continue;
    }

    const before = text.slice(Math.max(0, idx - 24), idx);
    const after = text.slice(matchEnd, matchEnd + 24);
    if (SAFE_NUMBER_PREFIX_RE.test(before) || SAFE_NUMBER_SUFFIX_RE.test(after)) {
      continue;
    }

    const val = parseShorthandToken(rawNum, suffix);
    if (!Number.isFinite(val)) continue;

    // Allow item quantities before product words (e.g. "2 Nike Dunks"),
    // while still flagging bare numbers like "Chaja 80, 3000".
    const isItemQuantity =
      !hasCurrencyPrefix &&
      !suffix &&
      Number.isInteger(val) &&
      val >= 1 &&
      val <= 999 &&
      ITEM_QUANTITY_SUFFIX_RE.test(after);
    if (isItemQuantity) {
      continue;
    }

    const matchesPrice =
      orderData.price_ngn !== null && Math.abs(val - orderData.price_ngn) < 0.01;
    const matchesDelivery =
      orderData.delivery_fee_ngn !== null &&
      Math.abs(val - orderData.delivery_fee_ngn) < 0.01;
    const matchesTotal =
      orderData.price_ngn !== null &&
      orderData.delivery_fee_ngn !== null &&
      Math.abs(val - (orderData.price_ngn + orderData.delivery_fee_ngn)) < 0.01 &&
      (TOTAL_AFTER_RE.test(after) || TOTAL_BEFORE_RE.test(before));

    if (!matchesPrice && !matchesDelivery && !matchesTotal) {
      unexplained.push(m[0].trim());
    }
  }

  return unexplained;
}

function sanitizeResponse(
  raw: unknown,
  conversationMessages: GroqMessage[]
): OrderAssistantResponse {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawOrder = (obj.orderData && typeof obj.orderData === "object"
    ? obj.orderData
    : {}) as Record<string, unknown>;

  const orderData: OrderDataPayload = {
    item_name: normalizeStringField(rawOrder.item_name),
    price_ngn: normalizePositiveAmount(rawOrder.price_ngn),
    delivery_fee_ngn: normalizeNullableNonNegativeAmount(rawOrder.delivery_fee_ngn),
    delivery_note: normalizeStringField(rawOrder.delivery_note),
  };

  const userMessages = conversationMessages
    .filter((m) => m.role === "user")
    .map((m) => m.content);
  const latestUserText = userMessages[userMessages.length - 1] ?? "";
  const allUserText = userMessages.join("\n");

  const deliveryMentionedInLatest = DELIVERY_FEE_PHRASE_RE.test(latestUserText);
  const deliveryMentionedEver = DELIVERY_FEE_PHRASE_RE.test(allUserText);

  let missingDeliveryFee = false;
  if (deliveryMentionedInLatest && !deliveryPhraseHasClearAmount(latestUserText)) {
    orderData.delivery_fee_ngn = null;
    missingDeliveryFee = true;
  } else if (deliveryMentionedEver && orderData.delivery_fee_ngn === null) {
    missingDeliveryFee = true;
  } else if (
    !deliveryMentionedEver &&
    orderData.delivery_fee_ngn === null
  ) {
    orderData.delivery_fee_ngn = 0;
  }

  const unexplainedNumbers = findUnexplainedNumbers(latestUserText, orderData);

  const modelNeedsInfo = obj.status === "needs_info";
  const hasCoreFields =
    Boolean(orderData.item_name) &&
    orderData.price_ngn !== null &&
    orderData.price_ngn > 0 &&
    orderData.delivery_fee_ngn !== null;

  const needsClarification =
    modelNeedsInfo ||
    !hasCoreFields ||
    missingDeliveryFee ||
    unexplainedNumbers.length > 0;

  const status: "needs_info" | "complete" = needsClarification
    ? "needs_info"
    : "complete";

  const totalNgn =
    (orderData.price_ngn ?? 0) + (orderData.delivery_fee_ngn ?? 0);

  let reply = normalizeStringField(obj.reply);
  if (status === "needs_info") {
    if (
      missingDeliveryFee &&
      (obj.status === "complete" || !reply || !reply.includes("?") || !/delivery|fee/i.test(reply))
    ) {
      reply =
        "You mentioned a delivery fee, but the amount isn't clear. How much is the delivery fee in Naira (or is delivery free)?";
    } else if (
      unexplainedNumbers.length > 0 &&
      (!reply || !reply.includes("?") || obj.status === "complete")
    ) {
      reply = `I noticed an unclear number (${unexplainedNumbers.join(", ")}) alongside the item and price. Could you confirm the exact item name, item price, and delivery fee?`;
    } else if (!reply || obj.status === "complete") {
      reply =
        "Some details in your message look unclear. Could you confirm the exact item name, price in Naira, and delivery fee?";
    }
  } else if (!reply) {
    reply = `Ready to lock ${orderData.item_name} for ₦${totalNgn.toLocaleString("en-NG")}. Click Generate Paystack Escrow Link to continue.`;
  }

  let risk_flag = normalizeStringField(obj.risk_flag) ?? "Low Risk";
  if (status === "needs_info" && /^low\s*risk$/i.test(risk_flag)) {
    risk_flag = missingDeliveryFee
      ? "Clarification Needed: Delivery fee amount is unclear"
      : "Clarification Needed: Unclear numbers or deal terms";
  }

  return {
    status,
    reply,
    risk_flag,
    orderData,
  };
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "m4a";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
  return "webm";
}

async function transcribeAudioWithGroq(
  apiKey: string,
  audioBlob: Blob,
): Promise<string> {
  const rawMime = audioBlob.type ? audioBlob.type.split(";")[0].trim() : "";
  const mimeType = rawMime.startsWith("audio/") ? rawMime : "audio/webm";
  const ext = extensionForMime(mimeType);
  const audioFile = new File([audioBlob], `voice-note.${ext}`, {
    type: mimeType,
  });

  const whisperForm = new FormData();
  whisperForm.append("file", audioFile);
  whisperForm.append("model", "whisper-large-v3");
  whisperForm.append("language", "en");
  whisperForm.append("prompt", WHISPER_PROMPT);
  whisperForm.append("response_format", "json");

  const res = await fetch(`${GROQ_BASE_URL}/audio/transcriptions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: whisperForm,
  });

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const errMsg =
      json?.error?.message ||
      json?.message ||
      `Groq Whisper transcription failed (${res.status}).`;
    throw new Error(errMsg);
  }

  return typeof json?.text === "string" ? json.text.trim() : "";
}

export async function POST(request: NextRequest) {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    return NextResponse.json(
      { success: false, error: "Server is missing GROQ_API_KEY configuration." },
      { status: 500 },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, error: "Request must be multipart/form-data." },
      { status: 400 },
    );
  }

  const rawMessages = formData.get("messages");
  const storeName = String(formData.get("storeName") ?? "").trim();
  const audioEntry = formData.get("audio");
  const transcribeOnlyFlag = String(formData.get("transcribeOnly") ?? "").trim();
  const transcribeOnly =
    transcribeOnlyFlag === "true" || transcribeOnlyFlag === "1";

  let parsedMessages: IncomingMessage[] = [];
  if (typeof rawMessages === "string" && rawMessages.trim().length > 0) {
    try {
      const candidate = JSON.parse(rawMessages);
      if (!Array.isArray(candidate)) {
        return NextResponse.json(
          { success: false, error: "messages must be a JSON array." },
          { status: 400 },
        );
      }
      parsedMessages = candidate
        .filter(
          (item): item is IncomingMessage =>
            Boolean(item) &&
            typeof item === "object" &&
            (item.role === "user" || item.role === "assistant") &&
            typeof item.text === "string",
        )
        .map((item) => ({
          role: item.role,
          text: item.text.trim(),
        }))
        .filter((item) => item.text.length > 0);
    } catch {
      return NextResponse.json(
        { success: false, error: "messages must be valid JSON." },
        { status: 400 },
      );
    }
  }

  let transcript: string | null = null;
  if (audioEntry instanceof Blob && audioEntry.size > 0) {
    if (audioEntry.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: "Voice note exceeds the 15 MB size limit." },
        { status: 400 },
      );
    }

    try {
      transcript = await transcribeAudioWithGroq(apiKey, audioEntry);
    } catch (error) {
      console.error("[order-assistant] Groq Whisper error:", error);
      const message =
        error instanceof Error ? error.message : "Failed to transcribe voice note.";
      return NextResponse.json(
        { success: false, error: message },
        { status: 502 },
      );
    }

    if (!transcript && (transcribeOnly || parsedMessages.length === 0)) {
      return NextResponse.json(
        {
          success: false,
          error: "Could not hear any speech in the voice note. Please try again.",
        },
        { status: 400 },
      );
    }

    if (transcribeOnly) {
      return NextResponse.json({
        success: true,
        transcript,
      });
    }
  }

  const conversationMessages: GroqMessage[] = [];
  for (const msg of parsedMessages) {
    if (conversationMessages.length === 0 && msg.role === "assistant") {
      continue;
    }
    const prev = conversationMessages[conversationMessages.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = `${prev.content}\n${msg.text}`;
    } else {
      conversationMessages.push({
        role: msg.role,
        content: msg.text,
      });
    }
  }

  if (transcript) {
    const lastMessage = conversationMessages[conversationMessages.length - 1];
    if (lastMessage && lastMessage.role === "user") {
      lastMessage.content =
        lastMessage.content === "Voice note recorded"
          ? transcript
          : `${lastMessage.content}\n${transcript}`;
    } else {
      conversationMessages.push({
        role: "user",
        content: transcript,
      });
    }
  }

  if (conversationMessages.length === 0) {
    return NextResponse.json(
      {
        success: false,
        error: "Provide at least one user message or an audio recording.",
      },
      { status: 400 },
    );
  }

  try {
    const groqRes = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        temperature: 0.2,
        reasoning_effort: "low",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: buildSystemInstruction(storeName) },
          ...conversationMessages,
        ],
      }),
    });

    const groqJson = await groqRes.json().catch(() => null);
    if (!groqRes.ok) {
      const errMsg =
        groqJson?.error?.message ||
        groqJson?.message ||
        `Groq request failed (${groqRes.status}).`;
      throw new Error(errMsg);
    }

    const rawText = groqJson?.choices?.[0]?.message?.content?.trim();
    if (!rawText) {
      return NextResponse.json(
        { success: false, error: "Empty response from Groq." },
        { status: 502 },
      );
    }

    const parsedJson = JSON.parse(rawText);
    const result = sanitizeResponse(parsedJson, conversationMessages);

    return NextResponse.json({
      success: true,
      ...(transcript ? { transcript } : {}),
      ...result,
    });
  } catch (error) {
    console.error("[order-assistant] Groq error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to analyze order details.";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 },
    );
  }
}
