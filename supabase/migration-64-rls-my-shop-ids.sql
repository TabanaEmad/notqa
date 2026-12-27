-- 64 — سياسات RLS أسرع بنفس المعنى بالظبط
--
-- اللي اتغير: private.is_member(shop_id) بقت shop_id in (select private.my_shop_ids())
-- على ١٧ سياسة. الاتنين نفس المعنى: العضوية الفعّالة في المحل، لكن is_member
-- بتتنفذ لكل صف، وmy_shop_ids بتتحسب مرة واحدة في أول الاستعلام (SubPlan متكرر).
--
-- النسخة القديمة محفوظة بالكامل في supabase/rls-backup-2026-12-27.sql
-- (وفي آخرها أوامر alter policy جاهزة ترجّعها زي ما كانت).
--
-- مفيش أي توسيع صلاحيات: نفس الأدوار، نفس الأوامر، نفس الشروط.

alter policy customers_insert on public.customers with check (((shop_id in (select private.my_shop_ids())) AND (created_by = ( SELECT auth.uid() AS uid))));
alter policy customers_select on public.customers using ((shop_id in (select private.my_shop_ids())));
alter policy customers_update on public.customers using ((shop_id in (select private.my_shop_ids()))) with check ((shop_id in (select private.my_shop_ids())));
alter policy items_select on public.inventory_items using ((shop_id in (select private.my_shop_ids())));
alter policy invoice_items_select on public.invoice_items using ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_items.invoice_id) AND (i.shop_id in (select private.my_shop_ids()))))));
alter policy invoices_select on public.invoices using ((shop_id in (select private.my_shop_ids())));
alter policy loyalty_insert on public.loyalty_entries with check (((shop_id in (select private.my_shop_ids())) AND (created_by = ( SELECT auth.uid() AS uid))));
alter policy loyalty_select on public.loyalty_entries using ((shop_id in (select private.my_shop_ids())));
alter policy offers_select on public.offers using ((shop_id in (select private.my_shop_ids())));
alter policy orders_select on public.orders using (((shop_id in (select private.my_shop_ids())) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
alter policy orders_update on public.orders using (((shop_id in (select private.my_shop_ids())) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role])))) with check (((shop_id in (select private.my_shop_ids())) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
alter policy published_products_select on public.published_products using ((shop_id in (select private.my_shop_ids())));
alter policy rewards_select on public.rewards using ((shop_id in (select private.my_shop_ids())));
alter policy shift_handovers_read on public.shift_handovers using ((shop_id in (select private.my_shop_ids())));
alter policy shifts_insert on public.shifts with check (((shop_id in (select private.my_shop_ids())) AND (opened_by = auth.uid())));
alter policy shifts_read on public.shifts using ((shop_id in (select private.my_shop_ids())));
alter policy shifts_update on public.shifts using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (opened_by = auth.uid()))) with check ((shop_id in (select private.my_shop_ids())));
