-- migration-51-shop-note-done.sql
--
-- The counter can close a note it was given.
--
-- Until now only the owner could close a note: the update policy on
-- public.shop_notes is the owner's, and the counter's screen was read-only. But
-- a note written for the counter is read at the counter — «الثلاجة محتاجة
-- صيانة» is done when the cashier has dealt with it, and making the owner close
-- it from his own phone is a second step that never happens.
--
-- So this is one narrow door, not a wider policy: a function that closes a note
-- the caller is allowed to see, and nothing else. It cannot change the words,
-- the target, the day, or the visibility, it cannot create a note, and it
-- cannot delete one. The update policy on the table stays exactly as it is: the
-- owner's.
--
-- What the function checks, in this order:
--   1. the note exists;
--   2. the caller is an active member of the note's shop (public.is_shop_member,
--      the same helper every other table's policy uses);
--   3. the note is marked for the counter (visibility = 'cashier') — a note the
--      owner kept for himself is not the counter's to close, and its existence
--      is not confirmed to a caller who may not read it;
--   4. it is not already closed. Closing twice is not an error: the same call
--      again returns the day it was closed, so a retry from a phone that lost
--      the connection cannot fail the second time.
--
-- Additive only: one function, its grants, its comment. No table, column or
-- policy is altered, and the two membership helpers are used as they are.

create or replace function public.shop_note_mark_done(p_note uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
    v_shop uuid;
    v_visibility text;
    v_done timestamptz;
begin
    select n.shop_id, n.visibility, n.done_at
      into v_shop, v_visibility, v_done
      from public.shop_notes n
     where n.id = p_note;

    if v_shop is null then
        raise exception 'الملاحظة دي مش موجودة.' using errcode = 'P0002';
    end if;

    if not public.is_shop_member(v_shop) then
        raise exception 'الحساب اللي داخل بيه مش عضو في المحل ده.' using errcode = '42501';
    end if;

    if v_visibility is distinct from 'cashier' then
        raise exception 'الملاحظة دي مش موجّهة للكاشير.' using errcode = '42501';
    end if;

    -- Already closed: the answer is the day it was closed, not an error.
    if v_done is not null then
        return v_done;
    end if;

    update public.shop_notes
       set done_at = now()
     where id = p_note
       and done_at is null
    returning done_at into v_done;

    return v_done;
end;
$$;

-- The same shape as the two membership helpers: nobody calls it from outside a
-- signed-in request, and the signed-in role may.
revoke all on function public.shop_note_mark_done(uuid) from public;
grant execute on function public.shop_note_mark_done(uuid) to authenticated;

comment on function public.shop_note_mark_done(uuid) is
    'Closes a note marked for the counter. A member of the shop may close one; the words, the day and the visibility cannot be changed here.';
