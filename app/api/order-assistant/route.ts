import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type, type Content, type Part, type Schema } from "@google/genai";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB safeguard

interface IncomingMessage {
  role: "user" | "assistant";
  text: string;
}

export interface OrderDataPayload {
  item_name: string | null;
  amount_ngn: number | null;
  buyer_name: string | null;
  buyer_phone_or_email: string | null;
  delivery_timeline: string | null;
  condition_and_terms: string | null;
}

export interface OrderAssistantResponse {
  status: "needs_info" | "complete";
  reply: string;
  risk_flag: string;
  orderData: OrderDataPayload;
}

const orderAssistantSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    status: {
      type: Type.STRING,
      format: "enum",
      enum: ["needs_info", "complete"],
      description:
        "Set to 'complete' ONLY when item_name, amount_ngn (positive number), buyer_name, and buyer_phone_or_email are all known. Otherwise set to 'needs_info'.",
    },
    reply: {
      type: Type.STRING,
      description:
        "Concise conversational reply under 3 sentences. If 'needs_info', ask 1-2 brief follow-up questions for missing details. If 'complete', briefly summarize the escrow deal and confirm it is ready.",
    },
    risk_flag: {
      type: Type.STRING,
      description:
        "Brief Nigerian social-commerce risk assessment (e.g. 'Low Risk' or 'Warning: No return policy specified for clothing size').",
    },
    orderData: {
      type: Type.OBJECT,
      properties: {
        item_name: {
          type: Type.STRING,
          nullable: true,
          description: "Item or service name/title being sold, including key variant like size or storage if given.",
        },
        amount_ngn: {
          type: Type.NUMBER,
          nullable: true,
          description:
            "Total deal amount in Nigerian Naira (NGN) as a pure number. Convert shorthand like '45k' -> 45000, '1.2m' -> 1200000.",
        },
        buyer_name: {
          type: Type.STRING,
          nullable: true,
          description: "Buyer's name or social handle if provided.",
        },
        buyer_phone_or_email: {
          type: Type.STRING,
          nullable: true,
          description: "Buyer's Nigerian phone number or email address.",
        },
        delivery_timeline: {
          type: Type.STRING,
          nullable: true,
          description: "Agreed delivery timeline or dispatch destination/method.",
        },
        condition_and_terms: {
          type: Type.STRING,
          nullable: true,
          description: "Item condition, warranty, inspection window, or return/exchange policy.",
        },
      },
      required: [
        "item_name",
        "amount_ngn",
        "buyer_name",
        "buyer_phone_or_email",
        "delivery_timeline",
        "condition_and_terms",
      ],
    },
  },
  required: ["status", "reply", "risk_flag", "orderData"],
};

function buildSystemInstruction(storeName: string): string {
  const merchantLabel = storeName ? `for merchant/provider "${storeName}"` : "for a Nigerian peer-to-peer merchant or service provider";
  return [
    `You are the AI Order Assistant ${merchantLabel} on Safeam, a Nigerian Paystack escrow platform for all peer-to-peer and social commerce.`,
    "Your job is to extract structured escrow order details from any kind of trade (physical products, marketplace listings, freelance/service milestones, or phone/walk-in agreements):",
    "1) A guided multi-turn chat or plain typed deal description,",
    "2) Pasted chats, DMs, or message threads from any platform (WhatsApp, Instagram, Jiji, X, Facebook, SMS, or email), or",
    "3) Voice notes in Nigerian English, Pidgin, or local accents.",
    "",
    "Rules:",
    "- NEVER invent or guess missing fields. Leave unknown fields as null.",
    "- Convert Nigerian shorthand amounts accurately into plain numbers (no commas or currency symbols): e.g., '45k' -> 45000, '45.5k' -> 45500, '1.2m' -> 1200000, '₦120k' -> 120000, 'thirty five thousand' -> 35000.",
    "- If both item/service price and delivery fee are stated separately (e.g. 'bag is 25k, dispatch 3k'), set amount_ngn to the total escrow amount (28000) and note the breakdown inside condition_and_terms.",
    "- Set status to 'complete' ONLY when all four core fields are known: item_name, amount_ngn (> 0), buyer_name, and buyer_phone_or_email.",
    "- If any of those four core fields is missing, set status to 'needs_info' and ask 1-2 short, natural follow-up questions in reply (strictly under 3 sentences).",
    "- When status is 'complete', summarize the confirmed deal in reply (strictly under 3 sentences) and tell the seller they can click 'Generate Paystack Escrow Link'.",
    "- Always provide a brief, practical Nigerian P2P & social-commerce risk_flag. Examples: 'Low Risk' (when condition, timeline, and acceptance/return terms are clear), 'Warning: No return policy specified for clothing/shoe size', 'Warning: High-value gadget without inspection or warranty terms', 'Warning: No revision or acceptance criteria specified for freelance service', 'Warning: No delivery timeline agreed'.",
    "- Preserve previously extracted fields across conversation turns unless the seller updates or corrects them.",
  ].join("\n");
}

