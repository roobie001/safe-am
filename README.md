# SafeAm AI

AI-powered Paystack escrow for buying and selling through chats. A seller types,
pastes or speaks a deal in English or Pidgin. AI extracts the terms. The buyer
pays through Paystack, the seller delivers, and the money is released when the
buyer confirms.

Live: https://safe-am.vercel.app/ (Paystack test mode)

## What it does

1. The seller types, pastes or records a voice note. Groq Whisper
   (whisper-large-v3) transcribes it, and the seller can correct the transcript.
2. GPT-OSS 120B (openai/gpt-oss-120b) extracts the item, price, delivery fee and
   total, and flags risks. If numbers are unclear, the assistant asks instead of
   guessing.
3. One click creates a payment link. The buyer pays through Paystack.
4. The server verifies the payment, and the money is held. Only the buyer's
   private key can release it.
5. The seller marks the order delivered (rider details are optional, so
   services work too). The buyer confirms, and the payout is released to the
   seller, less a 1.5% platform fee.

## How to run

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the values (names only are
   listed in `.env.example`): `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_MODE`,
   `NEXT_PUBLIC_PAYSTACK_MODE`, `GROQ_API_KEY`, and optionally `ADMIN_SECRET`.
3. In the Supabase SQL Editor, run `supabase/migrations/01_add_columns.sql`,
   then deploy, then run `supabase/migrations/02_lock_down.sql`.
4. Set the Paystack webhook URL to `https://<your-domain>/api/webhooks/paystack`.
5. `npm run dev` to start, `npm test` to run the tests, `npm run build` to build.

## Built before the sprint (Fri 11 Dec to Sun 13 Dec 2026, Lagos time)

- Fri 11 Dec: initial build of the escrow app, wording change, switch to Groq AI
  with a redesigned link screen, buyer dashboard fix
  (80e41ee, 8e3b218, 848a831, a045695).
- Sun 13 Dec: security hardening with buyer-only release keys, atomic payout
  claims, server-only reads and writes, admin-protected settlement, payout
  retry, database migrations, saved delivery details, removal of unsupported
  claims, and an automated test suite
  (8a5672f, 0cdbcad, 28768e6, 6f9bf7c, ac548b9, 7af6152, 8279e68, 09aadd5,
  3b3fcc3).
- Sun 13 Dec: AI assistant improvements (whisper-large-v3, clarification for
  unclear input, editable transcript), buyer UI gating on saved keys, app URL
  configuration, optional rider phone for digital services, and total and
  quantity handling
  (6c29abd, 59537f4, d63a0e8, dc5ea66, cc1ffc8).

## Built during the sprint (from Mon 14 Dec 2026)

- Thu 17 Dec: the order assistant accepts a currency word next to a total
  (e.g. "24,000 naira total") and asks when a total is ambiguous (89394b2).
- Thu 17 Dec: this README, rewritten for the hackathon submission.

## AI tools used

- Antigravity: code changes and tests.
- Claude (Anthropic): code and security review, and demo video production.
- Inside the app: Groq Whisper (whisper-large-v3) and GPT-OSS 120B.

## Team

- Ogbodo Obiajulu Cajetan, solo.
