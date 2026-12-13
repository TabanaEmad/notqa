-- Instalments, step 1 of 2. Run this on its own, then run step 2.
--
-- A new enum value cannot be used in the same transaction that adds it, and the
-- SQL editor runs one script as one transaction. So the value is added here, and
-- step 2 (which inserts rows with it) runs after.
--
-- Checked against the live project: public.cash_entries already exists with
--   id, shop_id, kind, amount, note, occurred_at, loyalty_entry_id,
--   supplier_doc_id, staff_doc_id, stock_move_id, reverses_id, created_at,
--   created_by, invoice_id
-- and its kind is the enum public.cash_kind. Nothing in that table is changed.

alter type public.cash_kind add value if not exists 'installment';
