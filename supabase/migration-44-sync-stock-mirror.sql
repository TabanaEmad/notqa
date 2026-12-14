-- migration-44 — المرآة بتاعة المخزون بتبقى رقم واحد: الرف.
--
-- العيب: private.sync_stock كانت بتكتب published_products.stock = qty - reserved،
-- وreserved = مجموع كميات الطلبات المفتوحة. بس place_order بتحجز المخزون فعلًا
-- وقت الطلب (حركة sale، والـtrigger بيخصم من inventory_items.qty)، فالرف
-- مخصوم أصلًا. يعني الحجز بيتخصم مرتين.
--
-- الإثبات الحي (محل الاختبار 342e5b48، ١٤ ديسمبر):
--   الرف qty = 6، والطلبات المفتوحة (pending/confirmed) بتحجز 6 وحدات بالظبط
--   (62da756b ×4 · 76c39e9a ×2 · db5a30b4 ×1 · 9a0f0862 ×1 · 2f279d05 ×1
--   · 71759b33 ×1) → 6 - 6 = 0 → published_products.stock = 0
--   والمنتج بيبان «خلص» للعميل مع إن على الرف 6.
--
-- وده نفس نوع العيب اللي اتصلح في النقاط: رقمين لنفس الحاجة في مكانين.
-- place_order بتكتب stock = qty، وsync_stock بتكتب qty - reserved.
--
-- إجابة السؤال المهم: مفيش أي مسار بيحجز مخزون من غير ما يخصمه.
--   • place_order: بتكتب حركة sale والـtrigger بيخصم — خصم حقيقي وقت الطلب.
--   • create_invoice (بيع كاشير): حركة sale كمان.
--   • deliver_and_invoice: مابتاخدش مخزون تاني (migration-37) — بس بتنادي
--     sync_stock، فالمرآة كانت بتتكتب بالمعادلة الغلط.
--   • attach_delivery: مابتلمسش المخزون خالص.
--   فـreserved بتخصم كمية مخصومة خلاص، ولازم تتشال.
--
-- اللي بيعمله الملف: sync_stock تبقى مرآة للرف بس — نفس التوقيع ونفس النوع،
-- ومفيش أي تغيير في أي دالة تانية. بعدها كل اللي بينادي sync_stock
-- (deliver_and_invoice · link_product_item · resync_published_stock ·
-- set_order_status · sync_published_stock) بيطلع نفس الرقم اللي place_order
-- بتكتبه.
--
-- متنفذش حاجة. للمراجعة بس.

create or replace function private.sync_stock(p_shop uuid, p_item uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
    v_qty int;
begin
    if p_item is null then return; end if;
    select coalesce(qty, 0) into v_qty from public.inventory_items where id = p_item and shop_id = p_shop;
    if not found then return; end if;

    -- الرف هو الرقم. الحجز بيخصم منه وقت الطلب، فمفيش حجز تاني يتشال هنا.
    update public.published_products
       set stock = v_qty
     where shop_id = p_shop and item_id = p_item;
end $function$;

-- ============================================================
-- تصحيح المرآة الموجودة (اختياري — بيتنفذ لما تقرر)
-- ============================================================
-- كل صف في published_products عنده item_id بيتكتب من الرف. الصفوف اللي
-- item_id بتاعها null مش مربوطة أصلًا ومابتتلمسش.
--
-- قبل التنفيذ، دي بتوري اللي هيتغير (عدد الصفوف، وقد إيه الأرقام مختلفة):
--
--   select pp.shop_id, count(*) filter (where coalesce(pp.stock, -1) <> coalesce(it.qty, -1)) as rows_to_fix
--   from public.published_products pp
--   join public.inventory_items it on it.id = pp.item_id and it.shop_id = pp.shop_id
--   group by 1;
--
-- ولو وافقت، دي بتصلحهم:
--
--   update public.published_products pp
--      set stock = it.qty
--     from public.inventory_items it
--    where it.id = pp.item_id and it.shop_id = pp.shop_id
--      and coalesce(pp.stock, -1) <> coalesce(it.qty, -1);
