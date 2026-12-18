import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkChanges, WorkQueueNotice } from './WorkQueueNotice';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { Callout, CopyButton } from './kit';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { dayKey, formatDay } from './lib/model';
import { INVOICE_CAP, PAY_LABEL, dayLabel, invoiceLabel, invoiceText, openShift } from './lib/ops';
import { useServerShift } from './serverShift';
import { shopMonthReport, shopToday } from './lib/deliveryApi';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { NoteLines } from './Notes';
import { invoiceDoc, invoicesDoc } from './lib/docs';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { reverseInvoice } from './lib/deliveryApi';
import { cleanReason, markReversed, reversedAt, serverInvoiceId } from './serverInvoices';
import { listCustomers, reissueCode, reviveCard } from './lib/customersApi';
import {customerMap, ensureLinkedShop, flushQueue, linkedShop, pendingSales, saleUploadProblem} from './lib/sync';
import { resolveShopId } from './serverShop';
import { countInvoices, listInvoices } from './lib/invoicesApi';
import type { InvoiceRow } from './lib/invoicesApi';

type Scope = 'today' | 'week' | 'all';

const SCOPES: { id: Scope; arabic: string }[] = [
    { id: 'today', arabic: 'النهاردة' },
    { id: 'week', arabic: 'آخر {days} أيام' },
    { id: 'all', arabic: 'آخر ٣٠ يوم' },
];

