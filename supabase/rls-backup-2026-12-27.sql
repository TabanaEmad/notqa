-- نسخة احتياطية من كل سياسات RLS في السكيما public قبل تغيير ٢٧ ديسمبر ٢٠٢٦
-- الغرض: الرجوع في خطوة واحدة لو أي اختبار فشل.
-- الطريقة:
--   ١) drop policy <name> on public.<table>;   (لو عايز تعيد إنشاء السياسة من الأول)
--   ٢) نفّذ الـcreate policy من الملف ده.
-- وفي آخر الملف: أوامر alter policy جاهزة ترجّع الـ١٧ سياسة اللي اتغيرت لقيمها القديمة بالظبط.

-- ===== كل سياسات public وقت النسخ =====
create policy attendance_insert on public.attendance as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR ((staff_id = private.staff_id_of(shop_id)) AND (created_by = ( SELECT auth.uid() AS uid)))));
create policy attendance_select on public.attendance as permissive for SELECT to authenticated using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (staff_id = private.staff_id_of(shop_id))));
create policy attendance_update on public.attendance as permissive for UPDATE to authenticated using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (staff_id = private.staff_id_of(shop_id)))) with check ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (staff_id = private.staff_id_of(shop_id))));
create policy audit_select_owner on public.audit_log as permissive for SELECT to authenticated using (((shop_id IS NOT NULL) AND private.has_role(shop_id, ARRAY['owner'::shop_role])));
create policy cash_entries_owner_read on public.cash_entries as permissive for SELECT to authenticated using (is_shop_owner(shop_id));
create policy cash_insert_cashier on public.cash_entries as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['cashier'::shop_role]) AND (((kind = 'sale'::cash_kind) AND (amount > (0)::numeric) AND ((loyalty_entry_id IS NOT NULL) OR (invoice_id IS NOT NULL))) OR ((kind = 'adjust'::cash_kind) AND (reverses_id IS NOT NULL) AND private.cash_from_loyalty(reverses_id)))));
create policy cash_insert_owner on public.cash_entries as permissive for INSERT to authenticated with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy platform_read_cash_entries on public.cash_entries as permissive for SELECT to authenticated using (is_platform_admin());
create policy courier_handovers_read on public.courier_handovers as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy customers_delete on public.customers as permissive for DELETE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy customers_insert on public.customers as permissive for INSERT to authenticated with check ((private.is_member(shop_id) AND (created_by = ( SELECT auth.uid() AS uid))));
create policy customers_select on public.customers as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy customers_update on public.customers as permissive for UPDATE to authenticated using (private.is_member(shop_id)) with check (private.is_member(shop_id));
create policy platform_read_customers on public.customers as permissive for SELECT to authenticated using (is_platform_admin());
create policy delivery_zones_read on public.delivery_zones as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy delivery_zones_write on public.delivery_zones as permissive for ALL to authenticated using (is_shop_owner(shop_id)) with check (is_shop_owner(shop_id));
create policy game_plays_hide on public.game_plays as permissive for UPDATE to public using ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_plays.shop_id) AND (m.user_id = auth.uid()) AND (m.role = 'owner'::shop_role) AND COALESCE(m.active, true))))) with check ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_plays.shop_id) AND (m.user_id = auth.uid()) AND (m.role = 'owner'::shop_role) AND COALESCE(m.active, true)))));
create policy game_plays_read on public.game_plays as permissive for SELECT to public using ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_plays.shop_id) AND (m.user_id = auth.uid()) AND (m.role = 'owner'::shop_role) AND COALESCE(m.active, true)))));
create policy game_settings_owner on public.game_settings as permissive for ALL to public using ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_settings.shop_id) AND (m.user_id = auth.uid()) AND (m.role = 'owner'::shop_role) AND COALESCE(m.active, true))))) with check ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_settings.shop_id) AND (m.user_id = auth.uid()) AND (m.role = 'owner'::shop_role) AND COALESCE(m.active, true)))));
create policy game_settings_read on public.game_settings as permissive for SELECT to public using ((EXISTS ( SELECT 1
   FROM shop_members m
  WHERE ((m.shop_id = game_settings.shop_id) AND (m.user_id = auth.uid()) AND COALESCE(m.active, true)))));
