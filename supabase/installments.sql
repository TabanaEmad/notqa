-- Instalments, the money box rows they write, the message log and shop posts.
--
-- Run this once on the project (SQL editor). It is written to be run again
-- safely: every object is created only if it is not there.
--
-- The rule every table here follows is the one the rest of the project already
-- uses: a row belongs to one shop, and a shop is reachable only through
-- shop_members. Nothing is public except one function that answers about a
-- single instalment part to the customer who owns it, with their card code.

-- ---------- the money box on the server ----------
-- The cash book lives on the device today, so a server instalment payment had
-- nothing to point at. This is the smallest table that gives it a real row.
create table if not exists public.cash_entries (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    kind text not null check (kind in ('sale', 'income', 'expense', 'purchase', 'supplier', 'advance', 'salary', 'draw', 'adjust', 'installment')),
    amount numeric(12, 2) not null,
    method text check (method in ('cash', 'wallet', 'card')),
    note text,
    ref_table text,
    ref_id uuid,
    created_by uuid not null default auth.uid(),
    created_at timestamptz not null default now()
);
create index if not exists cash_entries_shop_at on public.cash_entries (shop_id, created_at desc);

-- ---------- the plans ----------
create table if not exists public.installment_plans (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    customer_id uuid not null references public.customers(id) on delete restrict,
    invoice_id uuid references public.invoices(id) on delete set null,
    total numeric(12, 2) not null check (total > 0),
    down_payment numeric(12, 2) not null default 0 check (down_payment >= 0),
    parts int not null check (parts between 1 and 60),
    starts_on date not null,
    every_months int not null default 1 check (every_months between 1 and 12),
    -- The shop's own due day, taken from the first date and never typed twice.
    due_day int generated always as (extract(day from starts_on)::int) stored,
    note text,
    status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
    created_by uuid not null default auth.uid(),
    created_at timestamptz not null default now(),
    local_id text,
    constraint installment_plans_down_le_total check (down_payment <= total),
    unique (shop_id, local_id)
);
create index if not exists installment_plans_shop_customer on public.installment_plans (shop_id, customer_id);

create table if not exists public.installment_parts (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    plan_id uuid not null references public.installment_plans(id) on delete cascade,
    seq int not null check (seq > 0),
    due_on date not null,
    amount numeric(12, 2) not null check (amount > 0),
    unique (plan_id, seq)
);
create index if not exists installment_parts_shop_due on public.installment_parts (shop_id, due_on);

create table if not exists public.installment_payments (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    plan_id uuid not null references public.installment_plans(id) on delete cascade,
    part_id uuid not null references public.installment_parts(id) on delete cascade,
    amount numeric(12, 2) not null check (amount > 0),
    method text not null check (method in ('cash', 'wallet', 'card')),
    cash_ref uuid references public.cash_entries(id) on delete set null,
    note text,
    created_by uuid not null default auth.uid(),
    created_at timestamptz not null default now(),
    local_id text,
    unique (shop_id, local_id)
);
create index if not exists installment_payments_shop_plan on public.installment_payments (shop_id, plan_id);

-- ---------- what the shop says to its customers ----------
create table if not exists public.message_log (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    customer_id uuid references public.customers(id) on delete set null,
    kind text not null check (kind in ('offer', 'installment_due', 'receipt', 'manual')),
    body text not null,
    -- 'queued' is honest: nothing is sent until a gateway exists.
    state text not null default 'queued' check (state in ('queued', 'copied', 'sent', 'failed')),
    ref_table text,
    ref_id uuid,
    created_by uuid not null default auth.uid(),
    created_at timestamptz not null default now()
);
create index if not exists message_log_shop_at on public.message_log (shop_id, created_at desc);

create table if not exists public.shop_posts (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id) on delete cascade,
    title text not null,
    body text not null,
    image_path text,
    state text not null default 'draft' check (state in ('draft', 'pending', 'published', 'removed')),
    created_by uuid not null default auth.uid(),
    created_at timestamptz not null default now(),
    approved_by uuid,
    approved_at timestamptz,
    removed_at timestamptz
);
create index if not exists shop_posts_shop_state on public.shop_posts (shop_id, state);

-- ---------- who may touch what ----------
-- One helper, so every policy below reads the same way.
create or replace function public.is_shop_member(p_shop uuid)
returns boolean
language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.shop_members m
        where m.shop_id = p_shop and m.user_id = auth.uid() and m.active
    );
$$;

create or replace function public.is_shop_owner(p_shop uuid)
returns boolean
language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.shop_members m
        where m.shop_id = p_shop and m.user_id = auth.uid() and m.active and m.role = 'owner'
    );
$$;

