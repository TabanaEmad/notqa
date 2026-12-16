-- A receipt ledger for replay, one extra settings column the shared shop row has
-- no place for, and the private half of a prepared message.
--
-- The shop's own tables stay the only ledger: suppliers, supplier_docs,
-- staff_docs, attendance, message_log and shops are written directly, and the
-- enums they already define (including 'opening') are used as they are. Nothing
-- existing is altered or dropped.
begin;

create table public.shop_book_receipts (
    id uuid primary key,
    shop_id uuid not null references public.shops(id) on delete cascade,
    actor uuid not null,
    kind text not null,
    source_id text not null,
    imported boolean not null,
    object_id uuid,
    request_hash bytea not null,
    posted_at timestamptz not null default now(),
    unique (shop_id, kind, source_id, imported)
);
alter table public.shop_book_receipts enable row level security;
revoke all on public.shop_book_receipts from public, anon, authenticated;

create table public.shop_book_settings (
    shop_id uuid primary key references public.shops(id) on delete cascade,
    invoice_footer text
);
alter table public.shop_book_settings enable row level security;
revoke all on public.shop_book_settings from public, anon, authenticated;

-- message_log is readable by every member of the shop, so it keeps the message
-- text and nothing about who received it. Names, batch size and estimated cost
-- live here, owner-only.
create table public.shop_book_message_details (
    message_id uuid primary key references public.message_log(id) on delete cascade,
    shop_id uuid not null references public.shops(id) on delete cascade,
    template_id text not null,
    label text not null,
    recipients integer not null check (recipients >= 0),
    names jsonb not null check (jsonb_typeof(names) = 'array'),
    estimated_cost numeric(12,2) not null check (estimated_cost >= 0),
    author_name text not null
);
alter table public.shop_book_message_details enable row level security;
revoke all on public.shop_book_message_details from public, anon, authenticated;

