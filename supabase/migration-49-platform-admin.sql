-- migration-49: كونسول إدارة المنصة (لعماد لوحده)
--
-- مش منفّذ. ده الملف اللي اتراجع قبل ما وكيل القاعدة ينفّذه.
--
-- الفكرة: «مبرمج المشروع» مش دور في المحل، ده شخص على مستوى المنصة. فمش
-- بياخد صف في shop_members، بياخد جدول صغير فيه uid بتاعه، وكل دالة إدارية
-- بتبدأ بفحصه. الصفحة المخفية في الشاشة مش أمان — الأمان هنا.
--
-- اللي بيتعمل:
--   ١) platform_admins + is_platform_admin()
--   ٢) platform_create_shop(p_user, p_shop_name, p_area, p_owner_name)
--   ٣) platform_add_member(p_shop, p_user, p_role, p_display_name)
--   ٤) platform_shops_overview()
--   ٥) سياسات قراءة للمشرف على جداول المحل (وضع الدعم: قراءة بس)
--
-- الحساب نفسه (إيميل + باسورد) بيتعمل من الشاشة بـ`/auth/v1/signup` بمفتاح
-- anon، والتأكيد مقفول على المشروع (`mailer_autoconfirm: true`)، فالجلسة
-- بترجع على طول ومفيش إيميل بيتبعت. الشاشة بتاخد `user.id` من الرد وترمي
-- الجلسة، وبتنادي الدوال دي بالـuuid. عشان كده مفيش دالة هنا بتعمل حساب،
-- ومفيش أي اعتماد على Admin API أو service_role.
--
-- الأعمدة المستخدمة هنا متأكدة بالاسم من `information_schema` على القاعدة
-- الحيّة: shops(id,name,area,created_by,created_at)،
-- shop_members(id,shop_id,user_id,role,display_name,email,active,created_at)،
-- customers(shop_id)، invoices(shop_id,created_at)، orders(shop_id,created_at).
-- جداول وضع الدعم التانية بتتفحص بـ`to_regclass` قبل ما تتلمس: اللي مش موجود
-- بيتخطّى ويقول اسمه في notice بدل ما يكسّر الميجريشن.
--
-- مفيش أي كتابة مالية ولا حذف للمشرف: سياسات القراءة SELECT بس.

begin;

-- ---------- ١) مين مشرف المنصة ----------

create table if not exists public.platform_admins (
    user_id uuid primary key references auth.users (id) on delete cascade,
    note text,
    created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;

-- المشرف بيشوف صفه هو بس. مفيش إدخال ولا تعديل من الشاشة خالص: الصف بيتحط
-- من SQL يدوي مرة واحدة.
drop policy if exists platform_admins_self on public.platform_admins;
create policy platform_admins_self on public.platform_admins
    for select to authenticated
    using (user_id = auth.uid());

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

-- ---------- ٢) محل جديد لحساب موجود ----------
--
-- الحساب بيتعمل في الشاشة الأول (signup)، والدالة دي بتاخد الـuuid بتاعه.
-- زي `create_shop` بالظبط: صف محل + صف عضوية owner. الفرق إن العضوية بتاخد
-- الإيميل كمان، عشان البحث بالإيميل يشتغل من غير ما حد يقرا `auth.users`.

create or replace function public.platform_create_shop(
    p_user uuid,
    p_shop_name text,
    p_area text,
    p_owner_name text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_shop  uuid := gen_random_uuid();
    v_email text;
    v_name  text;
begin
    if not public.is_platform_admin() then
        raise exception 'مش موجود.' using errcode = '42501';
    end if;
    if length(trim(coalesce(p_shop_name, ''))) < 2 then
        raise exception 'اكتب اسم المحل.' using errcode = '22023';
    end if;
    if p_user is null then
        raise exception 'مفيش حساب.' using errcode = '22023';
    end if;

    -- الإيميل من الحساب نفسه، جوه دالة definer: الشاشة مش بتقرا auth.users.
    select lower(u.email) into v_email from auth.users u where u.id = p_user;
    if v_email is null then
        raise exception 'مفيش حساب بالـid ده.' using errcode = '22023';
    end if;

    v_name := coalesce(nullif(trim(p_owner_name), ''), split_part(v_email, '@', 1));

    insert into public.shops (id, name, area, created_by)
    values (v_shop, trim(p_shop_name), coalesce(nullif(trim(p_area), ''), ''), p_user);

    insert into public.shop_members (shop_id, user_id, role, display_name, email)
    values (v_shop, p_user, 'owner', v_name, v_email);

    return v_shop;
end;
$$;

revoke all on function public.platform_create_shop(uuid, text, text, text) from public, anon;
grant execute on function public.platform_create_shop(uuid, text, text, text) to authenticated;

-- ---------- ٣) عضو جديد لمحل قائم ----------
--
-- بدون الاعتماد على قيد unique على (shop_id, user_id): بنحدّث الأول، ولو مفيش
-- صف بنضيف. كده الدالة شغالة سواء القيد موجود أو لأ، ومش بتعمل صف مكرر.

