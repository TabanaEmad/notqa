// The reports themselves, as data. Every screen that shows numbers a shopkeeper
// might want on paper builds one of these and hands it to <ReportBar>, which
// turns it into an Excel file or a printed sheet. Because the paper, the file and
// the screen all read the same rows, a printed total cannot drift from the one on
// the phone.
//
// Nothing in this file stores anything or writes to the shop. It only reads the
// same ledgers the screens read.
//
// The sheet follows the language the shop picked, the same way the screen does:
// the words come from the dictionary, and every number, date and amount is
// written with that language's numerals. A shop on Arabic prints Arabic paper,
// and an English or Italian shop prints a sheet in its own words.

import { activeLang, formatDay as langDay, formatNumber, formatTime as langTime, translate } from './i18n';
import { storeWord } from '../i18n/store';
import type { InvoiceRow as ServerInvoiceRow } from './invoicesApi';
import type { CashEntryRow as ServerCashEntry } from './cashApi';
import type { Lang } from './i18n';
import { dayKey, lifetimeOf, balanceOf, daysSince, summaryOf, tierOf, tierLabel, roleLabel, todayKey } from './model';
import type { Customer, Entry } from './model';
import {
    CASH_LABEL,
    CASH_SIGN,
    CASH_KINDS,
    PAY_LABEL,
    agingOf,
    cashBalance,
    cashTotals,
    categoryTotals,
    dayLabel,
    dayReport,
    drawerBalance,
    invoiceLabel,
    itemStats,
    lowStock,
    monthLabel,
    monthKey,
    monthReport,
    netSalary,
    paidInMonth,
    advancesInMonth,
    deductionsInMonth,
    retailValue,
    shiftTotals,
    signedAmount,
    stockValue,
    supplierOwed,
    tieOut,
    totalOwed,
    monthTotals as attendanceTotals,
    dayLines,
} from './ops';
import { checkText } from './checks';
import { paidOnPart, partStatus, standingOf } from './installments';
import type { InstallmentPart, InstallmentPayment, InstallmentPlan } from './installments';
import type { CashKind, PayMethod } from './ops';
import { money } from './report';
import type { Cell, Money, ReportDoc } from './report';
import type { Store } from '../store';
import type { Shop } from './model';

const lang = (): Lang => activeLang();
// The sheet's word, its number, and its date, all in the shop's language.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(lang(), key, arabic, values);
// The few words the report needed that the app's dictionary does not carry.
const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang(), key, arabic, values);
const n = (value: number) => formatNumber(lang(), value);
const m = (value: number): Money => {
    const cell = money(value);
    return { num: cell.num, text: formatNumber(lang(), cell.num, { maximumFractionDigits: 2 }) };
};
const dayOf = (at: number) => langDay(lang(), at);
const timeOf = (at: number) => langTime(lang(), at);
const stampText = (at: number) => `${dayOf(at)} · ${timeOf(at)}`;
const payWord = (method: PayMethod) => tr(`labels.pay.${method}`, PAY_LABEL[method]);
const kindWord = (kind: CashKind) => tr(`labels.cash.${kind}`, CASH_LABEL[kind]);
const tierWord = (tier: 'basic' | 'silver' | 'gold') => tr(`labels.tier.${tier}`, tierLabel(tier));

// The block every report opens with: which shop, which branch, which day, and
// who printed it. A sheet found on a counter a week later still says where it
// came from.
function meta(store: Store, extra: string[] = []): string[] {
    const shop = store.data.shop;
    const lines = [`${shop.name}${shop.branch ? ` — ${shop.branch}` : ''}`, shop.area || ''].filter(Boolean);
    const role = tr(`role.${store.me.role}`, roleLabel(store.me.role));
    return [...lines, ...extra, tr('doc.meta.by', 'اللي طلعه: {name} ({role})', { name: store.me.name, role })];
}

const stamp = () => tr('doc.printed_at', 'اتطبع: {stamp}', { stamp: stampText(Date.now()) });

const foot = () =>
    tr('doc.foot.default', 'الأرقام دي من حركات البرنامج على الجهاز اللي فتح التقرير. مفيش ضريبة ولا تأمينات محسوبة، والمرتجعات بتتسجل كإلغاء.');

const totalLabel = () => tr('doc.total.label', 'الإجمالي');
const noValue = '—';

// ---------- the day, from the server ----------

// ملخص اللوحة لما أرقامها من السيرفر. الشاشة والنسخ والملف بيقروا الحاجات دي
// نفسها، فالورقة ما تختلفش عن الشاشة. أي رقم مالوش قراءة سيرفر وقتها بيتكتب
// «—» ومش بيتحوّل لصفر ولا لرقم من دفتر الجهاز.
export type ServerDayFigures = {
    day: string;
    sales: number;
    invoices: number;
    average: number;
    customers: number;
    // null يعني قراءة العملاء فشلت: مش صفر.
    newCustomers: number | null;
    card: number;
    walkIn: number;
    top: { amount: number; name: string } | null;
    yesterday: number;
    methods: { method: string; total: number; count: number }[];
    week: { day: string; sales: number }[];
    capped: boolean;
};

const orDash = (value: number | null) => (value === null ? noValue : value);

export function serverDayDoc(store: Store, figures: ServerDayFigures): ReportDoc {
    const at = new Date(`${figures.day}T12:00:00Z`).getTime();
    const total = figures.methods.reduce((sum, row) => sum + row.count, 0);
    return {
        file: `notqa-server-day-${figures.day}`,
        title: tr('doc.server_day.title', 'تقرير يوم {date} — من السيرفر', { date: dayOf(at) }),
        meta: meta(store, [tr('doc.day.day_line', 'اليوم: {day}', { day: dayLabel(figures.day, lang()) }), stamp()]),
        summary: [
            { label: tr('doc.server_day.sales', 'مبيعات'), value: m(figures.sales) },
            { label: tr('doc.server_day.invoices', 'عدد الفواتير'), value: m(figures.invoices) },
            { label: tr('doc.server_day.average', 'متوسط الفاتورة'), value: m(figures.average) },
            { label: tr('doc.server_day.customers', 'عملاء مختلفين'), value: m(figures.customers) },
            { label: tr('doc.server_day.new_customers', 'عملاء جداد'), value: figures.newCustomers === null ? noValue : m(figures.newCustomers) },
            { label: tr('doc.server_day.top', 'أعلى فاتورة'), value: figures.top ? m(figures.top.amount) : noValue },
            { label: tr('doc.server_day.yesterday', 'مبيعات إمبارح'), value: m(figures.yesterday) },
        ],
        tables: [
            {
                title: tr('doc.day.pay_title', 'المبيعات بطريقة الدفع'),
                head: [tr('doc.day.pay_head_method', 'طريقة الدفع'), tr('doc.day.pay_head_count', 'فواتير'), tr('doc.day.pay_head_amount', 'المبلغ (ج.م)')],
                rows: figures.methods.map((row) => [payWord(row.method as PayMethod), m(row.count), m(row.total)]),
                total: [totalLabel(), m(total), m(figures.sales)],
            },
            {
                title: tr('doc.server_day.card_split', 'كارت العميل والزوار'),
                head: [tr('doc.server_day.split_head', 'النوع'), tr('doc.server_day.split_amount', 'المبلغ (ج.م)')],
                rows: [
                    [tr('doc.server_day.card_sales', 'مبيعات كارت العميل'), m(figures.card)],
                    [tr('doc.server_day.walkin_sales', 'مبيعات زوار من غير كارت'), m(figures.walkIn)],
                ],
                total: [totalLabel(), m(figures.sales)],
            },
            {
                title: tr('doc.server_day.week', 'آخر ٧ أيام'),
                head: [tr('doc.server_day.week_head_day', 'اليوم'), tr('doc.server_day.week_head_amount', 'المبيعات (ج.م)')],
                rows: figures.week.map((row) => [dayLabel(row.day, lang()), m(row.sales)]),
            },
        ],
        notes: [
            tr('doc.server_day.source', 'كل رقم هنا من فواتير المحل على السيرفر، زي اللي على الشاشة بالحرف.'),
            tr('doc.server_day.dash', 'اللي مكتوب {dash} معناه إن القراءة مش متاحة دلوقتي، مش صفر.', { dash: noValue }),
            tr('doc.server_day.device_only', 'أرقام دفتر الجهاز (مستحق الموردين، المخزون، الحضور، صافي الشهر) مش في الملف ده.'),
        ],
        foot: tr('doc.server_day.foot', 'الأرقام دي من فواتير المحل على السيرفر. مفيش ضريبة ولا تأمينات محسوبة، والمرتجعات بتتسجل كإلغاء.'),
    };
}

