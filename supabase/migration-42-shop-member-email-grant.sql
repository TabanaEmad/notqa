-- migration-42 — الإيميل على صف العضوية: العمود موجود، والصلاحية ناقصة.
--
-- اللي اتأكدت منه على السيرفر:
--   • العمود `email` على shop_members **موجود فعلًا** ومليان للأعضاء القدامى
--     (مثال: perms-owner@notqa.test)، فمش محتاجين نضيفه.
--   • لكن `authenticated` عندها INSERT على أعمدة محددة بس (display_name, phone,
--     role, shop_id, user_id) — **من غير email**. فأي إدخال فيه الإيميل بيترفض
--     للصف كله برسالة PostgREST العامة:
--       403 42501 «permission denied for table shop_members»
--     والرسالة دي مبتقولش إن السبب عمود الإيميل، وده اللي خلّى الخطأ يطلع
--     «مش مسموح لك تدير حسابات المحل» وهو صاحب المحل.
--
-- فالسطر الناقص هو grant على العمودين. والكود بقى بيتعامل مع الحالتين (لو الصلاحية
-- مش موجودة بيكتب الصف من غير إيميل ويكمّل)، فالتنفيذ ده بيخلي الإيميل يوصل فعلًا.
--
-- آمن للتنفيذ أكتر من مرة.

grant insert (email), update (email) on public.shop_members to authenticated;

-- إيميل واحد مايتكررش في نفس المحل.
create unique index if not exists shop_members_email_idx
    on public.shop_members (shop_id, lower(email))
    where email is not null;

-- الأعضاء اللي اتضافوا قبل ما الإيميل يتكتب على الصف: من الحساب في auth.users.
-- (بيتقرا بصلاحية صاحب التنفيذ، مش بصلاحية العميل.)
update public.shop_members m
   set email = lower(u.email)
  from auth.users u
 where u.id = m.user_id
   and m.email is null
   and u.email is not null;
