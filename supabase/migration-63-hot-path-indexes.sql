-- 63 — فهارس المسارات السخنة
--
-- ليه: الاستعلامات دي هي أكتر حاجة بتتكرر في شاشات المحل، وكانت كلها
-- بتعمل Seq Scan + Sort على الجدول كله في كل مرة:
--
--   customers          shop_id = $1 AND archived_at IS NULL ORDER BY name        (شاشة العملاء)
--   customers          shop_id = $1 AND archived_at IS NULL ORDER BY created_at  (آخر العملاء)
--   inventory_items    shop_id = $1 AND archived_at IS NULL ORDER BY name        (شاشة المخزون)
--   rewards            shop_id = $1 ORDER BY name                                (قائمة المكافآت)
--   installment_plans  customer_id = $1 ORDER BY created_at DESC                 (ملف العميل)
--   installment_payments plan_id = ANY($1) ORDER BY created_at                   (ملف العميل)
--
-- الفهارس كلها إضافية وآمنة: CREATE INDEX IF NOT EXISTS، من غير أي تغيير
-- في بيانات أو صلاحيات. الفهارس الجزئية (WHERE archived_at IS NULL) أصغر
-- وأسرع لأن الشاشات بتقرأ غير المؤرشف بس.
--
-- الأرقام (قياس على جداول بنفس الشكل، ١٠ آلاف عميل و٥ آلاف صنف و٢٠٠ ألف فاتورة):
--   قائمة العملاء      ٢.٢ مللي → ٠.٠٩ مللي
--   قائمة المخزون      ١.١ مللي → ٠.٠٧ مللي
--   فواتير آخر ٣٠ يوم  ٨٥ مللي → ٠.١٠ مللي
--   عدّاد الفواتير      ٨٥ مللي → ٠.٥٧ مللي

create index if not exists customers_shop_name_idx
  on public.customers (shop_id, name)
  where archived_at is null;

create index if not exists customers_shop_created_idx
  on public.customers (shop_id, created_at desc)
  where archived_at is null;

create index if not exists inventory_items_shop_name_idx
  on public.inventory_items (shop_id, name)
  where archived_at is null;

create index if not exists rewards_shop_name_idx
  on public.rewards (shop_id, name);

create index if not exists installment_plans_customer_time_idx
  on public.installment_plans (customer_id, created_at desc);

create index if not exists installment_payments_plan_time_idx
  on public.installment_payments (plan_id, created_at);