create policy installment_parts_delete on public.installment_parts as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_parts_read on public.installment_parts as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_parts_update on public.installment_parts as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_parts_write on public.installment_parts as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy installment_payments_delete on public.installment_payments as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_payments_read on public.installment_payments as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_payments_update on public.installment_payments as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_payments_write on public.installment_payments as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy installment_plans_delete on public.installment_plans as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy installment_plans_read on public.installment_plans as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy installment_plans_update on public.installment_plans as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy installment_plans_write on public.installment_plans as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy item_costs_owner on public.inventory_item_costs as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy inventory_items_insert_owner on public.inventory_items as permissive for INSERT to authenticated with check (is_shop_owner(shop_id));
create policy inventory_items_update_owner on public.inventory_items as permissive for UPDATE to authenticated using (is_shop_owner(shop_id)) with check (is_shop_owner(shop_id));
create policy items_owner on public.inventory_items as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy items_select on public.inventory_items as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy platform_read_inventory_items on public.inventory_items as permissive for SELECT to authenticated using (is_platform_admin());
create policy moves_insert_cashier on public.inventory_moves as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['cashier'::shop_role]) AND (qty_delta < 0) AND (source = 'sale'::move_source)));
create policy moves_insert_owner on public.inventory_moves as permissive for INSERT to authenticated with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy moves_select_owner on public.inventory_moves as permissive for SELECT to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy invoice_items_insert on public.invoice_items as permissive for INSERT to authenticated with check ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_items.invoice_id) AND private.has_role(i.shop_id, ARRAY['owner'::shop_role, 'cashier'::shop_role])))));
create policy invoice_items_select on public.invoice_items as permissive for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_items.invoice_id) AND private.is_member(i.shop_id)))));
create policy platform_read_invoice_items on public.invoice_items as permissive for SELECT to authenticated using (is_platform_admin());
create policy invoices_insert on public.invoices as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['owner'::shop_role, 'cashier'::shop_role]) AND (created_by = ( SELECT auth.uid() AS uid))));
create policy invoices_select on public.invoices as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy invoices_update_owner on public.invoices as permissive for UPDATE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy platform_read_invoices on public.invoices as permissive for SELECT to authenticated using (is_platform_admin());
create policy loyalty_insert on public.loyalty_entries as permissive for INSERT to authenticated with check ((private.is_member(shop_id) AND (created_by = ( SELECT auth.uid() AS uid))));
create policy loyalty_select on public.loyalty_entries as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy platform_read_loyalty_entries on public.loyalty_entries as permissive for SELECT to authenticated using (is_platform_admin());
create policy message_log_delete on public.message_log as permissive for DELETE to authenticated using (is_shop_member(shop_id));
create policy message_log_owner_read on public.message_log as permissive for SELECT to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy message_log_update on public.message_log as permissive for UPDATE to authenticated using (is_shop_member(shop_id)) with check (is_shop_member(shop_id));
create policy message_log_write on public.message_log as permissive for INSERT to authenticated with check (is_shop_member(shop_id));
create policy offers_delete on public.offers as permissive for DELETE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy offers_insert on public.offers as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['owner'::shop_role]) AND (created_by = ( SELECT auth.uid() AS uid))));
create policy offers_select on public.offers as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy offers_update on public.offers as permissive for UPDATE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy order_events_read on public.order_events as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy platform_read_order_events on public.order_events as permissive for SELECT to authenticated using (is_platform_admin());
create policy orders_select on public.orders as permissive for SELECT to authenticated using ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
create policy orders_update on public.orders as permissive for UPDATE to authenticated using ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role])))) with check ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
create policy platform_read_orders on public.orders as permissive for SELECT to authenticated using (is_platform_admin());
create policy platform_admins_self on public.platform_admins as permissive for SELECT to authenticated using ((user_id = auth.uid()));
create policy platform_read_published_products on public.published_products as permissive for SELECT to authenticated using (is_platform_admin());
create policy published_products_delete on public.published_products as permissive for DELETE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy published_products_insert on public.published_products as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['owner'::shop_role]) AND (created_by = ( SELECT auth.uid() AS uid))));
create policy published_products_select on public.published_products as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy published_products_update on public.published_products as permissive for UPDATE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy platform_read_rewards on public.rewards as permissive for SELECT to authenticated using (is_platform_admin());
create policy rewards_owner on public.rewards as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy rewards_select on public.rewards as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy shift_handovers_insert on public.shift_handovers as permissive for INSERT to authenticated with check ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (from_user = auth.uid())));
create policy shift_handovers_read on public.shift_handovers as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy platform_read_shifts on public.shifts as permissive for SELECT to authenticated using (is_platform_admin());
create policy shifts_insert on public.shifts as permissive for INSERT to authenticated with check ((private.is_member(shop_id) AND (opened_by = auth.uid())));
create policy shifts_read on public.shifts as permissive for SELECT to authenticated using (private.is_member(shop_id));
create policy shifts_update on public.shifts as permissive for UPDATE to authenticated using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (opened_by = auth.uid()))) with check (private.is_member(shop_id));
create policy shop_invites_owner on public.shop_invites as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy platform_read_shop_members on public.shop_members as permissive for SELECT to authenticated using (is_platform_admin());
create policy shop_members_delete on public.shop_members as permissive for DELETE to authenticated using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) AND (user_id <> ( SELECT auth.uid() AS uid))));
create policy shop_members_insert_first_owner on public.shop_members as permissive for INSERT to authenticated with check (((user_id = ( SELECT auth.uid() AS uid)) AND (role = 'owner'::shop_role) AND (private.shop_created_by(shop_id) = ( SELECT auth.uid() AS uid))));
create policy shop_members_insert_owner on public.shop_members as permissive for INSERT to authenticated with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy shop_members_select on public.shop_members as permissive for SELECT to authenticated using (((user_id = ( SELECT auth.uid() AS uid)) OR private.has_role(shop_id, ARRAY['owner'::shop_role])));
create policy shop_members_update on public.shop_members as permissive for UPDATE to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy shop_notes_delete on public.shop_notes as permissive for DELETE to authenticated using (is_shop_owner(shop_id));
create policy shop_notes_insert on public.shop_notes as permissive for INSERT to authenticated with check (is_shop_owner(shop_id));
create policy shop_notes_read on public.shop_notes as permissive for SELECT to authenticated using ((is_shop_member(shop_id) AND ((visibility = 'cashier'::text) OR is_shop_owner(shop_id))));
create policy shop_notes_update on public.shop_notes as permissive for UPDATE to authenticated using (is_shop_owner(shop_id)) with check (is_shop_owner(shop_id));
create policy shop_posts_delete on public.shop_posts as permissive for DELETE to authenticated using (is_shop_owner(shop_id));
create policy shop_posts_read on public.shop_posts as permissive for SELECT to authenticated using (is_shop_member(shop_id));
create policy shop_posts_update on public.shop_posts as permissive for UPDATE to authenticated using (is_shop_owner(shop_id)) with check (is_shop_owner(shop_id));
create policy shop_posts_write on public.shop_posts as permissive for INSERT to authenticated with check (is_shop_owner(shop_id));
create policy shop_reviews_read_owner on public.shop_reviews as permissive for SELECT to authenticated using (is_shop_owner(shop_id));
create policy shop_reviews_read_published on public.shop_reviews as permissive for SELECT to authenticated using ((is_shop_member(shop_id) AND (state = 'published'::review_state)));
create policy platform_read_shops on public.shops as permissive for SELECT to authenticated using (is_platform_admin());
create policy shops_delete on public.shops as permissive for DELETE to authenticated using (private.has_role(id, ARRAY['owner'::shop_role]));
create policy shops_insert on public.shops as permissive for INSERT to authenticated with check (((created_by = ( SELECT auth.uid() AS uid)) AND (is_demo = false)));
create policy shops_select on public.shops as permissive for SELECT to authenticated using ((id IN ( SELECT private.my_shop_ids() AS my_shop_ids)));
create policy shops_update on public.shops as permissive for UPDATE to authenticated using (private.has_role(id, ARRAY['owner'::shop_role])) with check (private.has_role(id, ARRAY['owner'::shop_role]));
create policy staff_owner on public.staff as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy staff_select on public.staff as permissive for SELECT to authenticated using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (user_id = ( SELECT auth.uid() AS uid))));
create policy staff_docs_owner on public.staff_docs as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy supplier_docs_owner on public.supplier_docs as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));
create policy suppliers_owner on public.suppliers as permissive for ALL to authenticated using (private.has_role(shop_id, ARRAY['owner'::shop_role])) with check (private.has_role(shop_id, ARRAY['owner'::shop_role]));

