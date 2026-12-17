-- migration-61-cashier-reversal-log.sql
--
-- إرجاع الفاتورة: الكاشير يقدر يرجّع، والأثر بيتكتب على الفاتورة نفسها.
--
-- المشكلة اللي الملف ده بيحلها
-- ---------------------------------------------------------------------------
-- قرار عماد (١:٥٩ م، ١٧ ديسمبر): «خليه يقدر يرجع عادي بس يبان عند صاحب المحل
-- ان فيه فاتوره مرتجع». يعني الكاشير مسموح له يرجّع فاتورة، وممنوع الإرجاع
-- يعدّي من غير أثر.
--
-- اللي كان بيحصل قبل الملف ده حاجتين:
--   ١) reverse_invoice كانت بتشترط public.is_shop_owner، فالكاشير بيترفض من
--      السيرفر نفسه. الشاشة كانت كمان مخفية عنه (cash.undo لصاحب المحل بس).
--   ٢) الفاتورة المرتجعة كانت بتتحول لحالة void و paid = 0 وبس. مين عمل
--      الإرجاع وامتى وليه كان متفرّق على حركة الخزينة وحركة النقاط ومذكرة
--      المخزون، ومفيش حاجة على صف الفاتورة نفسه. أي شاشة بتقرا الفواتير من
--      السيرفر مكانتش تعرف تقول مين ولا ليه.
--
-- اللي في الملف ده
-- ---------------------------------------------------------------------------
-- ١) أربع أعمدة على public.invoices: reversed_at، reversed_by،
--    reversal_by_name، reversal_note. الفاتورة نفسها هي السجل: صف واحد بيقول
--    مين رجّعها وامتى وليه، وده اللي شاشة الكاشير وشاشة صاحب المحل بيقروا منه.
-- ٢) reverse_invoice: نفس المنطق بالحرف (نفس الفلوس والنقط والبضاعة)، والفرق
--    إن الصلاحية بقت «عضو في المحل» + دوره owner أو cashier، وإن الإرجاع بيكتب
--    الأربعة أعمدة فوق في نفس المعاملة. السبب لسه إلزامي، والفاتورة المرتجعة
--    لسه بترفض تترجع تاني.
-- ٣) reverse_cash: الإرجاع اللي جاي من الفاتورة بيعدي (العلم اللي
--    reverse_invoice بتحطه)، والنداء المباشر من شاشة الخزينة بيفضل لصاحب المحل.
-- ٤) reverse_invoice_v2(p_invoice, p_note, p_occurred_at): نفس الإرجاع، بس
--    بوقت الحركة اللي اتسجل على الجهاز بدل وقت رفع الطابور — نفس قاعدة
--    migration 59. الدالة القديمة بنفس التوقيع باقية زي ما هي، والعميل بيرجع
--    لها لو الجديدة لسه مش على القاعدة.
-- ٥) فهرس على (shop_id, reversed_at) عشان عدّاد صاحب المحل («مرتجع النهاردة»)
--    يقرا بالتاريخ بدل ما يلف على فواتير المحل كلها.
--
-- الفاتورة المرتجعة مش بتتمسح ومش بتتشال من أي قايمة: الحالة بتتغير، والأرقام
-- اللي بتتحسب (المبيعات، الإجماليات، تقارير اليوم) بتستبعدها صراحة بشرط الحالة
-- زي ما كانت. الملف ده بيضيف الأثر، مش بيغيّر طريقة الحساب.
--
-- التوافق
-- ---------------------------------------------------------------------------
-- نفس توقيع reverse_invoice زي ما هو، فكل عميل قديم شغال. الدالة الجديدة
-- (_v2) زيادة، والعميل الجديد بس هو اللي بيناديها. مفيش صف بيتغيّر، ومفيش
-- عمود بيتشال.
--
-- مفيش تعارض مع migration 59: الملف ده بيقرا shop_now و shop_use_occurred_at
-- اللي 59 عملتهم، ومش بيعيد تعريف أي دالة من دوالها. ولو 59 لسه مش منفّذة،
-- الفحص اللي تحت بيوقف الملف قبل أي تغيير بدل ما يعمل دالة بتقع في نص الليل.
--
-- الرجوع (مش بيتنفذ لوحده): في آخر الملف، معلّق.