export function Invoices({ store }: { store: Store }) {
    const { t, lang, num, money, day, time } = useLang();
    // The few words this screen needed that the app's dictionary does not carry
    // yet live in the shop's own file, so they are read through storeWord.
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);
    const { shop } = store.data;
    // حالة الوردية من السيرفر زي شاشة الورديات، مش من دفتر الجهاز.
    const shiftState = useServerShift();
    const [scope, setScope] = useState<Scope>('today');
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const [showSheet, setShowSheet] = useState(false);
    const [voidReason, setVoidReason] = useState('');
    const [showVoid, setShowVoid] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [showReverse, setShowReverse] = useState(false);
    const [reverseReason, setReverseReason] = useState('');
    const [reverseBusy, setReverseBusy] = useState(false);
    // دبّوس نداء واحد للإرجاع (شوف reverseNow).
    const reverseLock = useRef(false);
    const [reversed, setReversed] = useState<Record<string, number>>(() => reversedAt());
    // الفواتير اللي لسه في طابور الرفع: بتظهر في الدفتر المحلي بس لحد ما توصل
    // السيرفر، فبتتعلّم عشان صاحب المحل يعرف إنها مش محسوبة هناك.
    // الطابور بيتقرا في كل رسمة (مش memo): بعد أي رفع — تلقائي أو بزرار —
    // الفاتورة لازم تخرج من «لسه مارفعتش» فورًا. والتكة دي بتعيد الرسمة كل ١٠
    // ثواني عشان الفلوش التلقائي في الشل يبان من غير ما حد يعمل حاجة.
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const timer = window.setInterval(() => setTick((value) => value + 1), 10000);
        return () => window.clearInterval(timer);
    }, []);
    void tick;
    const workRound = useWorkChanges();
    // الفواتير من السيرفر هي الأساس لما المحل مربوط بحساب. دفتر الجهاز بيفضل
    // بيوري اللي لسه مارفعش بس، وعليه علامة، عشان ما يبقاش في رقمين لدفترين.
    const [serverRows, setServerRows] = useState<InvoiceRow[] | null>(null);
    const [serverCounts, setServerCounts] = useState<{ total: number; reversed: number } | null>(null);
    const [serverRangeTotal, setServerRangeTotal] = useState<number | null>(null);
    const waitingForServer = pendingSales().filter((sale) => !serverRows?.some((row) => row.id === sale.id));
    const queued = new Set(waitingForServer.map((sale) => sale.localInvoiceId));
    // اللي لسه في طابور الرفع: بيتكتب في الورقة مع فواتير السيرفر وعليه مصدره،
    // وأرقامه من الفاتورة المحلية نفسها مش محسوبة هنا.
    const pendingDocs = useMemo(
        () =>
            waitingForServer.map((sale) => {
                const local = store.ops.front.invoices.find((invoice) => invoice.id === sale.localInvoiceId);
                return {
                    id: sale.localInvoiceId,
                    at: sale.queuedAt,
                    customerName: local ? local.customerName : undefined,
                    total: Number(sale.paid) || 0,
                    method: sale.paymentMethod,
                    lines: sale.lines.map((line) => ({ description: line.description, qty: line.qty })),
                };
            }),
        [store.ops.front.invoices, serverRows, workRound],
    );
    const [serverProblem, setServerProblem] = useState('');
    // نفس نمط `dayState` بتاع اللوحة: «بيتجاب» و«فشل» و«فشل ليه» حالات مختلفة.
    // محل مربوط + فشل قراءة ≠ محل على الجهاز، والكروت مايصحّش ترجع للدفتر في الحالة دي.
    const [billsState, setBillsState] = useState<{ kind: 'loading' } | { kind: 'ok' } | { kind: 'failed'; reason: 'session' | 'day' | 'bills' }>({ kind: 'loading' });
    // المحل مربوط ولا لأ: هو اللي بيقول إذا كان دفتر الجهاز هو المصدر أو مفيش مصدر.
    const [shopLinked, setShopLinked] = useState(false);
    const [round, setRound] = useState(0);
    // فاتورة السيرفر اللي مفتوحة دلوقتي، وحالتها بعد الإرجاع.
    const [openServer, setOpenServer] = useState<InvoiceRow | null>(null);
    const [serverReverse, setServerReverse] = useState('');
    const [serverNote, setServerNote] = useState<Result | null>(null);
    const [serverBusy, setServerBusy] = useState(false);
    const serverReverseLock = useRef(false);
    const [uploading, setUploading] = useState(false);
    // كود جديد لعميل صادم كود عميل تاني: صاحب المحل بيكتبه بنفسه.
    const [newCodeFor, setNewCodeFor] = useState('');
    const [newCode, setNewCode] = useState('');
    useEffect(() => {
        let alive = true;
        void (async () => {
            if (alive) setBillsState({ kind: 'loading' });
            const session: ServerSession | null = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (alive) setShopLinked(Boolean(shopId));
            if (!session || !shopId) {
                if (alive) {
                    setServerRows([]);
                    setServerCounts(null);
                    setBillsState({ kind: 'failed', reason: 'session' });
                }
                return;
            }
            // الفترة المختارة هي اللي بتتقرا من السيرفر. قبل كده كان بيقرا آخر ٥٠٠
            // فاتورة من غير تاريخ، فالكروت كانت إجمالي كل الفترات تحت أي عنوان.
            const today = await shopToday(session, shopId);
            if (!alive) return;
            const shopDay = !('error' in today) && today.day ? today.day : '';
            if (!shopDay) {
                setServerProblem(w('invoices.server.no_day', 'مش قادر أجيب يوم المحل من السيرفر، فمش هحسب فترة على تاريخ الجهاز.'));
                setServerRows([]);
                setServerCounts(null);
                setBillsState({ kind: 'failed', reason: 'day' });
                return;
            }
            const shiftDay = (day: string, by: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + by * 86400000).toISOString().slice(0, 10);
            const from = scope === 'today' ? shopDay : scope === 'week' ? shiftDay(shopDay, -6) : shiftDay(shopDay, -29);
            const [answer, exactTotal, exactReversed, monthReports] = await Promise.all([
                listInvoices(session, shopId, { from, to: shopDay, limit: 500 }),
                countInvoices(session, shopId, { from, to: shopDay }),
                countInvoices(session, shopId, { from, to: shopDay, statuses: ['void'] }),
                scope === 'all'
                    ? Promise.all(Array.from(new Set([from.slice(0, 7), shopDay.slice(0, 7)])).map((month) => shopMonthReport(session, shopId, month)))
                    : Promise.resolve(null),
            ]);
            if (!alive) return;
            if ('error' in answer) {
                // جملة السيرفر العربي بتتعرض زي ما هي. والدفتر المحلي **مش** بديل هنا:
                // محل مربوط فشلت قراءته مش محل على الجهاز.
                setServerProblem(answer.error);
                setServerRows([]);
                setServerCounts(null);
                setBillsState({ kind: 'failed', reason: 'bills' });
                return;
            }
            setServerProblem('');
            setServerRows(answer.invoices);
            setServerCounts(exactTotal.ok && exactReversed.ok ? { total: exactTotal.count, reversed: exactReversed.count } : null);
            if (scope === 'all' && monthReports) {
                const reports = monthReports.filter((result): result is Extract<typeof result, { ok: true }> => 'ok' in result && result.ok);
                const expectedReports = Array.from(new Set([from.slice(0, 7), shopDay.slice(0, 7)])).length;
                const days = reports.flatMap((result) => result.report.days).filter((row) => row.day >= from && row.day <= shopDay);
                setServerRangeTotal(reports.length === expectedReports ? Math.round(days.reduce((sum, row) => sum + row.sales_net, 0) * 100) / 100 : null);
            } else setServerRangeTotal(null);
            setBillsState({ kind: 'ok' });
        })();
        return () => {
            alive = false;
        };
    }, [round, scope]);

    const all = store.ops.front.invoices;
    // المحل مش مربوط = دفتر الجهاز هو المصدر الوحيد، وده مش «فشل».
    const deviceMode = !shopLinked;
    // مربوط وفيه حاجة مش تمام: تحميل، أو فشل بسببه. الكروت «—» والتصدير مقفول.
    const billsGap = shopLinked && billsState.kind !== 'ok';
    // فواتير السيرفر هي المصدر لما القراءة نجحت — حتى لو الفترة مفيهاش ولا فاتورة
    // (صفر حقيقي، مش رجوع للدفتر).
    const onServer = shopLinked && billsState.kind === 'ok' && serverRows !== null;
    // في وضع الجهاز: كل فواتير الدفتر. في وضع السيرفر أو الفشل: اللي لسه مارفعش بس.
    const localList = deviceMode ? all : all.filter((invoice) => queued.has(invoice.id));
    void queued;
    const list = useMemo(() => {
        const now = Date.now();
        const q = query.trim();
        return localList
            .filter((invoice) => {
                if (scope === 'today') return formatDay(invoice.at) === formatDay(now);
                if (scope === 'week') return now - invoice.at < 7 * 86400000;
                return true;
            })
            .filter((invoice) => {
                if (!q) return true;
                const upper = q.toUpperCase();
                return invoiceLabel(invoice).includes(upper) || (invoice.customerName || '').includes(q) || (invoice.note || '').includes(q);
            })
            .sort((a, b) => b.at - a.at);
    }, [localList, scope, query]);

    const isReversedStatus = (status: string) => ['void'].includes(String(status || '').toLowerCase());
    const serverTotal = serverRangeTotal ?? Math.round((serverRows || []).filter((row) => !isReversedStatus(row.status)).reduce((sum, row) => sum + (Number(row.total) || 0), 0) * 100) / 100;
    const live = list.filter((invoice) => !invoice.voidedAt && !reversed[invoice.id]);
    const total = Math.round(live.reduce((sum, invoice) => sum + invoice.total, 0) * 100) / 100;
    const average = live.length ? Math.round((total / live.length) * 100) / 100 : 0;
    const pieces = live.reduce((sum, invoice) => sum + invoice.lines.reduce((count, line) => count + line.qty, 0), 0);
    // الكروت فوق: نفس مصدر اللستة بالظبط.
    // سقف الجلب: لو الرد وصل الحد، اللي معانا عينة مش إجمالي الفترة.
    const serverCapped = serverRows !== null && (serverCounts ? serverCounts.total > serverRows.length : serverRows.length >= 500);
    const kpi = (() => {
        if (billsGap) return null;
        if (onServer) {
            const rows = (serverRows || []).filter((row) => !isReversedStatus(row.status));
            const sum = serverRangeTotal ?? Math.round(rows.reduce((acc, row) => acc + (Number(row.total) || 0), 0) * 100) / 100;
            const count = serverCounts ? Math.max(serverCounts.total - serverCounts.reversed, 0) : null;
            const pcs = rows.reduce((acc, row) => acc + row.lines.reduce((n, line) => n + (Number(line.qty) || 0), 0), 0);
            return count === null ? null : { count, total: sum, average: count ? Math.round((sum / count) * 100) / 100 : 0, pieces: pcs };
        }
        return deviceMode ? { count: live.length, total, average, pieces } : null;
    })();
    // المعلّق (لسه مارفعش) بيتعدّ لوحده، ومش بيتضاف على رقم السيرفر.
    const pendingRows = onServer ? localList : [];
    const pendingTotal = Math.round(pendingRows.filter((row) => !row.voidedAt).reduce((sum, row) => sum + row.total, 0) * 100) / 100;
    const scopeWord = scope === 'today' ? t('invoices.scope.today', 'النهاردة') : scope === 'week' ? t('invoices.scope.week', 'آخر ٧ أيام') : t('invoices.scope.all', 'آخر ٣٠ يوم');
    // سبب الفشل بيتقال بنفس جملة اللوحة: جلسة، ولا يوم محل، ولا قراءة الفواتير.
    const gapWord =
        billsState.kind === 'loading'
            ? w('invoices.gap.loading', 'الفواتير بتتجاب من السيرفر…')
            : billsState.kind === 'failed'
              ? billsState.reason === 'session'
                  ? w('invoices.gap.session', 'الأرقام مش متاحة دلوقتي — مفيش جلسة سيرفر على الجهاز ده، ومفيش أرقام بديلة من دفتر الجهاز.')
                  : billsState.reason === 'day'
                    ? w('invoices.gap.day', 'الأرقام مش متاحة دلوقتي — يوم المحل مش متاح من السيرفر، ومفيش أرقام بديلة من دفتر الجهاز.')
                    : w('invoices.gap.bills', 'الأرقام مش متاحة دلوقتي — قراءة فواتير السيرفر فشلت، ومفيش أرقام بديلة من دفتر الجهاز.')
              : '';
    // سبب قفل التصدير: نفس السبب، وبصيغة أقصر تناسب زر مقفول.
    const exportBlocked = !billsGap
        ? ''
        : billsState.kind === 'loading'
            ? w('invoices.block.loading', 'بيتجاب من السيرفر — استنى ثانية.')
            : billsState.kind === 'failed'
              ? billsState.reason === 'session'
                  ? w('invoices.block.session', 'التصدير مقفول: مفيش جلسة سيرفر على الجهاز ده.')
                  : billsState.reason === 'day'
                    ? w('invoices.block.day', 'التصدير مقفول: يوم المحل مش متاح من السيرفر.')
                    : w('invoices.block.bills', 'التصدير مقفول: قراءة فواتير السيرفر فشلت.')
              : '';

    // دور اللي رجّع: القيمة جاية من القاعدة (owner/cashier) وبتتترجم للغة
    // الشاشة. الاسم نفسه بيانات، بيفضل زي ما هو.
    const roleWord = (value: string): string => {
        const key = String(value || '').trim().toLowerCase();
        if (key === 'owner') return t('app.role.owner', 'صاحب المحل');
        if (key === 'developer') return t('app.role.developer', 'مبرمج المشروع');
        if (key === 'cashier') return t('app.role.cashier', 'كاشير');
        return '';
    };
    // وقت الإرجاع بلغة الشاشة: عربي زي باقي البرنامج، إنجليزي ٥:٠٥ م، إيطالي ٢٤
    // ساعة. التاريخ من غير الكلمات النسبية (مبارح/النهاردة) عشان مايتسرّبش عربي.
    const whenText = (ms: number): string => {
        if (lang === 'ar') return `${day(ms)} ${time(ms)}`;
        const date = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short' }).format(new Date(ms));
        const clock = lang === 'en' ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms)) : time(ms);
        return `${date} ${clock}`;
    };
    const invoice = all.find((row) => row.id === openId) || null;

    if (invoice) {
        const shift = store.ops.front.shifts.find((row) => row.id === invoice.shiftId) || null;
        const customer = invoice.customerId ? store.data.customers.find((row) => row.id === invoice.customerId) || null : null;
        const receipt = invoiceText(invoice, shop.name, shop.invoiceFooter || '', customer ? customer.code : undefined);
        const guest = t('cashier.who.guest', 'زائر من غير كارت');
        const method = t(`labels.pay.${invoice.method}`, PAY_LABEL[invoice.method]);
        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">
                            {invoiceLabel(invoice)} {invoice.voidedAt || reversed[invoice.id] ? w('invoices.reversed_tag', 'مرتجع') : queued.has(invoice.id) ? t('invoices.unsynced_tag', '· لسه مارفعتش للسيرفر') : ''}
                        </p>
                        <p className="nq-sub">
                            {day(invoice.at)} · {time(invoice.at)} · {invoice.customerName || guest}
                            {invoice.paid !== undefined && invoice.paid < invoice.total
                                ? ` · ${t('invoices.paid_part', 'مدفوع {paid} · آجل {due}', { paid: money(invoice.paid), due: money(Math.round((invoice.total - invoice.paid) * 100) / 100) })}`
                                : ''}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSheet(false); setShowVoid(false); setShowReverse(false); setReverseReason(''); setResult(null); }}>{t('invoices.back', 'رجوع للفواتير')}</Btn>
                </div>

                <NoteLines store={store} target="invoice" ref={invoice.id} name={invoiceLabel(invoice)} />

                <div className="nq-kpis">
                    <Kpi value={num(invoice.total)} label={t('invoices.kpi.total', 'الإجمالي (ج.م)')} />
                    <Kpi value={num(invoice.lines.reduce((count, line) => count + line.qty, 0))} label={t('invoices.kpi.pieces', 'قطعة')} />
                    <Kpi value={method} label={t('invoices.kpi.method', 'طريقة الدفع')} />
                    <Kpi value={invoice.by} label={t('invoices.kpi.cashier', 'الكاشير')} />
                </div>

                {invoice.voidedAt ? (
                    <Callout title={w('invoices.reversed_title', 'الفاتورة دي مرتجعة')} tone="warning">
                        {w('invoices.reversed_by', 'رجّعها {name} · {role} · {when} — {reason}', {
                            name: invoice.voidedBy || w('invoices.reversed_unknown', 'مش مسجّل'),
                            role: roleWord(invoice.voidedRole || '') || w('invoices.reversed_role_unknown', 'الدور مش مسجّل'),
                            when: whenText(invoice.voidedAt),
                            reason: invoice.voidReason || w('invoices.reversed_no_reason', 'من غير سبب مسجّل'),
                        })}
                    </Callout>
                ) : null}

                <Panel title={t('invoices.items.title', 'الأصناف')} sub={t('invoices.items.sub', 'الأسعار اللي اتباعت بيها فعلاً، مش أسعار النهاردة.')}>
                    <Table
                        head={[t('cashier.table.item', 'الصنف'), t('cashier.table.qty', 'الكمية'), t('cashier.table.price', 'السعر'), t('cashier.table.total', 'الإجمالي')]}
                        rows={invoice.lines.map((line) => [line.name, num(line.qty), money(line.price), money(line.qty * line.price)])}
                    />
                    <ul className="nq-list">
                        <li><span>{t('cashier.sum.subtotal', 'المجموع')}</span><b>{money(invoice.subtotal)}</b></li>
                        <li>
                            <span>{t('cashier.sum.discount', 'خصم')}</span>
                            <b>{invoice.discount > 0 ? `−${money(invoice.discount)}` : t('invoices.sum.none', 'مفيش')}</b>
                        </li>
                        <li><span>{t('cashier.sum.total', 'الإجمالي')}</span><b>{money(invoice.total)}</b></li>
                        <li><span>{t('invoices.kpi.method', 'طريقة الدفع')}</span><b>{method}</b></li>
                        <li><span>{t('invoices.sum.customer', 'العميل')}</span><b>{invoice.customerName || guest}</b></li>
                        <li>
                            <span>{t('invoices.sum.shift', 'الوردية')}</span>
                            <b>{shift ? `${time(shift.openedAt)} — ${shift.closedAt ? time(shift.closedAt) : t('invoices.sum.shift_open', 'مفتوحة')}` : t('invoices.sum.no_shift', 'من غير وردية')}</b>
                        </li>
                        {invoice.note ? <li><span>{t('invoices.sum.note', 'ملاحظة')}</span><b>{invoice.note}</b></li> : null}
                    </ul>
                    <ReportBar doc={invoiceDoc(store, invoice)} note={t('invoices.reportbar', 'الإيصال نفسه: ورقة تتطبع، أو ملف.')} />
                    <div className="nq-act nq-act-row">
                        <CopyButton text={receipt} label={t('cashier.receipt.copy', 'انسخ الإيصال')} />
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? t('invoices.close_sheet', 'اقفل الورقة') : t('invoices.show_sheet', 'اعرض الفاتورة للطبع')}</Btn>
                    </div>
                    {!invoice.voidedAt ? (
                        <>
                            <div className="nq-act nq-act-row">
                                <Btn kind="ghost" small onClick={() => setShowVoid(!showVoid)}>{showVoid ? t('cashier.void.close', 'اقفل الإلغاء') : t('cashier.void.open', 'إلغاء الفاتورة')}</Btn>
                            </div>
                            {showVoid ? (
                                <div className="nq-quick">
                                    <Field label={t('cashier.void.reason', 'سبب الإلغاء')} value={voidReason} onChange={setVoidReason} placeholder={t('cashier.void.reason_placeholder', 'العميل رجع البضاعة')} />
                                    <div className="nq-act">
                                        <Btn onClick={() => setResult(store.voidInvoice(invoice.id, voidReason))} disabled={!voidReason.trim()}>
                                            {t('cashier.void.confirm', 'أيوه، الغِ الفاتورة')}
                                        </Btn>
                                    </div>
                                    <p className="nq-fine">{t('invoices.void.note', 'الإلغاء بيتم في نفس اليوم، أو في أول ربع ساعة من الفاتورة. بعده محتاج صاحب المحل.')}</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                    {/* الإرجاع على السيرفر بس: فاتورة الجهاز اللي مارفعتش مالهاش صف
                        هناك، وإلغاؤها من الجهاز هو اللي فوق. */}
                    {!invoice.voidedAt && !reversed[invoice.id] && store.can('invoice.reverse') && Boolean(serverInvoiceId(invoice.id)) ? (
                        <>
                            <div className="nq-act nq-act-row">
                                <Btn kind="ghost" small onClick={() => setShowReverse(!showReverse)}>{showReverse ? w('invoices.reverse.close', 'اقفل الإرجاع') : w('invoices.reverse.open', 'رجّع الفاتورة')}</Btn>
                            </div>
                            {showReverse ? (
                                <div className="nq-quick">
                                    <Field label={w('invoices.reverse.reason', 'سبب الإرجاع')} value={reverseReason} onChange={setReverseReason} placeholder={w('invoices.reverse.reason_placeholder', 'العميل رجع البضاعة')} />
                                    <div className="nq-act">
                                        <Btn onClick={() => void reverseNow(invoice.id)} disabled={!reverseReason.trim() || reverseBusy || queued.has(invoice.id) || !serverInvoiceId(invoice.id)}>
                                            {reverseBusy ? w('invoices.reverse.busy', 'بيرجّع…') : w('invoices.reverse.confirm', 'أيوه، رجّع الفاتورة')}
                                        </Btn>
                                    </div>
                                    <p className="nq-fine">
                                        {queued.has(invoice.id) || !serverInvoiceId(invoice.id)
                                            ? t('invoices.reverse.unsynced', 'الفاتورة دي لسه مارفعتش للسيرفر، مش هينفع ترجعها دلوقتي.')
                                            : w('invoices.reverse.note', 'هترجّع الفاتورة والفلوس والنقط. متأكد؟')}
                                    </p>
                                    <p className="nq-fine">{w('invoices.reverse.logged', 'الإرجاع بيتسجل باسمك ووقته والسبب، وبيبان عند صاحب المحل.')}</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                    {reversed[invoice.id] ? (
                        <Callout title={w('invoices.reversed_title', 'الفاتورة دي مرتجعة')} tone="warning">
                            {w('invoices.reversed_body', 'اترجعت والفلوس والنقط والبضاعة رجعوا. مش هينفع تترجع تاني.')}
                        </Callout>
                    ) : null}
                    <Note result={result} />
                </Panel>

                {showSheet ? (
                    <Sheet title={t('invoices.sheet.title', 'فاتورة بيع')} meta={`${shop.name} · ${invoiceLabel(invoice)} · ${day(invoice.at)} ${time(invoice.at)}`}>
                        <ul className="nq-list">
                            <li>
                                <span>{t('invoices.sum.customer', 'العميل')}</span>
                                <b>
                                    {invoice.customerName || guest}
                                    {customer ? ` · ${w('customerFile.sheet.code', 'كود {code}', { code: customer.code })}` : ''}
                                </b>
                            </li>
                            <li><span>{t('invoices.kpi.cashier', 'الكاشير')}</span><b>{invoice.by}</b></li>
                        </ul>
                        <Table
                            head={[t('cashier.table.item', 'الصنف'), t('cashier.table.qty', 'الكمية'), t('cashier.table.price', 'السعر'), t('cashier.table.total', 'الإجمالي')]}
                            rows={invoice.lines.map((line) => [line.name, num(line.qty), money(line.price), money(line.qty * line.price)])}
                        />
                        <Table
                            head={[t('invoices.sheet.head_item', 'البند'), t('invoices.sheet.head_amount', 'المبلغ (ج.م)')]}
                            rows={[
                                [t('cashier.sum.subtotal', 'المجموع'), num(invoice.subtotal)],
                                [t('cashier.sum.discount', 'الخصم'), num(invoice.discount)],
                                [t('cashier.sum.paid_total', 'الإجمالي المدفوع'), num(invoice.total)],
                                [t('invoices.kpi.method', 'طريقة الدفع'), method],
                            ]}
                        />
                        <div className="nq-sheet-total">
                            <span>{t('cashier.sum.total', 'الإجمالي')}</span>
                            <b>{money(invoice.total)}</b>
                        </div>
                        <p className="nq-sheet-foot">{shop.invoiceFooter || t('invoices.sheet.footer_default', 'شكراً لزيارتك — {shop}', { shop: shop.name })}</p>
                        <p className="nq-sheet-foot">
                            {shop.name}
                            {shop.phone ? ` · ${shop.phone}` : ''}
                            {shop.area ? ` · ${shop.area}` : ''}
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }


    // كلمات الحالة وطريقة الدفع بالعربي: القيم دي جاية من السيرفر بالإنجليزي،
    // والشاشة عربية.
    const payWordOf = (value: string): string => {
        const key = String(value || '').trim().toLowerCase();
        if (key === 'cash') return t('invoices.pay.cash', 'كاش');
        if (key === 'instapay') return t('invoices.pay.instapay', 'إنستا باي');
        if (key === 'wallet') return t('invoices.pay.wallet', 'محفظة موبايل');
        if (key === 'cod') return t('invoices.pay.cod', 'كاش عند الاستلام');
        if (!key) return '—';
        return value;
    };
    const statusWordOf = (value: string): string => {
        const key = String(value || '').trim().toLowerCase();
        if (key === 'paid') return t('invoices.status.paid', 'مدفوعة');
        if (key === 'void') return t('invoices.status.void', 'ملغية');
        if (key === 'reversed') return t('invoices.status.reversed', 'مرتجعة');
        if (key === 'unpaid') return t('invoices.status.unpaid', 'متسددش');
        if (!key) return '—';
        return value;
    };


    // سطر الأثر تحت الفاتورة المرتجعة: مين رجّعها، وامتى، وليه — من صف
    // الفاتورة نفسه (migration 61)، مش من ذاكرة الجهاز.
    const reversalLine = (row: InvoiceRow): string =>
        row.reversedAt
            ? w('invoices.reversed_by', 'رجّعها {name} · {role} · {when} — {reason}', {
                  name: row.reversedByName || w('invoices.reversed_unknown', 'مش مسجّل'),
                  role: roleWord(row.reversedByRole) || w('invoices.reversed_role_unknown', 'الدور مش مسجّل'),
                  when: whenText(row.reversedAt),
                  reason: row.reversalNote || w('invoices.reversed_no_reason', 'من غير سبب مسجّل'),
              })
            : w('invoices.reversed_old', 'مرتجع — مين رجّعها وامتى وليه محتاج تحديث صغير على السيرفر.');

    // عميل السيرفر ورا فاتورة محلية: من الربط المحفوظ، وإلا بالكود من السيرفر
    // (بالأرشيف كمان، لأن اللي اتوقف كارتّه هو نفسه اللي محتاج نرجّعه).
    async function serverCustomerFor(localInvoiceId: string): Promise<string | null> {
        const sale = pendingSales().find((item) => item.localInvoiceId === localInvoiceId);
        if (sale && sale.customerId) return sale.customerId;
        const local = store.ops.front.invoices.find((row) => row.id === localInvoiceId);
        const customer = local && local.customerId ? store.data.customers.find((row) => row.id === local.customerId) || null : null;
        const mapped = customer ? customerMap()[customer.id] : '';
        if (mapped) return mapped;
        if (!customer || !customer.code) return null;
        const live = await liveSession();
        const shopId = (live ? await resolveShopId(live) : null) || linkedShop() || '';
        if (!live || !shopId) return null;
        const found = await listCustomers(live, shopId, { search: customer.code, includeArchived: true, limit: 50 });
        if ('error' in found) return null;
        const row = found.customers.find((item) => item.code === customer.code);
        return row ? row.id : null;
    }

    // رجّع الفاتورة على السيرفر: الفلوس والنقط والبضاعة بترجع في عملية واحدة.
    // صاحب المحل بس (نفس صلاحية تراجع الخزنة)، وسبب مكتوب إلزامي، والفاتورة
    // المحلية بتتعلّم إنها مرتجعة عشان مينفعش تترجع تاني من الجهاز ده.
    async function reverseNow(invoiceId: string) {
        // دبّوس ضد الضغطتين: زرار معطّل مش كفاية لو الضغطة التانية سبقت الرندر،
        // وإرجاعين على نفس الفاتورة معناهم نقاط بتترجع مرتين.
        if (reverseLock.current) return;
        // فاتورة لسه في الطابور: مالهاش صف على السيرفر، فالإرجاع مايتحاولش أصلاً
        // بدل ما السيرفر يرد «مش موجودة» وهي قدام عين صاحب المحل.
        if (queued.has(invoiceId)) {
            setResult({ ok: false, text: t('invoices.reverse.unsynced', 'الفاتورة دي لسه مارفعتش للسيرفر، مش هينفع ترجعها دلوقتي.') });
            return;
        }
        const serverId = serverInvoiceId(invoiceId);
        if (!serverId) {
            setResult({ ok: false, text: t('invoices.reverse.unsynced', 'الفاتورة دي لسه مارفعتش للسيرفر، مش هينفع ترجعها دلوقتي.') });
            return;
        }
        setReverseBusy(true);
        reverseLock.current = true;
        try {
            const session = await liveSession();
            if (!session) {
                setResult({ ok: false, text: w('invoices.reverse.no_session', 'محتاج تسجيل دخول للسيرفر الأول.') });
                return;
            }
            const answer = await reverseInvoice(session, serverId, reverseReason.trim());
            if ('error' in answer) {
                // الرد الخام بيطلع في الكونسول بس، واللي بيشوفه صاحب المحل جملة قصيرة.
                const message = answer.error || '';
                const clean = message.length > 0 && /[\u0600-\u06FF]/.test(message) && !/PGRST|schema|transaction|error/i.test(message);
                if (!clean) console.warn('reverse_invoice', message);
                setResult({
                    ok: false,
                    text: /مرتجع/.test(message)
                        ? w('invoices.reverse.already', 'الفاتورة دي مرتجعة أصلاً.')
                        : clean
                            ? message
                            : w('invoices.reverse.err', 'مش قادر أرجّع الفاتورة دلوقتي. جرّب تاني.'),
                });
                return;
            }
            markReversed(invoiceId);
            setReversed(reversedAt());
            setShowReverse(false);
            setReverseReason('');
            setResult({ ok: true, text: w('invoices.reverse.done', 'الفاتورة اترجعت: الفلوس والنقط والبضاعة رجعوا.') });
        } catch (error) {
            console.warn('reverse_invoice', error);
            setResult({ ok: false, text: w('invoices.reverse.err', 'مش قادر أرجّع الفاتورة دلوقتي. جرّب تاني.') });
        } finally {
            setReverseBusy(false);
            reverseLock.current = false;
        }
    }

    return (
        <>
            <ReportBar
                    doc={invoicesDoc(store, undefined, onServer ? serverRows || undefined : undefined, pendingDocs)}
                    blocked={exportBlocked || undefined}
                    note={
                        billsGap
                            ? gapWord
                            : onServer
                              ? t('invoices.list.reportbar_server', 'السجل ده من فواتير السيرفر، واللي لسه مارفعش بيتكتب معاها ومعلّم.')
                              : t('invoices.list.reportbar', 'سجل الفواتير كله في ملف Excel أو ورقة للطباعة.')
                    }
                />
            {!store.ops.front.dropped && all.length >= INVOICE_CAP - 25 ? (
                <Callout title={w('invoices.cap.title', 'فاضل {count} فاتورة على حد الجهاز', { count: num(INVOICE_CAP - all.length) })} tone="note">
                    <p className="nq-callout-p">
                        {w(
                            'invoices.cap.body',
                            'الجهاز بيشيل {cap} فاتورة. لما تتملى، أقدم فاتورة بتتشال من القايمة (مبلغها بيفضل في الخزينة). نزّل Excel من فوق دلوقتي يبقى عندك نسخة كاملة قبل ما توصل.',
                            { cap: num(INVOICE_CAP) },
                        )}
                    </p>
                </Callout>
            ) : null}
            {store.ops.front.dropped ? (
                <Callout title={t('invoices.dropped.title', 'الجهاز شال {count} فاتورة قديمة من القايمة', { count: num(store.ops.front.dropped) })} tone="warning">
                    <p className="nq-callout-p">{t('invoices.dropped.p1', 'سجل الفواتير على الجهاز بيوقف عند {cap} فاتورة. الفواتير اللي اتشالت مش ضايعة من الحساب: مبلغها اتحوّل لرصيد افتتاحي في الخزينة والتقارير، بس تفاصيل بنودها مش متخزنة هنا.', { cap: num(INVOICE_CAP) })}</p>
                    <p className="nq-callout-p">{t('invoices.dropped.p2', 'نزّل Excel من فوق دلوقتي يبقى عندك نسخة كاملة، والأرشيف اللي مش بيتشال محتاج السيرفر.')}</p>
                </Callout>
            ) : null}
            {/* الأرقام دي من نفس المصدر اللي اللستة بتقرا منه: فواتير السيرفر لما
                تكون موجودة، وإلا دفتر الجهاز. مفيش رقمين لسجلين على شاشة واحدة. */}
            <div className="nq-kpis">
                <Kpi value={kpi ? num(kpi.count) : '—'} label={t('invoices.kpi.count', 'فاتورة')} />
        <Kpi value={kpi ? num(kpi.total) : '—'} label={t('invoices.kpi.sum', 'إجمالي (ج.م)')} />
                <Kpi value={kpi ? num(kpi.average) : '—'} label={t('invoices.kpi.average', 'متوسط الفاتورة')} />
                <Kpi value={kpi ? num(kpi.pieces) : '—'} label={t('invoices.kpi.pieces_sold', 'قطعة اتباعت')} />
            </div>
            {billsGap ? <p className="nq-fine">{gapWord}</p> : null}
            {onServer ? (
                <p className="nq-fine">
                    {serverCapped
                        ? t('invoices.kpi.source_capped', 'الأرقام دي من فواتير السيرفر ({scope}) — عينة: الفترة فيها أكتر من {cap} فاتورة، فمش إجماليها.', { scope: scopeWord, cap: num(500) })
                        : t('invoices.kpi.source_server', 'الأرقام دي من فواتير السيرفر ({scope}). الفواتير اللي اتسجلت على الجهاز قبل الربط مش على السيرفر.', { scope: scopeWord })}
                </p>
            ) : null}
            {onServer && pendingRows.length > 0 ? (
                <p className="nq-fine">
                    {t('invoices.kpi.pending', 'ومعلّق لسه مارفعش من الجهاز: {count} فاتورة · {total} ج.م — مش داخل في رقم السيرفر فوق.', { count: num(pendingRows.length), total: num(pendingTotal) })}
                </p>
            ) : null}

            <Panel
                title={t('invoices.list.title', 'الفواتير')}
                sub={
                    billsGap
                        ? billsState.kind === 'loading'
                            ? w('invoices.list.sub_loading', 'فواتير السيرفر بتتجاب دلوقتي. اللي لسه مارفعش من الجهاز معروض تحت.')
                            : w('invoices.list.sub_gap', 'المعلّق اللي لسه مارفعش بس هو اللي معروض. فواتير السيرفر مش متاحة دلوقتي، ومفيش بديل من دفتر الجهاز.')
                        : onServer
                          ? t('invoices.list.sub_server', 'فواتير السيرفر فوق، وتحتها اللي لسه مارفعش من الجهاز. اضغط على أي فاتورة محلية تشوفها.')
                          : t('invoices.list.sub', 'كل فاتورة بتتكتب مرة واحدة بتفاصيل أصنافها وطريقة دفعها. اضغط عليها تشوفها وتطبعها أو تلغيها.')
                }
            >
                {serverProblem ? <p className="nq-note is-err">{serverProblem}</p> : null}
                {shopLinked ? <WorkQueueNotice /> : null}
                {queued.size > 0 ? (
                    <div className="nq-act nq-act-row">
                        <Btn
                            small
                            onClick={() => {
                                void (async () => {
                                    const live = await liveSession();
                                    if (!live) {
                                        setResult({ ok: false, text: w('invoices.reverse.no_session', 'محتاج تسجيل دخول للسيرفر الأول.') });
                                        return;
                                    }
                                    setUploading(true);
                                    const upload = await flushQueue(live);
                                    setUploading(false);
                                    setRound((value) => value + 1);
                                    setResult(upload.failed ? { ok: false, text: upload.lastError || t('invoices.upload_still', 'لسه مارفعتش. جرّب تاني.') } : { ok: true, text: queued.size > 0 ? t('invoices.uploaded', 'اترفعت.') : t('invoices.upload_none', 'مفيش حاجة مستنية تترفع.') });
                                })();
                            }}
                            disabled={uploading}
                        >
                            {uploading ? t('invoices.uploading', 'بيرفع…') : t('invoices.upload', 'ارفع للسيرفر')}
                        </Btn>
                        <p className="nq-fine">{t('invoices.upload_pending', 'في {count} فاتورة لسه مارفعتش للسيرفر.', { count: num(queued.size) })}</p>
                    </div>
                ) : null}
                {onServer && serverRows && serverRows.length > 0 ? (
                    <div className="nq-order-block">
                        <p className="nq-label">
                            {t('invoices.server.title', 'فواتير السيرفر')} · {serverCounts ? num(serverCounts.total) : '—'} · {t('invoices.server.total', 'إجمالي')} {money(serverTotal)}
                        </p>
                        <ul className="nq-list">
                            {serverRows.slice(0, 25).map((row) => (
                                <li key={row.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => { setOpenServer(row); setServerNote(null); setServerReverse(''); }}>
                                        <span>
                                            {row.number} · {row.customerName || t('invoices.server.guest', 'زائر')} · {day(row.issuedAt)}
                                            {isReversedStatus(row.status) ? ` ${w('invoices.reversed_tag', '· مرتجع')}` : ''}
                                            {isReversedStatus(row.status) ? <><br /><i>{reversalLine(row)}</i></> : null}
                                        </span>
                                        <b className={isReversedStatus(row.status) ? 'nq-pick-bal is-low' : undefined}>{money(row.total)}</b>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {serverRows.length > 25 ? <p className="nq-fine">{t('invoices.server.more', 'أحدث ٢٥ فاتورة من {count}.', { count: serverCounts ? num(serverCounts.total) : '—' })}</p> : null}
                    </div>
                ) : null}
                {openServer ? (
                    <Panel
                        title={t('invoices.server.open_title', 'فاتورة {number}', { number: openServer.number })}
                        sub={`${openServer.customerName || t('invoices.server.guest', 'زائر')} · ${day(openServer.issuedAt)} ${time(openServer.issuedAt)}`}
                    >
                        <ul className="nq-list">
                            {openServer.lines.map((line, i) => (
                                <li key={`${openServer.id}-${i}`}>
                                    <span>{line.description} × {num(line.qty)}</span>
                                    <b>{money(line.lineTotal)}</b>
                                </li>
                            ))}
                            <li><span>{t('cashier.sum.total', 'الإجمالي')}</span><b>{money(openServer.total)}</b></li>
                            <li><span>{t('invoices.kpi.method', 'طريقة الدفع')}</span><b>{payWordOf(openServer.paymentMethod)}</b></li>
                            <li><span>{t('invoices.server.status', 'الحالة')}</span><b>{statusWordOf(openServer.status)}</b></li>
                        </ul>
                        {isReversedStatus(openServer.status) ? (
                            <Callout title={w('invoices.reversed_title', 'الفاتورة دي مرتجعة')} tone="warning">
                                <p className="nq-callout-p">{reversalLine(openServer)}</p>
                                <p className="nq-callout-p">{w('invoices.reversed_body', 'الفلوس والنقط والبضاعة رجعوا. مش هينفع تترجع تاني.')}</p>
                            </Callout>
                        ) : null}
                        {store.can('invoice.reverse') && !isReversedStatus(openServer.status) ? (
                            <div className="nq-quick">
                                <Field
                                    label={w('invoices.reverse.reason', 'سبب الإرجاع')}
                                    value={serverReverse}
                                    onChange={setServerReverse}
                                    placeholder={w('invoices.reverse.reason_placeholder', 'العميل رجع البضاعة')}
                                />
                                <div className="nq-act">
                                    <Btn
                                        onClick={() => {
                                            if (serverReverseLock.current) return;
                                            serverReverseLock.current = true;
                                            void (async () => {
                                                const live = await liveSession();
                                                if (!live) {
                                                    serverReverseLock.current = false;
                                                    setServerNote({ ok: false, text: w('invoices.reverse.no_session', 'محتاج تسجيل دخول للسيرفر الأول.') });
                                                    return;
                                                }
                                                setServerBusy(true);
                                                const answer = await reverseInvoice(live, openServer.id, serverReverse.trim());
                                                setServerBusy(false);
                                                serverReverseLock.current = false;
                                                if ('error' in answer) {
                                                    const message = answer.error || '';
                                                    const clean = message.length > 0 && /[\u0600-\u06FF]/.test(message) && !/PGRST|schema|transaction|error/i.test(message);
                                                    if (!clean) console.warn('reverse_invoice', message);
                                                    setServerNote({ ok: false, text: clean ? message : w('invoices.reverse.err', 'مش قادر أرجّع الفاتورة دلوقتي. جرّب تاني.') });
                                                    return;
                                                }
                                                // السيرفر اترجّع، ودفتر الجهاز لازم يتحدّث معاه: نفس
                                                // الفاتورة المحلية بتتعلّم ملغية، فالنقاط والختم والزيارة
                                                // وعدّاد «اتبيع منه» بيرجعوا معاها. لو الجهاز رفض (شرط
                                                // الـ١٥ دقيقة مثلًا)، بنقولها صريحة بدل ما نسيب رقمين.
                                                const local = store.ops.front.invoices.find((row) => serverInvoiceId(row.id) === openServer.id);
                                                let localNote = '';
                                                if (local && !local.voidedAt) {
                                                    const done = store.voidInvoice(local.id, serverReverse.trim(), { force: true });
                                                    if (!done.ok) localNote = ` ${t('invoices.reverse.local_refused', 'الدفتر المحلي مااتغيرش: {reason}', { reason: done.text })}`;
                                                }
                                                setServerNote({ ok: true, text: w('invoices.reverse.done', 'الفاتورة اترجعت: الفلوس والنقط والبضاعة رجعوا.') + localNote });
                                                setServerReverse('');
                                                setOpenServer(null);
                                                setRound((value) => value + 1);
                                            })();
                                        }}
                                        disabled={serverBusy || !serverReverse.trim()}
                                    >
                                        {serverBusy ? w('invoices.reverse.busy', 'بيرجّع…') : w('invoices.reverse.confirm', 'أيوه، رجّع الفاتورة')}
                                    </Btn>
                                </div>
                                <p className="nq-fine">{w('invoices.reverse.note', 'هترجّع الفاتورة والفلوس والنقط. متأكد؟')}</p>
                                <p className="nq-fine">{w('invoices.reverse.logged', 'الإرجاع بيتسجل باسمك ووقته والسبب، وبيبان عند صاحب المحل.')}</p>
                            </div>
                        ) : null}
                        <Note result={serverNote} />
                        <div className="nq-act nq-act-row">
                            <Btn small kind="ghost" onClick={() => setOpenServer(null)}>{t('invoices.back', 'رجوع للفواتير')}</Btn>
                        </div>
                    </Panel>
                ) : null}
                <div className="nq-switch nq-switch-three" role="tablist" aria-label={t('invoices.list.range_label', 'مدة الفواتير')}>
                    {SCOPES.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={scope === item.id} className={scope === item.id ? 'is-on' : ''} onClick={() => setScope(item.id)}>
                            {item.id === 'week' ? t('invoices.scope.week', item.arabic, { days: num(7) }) : t(`invoices.scope.${item.id}`, item.arabic)}
                        </button>
                    ))}
                </div>
                <Field label={t('invoices.list.search', 'بحث')} value={query} onChange={setQuery} placeholder={t('invoices.list.search_placeholder', 'رقم الفاتورة، اسم العميل، أو ملاحظة')} />
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setOpenId(row.id); setShowSheet(false); setShowVoid(false); setShowReverse(false); setVoidReason(''); setReverseReason(''); setResult(null); }}>
                                <span>
                                    <b>
                                        {invoiceLabel(row)} {row.voidedAt || reversed[row.id] ? w('invoices.reversed_tag', 'مرتجع') : queued.has(row.id) ? t('invoices.unsynced_tag', '· لسه مارفعتش للسيرفر') : ''}
                                    </b>
                                    <i>
                                        {time(row.at)} · {row.customerName || w('invoices.guest_short', 'زائر')} ·{' '}
                                        {row.lines.length === 1
                                            ? w('invoices.lines_one', '{count} بند', { count: num(1) })
                                            : t('invoices.list.lines_count', '{count} بند', { count: num(row.lines.length) })}{' '}
                                        · {t(`labels.pay.${row.method}`, PAY_LABEL[row.method])}
                                    </i>
                                    {row.voidedAt ? (
                                        <i>
                                            {w('invoices.reversed_by', 'رجّعها {name} · {role} · {when} — {reason}', {
                                                name: row.voidedBy || w('invoices.reversed_unknown', 'مش مسجّل'),
                                                role: roleWord(row.voidedRole || '') || w('invoices.reversed_role_unknown', 'الدور مش مسجّل'),
                                                when: whenText(row.voidedAt),
                                                reason: row.voidReason || w('invoices.reversed_no_reason', 'من غير سبب مسجّل'),
                                            })}
                                        </i>
                                    ) : null}
                                </span>
                                <span className={row.voidedAt ? 'nq-pick-bal is-low' : 'nq-pick-bal'}>{money(row.total)}</span>
                            </button>
                            {queued.has(row.id) ? (
                                <div className="nq-act nq-act-row">
                                    <Btn
                                        small
                                        kind="ghost"
                                        onClick={() => {
                                            void (async () => {
                                                const live = await liveSession();
                                                if (!live) {
                                                    setResult({ ok: false, text: w('invoices.reverse.no_session', 'محتاج تسجيل دخول للسيرفر الأول.') });
                                                    return;
                                                }
                                                setUploading(true);
                                                await flushQueue(live);
                                                setUploading(false);
                                                setRound((value) => value + 1);
                                                const left = pendingSales().find((sale) => sale.localInvoiceId === row.id);
                                                const rejection = saleUploadProblem(row.id);
                                                setResult(
                                                    rejection ? { ok: false, text: rejection } : left
                                                        ? { ok: false, text: left.lastError ? t('invoices.upload_refused', 'مرفوضة: {reason}', { reason: cleanReason(left.lastError) }) : t('invoices.upload_still', 'لسه مارفعتش. جرّب تاني.') }
                                                        : { ok: true, text: t('invoices.uploaded', 'اترفعت.') },
                                                );
                                            })();
                                        }}
                                        disabled={uploading}
                                    >
                                        {uploading ? t('invoices.uploading', 'بيرفع…') : t('invoices.upload', 'ارفع للسيرفر')}
                                    </Btn>
                                    {pendingSales().find((sale) => sale.localInvoiceId === row.id)?.lastError ? (
                                        <>
                                            <p className="nq-fine">
                                                {t('invoices.upload_refused', 'مرفوضة: {reason}', {
                                                    reason: cleanReason(pendingSales().find((sale) => sale.localInvoiceId === row.id)?.lastError || ''),
                                                })}
                                            </p>
                                            {/* تعارض كود عميل: يا إما نفس العميل اتوقف كارتّه، يا إما
                                                شخص تاني صادف نفس الكود. الاتنين ليهم زرار. */}
                                            {true ? (
                                                <div className="nq-act nq-act-row">
                                                    <Btn
                                                        small
                                                        kind="ghost"
                                                        onClick={() => {
                                                            void (async () => {
                                                                const live = await liveSession();
                                                                if (!live) return;
                                                                const customerId = await serverCustomerFor(row.id);
                                                                if (!customerId) {
                                                                    setResult({ ok: false, text: t('invoices.revive.no_customer', 'مش لاقي العميل ده على السيرفر، فمفيش كارت نرجّعه.') });
                                                                    return;
                                                                }
                                                                setUploading(true);
                                                                const revived = await reviveCard(live, customerId);
                                                                if ('error' in revived) {
                                                                    setUploading(false);
                                                                    setResult({ ok: false, text: cleanReason(revived.error) });
                                                                    return;
                                                                }
                                                                await flushQueue(live);
                                                                setUploading(false);
                                                                setRound((value) => value + 1);
                                                                setResult({ ok: true, text: t('invoices.revive.done', 'الكارت رجع من الأرشيف، والفاتورة اترفعت.') });
                                                            })();
                                                        }}
                                                        disabled={uploading}
                                                    >
                                                        {t('invoices.revive.action', 'رجّع الكارت من الأرشيف')}
                                                    </Btn>
                                                    <Btn
                                                        small
                                                        kind="ghost"
                                                        onClick={() => {
                                                            setNewCodeFor(newCodeFor === row.id ? '' : row.id);
                                                            setNewCode('');
                                                        }}
                                                        disabled={uploading}
                                                    >
                                                        {t('invoices.reissue.action', 'اطبع كود جديد')}
                                                    </Btn>
                                                </div>
                                            ) : null}
                                            {newCodeFor === row.id ? (
                                                <div className="nq-quick">
                                                    <Field
                                                        label={t('invoices.reissue.label', 'الكود الجديد (٤ حروف أو أرقام)')}
                                                        value={newCode}
                                                        onChange={(value) => setNewCode(value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4))}
                                                        placeholder="NV99"
                                                    />
                                                    <div className="nq-act">
                                                        <Btn
                                                            onClick={() => {
                                                                void (async () => {
                                                                    const live = await liveSession();
                                                                    if (!live) return;
                                                                    const customerId = await serverCustomerFor(row.id);
                                                                    if (!customerId) {
                                                                        setResult({ ok: false, text: t('invoices.revive.no_customer', 'مش لاقي العميل ده على السيرفر، فمفيش كارت نرجّعه.') });
                                                                        return;
                                                                    }
                                                                    setUploading(true);
                                                                    const changed = await reissueCode(live, customerId, newCode);
                                                                    if ('error' in changed) {
                                                                        setUploading(false);
                                                                        setResult({ ok: false, text: cleanReason(changed.error) });
                                                                        return;
                                                                    }
                                                                    await flushQueue(live);
                                                                    setUploading(false);
                                                                    setNewCodeFor('');
                                                                    setNewCode('');
                                                                    setRound((value) => value + 1);
                                                                    setResult({ ok: true, text: t('invoices.reissue.done', 'الكود اتغير، والفاتورة اترفعت.') });
                                                                })();
                                                            }}
                                                            disabled={uploading || newCode.length !== 4}
                                                        >
                                                            {uploading ? t('invoices.uploading', 'بيرفع…') : t('invoices.reissue.confirm', 'غيّر الكود وارفع')}
                                                        </Btn>
                                                    </div>
                                                </div>
                                            ) : null}
                                        </>
                                    ) : null}
                                </div>
                            ) : null}
                        </li>
                    ))}
                </ul>
                {list.length === 0 && !billsGap ? <Empty title={t('invoices.empty.title', 'مفيش فواتير في المدة دي')} sub={t('invoices.empty.sub', 'أول ما تسجل بيعة من الكاشير هتظهر هنا.')} /> : null}
            </Panel>

            <Panel
                title={t('invoices.period.title', 'ملخص المدة')}
                sub={
                    billsGap
                        ? gapWord
                        : onServer
                          ? t('invoices.period.sub_server', 'أرقام الفواتير من السيرفر للفترة المختارة، نفس اللي في القايمة.')
                          : t('invoices.period.sub', 'نفس الأرقام من الفواتير المحفوظة على الجهاز.')
                }
            >
                <ul className="nq-list">
                    <li><span>{t('invoices.period.count', 'عدد الفواتير')}</span><b>{kpi ? num(kpi.count) : '—'}</b></li>
                    <li><span>{t('invoices.period.sales', 'إجمالي المبيعات')}</span><b>{kpi ? money(kpi.total) : '—'}</b></li>
                    <li><span>{t('invoices.kpi.average', 'متوسط الفاتورة')}</span><b>{kpi ? money(kpi.average) : '—'}</b></li>
                    <li><span>{t('invoices.period.voided', 'فواتير ملغية')}</span><b>{onServer ? (serverCounts ? num(serverCounts.reversed) : '—') : kpi ? num(list.length - live.length) : '—'}</b></li>
                    <li>
                        <span>{t('invoices.period.open_shift', 'الوردية المفتوحة')}</span>
                        <b>
                            {shiftState.kind === 'open'
                                ? t('invoices.period.has_shift', 'فيه وردية مفتوحة')
                                : shiftState.kind === 'unavailable' || shiftState.kind === 'loading' || shiftState.kind === 'signedOut'
                                  ? t('invoices.period.shift_unknown', 'مش متاح دلوقتي')
                                  : openShift(store.ops.front)
                                    ? t('invoices.period.has_shift', 'فيه وردية مفتوحة')
                                    : t('invoices.period.no_shift', 'مفيش وردية مفتوحة')}
                        </b>
                    </li>
                </ul>
                {billsGap ? null : (
                <p className="nq-fine">
                    {t('invoices.period.note', 'الجهاز بيحفظ آخر {cap} فاتورة، وفيه دلوقتي {count}. أول ما توصل للحد، أقدم فاتورة بتتشال من القايمة وحركتها بتفضل في الخزينة والرصيد، والتنبيه اللي فوق بيفضل ظاهر لحد ما تنزّل نسخة. الأرشيف الكامل اللي مش بيتشال محتاج السيرفر.', {
                        cap: num(INVOICE_CAP),
                        count: num(all.length),
                    })}
                </p>
                )}
            </Panel>

            {list.length > 0 ? (
                <Panel title={t('invoices.daily.title', 'يوم بيوم')} sub={t('invoices.daily.sub', 'مجموع الفواتير في كل يوم ظاهر في القايمة.')}>
                    <Table
                        head={[t('invoices.daily.head_day', 'اليوم'), t('invoices.daily.head_count', 'عدد الفواتير'), t('invoices.daily.head_total', 'الإجمالي')]}
                        rows={Array.from(
                            list.reduce((map, row) => {
                                const cell = map.get(dayKey(row.at)) || { count: 0, total: 0 };
                                if (!row.voidedAt) {
                                    cell.count += 1;
                                    cell.total += row.total;
                                }
                                map.set(dayKey(row.at), cell);
                                return map;
                            }, new Map<string, { count: number; total: number }>()),
                        ).map(([key, cell]) => [dayLabel(key, lang), num(cell.count), money(cell.total)])}
                    />
                </Panel>
            ) : null}

            <p className="nq-fine">
                {t('invoices.fine', '{date} — الفواتير دي هي نفس الحركات اللي في الخزينة، مربوطة برقمها. تقرير «مطابقة الأرقام» في التقارير بيتأكد من ده كل يوم.', {
                    date: dayLabel(new Date().toISOString().slice(0, 10), lang),
                })}
            </p>
        </>
    );
}
