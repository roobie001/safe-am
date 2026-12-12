-- 01_add_columns.sql
-- Safe to run BEFORE deploying the updated application code.
-- Adds missing and newly required columns without removing any existing policies.

alter table escrow_orders add column if not exists product_name text;
alter table escrow_orders add column if not exists delivery_note text;
alter table escrow_orders add column if not exists delivery_address text;
alter table escrow_orders add column if not exists rider_phone text;
alter table escrow_orders add column if not exists tracking_code text;

alter table escrow_order_secrets add column if not exists buyer_key_hash text;
