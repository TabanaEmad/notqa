-- The shop log was readable by every member of the shop. The prepared message
-- text is the shop owner's record, so reading it is the owner's.
--
-- Only the read policy changes. Writing a prepared message stays open to shop
-- members, because a cashier still records the message he prepared.
begin;

drop policy if exists message_log_read on public.message_log;
create policy message_log_owner_read on public.message_log
    for select to authenticated
    using (private.has_role(shop_id, array['owner'::shop_role]));

commit;

-- Proves the shape it left behind: one read policy, owner-only, and the write
-- policy still there. A mismatch stops here instead of after a release.
do $$
declare
    v_select text;
    v_write boolean;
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
    if v_select not ilike '%has_role%' then
        raise exception 'سياسة القراءة مش متقيّدة بدور صاحب المحل: %', v_select;
    end if;
    select exists(select from pg_policies where schemaname = 'public' and tablename = 'message_log' and cmd = 'INSERT') into v_write;
    if not v_write then
        raise exception 'سياسة كتابة الرسايل اتشالت. الكتابة لازم تفضل زي ما هي.';
    end if;
end $$;