create or replace function public.platform_add_member(
    p_shop uuid,
    p_user uuid,
    p_role public.shop_role,
    p_display_name text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_email text;
    v_name  text;
begin
    if not public.is_platform_admin() then
        raise exception 'مش موجود.' using errcode = '42501';
    end if;
    if p_role is null then
        raise exception 'اختار صلاحية.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.shops s where s.id = p_shop) then
        raise exception 'المحل مش موجود.' using errcode = '22023';
    end if;
    if p_user is null then
        raise exception 'مفيش حساب.' using errcode = '22023';
    end if;

    select lower(u.email) into v_email from auth.users u where u.id = p_user;
    if v_email is null then
        raise exception 'مفيش حساب بالـid ده.' using errcode = '22023';
    end if;

    v_name := coalesce(nullif(trim(p_display_name), ''), split_part(v_email, '@', 1));

    update public.shop_members m
    set role = p_role,
        display_name = v_name,
        email = v_email,
        active = true
    where m.shop_id = p_shop and m.user_id = p_user;

    if not found then
        insert into public.shop_members (shop_id, user_id, role, display_name, email)
        values (p_shop, p_user, p_role, v_name, v_email);
    end if;

    return p_user;
end;
$$;

revoke all on function public.platform_add_member(uuid, uuid, public.shop_role, text) from public, anon;
grant execute on function public.platform_add_member(uuid, uuid, public.shop_role, text) to authenticated;

-- ---------- ٤) قايمة المحلات بأعدادها ----------
--
-- الأرقام من نفس الجداول اللي شاشات المحل بتقراها، فمفيش رقم بيتحسب هنا من
-- حاجة تانية. آخر نشاط = آخر فاتورة أو آخر طلب. إيميل الصاحب من
-- `shop_members.email` — `auth.users` مش بتتقرا هنا خالص.

create or replace function public.platform_shops_overview()
returns table (
    shop_id       uuid,
    shop_name     text,
    area          text,
    owner_name    text,
    owner_email   text,
    customers     bigint,
    invoices      bigint,
    orders        bigint,
    last_activity timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_platform_admin() then
        raise exception 'مش موجود.' using errcode = '42501';
    end if;

    return query
    select
        s.id,
        coalesce(s.name, ''),
        coalesce(s.area, ''),
        coalesce(own.display_name, ''),
        coalesce(own.email, ''),
        (select count(*) from public.customers c where c.shop_id = s.id),
        (select count(*) from public.invoices i where i.shop_id = s.id),
        (select count(*) from public.orders ord where ord.shop_id = s.id),
        -- محل جديد مفيهوش ولا فاتورة ولا طلب: آخر نشاط = فاضي، مش ١٩٧٠.
        nullif(greatest(
            coalesce((select max(i.created_at) from public.invoices i where i.shop_id = s.id), 'epoch'::timestamptz),
            coalesce((select max(ord.created_at) from public.orders ord where ord.shop_id = s.id), 'epoch'::timestamptz)
        ), 'epoch'::timestamptz)
    from public.shops s
    -- صاحب واحد بس لكل محل: لو فيه أكتر من صف owner، المحل كان هيطلع مرتين.
    left join lateral (
        select m.display_name, m.email
        from public.shop_members m
        where m.shop_id = s.id and m.role = 'owner'
        order by m.created_at nulls last, m.user_id
        limit 1
    ) own on true
    order by s.created_at desc nulls last;
end;
$$;

revoke all on function public.platform_shops_overview() from public, anon;
grant execute on function public.platform_shops_overview() to authenticated;

-- ---------- ٥) وضع الدعم: قراءة بس ----------
--
-- المشرف بيقرا بيانات أي محل عشان يحل مشكلة. مفيش كتابة: ولا بيع، ولا إلغاء
-- فاتورة، ولا حذف. كل سياسة هنا FOR SELECT، ومافيش سياسة كتابة للمشرف.

do $$
declare
    t text;
begin
    foreach t in array array[
        'shops', 'shop_members', 'customers', 'loyalty_entries',
        'invoices', 'invoice_items', 'orders', 'order_events',
        'cash_entries', 'shifts', 'published_products', 'inventory_items',
        'rewards'
    ]
    loop
        -- جدول مش موجود ميكسّرش الميجريشن كلها: بيتخطّى ويقول اسمه.
        if to_regclass(format('public.%I', t)) is null then
            raise notice 'migration-49: الجدول % مش موجود — اتخطّى', t;
            continue;
        end if;
        execute format('drop policy if exists platform_read_%1$s on public.%1$I', t);
        execute format(
            'create policy platform_read_%1$s on public.%1$I for select to authenticated using (public.is_platform_admin())',
            t
        );
    end loop;
end;
$$;

commit;

-- ---------- بعد التنفيذ، مرة واحدة، بيد عماد ----------
-- insert into public.platform_admins (user_id, note)
-- select id, 'Emad' from auth.users where lower(email) = lower('PUT_EMAD_EMAIL_HERE')
-- on conflict (user_id) do nothing;

-- ---------- بره الميجريشن دي (تعديل على دالة موجودة) ----------
-- `create_shop` الحقيقية مش بتكتب email في shop_members، فكل محل جديد من
-- التطبيق إيميله null. الإصلاح بدون تغيير الـsignature:
--
-- create or replace function public.create_shop(p_name text, p_area text, p_owner_name text)
-- returns uuid language plpgsql set search_path to '' as $function$
-- declare v_id uuid := gen_random_uuid();
-- begin
--   if (select auth.uid()) is null then raise exception 'لازم تسجل دخول الأول.' using errcode='42501'; end if;
--   if length(trim(p_name)) < 2 then raise exception 'اكتب اسم المحل.' using errcode='22023'; end if;
--   insert into public.shops (id, name, area) values (v_id, trim(p_name), p_area);
--   insert into public.shop_members (shop_id, user_id, role, display_name, email)
--   values (v_id, (select auth.uid()), 'owner', trim(p_owner_name), (select auth.jwt() ->> 'email'));
--   return v_id;
-- end; $function$
