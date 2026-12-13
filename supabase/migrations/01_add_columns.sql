-- 01_add_columns.sql
-- Safe to run BEFORE deploying the updated application code.
-- Adds all missing and newly required columns from schema.sql without removing any existing policies.

alter table escrow_orders add column if not exists seller_bank text;
alter table escrow_orders add column if not exists seller_bank_code text;
alter table escrow_orders add column if not exists seller_account_number text;
alter table escrow_orders add column if not exists buyer_name text;
alter table escrow_orders add column if not exists buyer_phone text;
alter table escrow_orders add column if not exists product_name text;
alter table escrow_orders add column if not exists delivery_note text;
alter table escrow_orders add column if not exists delivery_address text;
alter table escrow_orders add column if not exists rider_phone text;
alter table escrow_orders add column if not exists tracking_code text;
alter table escrow_orders add column if not exists paystack_reference text;
alter table escrow_orders add column if not exists paid_at timestamptz;
alter table escrow_orders add column if not exists transfer_code text;
alter table escrow_orders add column if not exists transfer_reference text;

alter table escrow_order_secrets add column if not exists buyer_key_hash text;
