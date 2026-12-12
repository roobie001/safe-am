-- Safeam escrow schema (final locked-down state)
-- Run this in the Supabase SQL editor for fresh environments.

create extension if not exists pgcrypto;

create table if not exists escrow_orders (
  id uuid primary key default gen_random_uuid(),
  item_title text not null,
  amount numeric not null,
  delivery_fee numeric not null default 0,
  delivery_note text,
  delivery_address text,
  rider_phone text,
  tracking_code text,
  seller_name text not null,
  seller_phone text not null,
  seller_bank text,
  seller_bank_code text,
  seller_account_number text,
  buyer_name text,
  buyer_phone text,
  product_name text,
  paystack_reference text,
  paid_at timestamptz,
  transfer_code text,
  transfer_reference text,
  status text not null default 'PENDING_PAYMENT'
    check (status in (
      'PENDING_PAYMENT',
      'HELD_IN_ESCROW',
      'DISPATCHED',
      'FUNDS_RELEASED',
      'DISPUTED'
    )),
  created_at timestamptz not null default now()
);

-- Safe to re-run: adds columns to a table created before they existed.
alter table escrow_orders add column if not exists seller_bank text;
alter table escrow_orders add column if not exists seller_account_number text;
alter table escrow_orders add column if not exists seller_bank_code text;
alter table escrow_orders add column if not exists product_name text;
alter table escrow_orders add column if not exists delivery_note text;
alter table escrow_orders add column if not exists delivery_address text;
alter table escrow_orders add column if not exists rider_phone text;
alter table escrow_orders add column if not exists tracking_code text;
alter table escrow_orders add column if not exists paystack_reference text;
alter table escrow_orders add column if not exists paid_at timestamptz;
alter table escrow_orders add column if not exists transfer_code text;
alter table escrow_orders add column if not exists transfer_reference text;

alter table escrow_orders enable row level security;

-- All reads and writes go through server-side Next.js Route Handlers using
-- the Supabase service role key. No anon or authenticated policies exist.
drop policy if exists "Anyone can read escrow orders" on escrow_orders;
drop policy if exists "Anyone can create escrow orders" on escrow_orders;
drop policy if exists "Anyone can update escrow orders" on escrow_orders;
drop policy if exists "Anyone can update escrow orders except release" on escrow_orders;

-- Access secrets (seller secret key and SHA-256 hash of buyer secret key),
-- isolated in their own table with RLS enabled and NO policies defined.
create table if not exists escrow_order_secrets (
  order_id uuid primary key references escrow_orders (id) on delete cascade,
  seller_secret_key text not null unique,
  buyer_key_hash text,
  created_at timestamptz not null default now()
);

alter table escrow_order_secrets add column if not exists buyer_key_hash text;
alter table escrow_order_secrets enable row level security;
