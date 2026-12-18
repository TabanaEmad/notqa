import React, { useEffect, useState } from 'react';
import { Panel } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { listCashEntries } from './lib/cashApi';
import type { CashEntryRow } from './lib/cashApi';
import { countInvoices, listInvoices } from './lib/invoicesApi';
import { shopMonthReport, shopToday } from './lib/deliveryApi';
import type { MonthDay } from './lib/deliveryApi';
import { ReportBar } from './ReportBar';
import { codeWord } from './lib/report';
import type { ReportDoc } from './lib/report';
import type { InvoiceRow } from './lib/invoicesApi';
import { dayKey } from './lib/model';
import type { Store } from './store';

// التقارير من السيرفر: مبيعات وفواتير وخزينة ومرتجعات لفترة مختارة.
//
// كل رقم هنا من صفوف السيرفر. مفيش أي جمع على الجهاز غير عدّ الصفوف اللي
// السيرفر رجّعها، ومفيش رقم من دفتر الجهاز في القسم ده خالص.

type Scope = 'today' | 'week' | 'month';

const dayStartOf = (offsetDays: number): string => {
    const date = new Date();
    date.setDate(date.getDate() - offsetDays);
    return date.toISOString().slice(0, 10);
};

// يوم المحل من السيرفر ناقص عدد أيام، من غير ما نمر على UTC.
const shiftDay = (day: string, by: number): string => {
    const at = new Date(`${day}T12:00:00Z`).getTime() + by * 86400000;
    return new Date(at).toISOString().slice(0, 10);
};

