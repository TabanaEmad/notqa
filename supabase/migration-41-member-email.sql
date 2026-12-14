-- migration-41 — إيميل العضو على صف العضوية، عشان الشاشة تعرضه.
--
-- ليه: الشاشة عايزة تعرض (الاسم، الإيميل، الدور، تاريخ الربط، آخر دخول). الاسم
-- والدور والتواريخ على shop_members، لكن الإيميل في auth.users، وده **مش مقروء**
-- بمفتاح anon (محتاج admin/service_role). فبنحفظه على صف العضوية وقت الإنشاء.
--
-- الكود في المكتبة جاهز للاتنين: لو العمود مش موجود بيكتب الصف من غيره (والقايمة
-- بترجّع email فاضي)، ولو موجود بيكتبه ويعرضه — فمفيش تغيير مطلوب بعد التنفيذ.
--
-- الـbackfill: بيتقري من auth.users، وده مسموح لصاحب التنفيذ (postgres) مش للعميل.
-- بيغطي الأعضاء القدامى (صاحب المحل نفسه مثلًا) اللي اتضافوا قبل العمود.
--
-- متنفذش حاجة. للمراجعة بس.

alter table public.shop_members add column if not exists email text;

-- إيميل واحد مايتكررش في نفس المحل: الحساب نفسه أصلاً مايتكررش
-- (shop_members_shop_id_user_id_key)، وده بيمنع كمان إيميلين لصفّين مختلفين.
create unique index if not exists shop_members_email_idx
    on public.shop_members (shop_id, lower(email))
    where email is not null;

-- الأعضاء الحاليين: الإيميل من الحساب اللي في auth.users.
update public.shop_members m
   set email = lower(u.email)
  from auth.users u
 where u.id = m.user_id
   and m.email is null
   and u.email is not null;