begin;

-- ---------------------------------------------------------------------------
-- ٠) فحص قبل أي تغيير
--
--    كل حاجة الملف ده بيعتمد عليها بتتأكد هنا. لو واحدة ناقصة، الملف بيقف
--    والمعاملة بترجع زي ما كانت — مش بينصّف نفسه.
-- ---------------------------------------------------------------------------
do $pre$
declare
    v_bad text := '';
begin
    if to_regclass('public.invoices') is null then
        raise exception 'جدول public.invoices مش موجود.';
    end if;

    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'invoices' and column_name = 'status') then
        v_bad := v_bad || ' invoices.status مش موجود.';
    end if;

    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'shop_members' and column_name = 'display_name') then
        v_bad := v_bad || ' shop_members.display_name مش موجود — منه بييجي اسم اللي رجّع.';
    end if;

    if to_regprocedure('public.reverse_invoice(uuid,text)') is null then
        v_bad := v_bad || ' reverse_invoice(uuid,text) مش موجودة — نفّذ migration-48 الأول.';
    end if;

    if to_regprocedure('private.has_role(uuid,public.shop_role[])') is null then
        v_bad := v_bad || ' private.has_role(uuid, shop_role[]) مش موجودة — منها بييجي دور الكاشير.';
    end if;

    if to_regprocedure('public.shop_now()') is null
       or to_regprocedure('public.shop_use_occurred_at(timestamptz)') is null then
        v_bad := v_bad || ' shop_now/shop_use_occurred_at مش موجودين — نفّذ migration-59 الأول.';
    end if;

    -- الحالة اللي الإرجاع بيكتبها لازم تكون موجودة في نوع الحالة
    if not exists (
        select 1
          from information_schema.columns c
          join pg_type t on t.typname = c.udt_name
          join pg_enum e on e.enumtypid = t.oid
         where c.table_schema = 'public' and c.table_name = 'invoices' and c.column_name = 'status'
           and e.enumlabel in ('void', 'reversed', 'cancelled', 'canceled')
    ) then
        v_bad := v_bad || ' مفيش حالة إرجاع في invoices.status.';
    end if;

    -- عمود موجود بنوع تاني معناه إن حد عمل حاجة بإيده: بنقف بدل ما نكتب فيه غلط
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'invoices'
                  and column_name = 'reversed_at' and data_type <> 'timestamp with time zone') then
        v_bad := v_bad || ' invoices.reversed_at موجود بنوع تاني.';
    end if;

    if v_bad <> '' then
        raise exception 'فحص قبل التنفيذ وقف الملف:%', v_bad;
    end if;
    raise notice 'فحص قبل التنفيذ: تمام.';
end;
$pre$;

-- ---------------------------------------------------------------------------
-- ١) الأثر على صف الفاتورة
-- ---------------------------------------------------------------------------

alter table public.invoices
    add column if not exists reversed_at timestamptz,
    add column if not exists reversed_by uuid,
    add column if not exists reversal_by_name text,
    add column if not exists reversal_by_role text,
    add column if not exists reversal_note text;

comment on column public.invoices.reversed_at is
    'وقت الإرجاع (ساعة الجهاز لو الإرجاع اتسجل أوفلاين). null يعني الفاتورة مش مرتجعة.';
comment on column public.invoices.reversed_by is
    'مين رجّع الفاتورة (auth.uid). بيتكتب في نفس معاملة الإرجاع.';
comment on column public.invoices.reversal_by_name is
    'اسم اللي رجّع وقت الإرجاع، من shop_members — بيفضل صح حتى لو الاسم اتغيّر بعدها.';
comment on column public.invoices.reversal_by_role is
    'دور اللي رجّع وقت الإرجاع (owner/cashier) — الشاشة بتترجمه للغة اللي فاتحة.';