// نص «انسخ ملخص اليوم» من نفس أرقام الشاشة. اللي مش متاح بيتكتب «—».
export function serverSummaryText(figures: ServerDayFigures, shop: Shop): string {
    const at = new Date(`${figures.day}T12:00:00Z`).getTime();
    return [
        `${shop.name} — ${dayOf(at)}`,
        `${tr('doc.server_day.sales', 'مبيعات')}: ${formatNumber(lang(), figures.sales)}`,
        `${tr('doc.server_day.invoices', 'عدد الفواتير')}: ${formatNumber(lang(), figures.invoices)}`,
        `${tr('doc.server_day.average', 'متوسط الفاتورة')}: ${formatNumber(lang(), figures.average)}`,
        `${tr('doc.server_day.new_customers', 'عملاء جداد')}: ${figures.newCustomers === null ? noValue : formatNumber(lang(), figures.newCustomers)}`,
        `${tr('doc.server_day.top', 'أعلى فاتورة')}: ${figures.top ? formatNumber(lang(), figures.top.amount) : noValue}`,
        ...(figures.capped
            ? [tr('doc.server_day.capped', 'الأرقام دي عينة: آخر ٧ أيام فيهم أكتر من {cap} فاتورة، فمش إجمالي الأسبوع.', { cap: formatNumber(lang(), 500) })]
            : []),
    ].join('\n');
}

// ---------- the day ----------

export function dayDoc(store: Store, day: string): ReportDoc {
    const earn = store.data.ledger.filter((entry) => entry.kind === 'earn');
    const report = dayReport(store.ops, earn, day);
    const loyalty = summaryOf(store.data, day);
    const checks = tieOut(store.ops, earn, day);
    const at = new Date(`${day}T12:00:00Z`).getTime();

    return {
        file: `notqa-day-${day}`,
        title: tr('doc.day.title', 'تقرير يوم {date}', { date: dayOf(at) }),
        meta: meta(store, [tr('doc.day.day_line', 'اليوم: {day}', { day: dayLabel(day, lang()) }), stamp()]),
        summary: [
            { label: tr('doc.day.summary_sales', 'مبيعات'), value: m(report.sales) },
            { label: tr('doc.day.summary_out', 'خارج'), value: m(report.cashOut) },
            { label: tr('doc.day.summary_net', 'صافي'), value: m(report.net) },
            { label: tr('doc.day.summary_invoices', 'عدد الفواتير'), value: m(report.salesCount) },
        ],
        tables: [
            {
                title: tr('doc.day.pay_title', 'المبيعات بطريقة الدفع'),
                head: [tr('doc.day.pay_head_method', 'طريقة الدفع'), tr('doc.day.pay_head_count', 'فواتير'), tr('doc.day.pay_head_amount', 'المبلغ (ج.م)')],
                rows: report.methods.map((row) => [payWord(row.method), m(row.count), m(row.total)]),
                total: [totalLabel(), m(report.methods.reduce((sum, row) => sum + row.count, 0)), m(report.sales)],
            },
            {
                title: tr('doc.day.cash_title', 'حركة الخزينة'),
                head: [tr('doc.day.cash_head_line', 'البند'), tr('doc.day.cash_head_amount', 'المبلغ (ج.م)')],
                rows: [
                    [tr('doc.day.cash_sales', 'مبيعات'), m(report.sales)],
                    [tr('doc.day.cash_other_in', 'إيراد تاني'), m(report.otherIn)],
                    [tr('doc.day.cash_expenses', 'مصروفات'), m(report.expenses)],
                    [tr('doc.day.cash_purchases', 'شراء مخزون'), m(report.purchases)],
                    [tr('doc.day.cash_suppliers', 'دفعات موردين'), m(report.supplierPayments)],
                    [tr('doc.day.cash_salaries', 'رواتب'), m(report.salaries)],
                    [tr('doc.day.cash_advances', 'سلف'), m(report.advances)],
                    [tr('doc.day.cash_draws', 'سحب شخصي'), m(report.draws)],
                    [tr('doc.day.cash_in', 'الداخل'), m(report.cashIn)],
                    [tr('doc.day.cash_out', 'الخارج'), m(report.cashOut)],
                ],
                total: [tr('doc.day.cash_net', 'صافي اليوم'), m(report.net)],
            },
            {
                title: tr('doc.day.loyalty_title', 'الولاء والعملاء'),
                head: [tr('doc.day.loyalty_head_line', 'البند'), tr('doc.day.loyalty_head_value', 'القيمة')],
                rows: [
                    [tr('doc.day.loyalty_visits', 'زيارات مسجلة'), m(loyalty.visits)],
                    [tr('doc.day.loyalty_new', 'عملاء جداد'), m(loyalty.newCustomers)],
                    [tr('doc.day.loyalty_rewards', 'مكافآت اتستبدلت'), m(loyalty.rewards)],
                    [tr('doc.day.loyalty_average', 'متوسط الفاتورة (ج.م)'), m(loyalty.average)],
                    [tr('doc.day.loyalty_points', 'نقاط اتصرفت'), m(loyalty.pointsIssued)],
                    [tr('doc.day.loyalty_stamps', 'أختام اتصرفت'), m(loyalty.stampsIssued)],
                ],
            },
            ...(report.categories.length
                ? [
                      {
                          title: tr('doc.day.cats_title', 'المصروفات بالبند'),
                          head: [tr('doc.day.cats_head_line', 'البند'), tr('doc.day.cats_head_times', 'مرات'), tr('doc.day.cats_head_amount', 'المبلغ (ج.م)')],
                          rows: report.categories.map((row) => [row.category, m(row.count), m(row.total)]),
                          total: [totalLabel(), m(report.categories.reduce((sum, row) => sum + row.count, 0)), m(report.expenses)],
                      },
                  ]
                : []),
            {
                title: tr('doc.day.checks_title', 'مطابقة الأرقام'),
                head: [tr('doc.day.checks_head_check', 'الفحص'), tr('doc.day.checks_head_result', 'النتيجة'), tr('doc.day.checks_head_detail', 'التفاصيل')],
                rows: checks.map((check) => {
                    const words = checkText(check, lang());
                    return [words.name, check.ok ? tr('doc.checks.ok', 'مطابق') : tr('doc.checks.not_ok', 'مش مطابق'), words.detail];
                }),
                note: tr('doc.day.checks_note', '{ok} من {all} فحوصات مطابقة.', { ok: n(checks.filter((check) => check.ok).length), all: n(checks.length) }),
            },
        ],
        foot: foot(),
    };
}

// ---------- the month ----------