alter table public.cash_entries enable row level security;
alter table public.installment_plans enable row level security;
alter table public.installment_parts enable row level security;
alter table public.installment_payments enable row level security;
alter table public.message_log enable row level security;
alter table public.shop_posts enable row level security;

do $$
declare
    t text;
begin
    foreach t in array array['cash_entries', 'installment_plans', 'installment_parts', 'installment_payments', 'message_log', 'shop_posts'] loop
        execute format('drop policy if exists %I_read on public.%I', t, t);
        execute format('drop policy if exists %I_write on public.%I', t, t);
        execute format('drop policy if exists %I_update on public.%I', t, t);
        execute format('drop policy if exists %I_delete on public.%I', t, t);
        execute format('create policy %I_read on public.%I for select to authenticated using (public.is_shop_member(shop_id))', t, t);
        execute format('create policy %I_write on public.%I for insert to authenticated with check (public.is_shop_member(shop_id))', t, t);
        execute format('create policy %I_update on public.%I for update to authenticated using (public.is_shop_member(shop_id)) with check (public.is_shop_member(shop_id))', t, t);
        execute format('create policy %I_delete on public.%I for delete to authenticated using (public.is_shop_member(shop_id))', t, t);
    end loop;
end $$;

-- A post is the owner's voice: only the owner writes one, only the owner approves
-- it, and the cashier never publishes. These are narrower than the table policies
-- above, so they replace them for this table.
drop policy if exists shop_posts_write on public.shop_posts;
drop policy if exists shop_posts_update on public.shop_posts;
create policy shop_posts_write on public.shop_posts for insert to authenticated with check (public.is_shop_owner(shop_id));
create policy shop_posts_update on public.shop_posts for update to authenticated using (public.is_shop_owner(shop_id)) with check (public.is_shop_owner(shop_id));