comment on column public.invoices.reversal_note is
    'سبب الإرجاع زي ما اتكتب. إلزامي: مفيش إرجاع من غير سبب.';

-- عدّاد صاحب المحل بيقرا بالتاريخ، مش بيلف على كل فواتير المحل.
create index if not exists invoices_shop_reversed_idx
    on public.invoices (shop_id, reversed_at desc)
    where reversed_at is not null;

-- القراءة للعضو المسجّل: نفس صلاحية قراءة الفواتير، على الأعمدة الجديدة صريح
-- كمان، عشان لو الجدول ممنوح عمود بعمود على القاعدة مايفضلش العمود مقفول.
grant select (reversed_at, reversed_by, reversal_by_name, reversal_by_role, reversal_note)
    on public.invoices to authenticated;

-- ---------------------------------------------------------------------------
-- ٢) reverse_invoice — الكاشير يقدر، والأثر بيتكتب
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reverse_invoice(p_invoice uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
    v_invoice public.invoices;
    v_order public.orders;
    v_note text := trim(coalesce(p_note, ''));
    v_cash integer := 0;
    v_loyalty integer := 0;
    v_stock integer := 0;
    v_row record;
    v_line jsonb;
    v_qty integer;
    v_product public.published_products;
    v_status text;
    v_status_type text;
    v_new_loyalty uuid;
    v_map jsonb := '{}'::jsonb;
    v_old uuid;
    v_reason text;
begin
    select * into v_invoice from public.invoices i where i.id = p_invoice;
    if v_invoice.id is null then
        raise exception 'الفاتورة دي مش موجودة.' using errcode = '22023';
    end if;
    -- صاحب المحل أو الكاشير: القرار إن الكاشير يقدر يرجّع، والأثر مكتوب على
    -- الفاتورة نفسها، فمش محتاجين نقفل الشاشة عليه.
    if not public.is_shop_member(v_invoice.shop_id) then
        raise exception 'الفاتورة دي مش في محلك.' using errcode = '42501';
    end if;
    if not private.has_role(v_invoice.shop_id, array['owner','cashier']::public.shop_role[]) then
        raise exception 'إرجاع الفواتير من صاحب المحل أو الكاشير.' using errcode = '42501';
    end if;
    if v_note = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;
    if v_invoice.status::text in ('void', 'reversed', 'cancelled', 'canceled') or v_invoice.reversed_at is not null then
        raise exception 'الفاتورة دي مرتجعة أصلاً.' using errcode = '22023';
    end if;

    -- الإرجاع مش زرار إلغاء النقاط: مفيش ربع ساعة هنا. العلم محلي للمعاملة،
    -- فما بيأثرش على أي طلب تاني.
    perform set_config('notqa.invoice_reversal', 'on', true);

    -- 1. the points and stamps first, so the cash row can point at them.
    --    Only rows tied to THIS invoice are reversed. The old fallback matched
    --    "<customer>:<round(total)>", which also hit entries from a different
    --    invoice of the same customer with the same total.

    for v_row in
        select le.* from public.loyalty_entries le
        where le.shop_id = v_invoice.shop_id
          and le.reverses_id is null
          and not exists (select 1 from public.loyalty_entries r where r.reverses_id = le.id)
          and le.invoice_id = p_invoice
    loop
        insert into public.loyalty_entries (shop_id, customer_id, kind, points, stamps, amount, note, occurred_at, reverses_id, created_by, dedupe_key, invoice_id)
        values (
            v_row.shop_id,
            v_row.customer_id,
            'undo',
            -coalesce(v_row.points, 0),
            -coalesce(v_row.stamps, 0),
            0,
            left('مرتجع: ' || v_note, 200),
            public.shop_now(),
            v_row.id,
            auth.uid(),
            'reverse:' || v_row.id::text,
            p_invoice
        )
        returning id into v_new_loyalty;
        v_map := v_map || jsonb_build_object(v_row.id::text, v_new_loyalty::text);
        v_loyalty := v_loyalty + 1;
    end loop;

    -- 2. the money
    for v_row in
        select ce.id, ce.loyalty_entry_id from public.cash_entries ce
        where ce.invoice_id = p_invoice
          and ce.shop_id = v_invoice.shop_id
          and ce.reverses_id is null
          and not exists (select 1 from public.cash_entries r where r.reverses_id = ce.id)
    loop
        v_old := v_row.loyalty_entry_id;
        if v_old is not null and (v_map ->> v_old::text) is null then
            raise exception 'حركة الخزينة دي مربوطة بصف ولاء مش موجود أو اترجع قبل كده، فمش هينفع نرجّعها بأمان.'
                using errcode = '22023';
        end if;
        perform public.reverse_cash(
            v_row.id,
            v_note,
            case when v_old is null then null else (v_map ->> v_old::text)::uuid end
        );
        v_cash := v_cash + 1;
    end loop;

    -- 3a. the stock of a counter sale: one return move per item.
    --     حركة مخزون عكسية، والـtrigger هو اللي بيزوّد qty. حركات المرتجع
    --     مستثناة من الجمع عشان إرجاع تاني مايعدّش مرتين.
    v_reason := left('مرتجع فاتورة ' || coalesce(v_invoice.number, ''), 200);
    for v_row in
        select m.item_id, sum(m.qty_delta)::int as delta
        from public.inventory_moves m
        where m.invoice_id = p_invoice
          and m.shop_id = v_invoice.shop_id
          and m.source <> 'return'
        group by m.item_id
    loop
        if v_row.item_id is not null and coalesce(v_row.delta, 0) <> 0 then
            insert into public.inventory_moves
                (shop_id, item_id, qty_delta, source, reason, invoice_id, occurred_at, created_by)
            values
                (v_invoice.shop_id, v_row.item_id, -v_row.delta, 'return'::public.move_source,
                 v_reason, p_invoice, public.shop_now(), auth.uid());
            update public.published_products pp
                set stock = it.qty
                from public.inventory_items it
                where it.id = pp.item_id and pp.item_id = v_row.item_id and pp.shop_id = v_invoice.shop_id;
            v_stock := v_stock + abs(v_row.delta);
        end if;
    end loop;

    -- 3b. a store sale with no moves of its own: the order's lines, and the shelf
    --     follows. حركات الطلبات الجديدة مربوطة بالفاتورة، فخطوة ٣أ بترجّعها
    --     وده بيبقى احتياطي للطلبات القديمة اللي ملهاش حركة.
    if v_stock = 0 then
    select * into v_order from public.orders o
    where o.invoice_id = p_invoice and o.shop_id = v_invoice.shop_id
    limit 1;

    if v_order.id is not null then
        v_reason := left('مرتجع طلب ' || coalesce(v_invoice.number, ''), 200);
        for v_line in select * from jsonb_array_elements(coalesce(v_order.lines, '[]'::jsonb))
        loop
            v_qty := greatest(coalesce((v_line ->> 'qty')::int, 0), 0);
            if v_qty > 0 and (v_line ->> 'product_id') is not null then
                select * into v_product from public.published_products pp
                where pp.id = (v_line ->> 'product_id')::uuid and pp.shop_id = v_invoice.shop_id;
                if v_product.id is not null then
                    if v_product.item_id is not null then
                        insert into public.inventory_moves
                            (shop_id, item_id, qty_delta, source, reason, invoice_id, occurred_at, created_by)
                        values
                            (v_invoice.shop_id, v_product.item_id, v_qty, 'return'::public.move_source,
                             v_reason, p_invoice, public.shop_now(), auth.uid());
                        update public.published_products pp set stock = it.qty
                            from public.inventory_items it
                            where it.id = pp.item_id and pp.id = v_product.id;
                    else
                        update public.published_products set stock = coalesce(stock, 0) + v_qty where id = v_product.id;
                    end if;
                    v_stock := v_stock + v_qty;
                end if;
            end if;
        end loop;
    end if;
    end if;

    -- 4. the invoice itself
    select c.udt_name into v_status_type
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'invoices' and c.column_name = 'status';

    if v_status_type is not null then
        select e.enumlabel into v_status
        from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = v_status_type
          and e.enumlabel in ('void', 'reversed', 'cancelled', 'canceled')
        order by case e.enumlabel when 'void' then 1 when 'reversed' then 2 when 'cancelled' then 3 else 4 end
        limit 1;
    end if;
    if v_status is null and v_status_type in ('text', 'varchar', 'bpchar') then
        v_status := 'void';
    end if;
    if v_status is null then
        raise exception 'مفيش حالة «ملغية» في الفواتير. لازم تتضاف قبل الإرجاع.' using errcode = '22023';
    end if;

    -- الأثر نفسه: مين، وامتى، وليه — على صف الفاتورة. الحالة وحدها مكانتش
    -- بتقول مين عمل الإرجاع ولا سببه، والسبب كان متفرّق على حركة الخزينة
    -- وحركة النقاط ومذكرة المخزون.
    update public.invoices
       set status = v_status::public.invoice_status,
           paid = 0,
           reversed_at = public.shop_now(),
           reversed_by = auth.uid(),
           reversal_by_name = coalesce((
               select nullif(trim(m.display_name), '')
                 from public.shop_members m
                where m.shop_id = v_invoice.shop_id
                  and m.user_id = auth.uid()
                limit 1
           ), ''),
           reversal_by_role = coalesce((
               select m.role::text
                 from public.shop_members m
                where m.shop_id = v_invoice.shop_id
                  and m.user_id = auth.uid()
                limit 1
           ), ''),
           reversal_note = left(v_note, 300)
     where id = p_invoice;

    perform set_config('notqa.invoice_reversal', '', true);

    return jsonb_build_object(
        'ok', true,
        'cash', v_cash,
        'loyalty', v_loyalty,
        'stock', v_stock,
        'status', v_status,
        'reversed_at', (select i.reversed_at from public.invoices i where i.id = p_invoice),
        'reversed_by', auth.uid(),
        'reversed_by_name', (select i.reversal_by_name from public.invoices i where i.id = p_invoice),
        'reversed_by_role', (select i.reversal_by_role from public.invoices i where i.id = p_invoice)
    );
end;
$function$;


-- ---------------------------------------------------------------------------
-- ٢ب) reverse_cash — الإرجاع اللي جاي من الفاتورة بيعدي، والنداء المباشر زي ما هو
--
--    reverse_invoice بتنادي reverse_cash لكل حركة خزينة على الفاتورة، و
--    reverse_cash كانت بتشترط is_shop_owner، فالكاشير كان بيترفض في النص
--    (شوفناه على القاعدة الحقيقية: «إرجاع الحركات من صلاحية صاحب المحل بس»).
--    الحل مش فتح reverse_cash للكاشير: الشاشة التانية اللي بتناديها هي «تراجع
--    عن حركة» في الخزينة، ودي قرار صاحب المحل. reverse_invoice بتعلّم
--    المعاملة بعلم notqa.invoice_reversal (كان موجود قبل الملف ده)، و
--    reverse_cash بتقبل العلم ده بدل ما تعيد الشيك — الدور اتشيّك فوق أصلاً.
-- ---------------------------------------------------------------------------