export function monthDoc(store: Store, month: string): ReportDoc {
    const totals = monthReport(store.ops, month);
    const categories = categoryTotals(store.ops.cash, (entry) => dayKey(entry.at).startsWith(month));
    return {
        file: `notqa-month-${month}`,
        title: tr('doc.month.title', 'تقرير شهر {month}', { month: monthLabel(month, lang()) }),
        meta: meta(store, [tr('doc.month.month_line', 'الشهر: {month}', { month: monthLabel(month, lang()) }), stamp()]),
        summary: [
            { label: tr('doc.month.net', 'صافي الشهر'), value: m(totals.net) },
            { label: tr('doc.month.days', 'أيام فيها حركة'), value: m(totals.days.length) },
        ],
        tables: [
            {
                title: tr('doc.month.kinds_title', 'كل نوع حركة في الشهر'),
                head: [tr('doc.month.kinds_head_line', 'البند'), tr('doc.month.kinds_head_amount', 'المبلغ (ج.م)')],
                rows: CASH_KINDS.map((kind: CashKind) => [kindWord(kind), m(totals.totals[kind])]),
                total: [tr('doc.month.kinds_total', 'الصافي'), m(totals.net)],
            },
            ...(categories.length
                ? [
                      {
                          title: tr('doc.month.cats_title', 'المصروفات بالبند'),
                          head: [tr('doc.day.cats_head_line', 'البند'), tr('doc.day.cats_head_times', 'مرات'), tr('doc.day.cats_head_amount', 'المبلغ (ج.م)')],
                          rows: categories.map((row) => [row.category, m(row.count), m(row.total)]),
                          total: [totalLabel(), m(categories.reduce((sum, row) => sum + row.count, 0)), m(categories.reduce((sum, row) => sum + row.total, 0))],
                      },
                  ]
                : []),
            {
                title: tr('doc.month.daily_title', 'يوم بيوم'),
                head: [tr('doc.month.daily_head_day', 'اليوم'), tr('doc.month.daily_head_sales', 'مبيعات (ج.م)'), tr('doc.month.daily_head_net', 'صافي (ج.م)')],
                rows: totals.days.map((row) => [dayLabel(row.day, lang()), m(row.sales), m(row.net)]),
                total: [tr('doc.month.daily_total', 'إجمالي الشهر'), m(totals.days.reduce((sum, row) => sum + row.sales, 0)), m(totals.days.reduce((sum, row) => sum + row.net, 0))],
            },
        ],
        foot: foot(),
    };
}

// ---------- customers ----------

export function customersDoc(store: Store): ReportDoc {
    const rows = store.data.customers.map((customer) => {
        const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
        const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
        return { customer, life, balance, lastDays: life.lastAt === null ? null : daysSince(life.lastAt), tier: tierOf(life.spend, store.data.shop) };
    });
    const openPoints = rows.reduce((sum, row) => sum + row.balance.points, 0);
    const openStamps = rows.reduce((sum, row) => sum + row.balance.stamps, 0);
    const lapsed = rows.filter((row) => row.lastDays !== null && row.lastDays >= 30).sort((a, b) => (b.lastDays || 0) - (a.lastDays || 0));
    const days = (value: number) => tr('doc.customers.days', '{days} يوم', { days: n(value) });

    return {
        file: `notqa-customers-${todayKey()}`,
        title: tr('doc.customers.title', 'تقرير العملاء والولاء'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.customers.registered', 'عملاء مسجلين'), value: m(rows.length) },
            { label: tr('doc.customers.open_points', 'نقاط مفتوحة'), value: m(openPoints) },
            { label: tr('doc.customers.points_value', 'قيمة النقاط (ج.م)'), value: m(Math.round(openPoints * store.data.shop.pointValueEgp * 100) / 100) },
            { label: tr('doc.customers.open_stamps', 'أختام مفتوحة'), value: m(openStamps) },
        ],
        tables: [
            {
                title: tr('doc.customers.all_title', 'كل العملاء'),
                head: [
                    tr('doc.customers.head_customer', 'العميل'),
                    tr('doc.customers.head_phone', 'الموبايل'),
                    tr('doc.customers.head_tier', 'الفئة'),
                    tr('doc.customers.head_visits', 'زيارات'),
                    tr('doc.customers.head_spend', 'قيمة الشراء (ج.م)'),
                    tr('doc.customers.head_points', 'نقاط'),
                    tr('doc.customers.head_stamps', 'أختام'),
                    tr('doc.customers.head_last', 'آخر زيارة'),
                ],
                rows: rows
                    .slice()
                    .sort((a, b) => b.life.spend - a.life.spend)
                    .map((row) => [
                        row.customer.name,
                        row.customer.phone,
                        tierWord(row.tier),
                        n(row.life.visits),
                        m(row.life.spend),
                        n(row.balance.points),
                        n(row.balance.stamps),
                        row.lastDays === null ? noValue : days(row.lastDays),
                    ]),
            },
            ...(lapsed.length
                ? [
                      {
                          title: tr('doc.customers.lapsed_title', 'غايبين ٣٠ يوم أو أكتر'),
                          head: [
                              tr('doc.customers.head_customer', 'العميل'),
                              tr('doc.customers.head_phone', 'الموبايل'),
                              tr('doc.customers.lapsed_head_gone', 'غايب من'),
                              tr('doc.customers.lapsed_head_spend', 'قيمة شرائه (ج.م)'),
                              tr('doc.customers.lapsed_head_balance', 'رصيده'),
                          ],
                          rows: lapsed.map((row) => [
                              row.customer.name,
                              row.customer.phone,
                              days(row.lastDays || 0),
                              m(row.life.spend),
                              tr('doc.customers.lapsed_points', '{points} نقطة', { points: n(row.balance.points) }),
                          ]),
                      },
                  ]
                : []),
        ],
        notes: [tr('doc.customers.note', 'قيمة الشراء هي اللي لسه مسجلة على الجهاز؛ الحركات القديمة اللي اتشالت من التخزين بتتحسب في الرصيد مش في الزيارات.')],
        foot: foot(),
    };
}

// ---------- stock and suppliers ----------

export function stockDoc(store: Store): ReportDoc {
    const items = store.ops.stock.items.map((item) => ({ item, stats: itemStats(store.ops.stock, item) }));
    const aging = agingOf(store.ops.partners);
    const dead = items.filter((row) => row.stats.soldQty === 0);
    return {
        file: `notqa-stock-${todayKey()}`,
        title: tr('doc.stock.title', 'تقرير المخزون والموردين'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.stock.items', 'أصناف'), value: m(items.length) },
            { label: tr('doc.stock.value_cost', 'قيمة المخزون بتكلفة'), value: m(stockValue(store.ops.stock)) },
            { label: tr('doc.stock.value_retail', 'قيمته بسعر البيع'), value: m(retailValue(store.ops.stock)) },
            { label: tr('doc.stock.owed', 'مستحق للموردين'), value: m(totalOwed(store.ops.partners)) },
        ],
        tables: [
            {
                title: tr('doc.stock.stock_title', 'المخزون'),
                head: [
                    tr('doc.stock.head_item', 'الصنف'),
                    tr('doc.stock.head_code', 'الكود'),
                    tr('doc.stock.head_available', 'المتاح'),
                    tr('doc.stock.head_min', 'الحد الأدنى'),
                    tr('doc.stock.head_cost', 'التكلفة'),
                    tr('doc.stock.head_price', 'سعر البيع'),
                    tr('doc.stock.head_margin', 'الهامش %'),
                    tr('doc.stock.head_value', 'قيمة بتكلفة (ج.م)'),
                ],
                rows: items.map((row) => [
                    row.item.name,
                    row.item.sku,
                    n(row.item.qty),
                    n(row.item.minQty),
                    m(row.item.cost),
                    m(row.item.price),
                    n(row.stats.marginPct),
                    m(row.item.qty * row.item.cost),
                ]),
                total: [totalLabel(), '', '', '', '', '', '', m(stockValue(store.ops.stock))],
                note: tr('doc.stock.low_note', '{count} صنف تحت الحد الأدنى.', { count: n(lowStock(store.ops.stock).length) }),
            },
            {
                title: tr('doc.stock.sold_title', 'اللي اتباع'),
                head: [
                    tr('doc.stock.sold_head_item', 'الصنف'),
                    tr('doc.stock.sold_head_qty', 'اتباع (قطعة)'),
                    tr('doc.stock.sold_head_value', 'قيمة البيع (ج.م)'),
                    tr('doc.stock.sold_head_last', 'آخر بيع'),
                ],
                rows: items
                    .slice()
                    .sort((a, b) => b.stats.soldQty - a.stats.soldQty)
                    .filter((row) => row.stats.soldQty > 0)
                    .map((row) => [row.item.name, m(row.stats.soldQty), m(row.stats.soldValue), row.stats.lastSoldAt ? dayOf(row.stats.lastSoldAt) : noValue]),
            },
            ...(dead.length
                ? [
                      {
                          title: tr('doc.stock.dead_title', 'أصناف واقفة من غير أي بيع'),
                          head: [
                              tr('doc.stock.head_item', 'الصنف'),
                              tr('doc.stock.dead_head_available', 'المتاح'),
                              tr('doc.stock.dead_head_value', 'قيمة بتكلفة (ج.م)'),
                              tr('doc.stock.dead_head_since', 'من إمتى'),
                          ],
                          rows: dead.map((row) => [row.item.name, m(row.item.qty), m(row.item.qty * row.item.cost), dayOf(row.item.createdAt)]),
                      },
                  ]
                : []),
            {
                title: tr('doc.stock.aging_title', 'أعمار ديون الموردين'),
                head: [
                    tr('doc.stock.aging_head_supplier', 'المورد'),
                    tr('doc.stock.aging_head_late', 'متأخر (ج.م)'),
                    tr('doc.stock.aging_head_30', 'خلال ٣٠ يوم'),
                    tr('doc.stock.aging_head_7', 'خلال ٧ أيام'),
                    tr('doc.stock.aging_head_current', 'لسه'),
                    tr('doc.stock.aging_head_total', 'الإجمالي (ج.م)'),
                ],
                rows: aging.map((row) => [row.name, m(row.late), m(row.late30), m(row.due7), m(row.current), m(row.total)]),
                total: [totalLabel(), '', '', '', '', m(aging.reduce((sum, row) => sum + row.total, 0))],
            },
        ],
        foot: foot(),
    };
}

