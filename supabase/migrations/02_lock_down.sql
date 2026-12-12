-- 02_lock_down.sql
-- Run AFTER deploying the updated application code (so all reads/writes go via API routes).
-- Removes public anon/authenticated SELECT and UPDATE policies on escrow_orders.

alter table escrow_orders enable row level security;
alter table escrow_order_secrets enable row level security;

drop policy if exists "Anyone can read escrow orders" on escrow_orders;
drop policy if exists "Anyone can create escrow orders" on escrow_orders;
drop policy if exists "Anyone can update escrow orders" on escrow_orders;
drop policy if exists "Anyone can update escrow orders except release" on escrow_orders;
