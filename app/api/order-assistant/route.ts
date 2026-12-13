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
  delivery_fee_ngn: number;
  delivery_note: string | null;
}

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
    '    "delivery_fee_ngn": number (default 0 if free delivery or not mentioned),',
    '    "delivery_note": "string or null"',
    "  }",
    "}",
    "",
    "Rules:",
    "- NEVER ask the seller for buyer details (buyer name, phone number, or email). The buyer enters those themselves when opening the generated Paystack escrow link.",
    "- NEVER invent or guess missing fields. Leave unknown item_name, price_ngn, or delivery_note as null, and default delivery_fee_ngn to 0 if free delivery or not mentioned.",
    "- Convert Nigerian shorthand amounts accurately into plain numbers (no commas or currency symbols): e.g., '45k' -> 45000, '45.5k' -> 45500, '1.2m' -> 1200000, '₦120k' -> 120000, 'thirty five thousand' -> 35000.",
    "- If item/service price and delivery fee are stated separately (e.g. 'bag is 25k, dispatch 3k'), set price_ngn to 25000 and delivery_fee_ngn to 3000. If only one total price is mentioned without a separate delivery fee, put it in price_ngn and set delivery_fee_ngn to 0.",
    "- Set status to 'complete' as soon as item_name and price_ngn (> 0) are both known. Do NOT block completion asking for buyer details or optional delivery notes.",
    "- If item_name or price_ngn is missing, set status to 'needs_info' and ask 1-2 short, natural follow-up questions in reply (strictly under 3 sentences) ONLY for the missing item or price.",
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

function normalizeNonNegativeAmount(value: unknown): number {
  const num = parseNumericCandidate(value);
  if (num !== null && num >= 0) {
    return Math.round(num * 100) / 100;
  }
  return 0;
}

function sanitizeResponse(raw: unknown): OrderAssistantResponse {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawOrder = (obj.orderData && typeof obj.orderData === "object"
    ? obj.orderData
    : {}) as Record<string, unknown>;

  const orderData: OrderDataPayload = {
    item_name: normalizeStringField(rawOrder.item_name),
    price_ngn: normalizePositiveAmount(rawOrder.price_ngn),
    delivery_fee_ngn: normalizeNonNegativeAmount(rawOrder.delivery_fee_ngn),
    delivery_note: normalizeStringField(rawOrder.delivery_note),
  };

  const hasCoreFields =
    Boolean(orderData.item_name) &&
    orderData.price_ngn !== null &&
    orderData.price_ngn > 0;

  const status: "needs_info" | "complete" = hasCoreFields
    ? "complete"
    : "needs_info";

  const totalNgn = (orderData.price_ngn ?? 0) + orderData.delivery_fee_ngn;

  const reply =
    normalizeStringField(obj.reply) ??
    (status === "complete"
      ? `Ready to lock ${orderData.item_name} for ₦${totalNgn.toLocaleString("en-NG")}. Click Generate Paystack Escrow Link to continue.`
      : "Please share the item or service name and price in Naira so I can prepare your escrow link.");

  const risk_flag = normalizeStringField(obj.risk_flag) ?? "Low Risk";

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
  whisperForm.append("model", "whisper-large-v3-turbo");
  whisperForm.append(
    "prompt",
    "Nigerian English and Nigerian Pidgin peer-to-peer deal voice note. Common terms: Naira, 45k, 100k, 1.2m, delivery, dispatch, abeg, send, Lekki, Ikeja, Abuja, Port Harcourt, Paystack escrow.",
  );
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

    if (!transcript && parsedMessages.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Could not hear any speech in the voice note. Please try again.",
        },
        { status: 400 },
      );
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
    const result = sanitizeResponse(parsedJson);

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
