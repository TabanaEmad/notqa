-- migration-40 — آخر مرة العضو فتح البرنامج.
--
-- صاحب المحل عايز يعرف الكاشير فتح امتى آخر مرة. auth.users.last_sign_in_at مش
-- مكشوف من الـAPI (محتاج admin/service_role)، وshop_members مفيهاش عمود للوقت —
-- فبنحط عمود واحد ونحدّثه من جوه البرنامج بجلسة العضو نفسه.
--
-- اللي اتأكدت منه:
--   • shop_members: id, shop_id, user_id, role, display_name (NOT NULL), phone,
--     active (افتراضيًا true), created_at. مفيش عمود وقت دخول.
--   • عليه trigger واحد بس مش _audit (مفيش تسجيل تغييرات)، فالتحديث المتكرر
--     مش هيزوّد صفوف في audit_log.
--   • القراءة: أي عضو بيشوف صف عضويته، والمالك بيشوف صفوف محله
--     (shop_members_select)، والـSELECT على مستوى الجدول ممنوح لـauthenticated،
--     فالعمود الجديد مقروء من غير أي grant زيادة.
--
-- متنفذش حاجة. للمراجعة بس.

alter table public.shop_members add column if not exists last_seen_at timestamptz;

-- نبضة: بتحدّث صفوف العضو الحالي بس، وبس لو عدّى ١٠ دقايق على آخر تحديث.
-- التحديد بالوقت مش توفير — من غيره كل فتح للبرنامج بيكتب صفوف، وصاحب المحل
-- بيفتح البرنامج عشرين مرة في اليوم. عشر دقايق كفاية إن الرقم يبقى مفيد.
create or replace function public.touch_member()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_rows integer := 0;
begin
    -- زائر مش مسجل دخول مالوش صف يتلمس، وده مش خطأ: بنرجّع صفر بهدوء.
    if v_uid is null then
        return 0;
    end if;

    update public.shop_members m
       set last_seen_at = now()
     where m.user_id = v_uid
       and m.active
       and (m.last_seen_at is null or m.last_seen_at < now() - interval '10 minutes');

    get diagnostics v_rows = row_count;
    return v_rows;
end;
$function$;

revoke all on function public.touch_member() from public;
grant execute on function public.touch_member() to authenticated;
