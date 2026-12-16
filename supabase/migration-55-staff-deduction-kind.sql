-- A deduction is a payroll document that moves no money, and staff_doc_kind had
-- no label for it. Adding one label changes no row and no existing behaviour.
--
-- Postgres will not let a transaction use a label it added itself, so this file
-- adds the label, commits, then proves it is readable.
begin;
alter type public.staff_doc_kind add value if not exists 'deduction';
commit;

do $$
begin
    if not exists (
        select from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = 'public' and t.typname = 'staff_doc_kind' and e.enumlabel = 'deduction'
    ) then
        raise exception 'الليبل deduction ماتضافش لنوع سند الموظف.';
    end if;
end $$;