export function suppliersDoc(store: Store): ReportDoc {
    const aging = agingOf(store.ops.partners);
    const docs = store.ops.partners.docs.slice().sort((a, b) => b.at - a.at).slice(0, 200);
    const name = (supplierId: string) => (store.ops.partners.suppliers.find((item) => item.id === supplierId) || { name: noValue }).name;
    return {
        file: `notqa-suppliers-${todayKey()}`,
        title: tr('doc.suppliers.title', 'تقرير الموردين والديون'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.suppliers.count', 'موردين'), value: m(store.ops.partners.suppliers.length) },
            { label: tr('doc.suppliers.owed', 'إجمالي المستحق'), value: m(totalOwed(store.ops.partners)) },
            ...(!store.books ? [{ label: tr('doc.suppliers.cash', 'رصيد الخزينة'), value: m(cashBalance(store.ops.cash)) }] : []),
        ],
        tables: [
            {
                title: tr('doc.suppliers.balances_title', 'أرصدة الموردين'),
                head: [
                    tr('doc.suppliers.head_supplier', 'المورد'),
                    tr('doc.suppliers.head_phone', 'الموبايل'),
                    tr('doc.suppliers.head_kind', 'النوع'),
                    tr('doc.suppliers.head_owed', 'المستحق (ج.م)'),
                    tr('doc.suppliers.head_late', 'متأخر'),
                    tr('doc.suppliers.head_30', 'خلال ٣٠'),
                    tr('doc.suppliers.head_7', 'خلال ٧'),
                    tr('doc.suppliers.head_current', 'لسه'),
                ],
                rows: store.ops.partners.suppliers.map((supplier) => {
                    const row = aging.find((item) => item.supplierId === supplier.id);
                    return [
                        supplier.name,
                        supplier.phone,
                        supplier.kind,
                        m(supplierOwed(store.ops.partners, supplier.id)),
                        m(row ? row.late : 0),
                        m(row ? row.late30 : 0),
                        m(row ? row.due7 : 0),
                        m(row ? row.current : 0),
                    ];
                }),
                total: [totalLabel(), '', '', m(totalOwed(store.ops.partners)), '', '', '', ''],
            },
            {
                title: tr('doc.suppliers.moves_title', 'آخر الحركات'),
                head: [
                    tr('doc.suppliers.head_date', 'التاريخ'),
                    tr('doc.suppliers.head_supplier', 'المورد'),
                    tr('doc.suppliers.head_kind', 'النوع'),
                    tr('doc.suppliers.head_amount', 'المبلغ (ج.م)'),
                    tr('doc.suppliers.head_note', 'ملاحظة'),
                ],
                rows: docs.map((doc) => [
                    dayOf(doc.at),
                    name(doc.supplierId),
                    doc.kind === 'invoice' ? tr('doc.suppliers.invoice', 'فاتورة') : tr('doc.suppliers.payment', 'دفعة'),
                    m(doc.amount),
                    doc.note || '',
                ]),
            },
        ],
        foot: foot(),
    };
}

// ---------- people ----------

export function staffDoc(store: Store, month: string): ReportDoc {
    const staff = store.ops.people.staff;
    const payroll = staff.reduce((sum, member) => sum + member.salary, 0);
    const paid = staff.reduce((sum, member) => sum + paidInMonth(store.ops.people, member.id, month), 0);
    return {
        file: `notqa-staff-${month}`,
        title: tr('doc.staff.title', 'رواتب وحضور {month}', { month: monthLabel(month, lang()) }),
        meta: meta(store, [tr('doc.month.month_line', 'الشهر: {month}', { month: monthLabel(month, lang()) }), stamp()]),
        summary: [
            { label: tr('doc.staff.payroll_total', 'إجمالي المرتبات'), value: m(payroll) },
            { label: tr('doc.staff.paid', 'اتقبض'), value: m(paid) },
            { label: tr('doc.staff.count', 'موظفين'), value: m(staff.length) },
        ],
        tables: [
            {
                title: tr('doc.staff.payroll_title', 'كشف المرتبات'),
                head: [
                    tr('doc.staff.head_name', 'الموظف'),
                    tr('doc.staff.head_job', 'الوظيفة'),
                    tr('doc.staff.head_base', 'الأساس (ج.م)'),
                    tr('doc.staff.head_advance', 'سلف (ج.م)'),
                    tr('doc.staff.head_deduction', 'خصم (ج.م)'),
                    tr('doc.staff.head_paid', 'اتقبض (ج.م)'),
                    tr('doc.staff.head_left', 'المتبقي (ج.م)'),
                ],
                rows: staff.map((member) => [
                    member.name,
                    member.job,
                    m(member.salary),
                    m(advancesInMonth(store.ops.people, member.id, month)),
                    m(deductionsInMonth(store.ops.people, member.id, month)),
                    m(paidInMonth(store.ops.people, member.id, month)),
                    m(netSalary(store.ops.people, member, month)),
                ]),
                total: [totalLabel(), '', m(payroll), '', '', m(paid), ''],
            },
            {
                title: tr('doc.staff.attendance_title', 'ملخص الحضور'),
                head: [
                    tr('doc.staff.head_name', 'الموظف'),
                    tr('doc.staff.head_days', 'أيام مسجلة'),
                    tr('doc.staff.head_late', 'تأخير (دقيقة)'),
                    tr('doc.staff.head_overtime', 'إضافي (دقيقة)'),
                    tr('doc.staff.head_missing_out', 'أيام من غير انصراف'),
                ],
                rows: staff.map((member) => {
                    const totals = attendanceTotals(dayLines(store.ops.people, member, month));
                    return [member.name, m(totals.days), m(totals.late), m(totals.overtime), m(totals.missingOut)];
                }),
            },
        ],
        notes: [tr('doc.staff.note', 'الغياب مش محسوب: اليوم اللي من غير تسجيل بيظهر كصفر مش كغياب.')],
        foot: foot(),
    };
}

