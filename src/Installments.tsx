import React, { useMemo, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Tabs, Table } from './ui';
import type { Result } from './ui';
import { CopyButton } from './kit';
import { cardLink } from './Card';
import { downloadCardPicture, whatsappShareLink } from './cardImage';
import { PAY_KINDS, PAY_LABEL, egp } from './lib/ops';
import type { PayMethod } from './lib/ops';
import { addMonths, daysBetween, installmentLink, partStatus, planStatusOf, scheduleOf, standingOf } from './lib/installments';
import { todayKey } from './lib/model';
import { storedSession } from './lib/supabase';
import { customerMap, linkedShop } from './lib/sync';
import { cancelInstallment, createInstallment, deferPart, listInstallments, payInstallment } from './lib/installmentsApi';
import type { PlansRead } from './lib/installmentsApi';
import { arabicError } from './instErrors';
import { ReportBar } from './ReportBar';
import { installmentsDoc } from './lib/docs';
import type { InstallmentPart, InstallmentPayment, InstallmentPlan, PartStatus } from './lib/installments';
import type { Store } from './store';

// التقسيط: العميل بياخد الحاجة دلوقتي ويدفع على شهور.
//
// الحساب كله من lib/installments.ts — الشاشة دي مابتحسبش حاجة بنفسها. المتبقي
// والمتأخر والمستحق والجدول وحالة القسط كلهم دوال هناك، عشان الرقم اللي بيتطبع
// هنا يبقى نفسه اللي في التذكير واللي في ملف العميل.
//
// البيانات بتوصل كـ props: الخطط وأجزاؤها والمدفوعات. أول ما دوال السيرفر تجهز،
// Workspace بيبعتها زي ما هي، والشاشة مابتتغيرش.

const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
// شكل التاريخ اللي بنكتبه في الشرح: أرقام الصفحة من غير فواصل، لأن ٢٬٠٢٦ مش سنة.
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const digits = (value: number) => (activeLang() === 'ar' ? String(value).replace(/\d/g, (d) => AR_DIGITS[Number(d)]) : String(value));
// الشكل اللي بنقترحه في الرسالة، بأرقام الصفحة وبأصفار زي ما بنكتبه في الملف.
const dayShape = () => (activeLang() === 'ar' ? '٢٠٢٧-٠١-٣١' : '2027-01-31');

// التاريخ اللي بيكتبه صاحب المحل مش دايمًا بالشكل اللي إحنا عايزينه: أرقام عربي،
// أو يوم/شهر/سنة، أو من غير أصفار. بنقبل كل ده ونطلّع 'YYYY-MM-DD'، واللي مش
// مفهوم بيرجع null — واللي بيستدعي الدالة بتاعتنا بيعرض رسالة، ومابيتحسبش جدول
// على تاريخ مش موجود (ده اللي كان بيوقّع الشاشة).
const toLatinDigits = (text: string) =>
    text
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

export function parseDayInput(raw: string): string | null {
    const text = toLatinDigits(raw).trim().replace(/[.\s/\\]+/g, '-').replace(/-+/g, '-');
    let year = 0;
    let month = 0;
    let day = 0;
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (match) {
        year = Number(match[1]);
        month = Number(match[2]);
        day = Number(match[3]);
    } else if ((match = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/))) {
        day = Number(match[1]);
        month = Number(match[2]);
        year = Number(match[3]);
    } else {
        return null;
    }
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const dayYearLabel = (day: string) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(`${day}T12:00:00Z`));
const dayLabel = (day: string) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(`${day}T12:00:00Z`));

// القراءة من السيرفر: الجلسة والمحل المربوط بيتقروا من الجهاز، والشاشة بتجيب
// العقود والأقساط والدفعات بنفسها وبتعيد الجلب بعد أي عملية. لو مفيش جلسة سيرفر
// (محل على الجهاز لوحده) بترجع فاضية وبتقول إن الأقساط على السيرفر.
async function createPlanOnServer(session: NonNullable<ReturnType<typeof storedSession>>, shopId: string, store: Store, plan: InstallmentPlan): Promise<Result> {
    // The customer goes up whole, not just the device's id: the server finds
    // their row or makes it, so somebody new can still open a plan.
    // The customer goes up whole — id, name, phone and code from the same row.
    // No id-only path: that one is resolved on the server by whatever the device
    // mapped earlier, and a stale mapping is how a plan lands on somebody else.
    const local = store.data.customers.find((row) => row.id === plan.customerId);
    if (!local) return { ok: false, text: sw('inst.new.err_customer', 'اختار العميل الأول.') };
    const out = await createInstallment(session, {
        id: newId(),
        shopId,
        customer: { id: local.id, name: local.name, phone: local.phone, code: local.code },
        total: plan.total,
        downPayment: plan.downPayment,
        parts: plan.parts,
        startsOn: plan.startsOn,
        everyMonths: plan.everyMonths,
    });
    if ('error' in out) return { ok: false, text: arabicError(out.error) };
    return { ok: true, text: sw('inst.new.saved', 'العقد اتفتح، والأقساط اتكتبت.') };
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `id-${Date.now()}-${Math.round(Math.random() * 1e6)}`);

function useInstallmentsLive() {
    const session = useMemo(() => storedSession(), []);
    const shopId = useMemo(() => linkedShop(), []);
    const [read, setRead] = useState<PlansRead | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const reload = React.useCallback(async () => {
        if (!session || !shopId) return;
        setLoading(true);
        const out = await listInstallments(session, shopId);
        setLoading(false);
        if ('error' in out) {
            setProblem(arabicError(out.error));
            return;
        }
        setProblem(null);
        setRead(out);
    }, [session, shopId]);
    React.useEffect(() => {
        void reload();
    }, [reload]);
    return { session, shopId, read, problem, loading, reload };
}

const partsWord = (count: number) => (count === 1 ? sw('inst.parts.one', 'قسط واحد') : count === 2 ? sw('inst.parts.two', 'قسطين') : sw('inst.parts.many', `${num(count)} أقساط`, { count: num(count) }));
const everyWord = (months: number) => (months === 1 ? sw('inst.every.one', 'كل شهر') : months === 2 ? sw('inst.every.two', 'كل شهرين') : sw('inst.every.many', `كل ${num(months)} شهور`, { months: num(months) }));
const nameOfPlan = (row: Row) => (row.orphan ? `${row.plan.customerName} · ${sw('inst.orphan', 'العميل محذوف')}` : row.plan.customerName);
const statusWord = (status: PartStatus) =>
    status === 'paid'
        ? sw('inst.part.paid', 'مدفوع')
        : status === 'late'
          ? sw('inst.part.late', 'متأخر')
          : status === 'due'
            ? sw('inst.part.due', 'مستحق النهاردة')
            : sw('inst.part.upcoming', 'لسه');

