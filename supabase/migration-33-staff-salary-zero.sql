-- migration 33: a courier may have no monthly salary.
--
-- staff.salary is NOT NULL and staff_salary_check refuses zero, so a staff member
-- paid per delivery cannot exist on the server — and without a server row they
-- cannot be put on an order, which is why no courier could ever be assigned.
--
-- Zero already means "no fixed salary" everywhere else in this app. The check
-- becomes salary >= 0; nothing else about the table changes.

alter table public.staff drop constraint if exists staff_salary_check;
alter table public.staff add constraint staff_salary_check check (salary >= 0);