export function attendanceDoc(store: Store, month: string): ReportDoc {
    const rows: Cell[][] = [];
    const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    for (const member of store.ops.people.staff) {
        for (const line of dayLines(store.ops.people, member, month)) {
            rows.push([
                member.name,
                dayLabel(line.day, lang()),
                line.inMin === null ? noValue : n(Number(clock(line.inMin).split(':')[0])) + ':' + n(Number(clock(line.inMin).split(':')[1])),
                line.outMin === null ? noValue : n(Number(clock(line.outMin).split(':')[0])) + ':' + n(Number(clock(line.outMin).split(':')[1])),
                n(line.late),
                n(line.overtime),
            ]);
        }
    }
    return {
        file: `notqa-attendance-${month}`,
        title: tr('doc.attendance.title', 'حضور {month}', { month: monthLabel(month, lang()) }),
        meta: meta(store, [tr('doc.month.month_line', 'الشهر: {month}', { month: monthLabel(month, lang()) }), stamp()]),
        tables: [
            {
                title: tr('doc.attendance.all_title', 'كل التسجيلات'),
                head: [
                    tr('doc.attendance.head_name', 'الموظف'),
                    tr('doc.attendance.head_day', 'اليوم'),
                    tr('doc.attendance.head_in', 'الحضور'),
                    tr('doc.attendance.head_out', 'الانصراف'),
                    tr('doc.attendance.head_late', 'تأخير (دقيقة)'),
                    tr('doc.attendance.head_overtime', 'إضافي (دقيقة)'),
                ],
                rows,
                note: rows.length ? undefined : tr('doc.attendance.empty', 'مفيش تسجيلات حضور في الشهر ده.'),
            },
        ],
        foot: foot(),
    };
}

// ---------- the counter ----------

// `server` is the shop's own book read from the server (listInvoices). When it is
// given, the paper is built from it — a delivery sale is written on the server and
// never on the device, so the device's book alone would print a total that is
// missing those sales. Without it the function behaves exactly as before.
// A sale that is still on the device and has not reached the server yet. The
// screen builds these from the upload queue (pendingSales in sync.ts), so a paper
// printed before the queue drains is still complete — and every row says which of
// the two books it came from.
export type PendingInvoice = {
    id: string;
    at: number;
    customerName?: string;
    total: number;
    method?: string;
    lines?: { description: string; qty: number }[];
};

export function invoicesDoc(store: Store, day?: string, server?: ServerInvoiceRow[], pending?: PendingInvoice[]): ReportDoc {
    if (server || pending) return invoicesDocFromServer(store, server || [], day, pending || []);
    const invoices = store.ops.front.invoices.filter((invoice) => (day ? dayKey(invoice.at) === day : true)).slice(0, 300);
    const live = invoices.filter((invoice) => !invoice.voidedAt);
    const byMethod = (['cash', 'wallet', 'card'] as PayMethod[]).map((method) => {
        const rows = live.filter((invoice) => invoice.method === method);
        return { method, count: rows.length, total: rows.reduce((sum, invoice) => sum + invoice.total, 0) };
    });
    const at = day ? new Date(`${day}T12:00:00Z`).getTime() : 0;
    return {
        file: `notqa-invoices-${day || todayKey()}`,
        title: day ? tr('doc.invoices.title_day', 'فواتير {date}', { date: dayOf(at) }) : tr('doc.invoices.title_all', 'سجل الفواتير'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.invoices.count', 'فواتير'), value: m(live.length) },
            { label: tr('doc.invoices.total', 'إجمالي'), value: m(live.reduce((sum, invoice) => sum + invoice.total, 0)) },
            { label: tr('doc.invoices.voided', 'ملغية'), value: m(invoices.length - live.length) },
        ],
        tables: [
            {
                title: tr('doc.invoices.by_method', 'الإجمالي بطريقة الدفع'),
                head: [tr('doc.day.pay_head_method', 'طريقة الدفع'), tr('doc.day.pay_head_count', 'فواتير'), tr('doc.day.pay_head_amount', 'المبلغ (ج.م)')],
                rows: byMethod.map((row) => [payWord(row.method), m(row.count), m(row.total)]),
                total: [totalLabel(), m(byMethod.reduce((sum, row) => sum + row.count, 0)), m(byMethod.reduce((sum, row) => sum + row.total, 0))],
            },
            {
                title: tr('doc.invoices.list_title', 'الفواتير'),
                head: [
                    tr('doc.invoices.head_number', 'رقم الفاتورة'),
                    tr('doc.invoices.head_time', 'الوقت'),
                    tr('doc.invoices.head_customer', 'العميل'),
                    tr('doc.invoices.head_lines', 'أصناف'),
                    tr('doc.invoices.head_total', 'الإجمالي (ج.م)'),
                    tr('doc.invoices.head_method', 'الدفع'),
                    tr('doc.invoices.head_state', 'الحالة'),
                    tr('doc.invoices.head_cashier', 'الكاشير'),
                ],
                rows: invoices.map((invoice) => [
                    invoiceLabel(invoice),
                    `${dayOf(invoice.at)} ${timeOf(invoice.at)}`,
                    invoice.customerName || tr('doc.invoices.guest', 'زائر'),
                    n(invoice.lines.reduce((sum, line) => sum + line.qty, 0)),
                    m(invoice.total),
                    payWord(invoice.method),
                    invoice.voidedAt ? tr('doc.invoices.voided_reason', 'ملغية — {reason}', { reason: invoice.voidReason || '' }) : tr('doc.invoices.valid', 'سارية'),
                    invoice.by,
                ]),
            },
        ],
        foot: foot(),
    };
}

export function invoiceDoc(store: Store, invoice: { number: number; at: number; customerName?: string; lines: { name: string; qty: number; price: number }[]; subtotal: number; discount: number; total: number; method: PayMethod; by: string; note?: string; voidedAt?: number; voidReason?: string; id: string }): ReportDoc {
    const shop = store.data.shop;
    const info = shop;
    return {
        file: `notqa-invoice-${invoice.number}`,
        title: tr('doc.invoice.title', 'فاتورة {number}', { number: n(invoice.number) }),
        meta: [
            shop.name,
            shop.area || '',
            tr('doc.invoice.date_line', 'التاريخ: {date} {time}', { date: dayOf(invoice.at), time: timeOf(invoice.at) }),
            tr('doc.invoice.cashier_line', 'الكاشير: {name}', { name: invoice.by }),
        ],
        summary: [
            { label: tr('doc.invoice.customer', 'العميل'), value: invoice.customerName || tr('doc.invoices.guest', 'زائر') },
            { label: tr('doc.invoice.method', 'طريقة الدفع'), value: payWord(invoice.method) },
            { label: tr('doc.invoice.state', 'الحالة'), value: invoice.voidedAt ? tr('doc.invoices.voided_reason', 'ملغية — {reason}', { reason: invoice.voidReason || '' }) : tr('doc.invoices.valid', 'سارية') },
        ],
        tables: [
            {
                title: tr('doc.invoice.items_title', 'الأصناف'),
                head: [tr('doc.invoice.head_item', 'الصنف'), tr('doc.invoice.head_qty', 'الكمية'), tr('doc.invoice.head_price', 'السعر (ج.م)'), tr('doc.invoice.head_total', 'الإجمالي (ج.م)')],
                rows: invoice.lines.map((line) => [line.name, m(line.qty), m(line.price), m(line.qty * line.price)]),
                total: ['', '', tr('doc.invoice.paid_total', 'الإجمالي المدفوع'), m(invoice.total)],
            },
            {
                head: [tr('doc.invoice.head_line', 'البند'), tr('doc.invoice.head_total', 'المبلغ (ج.م)')],
                rows: [
                    [tr('doc.invoice.subtotal', 'المجموع'), m(invoice.subtotal)],
                    [tr('doc.invoice.discount', 'الخصم'), m(invoice.discount)],
                    [tr('doc.invoice.total', 'الإجمالي'), m(invoice.total)],
                ],
            },
        ],
        notes: [invoice.note ? tr('doc.invoice.note_line', 'ملاحظة: {note}', { note: invoice.note }) : '', info.invoiceFooter || tr('doc.invoice.footer_default', 'شكراً لزيارتك — {shop}', { shop: shop.name })].filter(Boolean),
        foot: `${shop.name}${info.phone ? ` · ${info.phone}` : ''}${info.address ? ` · ${info.address}` : ''}`,
    };
}