-- ---------- opening a plan, in one piece ----------
create or replace function public.create_installment(
    p_id uuid,
    p_shop uuid,
    p_customer uuid,
    p_total numeric,
    p_down numeric,
    p_parts int,
    p_starts_on date,
    p_every_months int default 1,
    p_invoice uuid default null,
    p_note text default null,
    p_local_id text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_plan uuid;
    v_financed numeric;
    v_each numeric;
    v_last numeric;
    v_seq int;
    v_due date;
    v_day int;
begin
    if not public.is_shop_member(p_shop) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if p_parts < 1 or p_parts > 60 then
        raise exception 'عدد الأقساط لازم يكون بين ١ و٦٠.' using errcode = '22023';
    end if;
    if p_down < 0 or p_down > p_total then
        raise exception 'المقدّم أكبر من الإجمالي.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.customers c where c.id = p_customer and c.shop_id = p_shop) then
        raise exception 'العميل مش في المحل ده.' using errcode = '42501';
    end if;

    -- The id comes from the device, so a retry after a dropped connection cannot
    -- open a second plan for the same sale.
    insert into public.installment_plans (id, shop_id, customer_id, invoice_id, total, down_payment, parts, starts_on, every_months, note, local_id)
    values (p_id, p_shop, p_customer, p_invoice, p_total, p_down, p_parts, p_starts_on, greatest(1, p_every_months), p_note, p_local_id)
    on conflict (id) do nothing;
    select id into v_plan from public.installment_plans where id = p_id;
    if v_plan is null then
        raise exception 'الخطة مش موجودة.' using errcode = '22023';
    end if;
    if exists (select 1 from public.installment_parts where plan_id = v_plan) then
        return v_plan;
    end if;

    -- The same split the app does: in piastres, and the last part carries the
    -- rounding so the parts add up to the financed amount exactly.
    v_financed := round((p_total - p_down) * 100);
    v_each := floor(v_financed / p_parts);
    v_last := v_financed - v_each * (p_parts - 1);
    v_day := extract(day from p_starts_on)::int;

    for v_seq in 1..p_parts loop
        -- Same day of the month every time; a short month takes its last day, and
        -- the month after goes back to the shop's own day.
        v_due := (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval)::date
               + (least(v_day, extract(day from (date_trunc('month', p_starts_on) + ((v_seq - 1) * greatest(1, p_every_months) || ' month')::interval + interval '1 month - 1 day'))::int) - 1);
        insert into public.installment_parts (shop_id, plan_id, seq, due_on, amount)
        values (p_shop, v_plan, v_seq, v_due, (case when v_seq = p_parts then v_last else v_each end) / 100);
    end loop;

    return v_plan;
end $$;

-- ---------- taking a payment ----------
create or replace function public.pay_installment(
    p_part uuid,
    p_amount numeric,
    p_method text,
    p_note text default null,
    p_id uuid default gen_random_uuid(),
    p_local_id text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
    v_part public.installment_parts;
    v_plan public.installment_plans;
    v_paid numeric;
    v_cash uuid;
    v_left numeric;
begin
    select * into v_part from public.installment_parts where id = p_part for update;
    if v_part.id is null then
        raise exception 'القسط مش موجود.' using errcode = '22023';
    end if;
    if not public.is_shop_member(v_part.shop_id) then
        raise exception 'المحل ده مش بتاعك.' using errcode = '42501';
    end if;
    if p_amount <= 0 then
        raise exception 'المبلغ لازم يكون أكبر من صفر.' using errcode = '22023';
    end if;

    select coalesce(sum(amount), 0) into v_paid from public.installment_payments where part_id = p_part;
    v_left := round((v_part.amount - v_paid) * 100) / 100;
    if round(p_amount * 100) > round(v_left * 100) then
        raise exception 'المبلغ أكبر من المتبقي على القسط ({left}).' , v_left using errcode = '22023';
    end if;

    -- The money box row first: a payment that is not in the box is not a payment.
    insert into public.cash_entries (shop_id, kind, amount, method, note, ref_table, ref_id)
    values (v_part.shop_id, 'installment', p_amount, p_method, coalesce(p_note, 'قسط'), 'installment_payments', p_id)
    returning id into v_cash;

    insert into public.installment_payments (id, shop_id, plan_id, part_id, amount, method, cash_ref, note, local_id)
    values (p_id, v_part.shop_id, v_part.plan_id, p_part, p_amount, p_method, v_cash, p_note, p_local_id)
    on conflict (id) do nothing;

    select * into v_plan from public.installment_plans where id = v_part.plan_id;
    select round((v_plan.total - v_plan.down_payment - coalesce(sum(amount), 0)) * 100) / 100
      into v_left
      from public.installment_payments where plan_id = v_plan.id;
    if v_left <= 0 then
        update public.installment_plans set status = 'done' where id = v_plan.id;
    end if;

    return p_id;
end $$;

-- ---------- the customer's own part ----------
-- The only door that opens without a login. It answers about one part, and only
-- when the card code belongs to the customer who owns the plan. It never returns
-- a list, so it cannot be walked to read a shop's book.
create or replace function public.installment_public(p_shop uuid, p_code text, p_part uuid)
returns table (
    shop_name text,
    customer_name text,
    part_seq int,
    parts int,
    due_on date,
    amount numeric,
    paid numeric,
    plan_total numeric,
    plan_remaining numeric,
    status text
)
language sql stable security definer set search_path = public as $$
    select
        s.name,
        c.name,
        pt.seq,
        pl.parts,
        pt.due_on,
        pt.amount,
        coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0)::numeric,
        pl.total,
        (pl.total - pl.down_payment - coalesce((select sum(p.amount) from public.installment_payments p where p.plan_id = pl.id), 0))::numeric,
        case
            when coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0) >= pt.amount then 'paid'
            when pt.due_on < (now() at time zone 'Africa/Cairo')::date then 'late'
            else 'due'
        end
    from public.installment_parts pt
    join public.installment_plans pl on pl.id = pt.plan_id
    join public.customers c on c.id = pl.customer_id and c.shop_id = pl.shop_id
    join public.shops s on s.id = pl.shop_id
    where pl.shop_id = p_shop
      and pt.id = p_part
      and pl.status <> 'cancelled'
      and upper(trim(c.code)) = upper(trim(p_code))
    limit 1;
$$;

revoke all on function public.installment_public(uuid, text, uuid) from public;
grant execute on function public.installment_public(uuid, text, uuid) to anon, authenticated;

-- ---------- what is due, for the owner's reminder ----------
create or replace function public.installments_due(p_shop uuid, p_from date, p_to date)
returns table (
    plan_id uuid,
    part_id uuid,
    customer_id uuid,
    customer_name text,
    customer_phone text,
    due_on date,
    amount numeric,
    paid numeric,
    late boolean
)
language sql stable security definer set search_path = public as $$
    select pl.id, pt.id, c.id, c.name, c.phone, pt.due_on, pt.amount,
           coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0)::numeric,
           pt.due_on < (now() at time zone 'Africa/Cairo')::date
    from public.installment_parts pt
    join public.installment_plans pl on pl.id = pt.plan_id
    join public.customers c on c.id = pl.customer_id
    where pl.shop_id = p_shop
      and pl.status = 'open'
      and public.is_shop_member(p_shop)
      and pt.due_on between p_from and p_to
      and coalesce((select sum(p.amount) from public.installment_payments p where p.part_id = pt.id), 0) < pt.amount
    order by pt.due_on;
$$;

revoke all on function public.installments_due(uuid, date, date) from public;
grant execute on function public.installments_due(uuid, date, date) to authenticated;
