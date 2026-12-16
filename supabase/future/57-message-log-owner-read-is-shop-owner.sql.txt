-- The shop log was readable by every member of the shop. The prepared message
-- text is the shop owner's record, so reading it is the owner's.
--
-- Only the read policy changes. Writing a prepared message stays open to shop
-- members, because a cashier still records the message he prepared.
--
-- The check is public.is_shop_owner: the same security-definer function the
-- other policies use, and the one granted to authenticated (installments-2).
begin;

drop policy if exists message_log_read on public.message_log;
create policy message_log_owner_read on public.message_log
    for select to authenticated
    using (public.is_shop_owner(shop_id));

commit;

-- Proves what the policy actually rests on, not just how it reads: one read
-- policy, owner-only, a function the signed-in role may execute, and the write
-- policy still in place. Any mismatch stops here instead of after a release.
do $$
declare
    v_select text;
    v_write boolean;
    v_owner_fn oid := to_regprocedure('public.is_shop_owner(uuid)');
    v_secdef boolean;
begin
    select string_agg(qual, ' | ') into v_select
    from pg_policies
    where schemaname = 'public' and tablename = 'message_log' and cmd = 'SELECT';
    if v_select is null then
        raise exception 'مفيش سياسة قراءة لسجل الرسايل بعد التضييق.';
    end if;
    if v_select ilike '%is_shop_member%' then
        raise exception 'سياسة القراءة لسه بتسمح لكل أعضاء المحل: %', v_select;
    end if;
    if v_select not ilike '%is_shop_owner%' then
        raise exception 'سياسة القراءة مش متقيّدة بصاحب المحل: %', v_select;
    end if;
    if v_owner_fn is null then
        raise exception 'الدالة public.is_shop_owner مش موجودة، فالسياسة مش هتشتغل.';
    end if;
    if not has_function_privilege('authenticated', v_owner_fn, 'execute') then
        raise exception 'الدالة public.is_shop_owner مش ممنوحة لـauthenticated، فالقراءة هتترفض للجميع.';
    end if;
    select prosecdef into v_secdef from pg_proc where oid = v_owner_fn;
    if not coalesce(v_secdef, false) then
        raise exception 'الدالة public.is_shop_owner مش security definer، فقراءة العضوية هتتصادم مع الـRLS.';
    end if;
    select exists(select from pg_policies where schemaname = 'public' and tablename = 'message_log' and cmd = 'INSERT') into v_write;
    if not v_write then
        raise exception 'سياسة كتابة الرسايل اتشالت. الكتابة لازم تفضل زي ما هي.';
    end if;
end $$;
