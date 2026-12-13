# Safeam AI

AI-powered Paystack escrow for peer-to-peer and social commerce.

## Setup

1. Copy `.env.example` to `.env.local` and fill in your Supabase, Paystack, Groq, and `NEXT_PUBLIC_APP_URL` values.
2. Run [supabase/migrations/01_add_columns.sql](supabase/migrations/01_add_columns.sql) in the Supabase SQL Editor (or [supabase/schema.sql](supabase/schema.sql) for a fresh project).
3. Start local development:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## URLs & Webhooks

- Canonical base URL: set `NEXT_PUBLIC_APP_URL` (used for `/pay/[id]` buyer links, `/pay/[id]#key=...` private tracking links, `/seller/[id]?key=...` seller console links, and OpenGraph metadata).
- Paystack webhook endpoint: `/api/webhooks/paystack` (configure `https://<your-domain>/api/webhooks/paystack` in your Paystack Dashboard).
- Buyer payment verification endpoint: `/api/verify-payment`.

## Verification

```bash
npm test
npm run lint
npm run build
```