create or replace function public.reverse_cash(p_entry uuid, p_note text, p_loyalty uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_entry public.cash_entries;
    v_note text := trim(coalesce(p_note, ''));
    v_id uuid;
begin
    select * into v_entry from public.cash_entries ce where ce.id = p_entry;
    if v_entry.id is null then
        raise exception 'الحركة دي مش موجودة.' using errcode = '22023';
    end if;
    -- النداء المباشر (شاشة الخزينة): صاحب المحل. النداء اللي جاي من
    -- reverse_invoice: الدور اتشيّك هناك، والعلم محلي للمعاملة.
    if current_setting('notqa.invoice_reversal', true) is distinct from 'on' then
        if not public.is_shop_owner(v_entry.shop_id) then
            raise exception 'إرجاع الحركات من صلاحية صاحب المحل بس.' using errcode = '42501';
        end if;
    end if;
    if v_entry.reverses_id is not null then
        raise exception 'الحركة دي مرتجع، مش ينفع تترجع تاني.' using errcode = '22023';
    end if;
    if exists (select 1 from public.cash_entries ce where ce.reverses_id = p_entry) then
        raise exception 'الحركة دي اترجعت قبل كده.' using errcode = '22023';
    end if;
    if v_note = '' then
        raise exception 'اكتب سبب الإرجاع.' using errcode = '22023';
    end if;

    insert into public.cash_entries (shop_id, kind, amount, note, occurred_at, invoice_id, place, channel, reverses_id, loyalty_entry_id, created_by)
    values (
        v_entry.shop_id,
        'adjust',
        -v_entry.amount,
        left('مرتجع: ' || v_note, 200),
        public.shop_now(),
        v_entry.invoice_id,
        v_entry.place,
        v_entry.channel,
        v_entry.id,
        p_loyalty,
        auth.uid()
    )
    returning id into v_id;
    return v_id;
end;
$function$;

comment on function public.reverse_cash(uuid, text, uuid) is
    'إرجاع حركة خزينة. من شاشة الخزينة لصاحب المحل، ومن إرجاع فاتورة بعد ما الدور اتشيّك هناك.';

revoke all on function public.reverse_cash(uuid, text, uuid) from public;
revoke all on function public.reverse_cash(uuid, text, uuid) from anon;
grant execute on function public.reverse_cash(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ٣) reverse_invoice_v2 — نفس الإرجاع، بوقت الحركة اللي على الجهاز
--
--    زي create_invoice_v3: المنطق في مكان واحد (الدالة القديمة)، والدالة دي
--    بس بتثبت الوقت للمعاملة وتناديها.
-- ---------------------------------------------------------------------------

create or replace function public.reverse_invoice_v2(p_invoice uuid, p_note text, p_occurred_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
    perform public.shop_use_occurred_at(p_occurred_at);
    return public.reverse_invoice(p_invoice, p_note);
end;
$function$;

comment on function public.reverse_invoice_v2(uuid, text, timestamptz) is
    'إرجاع فاتورة بوقت الحركة اللي على الجهاز. نفس شيكات reverse_invoice بالحرف.';

revoke all on function public.reverse_invoice(uuid, text) from public;
revoke all on function public.reverse_invoice(uuid, text) from anon;
grant execute on function public.reverse_invoice(uuid, text) to authenticated;

revoke all on function public.reverse_invoice_v2(uuid, text, timestamptz) from public;
revoke all on function public.reverse_invoice_v2(uuid, text, timestamptz) from anon;
grant execute on function public.reverse_invoice_v2(uuid, text, timestamptz) to authenticated;

commit;

-- ---------------------------------------------------------------------------
-- ٤) فحص بعد التنفيذ
--
--    بيثبت الشكل اللي الملف سابه: الأعمدة، والدالة اللي بتسمح للكاشير، والأثر
--    اللي بتكتبه، والمنح. أي اختلاف بيوقف هنا بدل ما يبان بعد النشر.
-- ---------------------------------------------------------------------------
do $check$
declare
    v_def text;
    v_bad text := '';
    v_oid oid;
    v_fn text;
begin
    for v_fn in select unnest(array['reversed_at', 'reversed_by', 'reversal_by_name', 'reversal_by_role', 'reversal_note']) loop
        if not exists (select 1 from information_schema.columns
                        where table_schema = 'public' and table_name = 'invoices' and column_name = v_fn) then
            v_bad := v_bad || ' العمود مش موجود: ' || v_fn;
        end if;
    end loop;

    if not exists (select 1 from pg_indexes
                    where schemaname = 'public' and indexname = 'invoices_shop_reversed_idx') then
        v_bad := v_bad || ' فهرس المرتجعات مش موجود.';
    end if;

    select pg_get_functiondef(p.oid), p.oid into v_def, v_oid
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'reverse_invoice';

    if v_def is null then
        v_bad := v_bad || ' reverse_invoice مش موجودة بعد التنفيذ.';
    else
        if v_def like '%is_shop_owner%' then
            v_bad := v_bad || ' الإرجاع لسه على صاحب المحل بس.';
        end if;
        if v_def not like '%private.has_role%' or v_def not like '%cashier%' then
            v_bad := v_bad || ' الدالة مش بتسمح للكاشير.';
        end if;
        if v_def not like '%reversed_at = public.shop_now()%' then
            v_bad := v_bad || ' الإرجاع مش بيكتب وقته.';
        end if;
        if v_def not like '%reversal_by_name%' or v_def not like '%reversal_by_role%' or v_def not like '%reversal_note%' then
            v_bad := v_bad || ' الإرجاع مش بيكتب مين وليه.';
        end if;
        if (select count(*) from regexp_matches(v_def, '(?<![_[:alnum:]])now\(\)', 'g')) > 0 then
            v_bad := v_bad || ' فيه now() فاضلة جوه الإرجاع.';
        end if;
        if not (select prosecdef from pg_proc where oid = v_oid) then
            v_bad := v_bad || ' reverse_invoice مش security definer.';
        end if;
        if coalesce((select array_to_string(proconfig, ',') from pg_proc where oid = v_oid), '') not like '%search_path=%' then
            v_bad := v_bad || ' search_path مش مثبت في reverse_invoice.';
        end if;
        if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
            v_bad := v_bad || ' authenticated مش قادر ينفذ reverse_invoice.';
        end if;
        if has_function_privilege('anon', v_oid, 'EXECUTE') then
            v_bad := v_bad || ' anon بيقدر ينفذ reverse_invoice.';
        end if;
    end if;

    select pg_get_functiondef(p.oid), p.oid into v_def, v_oid
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'reverse_invoice_v2';

    if v_def is null then
        v_bad := v_bad || ' reverse_invoice_v2 مش موجودة.';
    else
        if v_def not like '%shop_use_occurred_at%' then
            v_bad := v_bad || ' reverse_invoice_v2 مش بتاخد وقت الجهاز.';
        end if;
        if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
            v_bad := v_bad || ' authenticated مش قادر ينفذ reverse_invoice_v2.';
        end if;
        if has_function_privilege('anon', v_oid, 'EXECUTE') then
            v_bad := v_bad || ' anon بيقدر ينفذ reverse_invoice_v2.';
        end if;
    end if;

    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'reverse_cash';
    if v_def is null then
        v_bad := v_bad || ' reverse_cash مش موجودة.';
    elsif v_def not like '%notqa.invoice_reversal%' then
        v_bad := v_bad || ' reverse_cash لسه بترفض إرجاع الفاتورة للكاشير.';
    end if;

    -- العمود اللي الشاشة بتقراه لازم يكون مقروء للعضو المسجّل
    if not has_column_privilege('authenticated', 'public.invoices', 'reversal_note', 'select') then
        v_bad := v_bad || ' authenticated مش قادر يقرا عمود السبب.';
    end if;

    if v_bad <> '' then
        raise exception 'فحص بعد التنفيذ فشل:%', v_bad;
    end if;
    raise notice 'فحص ما بعد التنفيذ: تمام.';
end;
$check$;

-- ---------------------------------------------------------------------------
-- الرجوع (بيتنفذ بإيد، لو احتاج): إعادة تعريف reverse_invoice من نسخة
-- migration-48 (صاحب المحل بس)، وحذف الدالة الجديدة. الأعمدة بتفضل زي ما هي
-- لأنها بيانات حقيقية (مين رجّع وليه) — مش شكل كود.
--
-- drop function if exists public.reverse_invoice_v2(uuid, text, timestamptz);
-- ثم إعادة تنفيذ تعريف reverse_invoice من migration-48-rewards-shift.sql.
-- (مش بيتنفذ لوحده.)