-- ===== الرجوع المباشر للـ١٧ سياسة المتغيرة (نفّذ السطور دي بس) =====
alter policy customers_insert on public.customers with check ((private.is_member(shop_id) AND (created_by = ( SELECT auth.uid() AS uid))));
alter policy customers_select on public.customers using (private.is_member(shop_id));
alter policy customers_update on public.customers using (private.is_member(shop_id)) with check (private.is_member(shop_id));
alter policy items_select on public.inventory_items using (private.is_member(shop_id));
alter policy invoice_items_select on public.invoice_items using ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_items.invoice_id) AND private.is_member(i.shop_id)))));
alter policy invoices_select on public.invoices using (private.is_member(shop_id));
alter policy loyalty_insert on public.loyalty_entries with check ((private.is_member(shop_id) AND (created_by = ( SELECT auth.uid() AS uid))));
alter policy loyalty_select on public.loyalty_entries using (private.is_member(shop_id));
alter policy offers_select on public.offers using (private.is_member(shop_id));
alter policy orders_select on public.orders using ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
alter policy orders_update on public.orders using ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role])))) with check ((private.is_member(shop_id) AND ((archived_at IS NULL) OR private.has_role(shop_id, ARRAY['owner'::shop_role]))));
alter policy published_products_select on public.published_products using (private.is_member(shop_id));
alter policy rewards_select on public.rewards using (private.is_member(shop_id));
alter policy shift_handovers_read on public.shift_handovers using (private.is_member(shop_id));
alter policy shifts_insert on public.shifts with check ((private.is_member(shop_id) AND (opened_by = auth.uid())));
alter policy shifts_read on public.shifts using (private.is_member(shop_id));
alter policy shifts_update on public.shifts using ((private.has_role(shop_id, ARRAY['owner'::shop_role]) OR (opened_by = auth.uid()))) with check (private.is_member(shop_id));
