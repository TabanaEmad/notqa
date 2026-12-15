-- migration-50-shop-notes.sql
--
-- The shop's notes, on the server.
--
-- A note used to live in the browser that wrote it (`localStorage`, key
-- notqa.front.v4.<shop>): the owner wrote «الثلاجة محتاجة صيانة» and marked it
-- for the counter, and the counter's own device had an empty list, because
-- nothing carried the row anywhere. This table is the carrier.
--
-- Who may do what:
--   * read — any active member of the shop, but a note the owner kept for
--     himself (visibility = 'owner') is filtered out by the select policy, not
--     by the screen, so it never leaves the database for a cashier;
--   * write, edit, delete — the owner only. The counter reads.
--
-- Additive only: this file creates one table, its indexes and its policies. It
-- does not alter any table, function or policy that already exists, and it uses
-- the two membership helpers that are already in the database
-- (public.is_shop_member, public.is_shop_owner).

create table if not exists public.shop_notes (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    -- The words of the note. `body` rather than `text` so it never reads as the
    -- type name in a query.
    body text not null,
    -- What the note hangs on. `ref_id`/`ref_name` are the record's id and the
    -- name it had when the note was written, so the note still reads correctly
    -- after the record is renamed or deleted.
    target text not null default 'shop',
    ref_id text,
    ref_name text,
    -- owner: the shop owner only. cashier: the counter sees it too.
    visibility text not null default 'owner',
    -- A day to surface on. It is a reminder, not an expiry: the note stays after
    -- the day passes until someone closes it.
    due_at timestamptz,
    done_at timestamptz,
    snooze_until timestamptz,
    created_by uuid default auth.uid(),
    -- The device's own name for the person who wrote it. A device account is not
    -- an auth user, so the row cannot read the name from auth.users.
    created_by_name text,
    -- The device's own id for the note. The same note sent twice (a retry, a
    -- second open) keeps one row.
    local_id text,
    created_at timestamptz not null default now(),
    constraint shop_notes_body_len check (length(btrim(body)) >= 2),
    constraint shop_notes_target check (target in ('shop', 'customer', 'supplier', 'item', 'staff', 'shift', 'invoice', 'campaign')),
    constraint shop_notes_visibility check (visibility in ('owner', 'cashier'))
);

-- The screen reads the shop's notes newest first, so the index is in that order.
create index if not exists shop_notes_shop_created on public.shop_notes (shop_id, created_at desc);

-- One row per device note, however many times the device sends it.
create unique index if not exists shop_notes_shop_local on public.shop_notes (shop_id, local_id) where local_id is not null;

alter table public.shop_notes enable row level security;

grant select, insert, update, delete on public.shop_notes to authenticated;

-- ---------- who may read ----------
--
-- Any member of the shop reads the notes marked for the counter. A note the
-- owner kept for himself is the owner's alone: the cashier's request never
-- returns the row at all.
drop policy if exists shop_notes_read on public.shop_notes;
create policy shop_notes_read on public.shop_notes
    for select to authenticated
    using (
        public.is_shop_member(shop_id)
        and (visibility = 'cashier' or public.is_shop_owner(shop_id))
    );

-- ---------- who may write ----------
--
-- The owner writes the note, closes it, snoozes it, and deletes it. The counter
-- reads: its screen has no writing, and the database refuses a write even if a
-- screen were changed to send one.
drop policy if exists shop_notes_insert on public.shop_notes;
create policy shop_notes_insert on public.shop_notes
    for insert to authenticated
    with check (public.is_shop_owner(shop_id));

drop policy if exists shop_notes_update on public.shop_notes;
create policy shop_notes_update on public.shop_notes
    for update to authenticated
    using (public.is_shop_owner(shop_id))
    with check (public.is_shop_owner(shop_id));

drop policy if exists shop_notes_delete on public.shop_notes;
create policy shop_notes_delete on public.shop_notes
    for delete to authenticated
    using (public.is_shop_owner(shop_id));

comment on table public.shop_notes is
    'Notes the owner writes for the shop or for the counter. Read by every member (owner-only rows excepted), written by the owner.';