// `server` is the till read from the server (listCashEntries). Given, the paper is
// built from those rows instead of the device's book.
export function cashDoc(store: Store, month?: string, server?: ServerCashEntry[]): ReportDoc {
    if (server) return cashDocFromServer(store, server, month);
    const book = store.ops.cash;
    const entries = book.entries.filter((entry) => (month ? monthKey(entry.at) === month : true)).slice(0, 300);
    const totals = cashTotals(book, (entry) => (month ? monthKey(entry.at) === month : true));
    return {
        file: `notqa-cash-${month || todayKey()}`,
        title: month ? tr('doc.cash.title_month', 'خزينة {month}', { month: monthLabel(month, lang()) }) : tr('doc.cash.title_all', 'دفتر الخزينة'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.cash.balance', 'رصيد الخزينة'), value: m(cashBalance(book)) },
            { label: tr('doc.cash.drawer', 'في الدرج (كاش)'), value: m(drawerBalance(book)) },
            { label: tr('doc.cash.in', 'داخل'), value: m(totals.in) },
            { label: tr('doc.cash.out', 'خارج'), value: m(totals.out) },
        ],
        tables: [
            {
                title: tr('doc.cash.moves_title', 'الحركات'),
                head: [
                    tr('doc.cash.head_date', 'التاريخ'),
                    tr('doc.cash.head_kind', 'النوع'),
                    tr('doc.cash.head_statement', 'البيان'),
                    tr('doc.cash.head_category', 'البند'),
                    tr('doc.cash.head_amount', 'المبلغ (ج.م)'),
                    tr('doc.cash.head_by', 'اللي سجّلها'),
                ],
                rows: entries.map((entry) => [
                    `${dayOf(entry.at)} ${timeOf(entry.at)}`,
                    kindWord(entry.kind),
                    entry.note,
                    entry.category || '',
                    m(signedAmount(entry)),
                    entry.by,
                ]),
                total: ['', '', '', tr('doc.cash.net', 'الصافي'), m(entries.reduce((sum, entry) => sum + signedAmount(entry), 0)), ''],
            },
        ],
        foot: foot(),
    };
}

export function shiftsDoc(store: Store): ReportDoc {
    const shifts = store.ops.front.shifts.slice(0, 60);
    return {
        file: `notqa-shifts-${todayKey()}`,
        title: tr('doc.shifts.title', 'الورديات'),
        meta: meta(store, [stamp()]),
        tables: [
            {
                title: tr('doc.shifts.all_title', 'كل الورديات'),
                head: [
                    tr('doc.shifts.head_opened', 'فتحت'),
                    tr('doc.shifts.head_opened_by', 'اللي فتحها'),
                    tr('doc.shifts.head_float', 'العهدة (ج.م)'),
                    tr('doc.shifts.head_closed', 'اتقفلت'),
                    tr('doc.shifts.head_closed_by', 'اللي قفلها'),
                    tr('doc.shifts.head_counted', 'العدّ (ج.م)'),
                    tr('doc.shifts.head_expected', 'المتوقع (ج.م)'),
                    tr('doc.shifts.head_diff', 'الفرق (ج.م)'),
                ],
                rows: shifts.map((shift) => {
                    const totals = shiftTotals(store.ops.cash, shift);
                    return [
                        `${dayOf(shift.openedAt)} ${timeOf(shift.openedAt)}`,
                        shift.openedBy,
                        m(shift.openingFloat),
                        shift.closedAt ? `${dayOf(shift.closedAt)} ${timeOf(shift.closedAt)}` : tr('doc.shifts.open', 'مفتوحة'),
                        shift.closedBy || noValue,
                        shift.counted === undefined ? noValue : m(shift.counted),
                        m(totals.expected),
                        shift.counted === undefined ? noValue : m(shift.counted - totals.expected),
                    ];
                }),
                note: tr('doc.shifts.note', 'الفرق بالسالب معناه الدرج ناقص، وبالموجب زيادة.'),
            },
        ],
        foot: foot(),
    };
}

export function messagesDoc(store: Store): ReportDoc {
    const log = store.ops.front.messages.slice(0, 200);
    return {
        file: `notqa-messages-${todayKey()}`,
        title: tr('doc.messages.title', 'الرسايل الجاهزة'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.messages.batches', 'دفعات'), value: m(log.length) },
            { label: tr('doc.messages.messages', 'رسايل'), value: m(log.reduce((sum, item) => sum + item.count, 0)) },
            { label: tr('doc.messages.cost', 'تكلفة تقديرية'), value: m(log.reduce((sum, item) => sum + item.cost, 0)) },
        ],
        tables: [
            {
                title: tr('doc.messages.log_title', 'السجل'),
                head: [
                    tr('doc.messages.head_date', 'التاريخ'),
                    tr('doc.messages.head_template', 'القالب'),
                    tr('doc.messages.head_count', 'عدد'),
                    tr('doc.messages.head_cost', 'التكلفة (ج.م)'),
                    tr('doc.messages.head_by', 'اللي عملها'),
                ],
                rows: log.map((item) => [`${dayOf(item.at)} ${timeOf(item.at)}`, item.label, m(item.count), m(item.cost), item.by]),
            },
        ],
        notes: [tr('doc.messages.note', 'الرسايل بتتجهز هنا وبتتبعت من واتساب المحل. البرنامج مش بيسجل إنها اتوصلت، بيسجل إنها اتجهزت.')],
        foot: foot(),
    };
}

export function customerDoc(store: Store, customer: Customer): ReportDoc {
    const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
    const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
    const tier = tierOf(life.spend, store.data.shop);
    const entries: Entry[] = store.data.ledger.filter((entry) => entry.customerId === customer.id).slice(0, 200);
    return {
        file: `notqa-customer-${customer.code}-${todayKey()}`,
        title: tr('doc.customer.title', 'كشف حساب {name}', { name: customer.name }),
        meta: meta(store, [
            tr('doc.customer.code_line', 'الكود: {code}', { code: customer.code }),
            tr('doc.customer.phone_line', 'الموبايل: {phone}', { phone: customer.phone }),
            stamp(),
        ]),
        summary: [
            { label: tr('doc.customer.points', 'النقاط'), value: m(balance.points) },
            { label: tr('doc.customer.stamps', 'الأختام'), value: m(balance.stamps) },
            { label: tr('doc.customer.spend', 'قيمة الشراء'), value: m(life.spend) },
            { label: tr('doc.customer.visits', 'الزيارات'), value: m(life.visits) },
            { label: tr('doc.customer.tier', 'الفئة'), value: tierWord(tier) },
            { label: tr('doc.customer.last', 'آخر زيارة'), value: life.lastAt ? dayOf(life.lastAt) : noValue },
        ],
        tables: [
            {
                title: tr('doc.customer.moves_title', 'الحركات'),
                head: [
                    tr('doc.customer.head_date', 'التاريخ'),
                    tr('doc.customer.head_kind', 'النوع'),
                    tr('doc.customer.head_points', 'نقاط'),
                    tr('doc.customer.head_stamps', 'أختام'),
                    tr('doc.customer.head_amount', 'المبلغ (ج.م)'),
                    tr('doc.customer.head_by', 'اللي سجلها'),
                ],
                rows: entries.map((entry) => [
                    `${dayOf(entry.at)} ${timeOf(entry.at)}`,
                    entry.kind === 'earn'
                        ? tr('doc.customer.buy', 'شراء')
                        : entry.kind === 'redeem'
                          ? entry.reward
                              ? tr('doc.customer.reward', 'مكافأة — {name}', { name: entry.reward })
                              : w('doc.customer.reward_plain', 'مكافأة')
                          : tr('doc.customer.undo', 'تراجع'),
                    n(entry.points),
                    n(entry.stamps),
                    entry.amount === undefined ? noValue : m(entry.amount),
                    entry.by,
                ]),
            },
        ],
        foot: foot(),
    };
}

// One small helper the dev console and the branch list use: a branch summary as
// a table, so the project owner can hand a shop its own file.
export function branchesDoc(rows: { name: string; area: string; owner: string; phone: string; cashier: string; state: string }[]): ReportDoc {
    return {
        file: `notqa-branches-${todayKey()}`,
        title: tr('doc.branches.title', 'الفروع والحسابات'),
        meta: [stamp()],
        tables: [
            {
                title: tr('doc.branches.branches_title', 'الفروع'),
                head: [
                    tr('doc.branches.head_branch', 'الفرع'),
                    tr('doc.branches.head_area', 'المنطقة'),
                    tr('doc.branches.head_owner', 'صاحب المحل'),
                    tr('doc.branches.head_phone', 'الموبايل'),
                    tr('doc.branches.head_cashier', 'الكاشير'),
                    tr('doc.branches.head_password_state', 'حالة كلمة السر'),
                ],
                rows: rows.map((row) => [row.name, row.area, row.owner, row.phone, row.cashier, row.state]),
            },
        ],
        foot: tr('doc.branches.foot', 'الملف ده فيه أسماء وأرقام بس. كلمات السر متخزنة مشفرة، ومش موجودة في أي ملف بيطلع من البرنامج.'),
    };
}

