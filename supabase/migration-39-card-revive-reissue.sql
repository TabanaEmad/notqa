-- migration-39 — الكارت المتوقف: صاحب المحل يقرر، والبرنامج ينفّذ.
--
-- الخلفية: customers_code_idx فريد على (shop_id, code) من غير أي شرط على الأرشفة،
-- فالكارت المتوقف محتفظ بكوده. رفع عميل بكود زي ده بيقع على الفهرس، والرسالة اللي
-- كانت بتطلع هي اسم الفهرس بالإنجليزي. دلوقتي الرفع بيوقف ويقول مين صاحب الكود،
-- والزرارين اللي بيقرروا الحاجة اللي بعدهما هما الدالتين دول.
--
-- كل واحدة للمالك بس، وبتستخدم نفس أرقام الكارت اللي العميل شايفها (card_public)
-- بدل ما تحسب حاجة تانية.
--
-- متنفذش حاجة. للمراجعة بس.

-- ============================================================
-- ١) revive_card — رجوع الكارت من الأرشيف
-- ============================================================

create or replace function public.revive_card(p_customer uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_customer public.customers;
    v_points integer := 0;
    v_stamps integer := 0;
    v_last_reward timestamptz;
    v_was_archived boolean;
begin
    if v_uid is null then
        raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
    end if;

    select * into v_customer from public.customers c where c.id = p_customer;
    if v_customer.id is null then
        raise exception 'العميل ده مش موجود.' using errcode = 'P0002';
    end if;
    if not private.is_member(v_customer.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if not public.is_shop_owner(v_customer.shop_id) then
        raise exception 'رجوع الكارت من الأرشيف من صلاحية صاحب المحل.' using errcode = '42501';
    end if;

    v_was_archived := v_customer.archived_at is not null;

    if v_was_archived then
        -- الكارت بيرجع بكوده زي ما هو. والفهرس الفريد على الموبايل (للعملاء
        -- الحيّين بس) ممكن يقف في الطريق لو حد تاني خد نفس الرقم في الغياب —
        -- ساعتها بنقولها، مش بنغيّر رقم حد.
        begin
            update public.customers set archived_at = null where id = p_customer;
        exception when unique_violation then
            raise exception 'موبايل الكارت ده بقى على عميل تاني حيّ. غيّر موبايل واحد منهم الأول.'
                using errcode = '23505';
        end;
    end if;

    -- نفس أرقام card_public بالحرف: النقط مجموع كل الصفوف، والأختام من آخر
    -- مكافأة اتصرفت (والإلغاء مش مكافأة).
    select coalesce(sum(l.points), 0)::int into v_points
    from public.loyalty_entries l
    where l.customer_id = v_customer.id;

    select max(l.occurred_at) into v_last_reward
    from public.loyalty_entries l
    where l.customer_id = v_customer.id
      and l.stamps < 0
      and l.kind <> 'undo';

    select coalesce(sum(l.stamps), 0)::int into v_stamps
    from public.loyalty_entries l
    where l.customer_id = v_customer.id
      and (v_last_reward is null or l.occurred_at > v_last_reward);

    return jsonb_build_object(
        'customer_id', p_customer,
        'name', v_customer.name,
        'code', trim(v_customer.code),
        'points', greatest(v_points, 0),
        'stamps', greatest(v_stamps, 0),
        'revived', v_was_archived
    );
end;
$function$;

revoke all on function public.revive_card(uuid) from public;
grant execute on function public.revive_card(uuid) to authenticated;


-- ============================================================
-- ٢) reissue_code — كود جديد للكارت
-- ============================================================
-- الكود في الجدول character(4)، فالدالة بتقبل أربعة حروف/أرقام إنجليزي بالظبط
-- وبترفض أي حاجة تانية بدل ما الجدول يكمّل بمسافات.
--
-- التغيير بيتسجل لوحده: على customers فيه trigger customers_audit بينادي
-- private.log_change، وبيكتب في audit_log الصف القديم والجديد والـactor
-- (auth.uid()). فمفيش تسجيل مكرر هنا.

create or replace function public.reissue_code(p_customer uuid, p_new_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_uid uuid := (select auth.uid());
    v_customer public.customers;
    v_code text := upper(trim(coalesce(p_new_code, '')));
    v_holder text;
begin
    if v_uid is null then
        raise exception 'لازم تسجل دخول الأول.' using errcode = '42501';
    end if;

    select * into v_customer from public.customers c where c.id = p_customer;
    if v_customer.id is null then
        raise exception 'العميل ده مش موجود.' using errcode = 'P0002';
    end if;
    if not private.is_member(v_customer.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if not public.is_shop_owner(v_customer.shop_id) then
        raise exception 'تغيير كود الكارت من صلاحية صاحب المحل.' using errcode = '42501';
    end if;

    if v_code !~ '^[A-Z0-9]{4}$' then
        raise exception 'الكود لازم ٤ حروف أو أرقام إنجليزي.' using errcode = '22023';
    end if;

    if v_code = trim(v_customer.code) then
        return jsonb_build_object(
            'customer_id', p_customer,
            'name', v_customer.name,
            'old_code', trim(v_customer.code),
            'new_code', v_code,
            'changed', false
        );
    end if;

    -- الفهرس الفريد بيغطي الحيّ والمتوقف، فالسؤال بيتسأل عن الاتنين.
    select c.name into v_holder
    from public.customers c
    where c.shop_id = v_customer.shop_id
      and c.id <> p_customer
      and trim(c.code) = v_code
    limit 1;

    if v_holder is not null then
        raise exception 'الكود % مستخدم لعميل تاني في المحل (%).', v_code, v_holder using errcode = '23505';
    end if;

    begin
        update public.customers set code = v_code where id = p_customer;
    exception when unique_violation then
        -- اتنين طلبوا نفس الكود في نفس اللحظة: اللي سبق خده
        raise exception 'الكود % بقى مستخدم في نفس اللحظة. جرّب كود تاني.', v_code using errcode = '23505';
    end;

    return jsonb_build_object(
        'customer_id', p_customer,
        'name', v_customer.name,
        'old_code', trim(v_customer.code),
        'new_code', v_code,
        'changed', true
    );
end;
$function$;

revoke all on function public.reissue_code(uuid, text) from public;
grant execute on function public.reissue_code(uuid, text) to authenticated;