export function ServerReports({ store }: { store: Store }) {
    const { lang, num, money } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [scope, setScope] = useState<Scope>('today');
    const [invoices, setInvoices] = useState<InvoiceRow[] | null>(null);
    const [cash, setCash] = useState<CashEntryRow[] | null>(null);
    const [invoiceCounts, setInvoiceCounts] = useState<{ total: number; live: number } | null>(null);
    const [monthMetrics, setMonthMetrics] = useState<{ sales: number; grossSales: number; cashIn: number; cashOut: number } | null>(null);
    const [monthProblem, setMonthProblem] = useState('');
    // كل مصدر وله حالته: فشل قراءة الخزينة مش معناه إن الفواتير صفر، وفشل
    // الفواتير مش معناه إن الخزينة صفر. اللي فشل بيتعرض «—»، مش ٠.
    const [billsProblem, setBillsProblem] = useState('');
    const [cashProblem, setCashProblem] = useState('');
    // الفترة اللي الصفوف اللي على الشاشة بتخصها. لما تبدّل الفترة، الصفوف
    // القديمة بتتشال فورًا: مفيش تصدير لأرقام النهاردة تحت عنوان الأسبوع.
    const [loadedScope, setLoadedScope] = useState<Scope | null>(null);
    // فشل `shop_today` حاجة تانية خالص عن فشل قراءة الفواتير: السبب بيتقال صح.
    const [dayProblem, setDayProblem] = useState('');

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(linked);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        // الفترة اتغيرت: اللي على الشاشة مابقاش بتاعها.
        setLoadedScope(null);
        setInvoices(null);
        setCash(null);
        setInvoiceCounts(null);
        setMonthMetrics(null);
        setMonthProblem('');
        setBillsProblem('');
        setCashProblem('');
        setDayProblem('');
        void (async () => {
            // الفترة بتبدأ من يوم المحل على السيرفر (`shop_today`)، مش من تاريخ UTC
            // في الجهاز: بعد منتصف الليل في القاهرة كان التاريخ ده بيعود لإمبارح،
            // وفواتير إمبارح تتحسب تحت النهاردة.
            const today = await shopToday(session, shopId);
            if (!alive) return;
            const shopDay = !('error' in today) && today.day ? today.day : '';
            if (!shopDay) {
                setDayProblem(w('reports.server.no_day', 'مش قادر أجيب يوم المحل من السيرفر، فمش هحسب فترة على تاريخ الجهاز. جرّب تاني.'));
                setLoadedScope(scope);
                return;
            }
            const back = scope === 'today' ? 0 : scope === 'week' ? 6 : 29;
            const from = shiftDay(shopDay, -back);
            const [bills, entries, allCount, reversedCount, monthReports] = await Promise.all([
                listInvoices(session, shopId, { from, to: shopDay, limit: 500 }),
                listCashEntries(session, shopId, { from, to: shopDay, limit: 1000 }),
                countInvoices(session, shopId, { from, to: shopDay }),
                countInvoices(session, shopId, { from, to: shopDay, statuses: ['void'] }),
                scope === 'month'
                    ? Promise.all(Array.from(new Set([from.slice(0, 7), shopDay.slice(0, 7)])).map((month) => shopMonthReport(session, shopId, month)))
                    : Promise.resolve(null),
            ]);
            if (!alive) return;
            if (allCount.ok && reversedCount.ok) setInvoiceCounts({ total: allCount.count, live: Math.max(allCount.count - reversedCount.count, 0) });
            else setInvoiceCounts(null);
            if (scope === 'month' && monthReports) {
                const reports = monthReports.filter((result): result is Extract<typeof result, { ok: true }> => 'ok' in result && result.ok);
                const expectedReports = Array.from(new Set([from.slice(0, 7), shopDay.slice(0, 7)])).length;
                if (reports.length === expectedReports) {
                    const days = reports.flatMap((result) => result.report.days).filter((row) => row.day >= from && row.day <= shopDay);
                    const sum = (pick: (row: MonthDay) => number) => days.reduce((total, row) => total + pick(row), 0);
                    setMonthMetrics({
                        sales: sum((row) => row.sales_net),
                        grossSales: sum((row) => row.sales),
                        cashIn: sum((row) => row.cash_in),
                        cashOut: sum((row) => row.cash_out),
                    });
                    setMonthProblem('');
                } else {
                    setMonthMetrics(null);
                    setMonthProblem(w('reports.server.month_summary_unavailable', 'ملخص آخر ٣٠ يوم من الدالة على السيرفر مش متاح دلوقتي. الأرقام المعروضة تفضل من صفوف السيرفر، والتصدير مقفول لحد ما القراءة تنجح.'));
                }
            }
            if ('error' in bills) {
                setBillsProblem(bills.error);
                setInvoices(null);
            } else {
                setBillsProblem('');
                setInvoices(bills.invoices);
            }
            if ('error' in entries) {
                setCashProblem(entries.error);
                setCash(null);
            } else {
                setCashProblem('');
                setCash(entries.entries);
            }
            setLoadedScope(scope);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, scope]);

    if (!session || !shopId) {
        return (
            <Panel title={w('reports.server.title', 'التقارير من السيرفر')} sub={w('reports.server.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('reports.server.needsServerNote', 'من غير حساب المحل مفيش تقارير.')}</p>
            </Panel>
        );
    }

    // سقف الجلب: لو الرد وصل الحد، اللي معانا عينة مش إجمالي فترة. الإجمالي بيتقري
    // «ناقص» ومش بيتصدّر، بدل ما يطلع رقم من عينة ويبان كأنه الفترة كلها.
    const BILLS_CAP = 500;
    const CASH_CAP = 1000;
    const bills = invoices || [];
    const billsOk = invoices !== null && !billsProblem;
    const cashOk = cash !== null && !cashProblem;
    const billsCapped = billsOk && bills.length >= BILLS_CAP;
    const cashCapped = cashOk && (cash || []).length >= CASH_CAP;
    const isReversed = (status: string) => ['void'].includes(String(status || '').toLowerCase());
    const liveBills = bills.filter((row) => !isReversed(row.status));
    const reversed = bills.filter((row) => isReversed(row.status));
    const sales: number | null = billsOk ? (monthMetrics?.sales ?? liveBills.reduce((sum, row) => sum + (Number(row.total) || 0), 0)) : null;
    const reversedTotal: number | null = billsOk ? (monthMetrics ? Math.max(monthMetrics.grossSales - monthMetrics.sales, 0) : reversed.reduce((sum, row) => sum + (Number(row.total) || 0), 0)) : null;
    const pieces: number | null = billsOk ? liveBills.reduce((sum, row) => sum + row.lines.reduce((n, line) => n + (Number(line.qty) || 0), 0), 0) : null;
    const entries = cash || [];
    const cashIn: number | null = cashOk ? (monthMetrics?.cashIn ?? entries.filter((row) => (Number(row.amount) || 0) > 0).reduce((sum, row) => sum + (Number(row.amount) || 0), 0)) : null;
    const cashOut: number | null = cashOk ? (monthMetrics?.cashOut ?? entries.filter((row) => (Number(row.amount) || 0) < 0).reduce((sum, row) => sum + Math.abs(Number(row.amount) || 0), 0)) : null;
    // «—» لكل رقم مصدره مش مقروء، و«عينة» لكل رقم وصل سقف الجلب.
    const cell = (value: number | null, capped = false, asMoney = true) => {
        if (value === null) return w('reports.server.unavailable_cell', '—');
        const text = asMoney ? money(value) : num(value);
        return capped ? `${text} · ${w('reports.server.sample_only', 'عينة')}` : text;
    };
    const reversedCount = invoiceCounts ? Math.max(invoiceCounts.total - invoiceCounts.live, 0) : null;
    const scopePending = loadedScope !== scope;
    const blockedReason = dayProblem
        ? w('reports.server.blocked_day', 'الملف والورقة مقفولين: يوم المحل مش متاح من السيرفر، فمش هصدّر فترة على تاريخ الجهاز.')
        : scopePending
        ? w('reports.server.blocked_loading', 'الملف والورقة مقفولين: بيانات الفترة دي لسه بتتجاب. استنى ثانية وجرّب تاني.')
        : billsProblem || cashProblem
        ? w('reports.server.blocked_read', 'الملف والورقة مقفولين: {source} ماقراش، فالإجمالي ناقص. جرّب تاني لما القراءة تنجح.', {
            source: billsProblem ? w('reports.server.blocked_bills', 'فواتير الفترة') : w('reports.server.blocked_cash', 'حركة الخزينة'),
        })
        : scope === 'month' && !monthMetrics
          ? monthProblem || w('reports.server.month_summary_unavailable', 'ملخص آخر ٣٠ يوم من الدالة على السيرفر مش متاح دلوقتي. الأرقام المعروضة تفضل من صفوف السيرفر، والتصدير مقفول لحد ما القراءة تنجح.')
        : !invoiceCounts
          ? w('reports.server.count_unavailable', 'العدد الدقيق للفواتير مش متاح دلوقتي، فالتصدير مقفول لحد ما قراءة العدد تنجح.')
        : billsCapped || cashCapped
          ? w('reports.server.blocked_cap', 'الملف والورقة مقفولين: الفترة فيها أكتر من {cap} صف، فاللي على الشاشة عينة مش إجمالي. ضيّق الفترة الأول.', { cap: num(billsCapped ? BILLS_CAP : CASH_CAP) })
          : undefined;

    // الملف والورقة من نفس صفوف الشاشة: مفيش رقم بيتحسب هنا تاني.
    // الكودات اللي جاية من السيرفر بتتكتب عربي قبل ما تدخل الملف أو الورقة.
    const statusAr: Record<string, string> = {
        paid: 'مدفوعة', unpaid: 'متسددش', void: 'ملغية', reversed: 'مرتجعة',
        pending: 'جديدة', partial: 'مدفوعة جزء',
    };
    const methodAr: Record<string, string> = { cash: 'كاش', wallet: 'محفظة إلكترونية', instapay: 'إنستاباي', card: 'فيزا', cod: 'عند الاستلام' };
    const kindAr: Record<string, string> = {
        sale: 'بيع', adjust: 'تسوية', expense: 'مصروف', purchase: 'شراء مخزون',
        opening: 'رصيد افتتاحي', installment: 'قسط',
        supplier_payment: 'دفعة مورد', salary: 'راتب', advance: 'سلفة', draw: 'مسحوبات', other_in: 'إيراد تاني',
    };
    // كل كود بيدخل الورقة أو الملف بيمر من هنا. اللي الخريطة ماتعرفوش بيطلع جملة
    // عربية مفهومة، مش الكود الخام.
    const statusWord = (value: string) => codeWord(statusAr, value, 'حالة غير معروفة');
    const methodWord = (value: string) => codeWord(methodAr, value, 'دفع غير معروف');
    const kindWord = (value: string) => codeWord(kindAr, value, 'حركة غير معروفة');
    // صفوف مكتوبة من السيرفر بملاحظة عامة (الرصيد الافتتاحي، القسط): البيان بيقول
    // نفس كلمة النوع، فالعمودين ما يتناقضوش.
    const ownWord: Record<string, string> = { opening: 'رصيد افتتاحي', installment: 'قسط' };
    const periodWord = scope === 'today' ? w('reports.server.today', 'النهاردة') : scope === 'week' ? w('reports.server.week', 'آخر ٧ أيام') : w('reports.server.month', 'آخر ٣٠ يوم');
    const serverDoc: ReportDoc = {
        file: `notqa-server-${scope}-${new Date().toISOString().slice(0, 10)}`,
        title: w('reports.server.title', 'التقارير من السيرفر'),
        meta: [periodWord, new Date().toLocaleString('ar-EG')],
        summary: [
            { label: w('reports.server.count', 'فواتير'), value: invoiceCounts ? invoiceCounts.live : w('reports.server.unavailable_cell', '—') },
            { label: w('reports.server.sales', 'المبيعات'), value: sales === null ? w('reports.server.unavailable_cell', '—') : sales },
            { label: w('reports.server.reversed', 'مرتجعات'), value: reversedTotal === null ? w('reports.server.unavailable_cell', '—') : reversedTotal },
            { label: w('reports.server.cash_in', 'داخل الخزينة'), value: cashIn === null ? w('reports.server.unavailable_cell', '—') : cashIn },
            { label: w('reports.server.cash_out', 'خارج الخزينة'), value: cashOut === null ? w('reports.server.unavailable_cell', '—') : cashOut },
        ],
        tables: [
            {
                title: w('reports.server.invoices_table', 'الفواتير'),
                head: ['الرقم', 'التاريخ', 'العميل', 'الإجمالي', 'المدفوع', 'الحالة', 'الدفع'],
                rows: liveBills.map((row) => [
                    row.number || '—',
                    new Date(row.issuedAt).toLocaleDateString('ar-EG'),
                    row.customerName || '—',
                    row.total,
                    row.paid,
                    statusWord(row.status),
                    methodWord(row.paymentMethod),
                ]),
            },
            {
                title: w('reports.server.cash_table', 'حركة الخزينة'),
                head: ['التاريخ', 'النوع', 'البيان', 'المبلغ'],
                rows: entries.map((row) => [
                    new Date(row.occurredAt).toLocaleDateString('ar-EG'),
                    kindWord(row.kind),
                    ownWord[String(row.kind || '').toLowerCase()] || row.note || '—',
                    row.amount,
                ]),
            },
        ],
        notes: [w('reports.server.export_source', 'كل الأرقام في الملف من صفوف السيرفر، زي اللي على الشاشة بالحرف.')],
    };

    return (
        <Panel
            title={w('reports.server.title', 'التقارير من السيرفر')}
            sub={w('reports.server.sub', 'مبيعات وفواتير وخزينة ومرتجعات للفترة المختارة، من صفوف السيرفر.')}
        >
            <div className="nq-switch nq-switch-three" role="tablist" aria-label={w('reports.server.range', 'الفترة')}>
                {(['today', 'week', 'month'] as Scope[]).map((id) => (
                    <button key={id} type="button" role="tab" aria-selected={scope === id} className={scope === id ? 'is-on' : ''} onClick={() => setScope(id)}>
                        {id === 'today' ? w('reports.server.today', 'النهاردة') : id === 'week' ? w('reports.server.week', 'آخر ٧ أيام') : w('reports.server.month', 'آخر ٣٠ يوم')}
                    </button>
                ))}
            </div>
            {dayProblem ? <p className="nq-note is-err">{dayProblem}</p> : null}
            {billsProblem ? <p className="nq-note is-err">{billsProblem}</p> : null}
            {cashProblem ? <p className="nq-note is-err">{cashProblem}</p> : null}
            {monthProblem ? <p className="nq-note is-err">{monthProblem}</p> : null}
            <ul className="nq-list">
                <li><span>{w('reports.server.count', 'فواتير')}</span><b>{cell(invoiceCounts ? invoiceCounts.live : null, false, false)}</b></li>
                <li><span>{w('reports.server.sales', 'المبيعات')}</span><b>{cell(sales, billsCapped && !monthMetrics)}</b></li>
                <li><span>{w('reports.server.pieces', 'قطع')}</span><b>{cell(pieces, billsCapped, false)}</b></li>
                <li><span>{w('reports.server.reversed', 'مرتجعات')}</span><b>{cell(reversedCount, false, false)}{reversedTotal !== null && reversedTotal > 0 ? ` · ${money(reversedTotal)}` : ''}</b></li>
                <li><span>{w('reports.server.cash_in', 'داخل الخزينة')}</span><b>{cell(cashIn, cashCapped && !monthMetrics)}</b></li>
                <li><span>{w('reports.server.cash_out', 'خارج الخزينة')}</span><b>{cell(cashOut, cashCapped && !monthMetrics)}</b></li>
            </ul>
            <ReportBar doc={serverDoc} note={w('reports.server.export_note', 'الملف والورقة من نفس أرقام الشاشة، ومن السيرفر.')} blocked={blockedReason} />
            <p className="nq-fine">{w('reports.server.note', 'القسم ده من السيرفر. الحضور والرواتب والورديات القديمة تحت في قسم منفصل، لأنها مش على السيرفر.')}</p>

            <LocalSection store={store} />
        </Panel>
    );
}

// القسم المحلي: بس اللي مالهوش مقابل على السيرفر — الحضور، الرواتب، والورديات
// اللي اتسجلت على الجهاز. مفيش مبيعات ولا فواتير ولا خزينة هنا، عشان ما يبقاش
// رقمين لنفس الحاجة على نفس الشاشة.
function LocalSection({ store }: { store: Store }) {
    const { lang, num, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const punches = store.books ? [] : store.ops.people.punches || [];
    const today = dayKey(Date.now());
    const todayPunches = punches.filter((row) => String(row.d || '').slice(0, 10) === today || String(row.s || '').slice(0, 10) === today);
    const staff = (store.ops.people.staff || []).filter((member) => member.active);
    const salaries = staff.filter((member) => (Number(member.salary) || 0) > 0);
    const oldShifts = (store.ops.front.shifts || []).filter((row) => row.closedAt);

    const empty = todayPunches.length === 0 && salaries.length === 0 && oldShifts.length === 0;

    return (
        <div className="nq-order-block">
            <p className="nq-label">{w('reports.local.title', 'بيانات محلية (مش على السيرفر)')}</p>
            <p className="nq-fine">{w('reports.local.sub', 'الأرقام دي على الجهاز ده بس، ومالهاش نسخة على السيرفر.')}</p>
            {empty ? (
                <p className="nq-sub">{w('reports.local.empty', 'مفيش بيانات محلية على الجهاز ده.')}</p>
            ) : (
                <ul className="nq-list">
                    {todayPunches.length > 0 ? (
                        <li>
                            <span>{w('reports.local.attendance', 'حضور النهاردة')}</span>
                            <b>{num(todayPunches.length)}</b>
                        </li>
                    ) : null}
                    {salaries.length > 0 ? (
                        <li>
                            <span>{w('reports.local.salaries', 'رواتب مسجلة على الجهاز')}</span>
                            <b>{num(salaries.length)}</b>
                        </li>
                    ) : null}
                    {oldShifts.length > 0 ? (
                        <li>
                            <span>{w('reports.local.shifts', 'ورديات قديمة على الجهاز')}</span>
                            <b>{num(oldShifts.length)}</b>
                        </li>
                    ) : null}
                </ul>
            )}
            {oldShifts.length > 0 ? (
                <ul className="nq-list">
                    {oldShifts.slice(0, 5).map((row) => (
                        <li key={row.id}>
                            <span>{day(row.openedAt)} {time(row.openedAt)}</span>
                            <b>{money(row.openingFloat || 0)}</b>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