function normalizeStringField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAmountField(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

function sanitizeResponse(raw: unknown): OrderAssistantResponse {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawOrder = (obj.orderData && typeof obj.orderData === "object"
    ? obj.orderData
    : {}) as Record<string, unknown>;

  const orderData: OrderDataPayload = {
    item_name: normalizeStringField(rawOrder.item_name),
    amount_ngn: normalizeAmountField(rawOrder.amount_ngn),
    buyer_name: normalizeStringField(rawOrder.buyer_name),
    buyer_phone_or_email: normalizeStringField(rawOrder.buyer_phone_or_email),
    delivery_timeline: normalizeStringField(rawOrder.delivery_timeline),
    condition_and_terms: normalizeStringField(rawOrder.condition_and_terms),
  };

  const hasCoreFields =
    Boolean(orderData.item_name) &&
    orderData.amount_ngn !== null &&
    orderData.amount_ngn > 0 &&
    Boolean(orderData.buyer_name) &&
    Boolean(orderData.buyer_phone_or_email);

  const status: "needs_info" | "complete" =
    obj.status === "complete" && hasCoreFields ? "complete" : "needs_info";

  const reply =
    normalizeStringField(obj.reply) ??
    (status === "complete"
      ? `Ready to lock ${orderData.item_name} for ₦${orderData.amount_ngn?.toLocaleString("en-NG")} with ${orderData.buyer_name}. Click Generate Paystack Escrow Link to continue.`
      : "Please share the item name, price in Naira, and buyer's name and phone or email so I can prepare your escrow link.");

  const risk_flag = normalizeStringField(obj.risk_flag) ?? "Low Risk";

  return {
    status,
    reply,
    risk_flag,
    orderData,
  };
}

export async function POST(request: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { success: false, error: "Server is missing GEMINI_API_KEY configuration." },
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

  let audioPart: Part | null = null;
  if (audioEntry instanceof Blob && audioEntry.size > 0) {
    if (audioEntry.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: "Voice note exceeds the 15 MB size limit." },
        { status: 400 },
      );
    }

    const arrayBuffer = await audioEntry.arrayBuffer();
    const base64Audio = Buffer.from(arrayBuffer).toString("base64");
    const rawMime = audioEntry.type ? audioEntry.type.split(";")[0].trim() : "";
    const mimeType = rawMime.startsWith("audio/") ? rawMime : "audio/webm";

    audioPart = {
      inlineData: {
        data: base64Audio,
        mimeType,
      },
    };
  }

  if (parsedMessages.length === 0 && !audioPart) {
    return NextResponse.json(
      { success: false, error: "Provide at least one message or an audio recording." },
      { status: 400 },
    );
  }

  const contents: Content[] = [];
  for (const msg of parsedMessages) {
    const role = msg.role === "assistant" ? "model" : "user";
    if (contents.length === 0 && role === "model") {
      continue;
    }
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role && Array.isArray(prev.parts)) {
      prev.parts.push({ text: msg.text });
    } else {
      contents.push({
        role,
        parts: [{ text: msg.text }],
      });
    }
  }

  if (audioPart) {
    const audioPromptText =
      "Listen carefully to this voice note from the merchant (which may be in Nigerian English or Pidgin). Extract or update all escrow order details and Nigerian shorthand prices.";
    const lastContent = contents[contents.length - 1];

    if (lastContent && lastContent.role === "user" && Array.isArray(lastContent.parts)) {
      lastContent.parts.push(audioPart);
    } else {
      contents.push({
        role: "user",
        parts: [{ text: audioPromptText }, audioPart],
      });
    }
  }

  if (contents.length === 0) {
    return NextResponse.json(
      { success: false, error: "Provide at least one user message or an audio recording." },
      { status: 400 },
    );
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config: {
        systemInstruction: buildSystemInstruction(storeName),
        responseMimeType: "application/json",
        responseSchema: orderAssistantSchema,
        temperature: 0.2,
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return NextResponse.json(
        { success: false, error: "Empty response from Gemini." },
        { status: 502 },
      );
    }

    const parsedJson = JSON.parse(rawText);
    const result = sanitizeResponse(parsedJson);

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("[order-assistant] Gemini error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to analyze order details.";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 },
    );
  }
}