// الأيام اللي بين الميعاد والنهاردة، بكلام مفيهوش أرقام لاتيني.
function whenText(dueOn: string, today: string): string {
    const days = daysBetween(today, dueOn);
    if (days === 0) return sw('inst.when.today', 'النهاردة');
    if (days === 1) return sw('inst.when.tomorrow', 'بكرة');
    if (days === 2) return sw('inst.when.after2', 'بعد يومين');
    if (days > 0) return sw('inst.when.in_days', `بعد ${num(days)} يوم`, { days: num(days) });
    const late = Math.abs(days);
    return sw('inst.when.late_days', `متأخر ${num(late)} يوم`, { days: num(late) });
}

export type InstallmentsProps = {
    store: Store;
    plans?: InstallmentPlan[];
    parts?: InstallmentPart[];
    payments?: InstallmentPayment[];
    // A fixed day makes the screen testable; the app passes today's day key.
    today?: string;
    // The server's write functions, once they exist. Without them the buttons
    // stay visible and say what is still missing instead of pretending to save.
    onCollect?: (input: { plan: InstallmentPlan; part: InstallmentPart; amount: number; method: PayMethod; note: string }) => Result | Promise<Result>;
    onPostpone?: (input: { part: InstallmentPart; dueOn: string }) => Result | Promise<Result>;
    // Opening a plan: the data layer writes the plan and its schedule.
    onCreate?: (plan: InstallmentPlan) => Promise<Result> | Result;
};

type Row = { plan: InstallmentPlan; parts: InstallmentPart[]; standing: ReturnType<typeof standingOf>; done: boolean; orphan: boolean };