// ---------- the instalments ----------

// A due date as it is written on paper: the same day, month and year the shop
// says out loud, in the shop's numerals. A due date is a calendar day, not a
// moment, so it never carries a time or a timezone.
const plain = (value: number) => formatNumber(lang(), value, { useGrouping: false });
const dueText = (day: string) => `${plain(Number(day.slice(8, 10)))}/${plain(Number(day.slice(5, 7)))}/${plain(Number(day.slice(0, 4)))}`;

const partWord = (status: 'paid' | 'late' | 'due' | 'upcoming') =>
    status === 'paid'
        ? tr('doc.inst.part_paid', 'خلص')
        : status === 'late'
          ? tr('doc.inst.part_late', 'متأخر')
          : status === 'due'
            ? tr('doc.inst.part_due', 'مستحق النهاردة')
            : tr('doc.inst.part_soon', 'لسه جاي');

const planWord = (status: 'open' | 'done' | 'cancelled') =>
    status === 'open'
        ? tr('doc.inst.plan_open', 'مفتوحة')
        : status === 'done'
          ? tr('doc.inst.plan_done', 'خلصت')
          : tr('doc.inst.plan_cancelled', 'ملغية');

// The instalments book on paper: one line per plan with what is paid, what is
// left and what is late, then the parts themselves so the shop can follow a
// customer who comes in to pay. It reads the same rows the tab shows, so the
// sheet and the screen cannot disagree.
export function installmentsDoc(
    store: Store,
    plans: InstallmentPlan[],
    parts: InstallmentPart[],
    payments: InstallmentPayment[],
    today: string,
): ReportDoc {
    const live = plans.filter((plan) => plan.status !== 'cancelled');
    const byPlan = new Map<string, InstallmentPart[]>();
    for (const part of parts) {
        const list = byPlan.get(part.planId) || [];
        list.push(part);
        byPlan.set(part.planId, list);
    }
    for (const list of byPlan.values()) list.sort((a, b) => a.seq - b.seq);

    const rows = live.map((plan) => {
        const mine = byPlan.get(plan.id) || [];
        const standing = standingOf(plan, mine, payments, today);
        return { plan, mine, standing };
    });

    const left = rows.reduce((sum, row) => sum + row.standing.remaining, 0);
    const late = rows.reduce((sum, row) => sum + row.standing.late, 0);
    const thisMonth = rows.reduce((sum, row) => sum + row.standing.dueThisMonth, 0);
    const open = rows.filter((row) => row.standing.remaining > 0.005).length;

    // Every part still owed, with the day it is due kept as the sort key: the
    // written date is the shop's numerals and cannot be sorted as text.
    const due: { dueOn: string; cells: Cell[] }[] = [];
    for (const row of rows) {
        for (const part of row.mine) {
            const status = partStatus(part, payments, today);
            if (status === 'paid') continue;
            const paidPart = Math.min(paidOnPart(part.id, payments), part.amount);
            const leftPart = Math.max(0, Math.round((part.amount - paidPart) * 100) / 100);
            due.push({
                dueOn: part.dueOn,
                cells: [
                    row.plan.customerName || noValue,
                    // Written with a word, not "2 / 4": in a right-to-left line the
                    // two numbers swap places around a slash and read backwards.
                    tr('doc.inst.part_of', '{seq} من {total}', { seq: plain(part.seq), total: plain(row.mine.length) }),
                    dueText(part.dueOn),
                    m(part.amount),
                    m(paidPart),
                    m(leftPart),
                    partWord(status),
                ],
            });
        }
    }
    // Oldest due date first: the order the shop works through when people come in.
    due.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    const owed = due.map((item) => item.cells);
    const owedTotal = Math.round(due.reduce((sum, item) => sum + (item.cells[5] as Money).num, 0) * 100) / 100;

    return {
        file: `notqa-instalments-${today}`,
        title: tr('doc.inst.title', 'الأقساط'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.inst.sum_open', 'خطط عليها فلوس'), value: n(open) },
            { label: tr('doc.inst.sum_left', 'المتبقي كله'), value: m(left) },
            { label: tr('doc.inst.sum_late', 'المتأخر'), value: m(late) },
            { label: tr('doc.inst.sum_month', 'المستحق الشهر ده'), value: m(thisMonth) },
        ],
        tables: [
            {
                title: tr('doc.inst.plans_title', 'الخطط'),
                head: [
                    tr('doc.inst.head_customer', 'العميل'),
                    tr('doc.inst.head_total', 'الإجمالي'),
                    tr('doc.inst.head_down', 'المقدم'),
                    tr('doc.inst.head_paid', 'المدفوع'),
                    tr('doc.inst.head_left', 'المتبقي'),
                    tr('doc.inst.head_late', 'متأخر'),
                    tr('doc.inst.head_next', 'القسط الجاي'),
                    tr('doc.inst.head_next_date', 'تاريخه'),
                    tr('doc.inst.head_state', 'الحالة'),
                ],
                rows: rows.map((row) => [
                    row.plan.customerName || noValue,
                    m(row.plan.total),
                    m(row.plan.downPayment),
                    m(row.standing.paid),
                    m(row.standing.remaining),
                    m(row.standing.late),
                    row.standing.nextDueOn ? m(row.standing.nextDueAmount) : noValue,
                    row.standing.nextDueOn ? dueText(row.standing.nextDueOn) : noValue,
                    row.standing.remaining > 0.005 ? planWord(row.plan.status === 'done' ? 'done' : 'open') : planWord('done'),
                ]),
                total: [
                    totalLabel(),
                    m(rows.reduce((sum, row) => sum + row.plan.total, 0)),
                    m(rows.reduce((sum, row) => sum + row.plan.downPayment, 0)),
                    m(rows.reduce((sum, row) => sum + row.standing.paid, 0)),
                    m(left),
                    m(late),
                    '',
                    '',
                    '',
                ],
                note: tr('doc.inst.plans_note', 'المدفوع فيه المقدم. المتبقي هو الإجمالي ناقص اللي اتدفع، والمتأخر هو اللي عدى تاريخه ولسه عليه فلوس.'),
            },
            {
                title: tr('doc.inst.parts_title', 'الأقساط اللي لسه عليها فلوس'),
                head: [
                    tr('doc.inst.head_customer', 'العميل'),
                    tr('doc.inst.head_part', 'القسط'),
                    tr('doc.inst.head_due', 'الاستحقاق'),
                    tr('doc.inst.head_amount', 'المبلغ'),
                    tr('doc.inst.head_paid_part', 'اتدفع منه'),
                    tr('doc.inst.head_left_part', 'الباقي'),
                    tr('doc.inst.head_state', 'الحالة'),
                ],
                rows: owed.slice(0, 300),
                total: [totalLabel(), '', '', '', '', m(owedTotal), ''],
                note: owed.length > 300 ? tr('doc.inst.parts_more', 'الورقة فيها أول {count} قسط. الباقي على الشاشة.', { count: n(owed.length - 300) }) : undefined,
            },
        ],
        foot: tr('doc.inst.foot', 'الأرقام دي من خطط الأقساط المسجلة على السيرفر. القسط بيتحسب مدفوع لما اللي اتدفع عليه يغطي مبلغه، والدفع بيسجل حركة في الخزينة.'),
    };
}

// ---------- the same two papers, from the server's rows ----------

function serverPayMethod(method: string): PayMethod {
    const value = (method || '').toLowerCase();
    if (value === 'wallet') return 'wallet';
    if (value === 'card') return 'card';
    return 'cash';
}