create function public.shop_book_own_staff(p_shop uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
    select id from public.staff where shop_id = p_shop and user_id = auth.uid() and active
$$;
revoke all on function public.shop_book_own_staff(uuid) from public, anon, authenticated;

-- The device writes its own kind names. The live enums are the authority on
-- which label means the same thing, so read them from the catalog instead of
-- assuming a spelling. A missing label fails the install, before any data.
create function public.shop_book_doc_label(p_type text, p_kind text) returns text
language sql stable set search_path = ''
as $$
    select e.enumlabel
    from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = p_type and e.enumlabel = p_kind
$$;
revoke all on function public.shop_book_doc_label(text,text) from public, anon, authenticated;

do $$
declare v_missing text;
begin
    select string_agg(t || '.' || l, ', ') into v_missing
    from (values ('supplier_doc_kind','invoice'),('supplier_doc_kind','payment'),('supplier_doc_kind','opening'),
                 ('staff_doc_kind','opening'),('staff_doc_kind','advance'),('staff_doc_kind','salary'),('staff_doc_kind','deduction'),
                 ('cash_kind','supplier'),('cash_kind','salary'),('cash_kind','advance')) v(t,l)
    where public.shop_book_doc_label(t,l) is null;
    if v_missing is not null then
        raise exception 'المخطط ناقص أنواع مستندات: %. شغّل ميجريشن ٥٥ الأول أو راجع المخطط قبل التشغيل.', v_missing;
    end if;
end $$;
-- Normalization for matching existing staff records to the older local book.
create function public.shop_book_phone(value text) returns text
language sql immutable set search_path = ''
as $$
    select case
        when d ~ '^00201[0-9]{9}$' then '0' || substr(d, 5)
        when d ~ '^201[0-9]{9}$' then '0' || substr(d, 3)
        when d ~ '^1[0-9]{9}$' then '0' || d
        else d end
    from (select regexp_replace(coalesce(value,''), '[^0-9]', '', 'g') as d) x
$$;
revoke all on function public.shop_book_phone(text) from public, anon, authenticated;

create function public.replay_shop_book(p_shop uuid, p_id uuid, p_source text, p_import boolean, p_action jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_kind text := p_action->>'type';
    v_row jsonb := p_action->'row';
    v_staff jsonb := p_action->'staff';
    v_patch jsonb := p_action->'patch';
    v_owner boolean;
    v_prev public.shop_book_receipts;
    v_target uuid;
    v_person uuid;
    v_related uuid;
    v_at timestamptz;
    v_day date;
    v_amount numeric;
    v_in integer;
    v_out integer;
    v_phone text;
    v_mode text;
    v_matches uuid[];
    v_body text;
    v_kind_label text;
begin
    if v_uid is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode = '42501';
    end if;
    if p_id is null or p_import is null or p_source is null or length(p_source) not between 1 and 120
       or v_kind is null or v_kind not in ('supplier','supplier_doc','staff_doc','punch','message','settings') then
        raise exception 'عملية السجل مش صحيحة.' using errcode = '22023';
    end if;
    v_owner := public.is_shop_owner(p_shop) is true;
    if not v_owner and (v_kind <> 'punch' or p_import or p_action->>'mode' not in ('in','out')) then
        raise exception 'العملية دي لصاحب المحل بس.' using errcode = '42501';
    end if;
    -- Serializes replay and dependent writes within each shop, including two
    -- tabs replaying the same legacy row under different fresh operation IDs.
    perform pg_advisory_xact_lock(hashtextextended('shop-book:' || p_shop::text, 0));
    select * into v_prev from public.shop_book_receipts where id=p_id
        or (shop_id=p_shop and kind=v_kind and source_id=p_source and imported=p_import)
    order by (id=p_id) desc limit 1;
    if found then
        if v_prev.shop_id <> p_shop or v_prev.kind <> v_kind or v_prev.source_id <> p_source or v_prev.imported <> p_import
           or (v_prev.actor <> v_uid and (not p_import or not v_owner))
           or v_prev.request_hash <> sha256(convert_to(p_action::text,'UTF8')) then
            raise exception 'الصف ده اتسجل قبل كده بس ببيانات مختلفة. راجعه قبل ما تسجله تاني.' using errcode = '22023';
        end if;
        return v_prev.object_id;
    end if;
    if v_kind in ('staff_doc','punch') then
        if coalesce(v_staff->>'id', '') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
            select id into v_person from public.staff where shop_id=p_shop and id=(v_staff->>'id')::uuid;
        end if;
        if v_owner and p_import and v_person is null then
            v_phone := public.shop_book_phone(v_staff->>'phone');
            if v_phone <> '' then
                select array_agg(id) into v_matches from public.staff where shop_id=p_shop and public.shop_book_phone(phone)=v_phone;
                if cardinality(v_matches)=1 then v_person := v_matches[1]; end if;
            end if;
        end if;
        if v_person is null then
            raise exception 'الموظف مش مرتبط بسجل واحد في المحل على السيرفر.' using errcode = '22023';
        end if;
    end if;

    case v_kind
    when 'settings' then
        update public.shops set
            points_per_egp = case when p_import then points_per_egp else coalesce((v_patch->>'pointsPerEgp')::numeric,points_per_egp) end,
            point_value_egp = case when p_import then point_value_egp else coalesce((v_patch->>'pointValueEgp')::numeric,point_value_egp) end,
            stamp_min_egp = case when p_import then stamp_min_egp else coalesce((v_patch->>'stampMinEgp')::numeric,stamp_min_egp) end,
            stamps_for_free = case when p_import then stamps_for_free else coalesce((v_patch->>'stampsForFree')::smallint,stamps_for_free) end,
            message_template = case when p_import then coalesce(message_template,v_patch->>'template') else coalesce(v_patch->>'template',message_template) end,
            message_cost_egp = case when p_import then message_cost_egp else coalesce((v_patch->>'messageCostEgp')::numeric,message_cost_egp) end
        where id=p_shop;
        insert into public.shop_book_settings as s (shop_id,invoice_footer) values (p_shop,v_patch->>'invoiceFooter')
        on conflict (shop_id) do update set invoice_footer=case when p_import then coalesce(s.invoice_footer,excluded.invoice_footer) else coalesce(excluded.invoice_footer,s.invoice_footer) end;
        v_target := p_shop;
    when 'message' then
        v_body := nullif(btrim(v_row->>'text'),'');
        if v_body is null then raise exception 'نص الرسالة فاضي.' using errcode='22023'; end if;
        -- The text goes where the shared log keeps message text; the recipients
        -- and the estimated cost stay in the owner-only extension.
        insert into public.message_log(shop_id,kind,body,state,created_by,created_at)
        values (p_shop,'manual',v_body,'copied',v_uid,to_timestamp((v_row->>'at')::numeric/1000)) returning id into v_target;
        insert into public.shop_book_message_details(message_id,shop_id,template_id,label,recipients,names,estimated_cost,author_name)
        values (v_target,p_shop,coalesce(v_row->>'templateId',''),coalesce(v_row->>'label',''),(v_row->>'count')::int,coalesce(v_row->'names','[]'),(v_row->>'cost')::numeric,coalesce(v_row->>'by',''));
    when 'supplier' then
        if length(btrim(coalesce(v_row->>'name',''))) < 2 then raise exception 'اكتب اسم المورد.' using errcode='22023'; end if;
        v_phone := public.shop_book_phone(v_row->>'phone');
        -- A second ledger for the same supplier is not an import. Never guess
        -- which existing supplier or historical balance should be updated.
        if p_import and exists (select from public.suppliers s where s.shop_id=p_shop and
            ((v_phone <> '' and public.shop_book_phone(s.phone)=v_phone) or lower(btrim(s.name))=lower(btrim(v_row->>'name')))) then
            raise exception 'في مورد مشابه على السيرفر. راجع المورد والرصيد قبل الترحيل.' using errcode='22023';
        end if;
        insert into public.suppliers (shop_id,name,phone,kind,note,created_by,created_at)
        values (p_shop,btrim(v_row->>'name'),nullif(btrim(coalesce(v_row->>'phone','')),''),v_row->>'kind',v_row->>'note',v_uid,
            case when p_import then to_timestamp((v_row->>'createdAt')::numeric/1000) else now() end) returning id into v_target;
        -- The debt the device carried from rows it had already trimmed is the
        -- same thing the schema calls an opening document.
        if p_import and coalesce((v_row->>'open')::numeric,0) <> 0 then
            v_amount := round((v_row->>'open')::numeric,2);
            if v_amount < 0 then
                raise exception 'المورد عليه رصيد دائن على الجهاز، ومفيش سند افتتاحي بالسالب. راجعه قبل الترحيل.' using errcode='22023';
            end if;
            insert into public.supplier_docs(shop_id,supplier_id,kind,amount,note,occurred_at,created_by)
            values(p_shop,v_target,public.shop_book_doc_label('supplier_doc_kind','opening')::public.supplier_doc_kind,v_amount,
                'رصيد افتتاحي من دفتر الجهاز',to_timestamp((v_row->>'createdAt')::numeric/1000),v_uid);
        end if;
    when 'supplier_doc' then
        if p_import then
            select object_id into v_related from public.shop_book_receipts where shop_id=p_shop and kind='supplier' and source_id=v_row->>'supplierId' and imported;
        else
            v_related := (v_row->>'supplierId')::uuid;
        end if;
        if not exists(select from public.suppliers where id=v_related and shop_id=p_shop and archived_at is null) then
            raise exception 'المورد مش متسجل في المحل على السيرفر.' using errcode='22023';
        end if;
        v_amount := round((v_row->>'amount')::numeric,2);
        v_kind_label := public.shop_book_doc_label('supplier_doc_kind', coalesce(v_row->>'kind',''));
        if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<=0
           or coalesce(v_row->>'kind','') not in ('invoice','payment') or v_kind_label is null then
            raise exception 'مستند المورد أو المبلغ مش صحيح.' using errcode='22023';
        end if;
        if not p_import and v_row->>'kind'='payment' and v_amount > (
            coalesce((select sum(case when kind::text=public.shop_book_doc_label('supplier_doc_kind','payment') then -amount else amount end)
                      from public.supplier_docs where shop_id=p_shop and supplier_id=v_related),0)
        ) then
            raise exception 'الدفعة أكبر من المستحق الموجود على السيرفر.' using errcode='22023';
        end if;
        insert into public.supplier_docs (shop_id,supplier_id,kind,amount,due_at,note,occurred_at,created_by)
        values(p_shop,v_related,v_kind_label::public.supplier_doc_kind,v_amount,
            case when v_row ? 'dueAt' then (to_timestamp((v_row->>'dueAt')::numeric/1000) at time zone 'Africa/Cairo')::date end,
            nullif(btrim(coalesce(v_row->>'note','')),''),to_timestamp((v_row->>'at')::numeric/1000),v_uid) returning id into v_target;
        if not p_import and v_row->>'kind'='payment' then
            insert into public.cash_entries(shop_id,kind,amount,note,created_by,supplier_doc_id,local_id)
            values(p_shop,'supplier',-v_amount,coalesce(nullif(btrim(v_row->>'note'),''),'دفعة مورد'),v_uid,v_target,'book:'||p_id::text);
        end if;
    when 'staff_doc' then
        v_amount := round((v_row->>'amount')::numeric,2);
        if v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount<=0
           or coalesce(v_row->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(v_row->>'kind','') not in ('salary','advance','deduction') then
            raise exception 'مستند المرتب أو الشهر أو المبلغ مش صحيح.' using errcode='22023';
        end if;
        v_kind_label := public.shop_book_doc_label('staff_doc_kind', v_row->>'kind');
        if v_kind_label is null then raise exception 'نوع سند الموظف مش معروف على السيرفر.' using errcode='22023'; end if;
        v_day := ((v_row->>'month')||'-01')::date;
        if not p_import and v_row->>'kind'='salary' and exists (select from public.staff_docs where shop_id=p_shop and staff_id=v_person and month=v_day and kind::text=public.shop_book_doc_label('staff_doc_kind','salary')) then
            raise exception 'في سند راتب للشهر ده على السيرفر بالفعل. راجع السندات قبل ما تسجل قيد تاني.' using errcode='22023';
        end if;
        if p_import and exists (select from public.staff_docs where shop_id=p_shop and staff_id=v_person and month=v_day
                and kind::text=v_kind_label and amount=v_amount and date_trunc('minute',occurred_at)=date_trunc('minute',to_timestamp((v_row->>'at')::numeric/1000))) then
            raise exception 'في سند مطابق على السيرفر من غير مفتاح ترحيل. راجعه قبل التسجيل.' using errcode='22023';
        end if;
        insert into public.staff_docs(shop_id,staff_id,kind,amount,month,note,occurred_at,created_by)
        values(p_shop,v_person,v_kind_label::public.staff_doc_kind,v_amount,v_day,
            nullif(btrim(coalesce(v_row->>'note','')),''),to_timestamp((v_row->>'at')::numeric/1000),v_uid) returning id into v_target;
        -- A deduction lowers what the month still owes; it takes nothing out of
        -- the drawer, so it gets no cash row.
        if not p_import and v_row->>'kind' in ('salary','advance') then
            insert into public.cash_entries(shop_id,kind,amount,note,created_by,staff_doc_id,local_id)
            values(p_shop,public.shop_book_doc_label('cash_kind',v_row->>'kind')::public.cash_kind,-v_amount,coalesce(nullif(btrim(v_row->>'note'),''),'سند موظف'),v_uid,v_target,'book:'||p_id::text);
        end if;
    when 'punch' then
        v_mode := p_action->>'mode';
        if v_mode is null or v_mode not in ('in','out','edit','import') or (p_import <> (v_mode='import')) then
            raise exception 'نوع تسجيل الحضور مش صحيح.' using errcode='22023';
        end if;
        if not v_owner and public.shop_book_own_staff(p_shop) is distinct from v_person then
            raise exception 'الحساب ده مسموح له يسجل حضوره هو بس.' using errcode='42501';
        end if;
        v_day := (v_row->>'d')::date;
        v_in := (v_row->>'i')::integer;
        v_out := (v_row->>'o')::integer;
        if v_day is null or v_day > (now() at time zone 'Africa/Cairo')::date or v_in is null or v_in not between 0 and 1439
           or (v_out is not null and (v_out not between 0 and 1439 or v_out <= v_in))
           or (v_mode='in' and v_out is not null) or (v_mode='out' and v_out is null) then
            raise exception 'ميعاد الحضور أو الانصراف مش صحيح.' using errcode='22023';
        end if;
        v_at := (v_day + make_interval(mins => v_in)) at time zone 'Africa/Cairo';
        select a.id into v_target from public.attendance a where a.shop_id=p_shop and a.staff_id=v_person and a.work_date=v_day for update;
        if v_mode='out' then
            if v_target is null then raise exception 'مفيش حضور متسجل لليوم ده.' using errcode='22023'; end if;
            update public.attendance set check_out_at=(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo', edited_by=v_uid, edited_at=now()
            where id=v_target and check_out_at is null and date_trunc('minute',check_in_at)=v_at;
            if not found then raise exception 'الحضور أو الانصراف اتغير على السيرفر. اقرأ السجل تاني.' using errcode='22023'; end if;
        elsif v_mode='edit' and v_target is not null then
            update public.attendance set check_in_at=v_at, check_out_at=(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo', edited_by=v_uid, edited_at=now() where id=v_target;
        elsif v_target is null then
            insert into public.attendance (shop_id,staff_id,work_date,check_in_at,check_out_at,created_by)
            values(p_shop,v_person,v_day,v_at,(v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo',v_uid) returning id into v_target;
        elsif v_mode='import' and exists (select from public.attendance where id=v_target and date_trunc('minute',check_in_at)=v_at and date_trunc('minute',check_out_at) is not distinct from ((v_day + make_interval(mins => v_out)) at time zone 'Africa/Cairo')) then
            null; -- Existing identical data needs no second row.
        else
            raise exception 'فيه حضور متسجل لليوم ده. راجع سجل السيرفر من غير ما نمسحه أو نبدله.' using errcode='22023';
        end if;
    end case;
    insert into public.shop_book_receipts(id,shop_id,actor,kind,source_id,imported,object_id,request_hash)
    values(p_id,p_shop,v_uid,v_kind,p_source,p_import,v_target,sha256(convert_to(p_action::text,'UTF8')));
    return v_target;
end;
$$;
revoke all on function public.replay_shop_book(uuid,uuid,text,boolean,jsonb) from public, anon;
grant execute on function public.replay_shop_book(uuid,uuid,text,boolean,jsonb) to authenticated;

create function public.read_shop_books(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
    v_owner boolean;
    v_self uuid;
    v_settings jsonb;
    v_staff jsonb;
    v_punches jsonb;
    v_suppliers jsonb := '[]';
    v_supplier_docs jsonb := '[]';
    v_staff_docs jsonb := '[]';
    v_messages jsonb := '[]';
begin
    if auth.uid() is null or public.is_shop_member(p_shop) is not true then
        raise exception 'الحساب ده مش عضو في المحل.' using errcode='42501';
    end if;
    v_owner := public.is_shop_owner(p_shop) is true;
    v_self := public.shop_book_own_staff(p_shop);
    select jsonb_strip_nulls(jsonb_build_object(
        'pointsPerEgp',s.points_per_egp,'pointValueEgp',s.point_value_egp,'stampsForFree',s.stamps_for_free,
        'stampMinEgp',s.stamp_min_egp,'invoiceFooter',b.invoice_footer,
        'template',case when v_owner then s.message_template else null end,
        'messageCostEgp',case when v_owner then s.message_cost_egp else null end)) into v_settings
    from public.shops s left join public.shop_book_settings b on b.shop_id=s.id where s.id=p_shop;

    select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',coalesce(s.phone,''),'job',s.job,'active',s.active,
        'shiftStart',to_char(s.shift_start,'HH24:MI'),'shiftEnd',to_char(s.shift_end,'HH24:MI')) order by s.name,s.id) into v_staff
    from public.staff s where s.shop_id=p_shop and (v_owner or s.id=v_self);

    select jsonb_agg(jsonb_build_object('id',a.id,'s',a.staff_id,'d',a.work_date,
        'i',extract(hour from a.check_in_at at time zone 'Africa/Cairo')::int*60+extract(minute from a.check_in_at at time zone 'Africa/Cairo')::int,
        'o',extract(hour from a.check_out_at at time zone 'Africa/Cairo')::int*60+extract(minute from a.check_out_at at time zone 'Africa/Cairo')::int,
        'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=coalesce(a.edited_by,a.created_by)),'')) order by a.work_date desc,a.id) into v_punches
    from public.attendance a where a.shop_id=p_shop and (v_owner or a.staff_id=v_self);

    if v_owner then
        -- The carried balance is the supplier's opening document, which the
        -- schema already defines. It is not a movement, so it stays out of docs.
        select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'phone',coalesce(s.phone,''),'kind',coalesce(s.kind,''),'note',coalesce(s.note,''),
            'open',coalesce((select sum(d.amount) from public.supplier_docs d where d.shop_id=s.shop_id and d.supplier_id=s.id
                and d.kind::text=public.shop_book_doc_label('supplier_doc_kind','opening')),0),
            'createdAt',extract(epoch from s.created_at)*1000) order by s.created_at desc,s.id) into v_suppliers
        from public.suppliers s
        where s.shop_id=p_shop and s.archived_at is null;

        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',d.id,'supplierId',d.supplier_id,'kind',case when d.kind::text=public.shop_book_doc_label('supplier_doc_kind','invoice') then 'invoice' else d.kind::text end,
            'amount',d.amount,'at',extract(epoch from d.occurred_at)*1000,
            'dueAt',extract(epoch from (d.due_at::timestamp at time zone 'Africa/Cairo'))*1000,'note',coalesce(d.note,''),
            'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=d.created_by),''),
            'cashRef',(select c.id from public.cash_entries c where c.shop_id=p_shop and c.supplier_doc_id=d.id and c.reverses_id is null order by c.occurred_at limit 1))) order by d.occurred_at desc,d.id) into v_supplier_docs
        from public.supplier_docs d join public.suppliers s on s.id=d.supplier_id and s.shop_id=d.shop_id
        where d.shop_id=p_shop and s.archived_at is null
          and d.kind::text <> public.shop_book_doc_label('supplier_doc_kind','opening');

        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',d.id,'staffId',d.staff_id,'kind',d.kind,'amount',d.amount,
            'at',extract(epoch from d.occurred_at)*1000,'month',to_char(d.month,'YYYY-MM'),'note',coalesce(d.note,''),
            'by',coalesce((select max(m.display_name) from public.shop_members m where m.shop_id=p_shop and m.user_id=d.created_by),''),
            'cashRef',(select c.id from public.cash_entries c where c.shop_id=p_shop and c.staff_doc_id=d.id and c.reverses_id is null order by c.occurred_at limit 1))) order by d.occurred_at desc,d.id) into v_staff_docs
        from public.staff_docs d where d.shop_id=p_shop;

        select jsonb_agg(jsonb_build_object('id',l.id,'at',extract(epoch from l.created_at)*1000,'templateId',d.template_id,'label',d.label,
            'count',d.recipients,'names',d.names,'text',l.body,'cost',d.estimated_cost,'by',d.author_name) order by l.created_at desc,l.id) into v_messages
        from public.message_log l join public.shop_book_message_details d on d.message_id=l.id and d.shop_id=l.shop_id where l.shop_id=p_shop;
    end if;

    return jsonb_build_object('settings',coalesce(v_settings,'{}'),'staff',coalesce(v_staff,'[]'),'mineStaffId',v_self,
        'partners',jsonb_build_object('suppliers',coalesce(v_suppliers,'[]'),'docs',coalesce(v_supplier_docs,'[]')),
        'punches',coalesce(v_punches,'[]'),'docs',coalesce(v_staff_docs,'[]'),'messages',coalesce(v_messages,'[]'));
end;
$$;
revoke all on function public.read_shop_books(uuid) from public, anon;
grant execute on function public.read_shop_books(uuid) to authenticated;

commit;
