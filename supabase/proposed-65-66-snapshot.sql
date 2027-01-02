-- لقطة قبل/بعد لـ65 و66 — قراءة بس، ما بتغيّر حاجة.
--
-- الغرض: تتاخد نسخة قبل التنفيذ وبعده وتتقارن، عشان أي اختلاف يبان بالنص
-- مش بالتخمين. كمان بتراجع حسابات المحل: مين عضو في إيه، عشان «كل الحسابات
-- لسه بتدخل» تبقى معلومة مش إحساس.
--
-- الاستخدام: نفّذ الملف كله، احفظ المخرجات باسم snapshot-before.txt، نفّذ
-- 65 و66، نفّذ الملف تاني باسم snapshot-after.txt، واعمل diff.

\echo '== الدوال اللي 65 بيلمسها =='
select p.proname, pg_get_functiondef(p.oid) as def
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('shop_month_report', 'create_installment', 'installments_due')
order by p.proname;

\echo '== سياسات التقسيط =='
select tablename, policyname, cmd, roles::text, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('installment_plans', 'installment_parts', 'installment_payments')
order by tablename, policyname;

\echo '== دوال 66 =='
select coalesce(to_regprocedure('private.must_change_password()')::text, 'مش موجودة') as must_change_helper,
       coalesce(to_regprocedure('public.change_my_password(text,text)')::text, 'مش موجودة') as change_password;

\echo '== التريجر =='
select tgname, tgenabled from pg_trigger where tgname = 'flag_new_account' and not tgisinternal;

\echo '== الحسابات والعلم =='
select u.id, u.email, u.created_at,
       coalesce(u.raw_app_meta_data ->> 'must_change_password', '-') as app_flag,
       coalesce(u.user_metadata ->> 'must_change_password', '-') as user_flag
from auth.users u
order by u.created_at;

\echo '== العضويات =='
select m.shop_id, s.name as shop, m.user_id, u.email, m.role, m.active
from public.shop_members m
join public.shops s on s.id = m.shop_id
left join auth.users u on u.id = m.user_id
order by m.shop_id, m.role, m.created_at;