function invoicesDocFromServer(store: Store, rows: ServerInvoiceRow[], day?: string, pending: PendingInvoice[] = []): ReportDoc {
    const voidStates = ['void', 'reversed', 'cancelled', 'canceled'];
    const fromServer = rows.filter((row) => (day ? dayKey(row.issuedAt) === day : true));
    const fromDevice = pending.filter((row) => (day ? dayKey(row.at) === day : true));
    const invoices = fromServer;
    const live = fromServer.filter((invoice) => !voidStates.includes((invoice.status || '').toLowerCase()));
    const serverLabel = tr('doc.invoices.source_server', 'السيرفر');
    const deviceLabel = tr('doc.invoices.source_device', 'لسه مارفعش');
    const byMethod = (['cash', 'wallet', 'card'] as PayMethod[]).map((method) => {
        const mine = live.filter((invoice) => serverPayMethod(invoice.paymentMethod) === method);
        const waiting = fromDevice.filter((invoice) => serverPayMethod(invoice.method || '') === method);
        return {
            method,
            count: mine.length + waiting.length,
            total: mine.reduce((sum, invoice) => sum + invoice.total, 0) + waiting.reduce((sum, invoice) => sum + invoice.total, 0),
        };
    });
    const at = day ? new Date(`${day}T12:00:00Z`).getTime() : 0;
    return {
        file: `notqa-invoices-${day || todayKey()}`,
        title: day ? tr('doc.invoices.title_day', 'فواتير {date}', { date: dayOf(at) }) : tr('doc.invoices.title_all', 'سجل الفواتير'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.invoices.count', 'فواتير'), value: m(live.length + fromDevice.length) },
            { label: tr('doc.invoices.total', 'إجمالي'), value: m(live.reduce((sum, invoice) => sum + invoice.total, 0) + fromDevice.reduce((sum, invoice) => sum + invoice.total, 0)) },
            { label: tr('doc.invoices.voided', 'ملغية'), value: m(invoices.length - live.length) },
            { label: tr('doc.invoices.source_server', 'السيرفر'), value: m(live.reduce((sum, invoice) => sum + invoice.total, 0)) },
            { label: tr('doc.invoices.source_device', 'لسه مارفعش'), value: m(fromDevice.reduce((sum, invoice) => sum + invoice.total, 0)) },
        ],
        tables: [
            {
                title: tr('doc.invoices.by_method', 'الإجمالي بطريقة الدفع'),
                head: [tr('doc.day.pay_head_method', 'طريقة الدفع'), tr('doc.day.pay_head_count', 'فواتير'), tr('doc.day.pay_head_amount', 'المبلغ (ج.م)')],
                rows: byMethod.map((row) => [payWord(row.method), m(row.count), m(row.total)]),
                total: [totalLabel(), m(byMethod.reduce((sum, row) => sum + row.count, 0)), m(byMethod.reduce((sum, row) => sum + row.total, 0))],
            },
            {
                title: tr('doc.invoices.list_title', 'الفواتير'),
                head: [
                    tr('doc.invoices.head_number', 'رقم الفاتورة'),
                    tr('doc.invoices.head_time', 'الوقت'),
                    tr('doc.invoices.head_customer', 'العميل'),
                    tr('doc.invoices.head_lines', 'أصناف'),
                    tr('doc.invoices.head_total', 'الإجمالي (ج.م)'),
                    tr('doc.invoices.head_method', 'الدفع'),
                    tr('doc.invoices.head_state', 'الحالة'),
                    tr('doc.invoices.head_source', 'المصدر'),
                ],
                rows: [
                    ...fromServer.map((invoice) => ({ at: invoice.issuedAt, cells: [
                        invoice.number,
                        `${dayOf(invoice.issuedAt)} ${timeOf(invoice.issuedAt)}`,
                        invoice.customerName || tr('doc.invoices.guest', 'زائر'),
                        n(invoice.lines.reduce((sum, line) => sum + line.qty, 0)),
                        m(invoice.total),
                        payWord(serverPayMethod(invoice.paymentMethod)),
                        voidStates.includes((invoice.status || '').toLowerCase())
                            ? tr('doc.invoices.voided_plain', 'ملغية')
                            : tr('doc.invoices.valid', 'سارية'),
                        serverLabel,
                    ] })),
                    ...fromDevice.map((invoice) => ({ at: invoice.at, cells: [
                        invoice.id.slice(0, 8),
                        `${dayOf(invoice.at)} ${timeOf(invoice.at)}`,
                        invoice.customerName || tr('doc.invoices.guest', 'زائر'),
                        n((invoice.lines || []).reduce((sum, line) => sum + (Number(line.qty) || 0), 0)),
                        m(invoice.total),
                        payWord(serverPayMethod(invoice.method || '')),
                        tr('doc.invoices.waiting', 'مستنية الرفع'),
                        deviceLabel,
                    ] })),
                ]
                    .sort((a, b) => b.at - a.at)
                    .map((row) => row.cells),
            },
        ],
        // The paper says where its numbers came from: a sheet built from the
        // server's book is not the device's book, and a shopkeeper reading the
        // footer must not be told the wrong thing.
        foot: tr(
            'doc.foot.server',
            'الأرقام دي من دفتر المحل على السيرفر. الصفوف اللي مكتوب عليها «لسه مارفعش» لسه على الجهاز ومستنية النت. مفيش ضريبة ولا تأمينات محسوبة، والمرتجعات بتتسجل كإلغاء.',
        ),
    };
}

function cashDocFromServer(store: Store, rows: ServerCashEntry[], month?: string): ReportDoc {
    const entries = rows.filter((row) => (month ? monthKey(row.occurredAt) === month : true)).slice(0, 300);
    // The server's kinds are the same enum the till uses; 'adjust' is already
    // signed, everything else is signed by its kind.
    const signed = (row: ServerCashEntry) => {
        const sign = (CASH_SIGN as Record<string, number>)[row.kind];
        return row.kind === 'adjust' || sign === undefined ? row.amount : sign * row.amount;
    };
    const inTotal = entries.filter((row) => signed(row) > 0).reduce((sum, row) => sum + signed(row), 0);
    const outTotal = entries.filter((row) => signed(row) < 0).reduce((sum, row) => sum + signed(row), 0);
    return {
        file: `notqa-cash-${month || todayKey()}`,
        title: month ? tr('doc.cash.title_month', 'خزينة {month}', { month: monthLabel(month, lang()) }) : tr('doc.cash.title_all', 'دفتر الخزينة'),
        meta: meta(store, [stamp()]),
        summary: [
            { label: tr('doc.cash.in', 'داخل'), value: m(inTotal) },
            { label: tr('doc.cash.out', 'خارج'), value: m(outTotal) },
            { label: tr('doc.cash.net', 'الصافي'), value: m(inTotal + outTotal) },
        ],
        tables: [
            {
                title: tr('doc.cash.moves_title', 'الحركات'),
                head: [
                    tr('doc.cash.head_date', 'التاريخ'),
                    tr('doc.cash.head_kind', 'النوع'),
                    tr('doc.cash.head_statement', 'البيان'),
                    tr('doc.cash.head_category', 'البند'),
                    tr('doc.cash.head_amount', 'المبلغ (ج.م)'),
                    tr('doc.cash.head_by', 'اللي سجّلها'),
                ],
                rows: entries.map((row) => [
                    `${dayOf(row.occurredAt)} ${timeOf(row.occurredAt)}`,
                    kindWord(row.kind as never),
                    row.note || (row.invoiceNumber ? `${tr('doc.cash.invoice', 'فاتورة')} ${row.invoiceNumber}` : ''),
                    row.place === 'custody' ? tr('doc.cash.place_custody', 'عهدة مندوب') : row.place === 'drawer' ? tr('doc.cash.place_drawer', 'الدرج') : tr('doc.cash.place_account', 'الحساب'),
                    m(signed(row)),
                    '',
                ]),
                total: ['', '', '', tr('doc.cash.net', 'الصافي'), m(entries.reduce((sum, row) => sum + signed(row), 0)), ''],
            },
        ],
        foot: foot(),
    };
}