export function Installments({ store, plans: plansProp, parts: partsProp, payments: paymentsProp, today = todayKey(), onCollect, onPostpone, onCreate }: InstallmentsProps) {
    const source = useInstallmentsLive();
    const plans = plansProp ?? source.read?.plans ?? [];
    const parts = partsProp ?? source.read?.parts ?? [];
    const payments = paymentsProp ?? source.read?.payments ?? [];

    // What the buttons call: the server layer by default, or whatever the page
    // passed in. Every write reloads, so the totals above never lag behind.
    const collectFn: InstallmentsProps['onCollect'] =
        onCollect ||
        (source.session
            ? async (input) => {
                  const out = await payInstallment(source.session as NonNullable<typeof source.session>, { id: newId(), partId: input.part.id, amount: input.amount, method: input.method, note: input.note });
                  if ('error' in out) return { ok: false, text: arabicError(out.error) };
                  // The money that came in lands in the device's cash book too, so
                  // the treasury screen shows it now, not on the next sync. The id
                  // comes from the server payment, so a retry never counts twice.
                  const mirrored = store.mirrorInstallmentCash({ ...out.payment, customerName: input.plan.customerName });
                  await source.reload();
                  if (!mirrored.ok) return { ok: true, text: sw('inst.collect.saved_no_cash', 'التحصيل اتسجل على العقد، بس الحركة ماتكتبتش في دفتر الخزينة: {why}', { why: mirrored.text }) };
                  return { ok: true, text: sw('inst.collect.saved', 'التحصيل اتسجل، والحركة اتكتبت في الخزينة.') };
              }
            : undefined);
    const postponeFn: InstallmentsProps['onPostpone'] =
        onPostpone ||
        (source.session
            ? async (input) => {
                  const out = await deferPart(source.session as NonNullable<typeof source.session>, input.part.id, input.dueOn);
                  if ('error' in out) return { ok: false, text: arabicError(out.error) };
                  await source.reload();
                  return { ok: true, text: sw('inst.postpone.saved', 'القسط اتأجّل.') };
              }
            : undefined);
    const cancelFn = source.session
        ? async (plan: InstallmentPlan): Promise<Result> => {
              const serverId = (plan as InstallmentPlan & { serverId?: string }).serverId || plan.id;
              const out = await cancelInstallment(source.session as NonNullable<typeof source.session>, serverId);
              if ('error' in out) return { ok: false, text: arabicError(out.error) };
              await source.reload();
              return { ok: true, text: sw('inst.cancel.ok', 'العقد اتلغى، وباقي أقساطه مش هتتحصل.') };
          }
        : undefined;
    const createFn: InstallmentsProps['onCreate'] =
        onCreate ||
        (source.session && source.shopId
            ? async (plan) => {
                  const out = await createPlanOnServer(source.session as NonNullable<typeof source.session>, source.shopId as string, store, plan);
                  if (out.ok) await source.reload();
                  return out;
              }
            : undefined);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<'all' | 'late' | 'today' | 'done'>('all');
    const [openId, setOpenId] = useState<string | null>(null);
    const [collecting, setCollecting] = useState<{ planId: string; partId: string } | null>(null);
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState<PayMethod>('cash');
    const [payNote, setPayNote] = useState('');
    const [postponing, setPostponing] = useState<{ planId: string; partId: string } | null>(null);
    const [newDay, setNewDay] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [receiptId, setReceiptId] = useState<string | null>(null);
    const [cardNote, setCardNote] = useState<string | null>(null);
    const [newOpen, setNewOpen] = useState(false);

    const rows = useMemo<Row[]>(
        () =>
            plans.map((plan) => {
                const mine = parts.filter((part) => part.planId === plan.id).sort((a, b) => a.seq - b.seq);
                const standing = standingOf(plan, mine, payments, today);
                // The server decides: a plan whose customer was archived there
                // carries the flag, and nothing on this device is compared to it.
                const orphan = Boolean(plan.customerArchived);
                return { plan, parts: mine, standing, done: planStatusOf(plan, payments) === 'done', orphan };
            }),
        [plans, parts, payments, today],
    );

    const live = rows.filter((row) => planStatusOf(row.plan, payments) !== 'cancelled');
    const totals = live.reduce(
        (sum, row) => ({
            remaining: sum.remaining + row.standing.remaining,
            late: sum.late + row.standing.late,
            month: sum.month + row.standing.dueThisMonth,
        }),
        { remaining: 0, late: 0, month: 0 },
    );
    const openCount = live.filter((row) => !row.done).length;

    // «النهاردة»: اللي عليه قسط النهاردة، واللي فات، واللي جاي في يومين.
    const todayRows = live
        .flatMap((row) => row.parts.map((part) => ({ row, part, status: partStatus(part, payments, today) })))
        .filter((item) => item.status !== 'paid' && daysBetween(today, item.part.dueOn) <= 2)
        .sort((a, b) => a.part.dueOn.localeCompare(b.part.dueOn));

    const needle = query.trim().toLowerCase();
    const listed = rows.filter((row) => {
        if (needle) {
            const customer = store.data.customers.find((item) => item.id === row.plan.customerId);
            const hay = `${row.plan.customerName} ${customer?.phone || ''} ${customer?.code || ''}`.toLowerCase();
            if (!hay.includes(needle)) return false;
        }
        if (filter === 'late') return row.standing.late > 0;
        if (filter === 'today') return row.standing.nextDueOn !== null && daysBetween(today, row.standing.nextDueOn) <= 2;
        if (filter === 'done') return row.done;
        return true;
    });

    const open = openId ? rows.find((row) => row.plan.id === openId) || null : null;
    const collectRow = collecting ? rows.find((row) => row.plan.id === collecting.planId) || null : null;
    const collectPart = collectRow && collecting ? collectRow.parts.find((part) => part.id === collecting.partId) || null : null;
    const collectLeft = collectPart ? Math.round((collectPart.amount - paidOn(collectPart.id)) * 100) / 100 : 0;
    const postponeRow = postponing ? rows.find((row) => row.plan.id === postponing.planId) || null : null;
    const postponePart = postponeRow && postponing ? postponeRow.parts.find((part) => part.id === postponing.partId) || null : null;
    const receiptRow = receiptId ? rows.find((row) => row.plan.id === receiptId) || null : null;

    function paidOn(partId: string): number {
        const sum = payments.filter((payment) => payment.partId === partId).reduce((total, payment) => total + payment.amount, 0);
        return Math.round(sum * 100) / 100;
    }

    function openCollect(planId: string, partId: string, left: number) {
        setCollecting({ planId, partId });
        setAmount(String(left));
        setMethod('cash');
        setPayNote('');
        setResult(null);
    }

    async function submitCollect() {
        if (!collectRow || !collectPart) return;
        const value = Number(amount.replace(/,/g, ''));
        if (!Number.isFinite(value) || value <= 0) {
            setResult({ ok: false, text: sw('inst.collect.err_amount', 'اكتب مبلغ أكبر من صفر.') });
            return;
        }
        // The server refuses an overpayment too, but the screen should never let
        // the shopkeeper fill a form that can only fail.
        if (value > collectLeft + 0.005) {
            setResult({ ok: false, text: sw('inst.collect.err_over', `المبلغ أكبر من فاضل القسط (${egp(collectLeft)}). عدّل المبلغ.`, { left: egp(collectLeft) }) });
            return;
        }
        if (!collectFn) {
            setResult({ ok: false, text: sw('inst.collect.not_wired', 'الحفظ على السيرفر لسه مش موصول، فالإيصال مش هيتكتب. الكلام ده بيقفل أول ما جداول التقسيط تنزل.') });
            return;
        }
        const out = await collectFn({ plan: collectRow.plan, part: collectPart, amount: value, method, note: payNote.trim() });
        setResult(out);
        if (out.ok) {
            setCollecting(null);
            setReceiptId(collectRow.plan.id);
        }
    }

    async function submitPostpone() {
        if (!postponeRow || !postponePart) return;
        const moved = parseDayInput(newDay);
        if (!moved) {
            setResult({ ok: false, text: sw('inst.postpone.err_day', `التاريخ مش مفهوم، اكتبه زي ${dayShape()}.`) });
            return;
        }
        if (moved <= postponePart.dueOn) {
            setResult({ ok: false, text: sw('inst.postpone.err_after', 'التأجيل لازم يكون بعد الميعاد الحالي.') });
            return;
        }
        if (!postponeFn) {
            setResult({ ok: false, text: sw('inst.postpone.not_wired', 'التأجيل بيتحفظ على السيرفر، والجداول لسه بتنزل.') });
            return;
        }
        const out = await postponeFn({ part: postponePart, dueOn: moved });
        setResult(out);
        if (out.ok) setPostponing(null);
    }

    return (
        <>
            {source.problem ? <p className="nq-note is-err" role="status">{source.problem}</p> : null}
            {!source.session && !plansProp ? (
                <p className="nq-fine">{sw('inst.server_only', 'الأقساط بتتسجل على سيرفر المحل. ادخل بحساب السيرفر عشان تشوفها وتحصّلها.')}</p>
            ) : null}
            <ReportBar doc={installmentsDoc(store, plans, parts, payments, today)} note={sw('inst.reportbar', 'كل العقود وأقساطها والباقي على كل عميل، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={egp(totals.remaining)} label={sw('inst.kpi.remaining', 'الباقي (ج.م)')} />
                <Kpi value={egp(totals.late)} label={sw('inst.kpi.late', 'المتأخر (ج.م)')} />
                <Kpi value={egp(totals.month)} label={sw('inst.kpi.month', 'المستحق الشهر ده (ج.م)')} />
                <Kpi value={openCount} label={sw('inst.kpi.count', 'عقد مفتوح')} />
            </div>

            <Panel
                title={sw('inst.today.title', 'النهاردة')}
                sub={sw('inst.today.sub', 'مين عليه قسط النهاردة، ومين فات عليه، ومين بعد يومين. من هنا بتحصّل على طول.')}
            >
                {todayRows.length === 0 ? (
                    <p className="nq-sub">{sw('inst.today.empty', 'مفيش قسط مستحق النهاردة ولا في اليومين الجايين.')}</p>
                ) : (
                    <ul className="nq-pick">
                        {todayRows.map((item) => {
                            const left = Math.round((item.part.amount - paidOn(item.part.id)) * 100) / 100;
                            return (
                                <li key={item.part.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => openCollect(item.row.plan.id, item.part.id, left)}>
                                        <span>
                                            <b>{nameOfPlan(item.row)}</b>
                                            <i>
                                                {whenText(item.part.dueOn, today)} · {statusWord(item.status)} · {sw('inst.part.n', `القسط ${num(item.part.seq)}`, { seq: num(item.part.seq) })}
                                            </i>
                                        </span>
                                        <span className={item.status === 'late' ? 'nq-pick-bal' : 'nq-pick-bal is-clear'}>
                                            {sw('inst.today.left', `${egp(left)}`, { amount: egp(left) })}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <p className="nq-fine">{sw('inst.today.note', 'التحصيل بيكتب حركة في الخزينة مربوطة بالقسط، فالحسابين مابيتفصلوش.')}</p>
            </Panel>

            <div className="nq-act nq-act-row">
                <Btn onClick={() => setNewOpen(true)}>{sw('inst.new.open_button', 'عقد جديد')}</Btn>
            </div>

            {newOpen ? <PlanForm store={store} onCreate={createFn} onCancel={() => setNewOpen(false)} /> : null}

            <Panel title={sw('inst.list.title', 'العقود')} sub={sw('inst.list.sub', 'كل عقد وباقيه وأقرب ميعاد. اضغط على العقد تشوف جدوله وتحصّل وتأجّل وتطبع إيصال.')}>
                <Field label={sw('inst.list.search', 'دوّر بالاسم أو الموبايل أو كود الكارت')} value={query} onChange={setQuery} placeholder={sw('inst.list.search_placeholder', 'اسم العميل أو رقم الموبايل')} />
                <Tabs
                    label={sw('inst.list.filter_label', 'فلتر العقود')}
                    value={filter}
                    onChange={(id) => setFilter(id as typeof filter)}
                    items={[
                        { id: 'all', label: sw('inst.filter.all', 'الكل') },
                        { id: 'late', label: sw('inst.filter.late', 'متأخر') },
                        { id: 'today', label: sw('inst.filter.today', 'النهاردة') },
                        { id: 'done', label: sw('inst.filter.done', 'خلصت') },
                    ]}
                />
                {listed.length === 0 ? (
                    <Empty
                        title={plans.length === 0 ? sw('inst.empty.title', 'مفيش عقود تقسيط لسه') : sw('inst.empty.none', 'مفيش عقد بالفلتر ده')}
                        sub={plans.length === 0 ? sw('inst.empty.sub', 'العقد بيتفتح من فاتورة العميل: بتختار كام قسط وأول ميعاد، والجدول بيتكتب مرة واحدة.') : undefined}
                    />
                ) : (
                    <Table
                        head={[
                            sw('inst.list.head_customer', 'العميل'),
                            sw('inst.list.head_left', 'الباقي'),
                            sw('inst.list.head_next', 'أقرب ميعاد'),
                            sw('inst.list.head_state', 'الحالة'),
                        ]}
                        rows={listed.map((row) => [
                            nameOfPlan(row),
                            egp(row.standing.remaining),
                            row.standing.nextDueOn ? dayLabel(row.standing.nextDueOn) : sw('inst.list.settled', 'خلص'),
                            row.plan.status === 'cancelled'
                                ? sw('inst.state.cancelled', 'ملغي')
                                : row.done
                                  ? sw('inst.state.done', 'مقفول')
                                  : row.standing.late > 0
                                    ? sw('inst.state.late', 'متأخر')
                                    : sw('inst.state.open', 'ماشي'),
                        ])}
                    />
                )}
                {listed.length > 0 ? (
                    <ul className="nq-pick">
                        {listed.map((row) => (
                            <li key={row.plan.id}>
                                <button type="button" className="nq-pick-row" onClick={() => { setOpenId(row.plan.id); setResult(null); }}>
                                    <span>
                                        <b>{nameOfPlan(row)}</b>
                                        <i>
                                            {sw('inst.list.row_parts', `${num(row.plan.parts)} قسط · بدأ ${dayLabel(row.plan.startsOn)}`, { parts: num(row.plan.parts), day: dayLabel(row.plan.startsOn) })}
                                        </i>
                                    </span>
                                    <span className={row.standing.late > 0 ? 'nq-pick-bal' : 'nq-pick-bal is-clear'}>
                                        {row.done ? sw('inst.list.settled', 'خلص') : sw('inst.list.row_left', `فاضل ${egp(row.standing.remaining)}`, { amount: egp(row.standing.remaining) })}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </Panel>

            {open ? <ContractCard row={open} today={today} payments={payments} cardNote={cardNote} onNote={setCardNote} onClose={() => setOpenId(null)} onCollect={openCollect} onPostpone={(part) => { setPostponing({ planId: open.plan.id, partId: part.id }); setNewDay(addMonths(part.dueOn, Math.max(1, open.plan.everyMonths))); setResult(null); }} onReceipt={() => setReceiptId(open.plan.id)} store={store} onCancelPlan={cancelFn} /> : null}

            {collectRow && collectPart ? (
                <Panel
                    title={sw('inst.collect.title', 'تحصيل قسط')}
                    sub={sw('inst.collect.sub', `${collectRow.plan.customerName} · القسط ${num(collectPart.seq)} · فاضل ${egp(collectLeft)}`, { name: collectRow.plan.customerName, seq: num(collectPart.seq), left: egp(collectLeft) })}
                >
                    <Field label={sw('inst.collect.amount', 'المبلغ (ج.م)')} value={amount} onChange={setAmount} inputMode="decimal" hint={sw('inst.collect.amount_hint', 'ممكن تحصّل أقل من القسط، والباقي بيفضل على نفس القسط.')} />
                    <div className="nq-switch" role="tablist" aria-label={sw('inst.collect.method', 'طريقة الدفع')}>
                        {PAY_KINDS.map((kind) => (
                            <button key={kind} type="button" role="tab" aria-selected={method === kind} className={method === kind ? 'is-on' : ''} onClick={() => setMethod(kind)}>
                                {PAY_LABEL[kind]}
                            </button>
                        ))}
                    </div>
                    <Field label={sw('inst.collect.note', 'ملاحظة (اختياري)')} value={payNote} onChange={setPayNote} />
                    <div className="nq-row">
                        <Btn onClick={() => { void submitCollect(); }}>{sw('inst.collect.save', 'سجّل التحصيل')}</Btn>
                        <Btn kind="ghost" onClick={() => { setCollecting(null); setResult(null); }}>{sw('inst.cancel', 'إلغاء')}</Btn>
                    </div>
                    <Note result={result} />
                </Panel>
            ) : null}

            {postponeRow && postponePart ? (
                <Panel
                    title={sw('inst.postpone.title', 'تأجيل القسط')}
                    sub={sw('inst.postpone.sub', `${postponeRow.plan.customerName} · القسط ${num(postponePart.seq)} · الميعاد الحالي ${dayLabel(postponePart.dueOn)}`, { name: postponeRow.plan.customerName, seq: num(postponePart.seq), day: dayLabel(postponePart.dueOn) })}
                >
                    <Field
                        label={sw('inst.postpone.day', 'الميعاد الجديد')}
                        value={newDay}
                        onChange={setNewDay}
                        placeholder="2026-12-28"
                        error={newDay.trim() && !parseDayInput(newDay) ? sw('inst.new.err_day_field', `التاريخ مش مفهوم، اكتبه زي ${dayShape()}.`) : null}
                        hint={sw('inst.postpone.hint', `بالشكل ${dayShape()}. التأجيل بيتكتب على القسط، ومش بيرجّع اللي فات.`)}
                    />
                    <div className="nq-row">
                        <Btn onClick={() => { void submitPostpone(); }}>{sw('inst.postpone.save', 'أجّل القسط')}</Btn>
                        <Btn kind="ghost" onClick={() => { setPostponing(null); setResult(null); }}>{sw('inst.cancel', 'إلغاء')}</Btn>
                    </div>
                    <Note result={result} />
                </Panel>
            ) : null}

            {receiptRow ? (
                <Panel title={sw('inst.receipt.title', 'إيصال التحصيل')} sub={sw('inst.receipt.sub', 'ورقة للعميل: اللي دفعه النهاردة والباقي عليه.')}>
                    <Sheet
                        title={sw('inst.receipt.sheet_title', 'إيصال قسط')}
                        meta={`${receiptRow.plan.customerName} · ${dayLabel(today)}`}
                        foot={sw('inst.receipt.foot', 'الإيصال بيطلع من الجهاز اللي سجّل التحصيل، ونفس الحركة موجودة في الخزينة.')}
                    >
                        <Table
                            head={[sw('inst.receipt.head_part', 'القسط'), sw('inst.receipt.head_due', 'الميعاد'), sw('inst.receipt.head_amount', 'المطلوب'), sw('inst.receipt.head_paid', 'المدفوع')]}
                            rows={receiptRow.parts.map((part) => [num(part.seq), dayLabel(part.dueOn), egp(part.amount), egp(paidOn(part.id))])}
                        />
                        <p className="nq-sheet-foot">
                            {sw('inst.receipt.left', `الباقي على العميل: ${egp(receiptRow.standing.remaining)}`, { amount: egp(receiptRow.standing.remaining) })}
                        </p>
                    </Sheet>
                    <Btn kind="ghost" onClick={() => setReceiptId(null)}>{sw('inst.receipt.close', 'اقفل الإيصال')}</Btn>
                </Panel>
            ) : null}

            <Panel title={sw('inst.soon.title', 'تذكير واتساب')} sub={sw('inst.soon.sub', 'تذكير تلقائي قبل الميعاد بيوم، وبعد فواته بيوم.')}>
                <p className="nq-sub">{sw('inst.soon.missing', 'ناقص: واتساب API مربوط بالمحل. أول ما يتوصل، التذكير بيتبعت من هنا بنفس الجدول اللي فوق.')}</p>
                <Btn kind="ghost" disabled>
                    {tr('common.soon', 'قريبًا')}
                </Btn>
            </Panel>
        </>
    );
}

function ContractCard({
    row,
    today,
    payments,
    store,
    onClose,
    onCollect,
    onPostpone,
    onReceipt,
    cardNote,
    onNote,
    onCancelPlan,
}: {
    row: Row;
    cardNote: string | null;
    onNote: (text: string) => void;
    today: string;
    payments: InstallmentPayment[];
    store: Store;
    onClose: () => void;
    onCollect: (planId: string, partId: string, left: number) => void;
    onPostpone: (part: InstallmentPart) => void;
    onReceipt: () => void;
    onCancelPlan?: (plan: InstallmentPlan) => Promise<Result> | Result;
}) {
    const { plan, standing } = row;
    const [confirmCancel, setConfirmCancel] = useState(0);
    const [cancelNote, setCancelNote] = useState<Result | null>(null);
    const paidAlready = standing.paid > plan.downPayment + 0.005;
    const customer = store.data.customers.find((item) => item.id === plan.customerId);
    const code = customer?.code || '';
    const nextPart = row.parts.find((part) => partStatus(part, payments, today) !== 'paid') || null;
    const link = code && nextPart ? installmentLink(window.location.origin, plan.shopId, code, nextPart.id) : '';

    return (
        <Panel title={sw('inst.card.title', 'كارت العقد')} sub={sw('inst.card.sub', `${plan.customerName} · ${num(plan.parts)} قسط · بدأ ${dayLabel(plan.startsOn)}`, { name: plan.customerName, parts: num(plan.parts), day: dayLabel(plan.startsOn) })}>
            <div className="nq-kpis">
                <Kpi value={egp(plan.total)} label={sw('inst.card.total', 'إجمالي العقد')} />
                <Kpi value={egp(standing.paid)} label={sw('inst.card.paid', 'اتدفع')} />
                <Kpi value={egp(standing.remaining)} label={sw('inst.card.left', 'الباقي')} />
                <Kpi value={standing.lateParts} label={sw('inst.card.late_parts', 'أقساط متأخرة')} />
            </div>
            <Table
                head={[
                    sw('inst.card.head_seq', 'القسط'),
                    sw('inst.card.head_due', 'الميعاد'),
                    sw('inst.card.head_amount', 'المطلوب'),
                    sw('inst.card.head_paid', 'المدفوع'),
                ]}
                rows={row.parts.map((part) => {
                    const paid = Math.round(payments.filter((payment) => payment.partId === part.id).reduce((total, payment) => total + payment.amount, 0) * 100) / 100;
                    return [
                        num(part.seq),
                        dayLabel(part.dueOn),
                        egp(part.amount),
                        egp(paid),
                    ];
                })}
            />
            <ul className="nq-pick">
                {row.parts.filter((part) => partStatus(part, payments, today) !== 'paid').map((part) => (
                    <li key={part.id}>
                        <div className="nq-pick-row">
                            <span>
                                <b>{sw('inst.card.part_n', `القسط ${num(part.seq)}`, { seq: num(part.seq) })}</b>
                                <i>
                                    {dayLabel(part.dueOn)} · {whenText(part.dueOn, today)} · {statusWord(partStatus(part, payments, today))}
                                </i>
                            </span>
                            <span className="nq-row">
                                <Btn small onClick={() => onCollect(plan.id, part.id, Math.round((part.amount - payments.filter((payment) => payment.partId === part.id).reduce((total, payment) => total + payment.amount, 0)) * 100) / 100)}>
                                    {sw('inst.card.collect', 'تحصيل')}
                                </Btn>
                                <Btn small kind="ghost" onClick={() => onPostpone(part)}>
                                    {sw('inst.card.postpone', 'تأجيل')}
                                </Btn>
                            </span>
                        </div>
                    </li>
                ))}
            </ul>
            <div className="nq-row">
                <Btn kind="ghost" onClick={onReceipt}>{sw('inst.card.receipt', 'إيصال')}</Btn>
                <Btn
                    kind="ghost"
                    onClick={() => {
                        // Everything on the picture is read at this moment: the shop's name, the
                        // customer's name from their own row (not the name the plan was
                        // opened with), and the code as it stands now.
                        const live = store.data.customers.find((item) => item.id === plan.customerId);
                        void downloadCardPicture({
                            shopName: store.data.shop.name,
                            customerName: live ? live.name : plan.customerName,
                            code: live ? live.code : code,
                            link: cardLink(live ? live.code : code),
                        }).then((ok) => onNote(ok ? sw('card.send.downloaded', 'الصورة نزلت على الجهاز.') : sw('card.send.failed', 'الصورة مطلعتش. جرّب تاني.')));
                    }}
                    disabled={!code}
                >
                    {sw('card.send.download', 'نزّل الكارت')}
                </Btn>
                <Btn
                    kind="ghost"
                    disabled={!code}
                    onClick={() => {
                        const phone = store.data.customers.find((item) => item.id === plan.customerId)?.phone || '';
                        const link = whatsappShareLink(phone);
                        if (!link) {
                            onNote(sw('card.send.bad_phone', 'رقم العميل مش مظبوط، فمش هينفع أفتح محادثة. صحّح الرقم من ملفه الأول.'));
                            return;
                        }
                        window.open(link, '_blank', 'noopener');
                    }}
                >
                    {sw('card.send.whatsapp', 'افتح واتساب العميل')}
                </Btn>
                {code ? <CopyButton text={code} label={sw('inst.card.code', `كود العميل: ${code}`, { code })} /> : null}
                {link ? <CopyButton text={link} label={sw('inst.card.link', 'لينك القسط')} /> : null}
                <Btn kind="ghost" onClick={onClose}>{sw('inst.card.close', 'اقفل الكارت')}</Btn>
                {plan.status === 'cancelled' ? null : (
                    <Btn
                        kind="ghost"
                        onClick={() => {
                            if (confirmCancel === 0) {
                                setConfirmCancel(1);
                                setCancelNote({ ok: false, text: sw('inst.cancel.first', 'الإلغاء بيوقف العقد: أقساطه الباقية مش هتتحصل، ومش هيبان في المجاميع. دوس تاني لو متأكد.') });
                                return;
                            }
                            if (!onCancelPlan) {
                                setCancelNote({ ok: false, text: sw('inst.cancel.not_wired', 'إلغاء العقد محتاج جلسة سيرفر.') });
                                return;
                            }
                            void Promise.resolve(onCancelPlan(plan)).then((out) => {
                                setCancelNote(out);
                                setConfirmCancel(0);
                            });
                        }}
                    >
                        {confirmCancel === 0 ? sw('inst.cancel.button', 'إلغاء العقد') : sw('inst.cancel.confirm', 'متأكد؟ دوس تاني')}
                    </Btn>
                )}
            </div>
            {plan.status === 'cancelled' ? <p className="nq-note is-err">{sw('inst.cancel.done', 'العقد ده ملغي: مابيتحصلش ومابيدخلش في المجاميع.')}</p> : null}
            {paidAlready ? <p className="nq-fine">{sw('inst.cancel.paid_note', 'العقد عليه دفعات مدفوعة. الإلغاء بيسيبها في الخزينة زي ما هي، وبيوقف باقي الأقساط بس.')}</p> : null}
            <Note result={cancelNote} />
            {cardNote ? <p className="nq-fine">{cardNote}</p> : null}
            <p className="nq-fine">{sw('card.send.soon', 'الإرسال التلقائي على واتساب محتاج واتساب API مربوط بالمحل — قريبًا. دلوقتي الصورة بتنزل على جهازك، وإنت بترفقها في المحادثة.')}</p>
            {plan.note ? <p className="nq-fine">{plan.note}</p> : null}
            {schedulePreview(plan)}
        </Panel>
    );
}

// الجدول بيتحسب مرة واحدة وقت فتح العقد، والسطور دي بتوريك إن المجموع مضبوط
// بالظبط (آخر قسط بيشيل فرق التقريب).
function schedulePreview(plan: InstallmentPlan) {
    const schedule = scheduleOf(plan);
    const sum = schedule.reduce((total, part) => total + part.amount, 0);
    return (
        <p className="nq-fine">
            {sw('inst.card.schedule_note', `${num(schedule.length)} قسط، مجموعهم ${egp(sum)}، والفرق كله في آخر قسط عشان المجموع ما يقلّش مليم.`, { count: num(schedule.length), total: egp(sum) })}
        </p>
    );
}

// قسم الأقساط في ملف العميل: عقوده وباقيه وأقرب ميعاد، بنفس دوال العقد.
export function InstallmentsSection({ plans: plansProp, parts: partsProp, payments: paymentsProp, customerId, today = todayKey() }: { plans?: InstallmentPlan[]; parts?: InstallmentPart[]; payments?: InstallmentPayment[]; customerId: string; today?: string }) {
    const source = useInstallmentsLive();
    const plans = plansProp ?? source.read?.plans ?? [];
    const parts = partsProp ?? source.read?.parts ?? [];
    const payments = paymentsProp ?? source.read?.payments ?? [];
    // A plan read back from the server carries the server's customer uuid, while
    // this file is opened with the device's id. Both point at the same person,
    // and the map between them is the one the sales already use.
    const serverId = customerMap()[customerId] || '';
    const mine = plans.filter((plan) => plan.customerId === customerId || (serverId && plan.customerId === serverId));
    if (mine.length === 0) {
        return (
            <Panel title={sw('inst.file.title', 'الأقساط')} sub={sw('inst.file.sub', 'عقود التقسيط اللي على العميل ده.')}>
                {source.problem ? <p className="nq-note is-err" role="status">{source.problem}</p> : null}
                <p className="nq-sub">{sw('inst.file.empty', 'مفيش عقود تقسيط على العميل ده.')}</p>
            </Panel>
        );
    }
    const rows = mine.map((plan) => ({
        plan,
        standing: standingOf(plan, parts.filter((part) => part.planId === plan.id), payments, today),
    }));
    const left = rows.reduce((total, row) => total + row.standing.remaining, 0);
    const next = rows.filter((row) => row.standing.nextDueOn).sort((a, b) => (a.standing.nextDueOn || '').localeCompare(b.standing.nextDueOn || ''))[0] || null;
    return (
        <Panel title={sw('inst.file.title', 'الأقساط')} sub={sw('inst.file.sub', 'عقود التقسيط اللي على العميل ده.')}>
            <div className="nq-kpis">
                <Kpi value={rows.length} label={sw('inst.file.count', 'عقد')} />
                <Kpi value={egp(left)} label={sw('inst.file.left', 'الباقي (ج.م)')} />
                <Kpi value={next && next.standing.nextDueOn ? dayLabel(next.standing.nextDueOn) : sw('inst.file.no_next', 'مفيش')} label={sw('inst.file.next', 'أقرب ميعاد')} />
            </div>
            <Table
                head={[sw('inst.file.head_plan', 'العقد'), sw('inst.file.head_left', 'الباقي'), sw('inst.file.head_next', 'أقرب ميعاد'), sw('inst.file.head_state', 'الحالة')]}
                rows={rows.map((row) => [
                    sw('inst.file.plan_n', `${num(row.plan.parts)} قسط من ${egp(row.plan.total)}`, { parts: num(row.plan.parts), total: egp(row.plan.total) }),
                    egp(row.standing.remaining),
                    row.standing.nextDueOn ? `${dayLabel(row.standing.nextDueOn)} · ${egp(row.standing.nextDueAmount)}` : sw('inst.list.settled', 'خلص'),
                    row.standing.late > 0 ? sw('inst.state.late', 'متأخر') : row.standing.remaining <= 0.005 ? sw('inst.state.done', 'مقفول') : sw('inst.state.open', 'ماشي'),
                ])}
            />
        </Panel>
    );
}

// قسم «تقسيطي» في صفحة العميل اللي بتتفتح بالكود.
//
// الصفحة دي للعميل، فكل كلامها عربي زي باقي الكارت، وأرقامها عربي-هندي في أي
// لغة اختارها المحل على شاشاته. الأرقام من نفس دوال العقد، والخطط بتوصل من
// اللي بيقرا السيرفر — الشاشة مابتعملش حساب لوحدها.
const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
const arMoney = (value: number) => new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100);

export function CustomerInstalments({
    plans = [],
    parts = [],
    payments = [],
    today = todayKey(),
}: {
    // The plans that belong to the customer whose card this is.
    plans?: InstallmentPlan[];
    parts?: InstallmentPart[];
    payments?: InstallmentPayment[];
    today?: string;
}) {
    const [focus] = useState(() => {
        try {
            return new URLSearchParams(window.location.search).get('p') || '';
        } catch {
            return '';
        }
    });
    const rows = plans.map((plan) => ({
        plan,
        parts: parts.filter((part) => part.planId === plan.id).sort((a, b) => a.seq - b.seq),
        standing: standingOf(plan, parts.filter((part) => part.planId === plan.id), payments, today),
    }));
    const left = rows.reduce((total, row) => total + row.standing.remaining, 0);
    const late = rows.reduce((total, row) => total + row.standing.late, 0);

    return (
        <Panel title="تقسيطي" sub="الأقساط اللي عليك في المحل ده، والباقي وأقرب ميعاد.">
            {rows.length === 0 ? (
                <p className="nq-sub">{focus ? 'اللينك ده بيخص قسط معيّن، ولسه مفيش أقساط متسجلة على الكارت ده.' : 'مفيش أقساط عليك دلوقتي.'}</p>
            ) : (
                <>
                    <ul className="nq-list">
                        <li>
                            <span>الباقي عليك</span>
                            <b>{arMoney(left)} ج.م</b>
                        </li>
                        {late > 0 ? (
                            <li>
                                <span>منه متأخر</span>
                                <b>{arMoney(late)} ج.م</b>
                            </li>
                        ) : null}
                        {rows
                            .filter((row) => row.standing.nextDueOn)
                            .map((row) => (
                                <li key={row.plan.id}>
                                    <span>أقرب ميعاد</span>
                                    <b>
                                        {dayLabel(row.standing.nextDueOn as string)} · {arMoney(row.standing.nextDueAmount)} ج.م
                                    </b>
                                </li>
                            ))}
                    </ul>
                    {rows.map((row) => (
                        <div key={row.plan.id}>
                            <p className="nq-fine">{`${arNum(row.plan.parts)} قسط من ${arMoney(row.plan.total)} ج.م`}</p>
                            <ul className="nq-pick">
                                {row.parts.map((part) => {
                                    const paid = payments.filter((payment) => payment.partId === part.id).reduce((total, payment) => total + payment.amount, 0);
                                    const status = partStatus(part, payments, today);
                                    const isFocus = part.id === focus;
                                    return (
                                        <li key={part.id}>
                                            <div className={isFocus ? 'nq-pick-row is-on' : 'nq-pick-row'}>
                                                <span>
                                                    <b>{`القسط ${arNum(part.seq)}`}</b>
                                                    <i>
                                                        {dayLabel(part.dueOn)} ·{' '}
                                                        {status === 'paid' ? 'مدفوع' : status === 'late' ? 'متأخر' : status === 'due' ? 'مستحق النهاردة' : 'لسه'}
                                                    </i>
                                                </span>
                                                <span className={status === 'paid' ? 'nq-pick-bal is-clear' : 'nq-pick-bal'}>
                                                    {status === 'paid' ? `${arMoney(part.amount)} ج.م` : `فاضل ${arMoney(Math.max(0, part.amount - paid))} ج.م`}
                                                </span>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </>
            )}
            <p className="nq-fine">الأرقام دي من دفتر المحل، ولو حصل اختلاف اسأل المحل بكود الكارت.</p>
        </Panel>
    );
}

// فورم عقد جديد: نفس الفورم في التاب وفي ملف العميل، والفرق بس إن العميل بيتحدد
// جاهز في ملف العميل.
//
// المعاينة بتتحسب بنفس دوال العقد (partAmounts / scheduleOf)، فالسطور اللي
// بتشوفها قبل الحفظ هي بالظبط اللي هتتكتب: نفس يوم الشهر في كل قسط، وال٣١ في
// شهر قصير بيرجع آخر يوم فيه.
export function PlanForm({
    store,
    customer,
    onCreate,
    onCancel,
}: {
    store: Store;
    customer?: { id: string; name: string } | null;
    onCreate?: (plan: InstallmentPlan) => Promise<Result> | Result;
    onCancel?: () => void;
}) {
    const [picked, setPicked] = useState<string>(customer ? customer.id : '');
    const [query, setQuery] = useState('');
    const [total, setTotal] = useState('');
    const [down, setDown] = useState('0');
    const [parts, setParts] = useState('3');
    const [startsOn, setStartsOn] = useState(() => todayKey());
    const [everyMonths, setEveryMonths] = useState(1);
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const own = useInstallmentsLive();
    const write: InstallmentsProps['onCreate'] = onCreate || (own.session && own.shopId ? (plan) => createPlanOnServer(own.session as NonNullable<typeof own.session>, own.shopId as string, store, plan) : undefined);

    // Who this plan is for, in one place. When the form was opened from a
    // customer's file, that customer wins and the picker is not consulted at
    // all — a form left mounted while another file opens must never carry the
    // previous customer's id into a new plan.
    const pickedId = customer ? customer.id : picked;
    const customerRow = pickedId ? store.data.customers.find((row) => row.id === pickedId) || null : null;
    const matches = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const list = store.data.customers.filter((row) => (needle ? `${row.name} ${row.phone} ${row.code}`.toLowerCase().includes(needle) : true));
        return list.slice(0, 6);
    }, [store.data.customers, query]);

    const totalValue = Number(total.replace(/,/g, '')) || 0;
    const downValue = Number(down.replace(/,/g, '')) || 0;
    const partsValue = Math.max(1, Math.floor(Number(parts.replace(/,/g, '')) || 1));

    const draft: InstallmentPlan = {
        id: 'draft',
        shopId: store.data.shop.id,
        customerId: pickedId,
        customerName: customerRow ? customerRow.name : '',
        total: totalValue,
        downPayment: downValue,
        parts: partsValue,
        startsOn,
        everyMonths: Math.max(1, everyMonths),
        status: 'open',
        createdAt: Date.now(),
        createdBy: '',
    };
    const startsParsed = parseDayInput(startsOn);
    const preview = totalValue > 0 && startsParsed ? scheduleOf({ ...draft, startsOn: startsParsed }) : [];
    const financed = totalValue > 0 ? Math.round((totalValue - downValue) * 100) / 100 : 0;

    async function save() {
        if (busy) return;
        if (!customerRow) {
            setResult({ ok: false, text: sw('inst.new.err_customer', 'اختار العميل الأول.') });
            return;
        }
        if (!(totalValue > 0)) {
            setResult({ ok: false, text: sw('inst.new.err_total', 'اكتب إجمالي أكبر من صفر.') });
            return;
        }
        if (downValue < 0 || downValue >= totalValue) {
            setResult({ ok: false, text: sw('inst.new.err_down', 'المقدم لازم يكون أقل من الإجمالي (ومش بالسالب).') });
            return;
        }
        const first = parseDayInput(startsOn);
        if (!first) {
            setResult({ ok: false, text: sw('inst.new.err_day', `التاريخ مش مفهوم، اكتبه زي ${dayShape()}.`) });
            return;
        }
        if (!write) {
            setResult({ ok: false, text: sw('inst.new.not_wired', 'الحفظ على السيرفر لسه مش موصول من الشاشة دي، فالعقد مش هيتكتب.') });
            return;
        }
        setBusy(true);
        const out = await write({ ...draft, startsOn: first, id: '', createdAt: Date.now() });
        setBusy(false);
        setResult(out);
        if (out.ok) {
            setTotal('');
            setDown('0');
            setParts('3');
            if (!customer) setPicked('');
        }
    }

    return (
        <Panel title={sw('inst.new.title', 'عقد جديد')} sub={sw('inst.new.sub', 'الإجمالي والمقدم وعدد الأقساط وأول ميعاد. المعاينة تحت هي نفس السطور اللي هتتكتب.')}>
            {customer ? (
                <p className="nq-fine">{sw('inst.new.for_customer', `العقد للعميل: ${customer.name}`, { name: customer.name })}</p>
            ) : (
                <>
                    <Field label={sw('inst.new.customer', 'العميل')} value={query} onChange={setQuery} placeholder={sw('inst.new.customer_placeholder', 'اسم العميل أو رقم الموبايل')} />
                    <ul className="nq-pick">
                        {matches.map((row) => (
                            <li key={row.id}>
                                <button type="button" className={row.id === picked ? 'nq-pick-row is-on' : 'nq-pick-row'} onClick={() => setPicked(row.id)}>
                                    <span>
                                        <b>{row.name}</b>
                                        <i>{row.phone}</i>
                                    </span>
                                    <span className="nq-pick-bal is-clear">{row.code}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            <Field label={sw('inst.new.total', 'إجمالي العقد (ج.م)')} value={total} onChange={setTotal} inputMode="decimal" />
            <Field label={sw('inst.new.down', 'المقدم (ج.م)')} value={down} onChange={setDown} inputMode="decimal" hint={sw('inst.new.down_hint', 'اللي اتدفع يوم العقد. افتراضي ٠.')} />
            <Field label={sw('inst.new.parts', 'عدد الأقساط')} value={parts} onChange={setParts} inputMode="numeric" />
            <Field
                label={sw('inst.new.starts', 'تاريخ أول قسط')}
                value={startsOn}
                onChange={setStartsOn}
                placeholder="2026-12-28"
                error={startsOn.trim() && !startsParsed ? sw('inst.new.err_day_field', `التاريخ مش مفهوم، اكتبه زي ${dayShape()}.`) : null}
                hint={sw('inst.new.starts_hint', `بالشكل ${dayShape()} أو ${digits(31)}/${digits(1)}/${digits(2027)}. باقي الأقساط بتاخد نفس يوم الشهر.`)}
            />
            <div className="nq-switch" role="tablist" aria-label={sw('inst.new.every', 'كل كام شهر')}>
                {[1, 2, 3].map((months) => (
                    <button key={months} type="button" role="tab" aria-selected={everyMonths === months} className={everyMonths === months ? 'is-on' : ''} onClick={() => setEveryMonths(months)}>
                        {everyWord(months)}
                    </button>
                ))}
            </div>
            {preview.length > 0 ? (
                <>
                    <p className="nq-fine">{sw('inst.new.preview_note', `${partsWord(preview.length)} على ${egp(financed)} ج.م (بعد المقدم). دي نفس السطور اللي هتتكتب في العقد:`, { parts: partsWord(preview.length), amount: egp(financed) })}</p>
                    <Table
                        head={[sw('inst.new.head_seq', 'القسط'), sw('inst.new.head_due', 'الميعاد'), sw('inst.new.head_amount', 'المطلوب')]}
                        rows={preview.map((part) => [num(part.seq), dayYearLabel(part.dueOn), egp(part.amount)])}
                    />
                </>
            ) : null}
            <div className="nq-row">
                <Btn onClick={() => { void save(); }} disabled={busy}>{busy ? sw('inst.new.saving', 'بيحفظ…') : sw('inst.new.save', 'افتح العقد')}</Btn>
                {onCancel ? <Btn kind="ghost" onClick={onCancel}>{sw('inst.cancel', 'إلغاء')}</Btn> : null}
            </div>
            <Note result={result} />
        </Panel>
    );
}
