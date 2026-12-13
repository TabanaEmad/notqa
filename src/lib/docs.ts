// The reports themselves, as data. Every screen that shows numbers a shopkeeper
// might want on paper builds one of these and hands it to <ReportBar>, which
// turns it into an Excel file or a printed sheet. Because the paper, the file and
// the screen all read the same rows, a printed total cannot drift from the one on
// the phone.
//
// Nothing in this file stores anything or writes to the shop. It only reads the
// same ledgers the screens read.

import { dayKey, formatDay, formatTime, lifetimeOf, balanceOf, daysSince, summaryOf, tierOf, tierLabel, roleLabel, todayKey } from './model';
import type { Customer, Entry } from './model';
import {
    CASH_LABEL,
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
import type { CashKind, PayMethod } from './ops';
import { money } from './report';
import type { Cell, ReportDoc } from './report';
import type { Store } from '../store';

// The block every report opens with: which shop, which branch, which day, and
// who printed it. A sheet found on a counter a week later still says where it
// came from.
function meta(store: Store, extra: string[] = []): string[] {
    const shop = store.data.shop;
    const lines = [`${shop.name}${shop.branch ? ` — ${shop.branch}` : ''}`, shop.area || ''].filter(Boolean);
    return [...lines, ...extra, `اللي طلعه: ${store.me.name} (${roleLabel(store.me.role)})`];
}

function stamp(): string {
    return `${formatDay(Date.now())} · ${formatTime(Date.now())}`;
}

const foot = 'الأرقام دي من حركات البرنامج على الجهاز اللي فتح التقرير. مفيش ضريبة ولا تأمينات محسوبة، والمرتجعات بتتسجل كإلغاء.';

// ---------- the day ----------

export function dayDoc(store: Store, day: string): ReportDoc {
    const earn = store.data.ledger.filter((entry) => entry.kind === 'earn');
    const report = dayReport(store.ops, earn, day);
    const loyalty = summaryOf(store.data, day);
    const checks = tieOut(store.ops, earn, day);
    const at = new Date(`${day}T12:00:00Z`).getTime();

    return {
        file: `notqa-day-${day}`,
        title: `تقرير يوم ${formatDay(at)}`,
        meta: meta(store, [`اليوم: ${day}`, `اتطبع: ${stamp()}`]),
        summary: [
            { label: 'مبيعات', value: `${Math.round(report.sales * 100) / 100} ج.م` },
            { label: 'خارج', value: `${Math.round(report.cashOut * 100) / 100} ج.م` },
            { label: 'صافي', value: `${Math.round(report.net * 100) / 100} ج.م` },
            { label: 'عدد الفواتير', value: String(report.salesCount) },
        ],
        tables: [
            {
                title: 'المبيعات بطريقة الدفع',
                head: ['طريقة الدفع', 'فواتير', 'المبلغ (ج.م)'],
                rows: report.methods.map((row) => [PAY_LABEL[row.method], row.count, money(row.total)]),
                total: ['الإجمالي', report.methods.reduce((sum, row) => sum + row.count, 0), money(report.sales)],
            },
            {
                title: 'حركة الخزينة',
                head: ['البند', 'المبلغ (ج.م)'],
                rows: [
                    ['مبيعات', money(report.sales)],
                    ['إيراد تاني', money(report.otherIn)],
                    ['مصروفات', money(report.expenses)],
                    ['شراء مخزون', money(report.purchases)],
                    ['دفعات موردين', money(report.supplierPayments)],
                    ['رواتب', money(report.salaries)],
                    ['سلف', money(report.advances)],
                    ['سحب شخصي', money(report.draws)],
                    ['الداخل', money(report.cashIn)],
                    ['الخارج', money(report.cashOut)],
                ],
                total: ['صافي اليوم', money(report.net)],
            },
            {
                title: 'الولااء والعملاء',
                head: ['البند', 'القيمة'],
                rows: [
                    ['زيارات مسجلة', loyalty.visits],
                    ['عملاء جداد', loyalty.newCustomers],
                    ['مكافآت اتستبدلت', loyalty.rewards],
                    ['متوسط الفاتورة (ج.م)', money(loyalty.average)],
                    ['نقاط اتصرفت', loyalty.pointsIssued],
                    ['أختام اتصرفت', loyalty.stampsIssued],
                ],
            },
            ...(report.categories.length
                ? [
                      {
                          title: 'المصروفات بالبند',
                          head: ['البند', 'مرات', 'المبلغ (ج.م)'],
                          rows: report.categories.map((row) => [row.category, row.count, money(row.total)]),
                          total: ['الإجمالي', report.categories.reduce((sum, row) => sum + row.count, 0), money(report.expenses)],
                      },
                  ]
                : []),
            {
                title: 'مطابقة الأرقام',
                head: ['الفحص', 'النتيجة', 'التفاصيل'],
                rows: checks.map((check) => [check.name, check.ok ? 'مطابق' : 'مش مطابق', check.detail]),
                note: `${checks.filter((check) => check.ok).length} من ${checks.length} فحوصات مطابقة.`,
            },
        ],
        foot,
    };
}

// ---------- the month ----------

export function monthDoc(store: Store, month: string): ReportDoc {
    const totals = monthReport(store.ops, month);
    const categories = categoryTotals(store.ops.cash, (entry) => dayKey(entry.at).startsWith(month));
    return {
        file: `notqa-month-${month}`,
        title: `تقرير شهر ${monthLabel(month)}`,
        meta: meta(store, [`الشهر: ${month}`, `اتطبع: ${stamp()}`]),
        summary: [
            { label: 'صافي الشهر', value: `${Math.round(totals.net * 100) / 100} ج.م` },
            { label: 'أيام فيها حركة', value: String(totals.days.length) },
        ],
        tables: [
            {
                title: 'كل نوع حركة في الشهر',
                head: ['البند', 'المبلغ (ج.م)'],
                rows: CASH_KINDS.map((kind: CashKind) => [CASH_LABEL[kind], money(totals.totals[kind])]),
                total: ['الصافي', money(totals.net)],
            },
            ...(categories.length
                ? [
                      {
                          title: 'المصروفات بالبند',
                          head: ['البند', 'مرات', 'المبلغ (ج.م)'],
                          rows: categories.map((row) => [row.category, row.count, money(row.total)]),
                          total: ['الإجمالي', categories.reduce((sum, row) => sum + row.count, 0), money(categories.reduce((sum, row) => sum + row.total, 0))],
                      },
                  ]
                : []),
            {
                title: 'يوم بيوم',
                head: ['اليوم', 'مبيعات (ج.م)', 'صافي (ج.م)'],
                rows: totals.days.map((row) => [dayLabel(row.day), money(row.sales), money(row.net)]),
                total: ['إجمالي الشهر', money(totals.days.reduce((sum, row) => sum + row.sales, 0)), money(totals.days.reduce((sum, row) => sum + row.net, 0))],
            },
        ],
        foot,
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

    return {
        file: `notqa-customers-${todayKey()}`,
        title: 'تقرير العملاء والولااء',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'عملاء مسجلين', value: String(rows.length) },
            { label: 'نقاط مفتوحة', value: String(openPoints) },
            { label: 'قيمة النقاط (ج.م)', value: String(Math.round(openPoints * store.data.shop.pointValueEgp * 100) / 100) },
            { label: 'أختام مفتوحة', value: String(openStamps) },
        ],
        tables: [
            {
                title: 'كل العملاء',
                head: ['العميل', 'الموبايل', 'الفئة', 'زيارات', 'قيمة الشراء (ج.م)', 'نقاط', 'أختام', 'آخر زيارة'],
                rows: rows
                    .slice()
                    .sort((a, b) => b.life.spend - a.life.spend)
                    .map((row) => [
                        row.customer.name,
                        row.customer.phone,
                        tierLabel(row.tier),
                        row.life.visits,
                        money(row.life.spend),
                        row.balance.points,
                        row.balance.stamps,
                        row.lastDays === null ? '—' : `${row.lastDays} يوم`,
                    ]),
            },
            ...(lapsed.length
                ? [
                      {
                          title: 'غايبين 30 يوم أو أكتر',
                          head: ['العميل', 'الموبايل', 'غايب من', 'قيمة شرائه (ج.م)', 'رصيده'],
                          rows: lapsed.map((row) => [row.customer.name, row.customer.phone, `${row.lastDays} يوم`, money(row.life.spend), `${row.balance.points} نقطة`]),
                      },
                  ]
                : []),
        ],
        notes: ['قيمة الشراء هي اللي لسه مسجلة على الجهاز؛ الحركات القديمة اللي اتشالت من التخزين بتتحسب في الرصيد مش في الزيارات.'],
        foot,
    };
}

// ---------- stock and suppliers ----------

export function stockDoc(store: Store): ReportDoc {
    const items = store.ops.stock.items.map((item) => ({ item, stats: itemStats(store.ops.stock, item) }));
    const aging = agingOf(store.ops.partners);
    const dead = items.filter((row) => row.stats.soldQty === 0);
    return {
        file: `notqa-stock-${todayKey()}`,
        title: 'تقرير المخزون والموردين',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'أصناف', value: String(items.length) },
            { label: 'قيمة المخزون بتكلفة', value: String(stockValue(store.ops.stock)) },
            { label: 'قيمته بسعر البيع', value: String(retailValue(store.ops.stock)) },
            { label: 'مستحق للموردين', value: String(totalOwed(store.ops.partners)) },
        ],
        tables: [
            {
                title: 'المخزون',
                head: ['الصنف', 'الكود', 'المتاح', 'الحد الأدنى', 'التكلفة', 'سعر البيع', 'الهامش %', 'قيمة بتكلفة (ج.م)'],
                rows: items.map((row) => [
                    row.item.name,
                    row.item.sku,
                    row.item.qty,
                    row.item.minQty,
                    money(row.item.cost),
                    money(row.item.price),
                    row.stats.marginPct,
                    money(row.item.qty * row.item.cost),
                ]),
                total: ['الإجمالي', '', '', '', '', '', '', money(stockValue(store.ops.stock))],
                note: `${lowStock(store.ops.stock).length} صنف تحت الحد الأدنى.`,
            },
            {
                title: 'اللي اتباع',
                head: ['الصنف', 'اتباع (قطعة)', 'قيمة البيع (ج.م)', 'آخر بيع'],
                rows: items
                    .slice()
                    .sort((a, b) => b.stats.soldQty - a.stats.soldQty)
                    .filter((row) => row.stats.soldQty > 0)
                    .map((row) => [row.item.name, row.stats.soldQty, money(row.stats.soldValue), row.stats.lastSoldAt ? formatDay(row.stats.lastSoldAt) : '—']),
            },
            ...(dead.length
                ? [
                      {
                          title: 'أصناف واقفة من غير أي بيع',
                          head: ['الصنف', 'المتاح', 'قيمة بتكلفة (ج.م)', 'من إمتى'],
                          rows: dead.map((row) => [row.item.name, row.item.qty, money(row.item.qty * row.item.cost), formatDay(row.item.createdAt)]),
                      },
                  ]
                : []),
            {
                title: 'أعمار ديون الموردين',
                head: ['المورد', 'متأخر (ج.م)', 'خلال 30 يوم', 'خلال 7 أيام', 'لسه', 'الإجمالي (ج.م)'],
                rows: aging.map((row) => [row.name, money(row.late), money(row.late30), money(row.due7), money(row.current), money(row.total)]),
                total: ['الإجمالي', '', '', '', '', money(aging.reduce((sum, row) => sum + row.total, 0))],
            },
        ],
        foot,
    };
}

export function suppliersDoc(store: Store): ReportDoc {
    const aging = agingOf(store.ops.partners);
    const docs = store.ops.partners.docs.slice().sort((a, b) => b.at - a.at).slice(0, 200);
    const name = (supplierId: string) => (store.ops.partners.suppliers.find((item) => item.id === supplierId) || { name: '—' }).name;
    return {
        file: `notqa-suppliers-${todayKey()}`,
        title: 'تقرير الموردين والديون',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'موردين', value: String(store.ops.partners.suppliers.length) },
            { label: 'إجمالي المستحق', value: `${totalOwed(store.ops.partners)} ج.م` },
            { label: 'رصيد الخزينة', value: `${cashBalance(store.ops.cash)} ج.م` },
        ],
        tables: [
            {
                title: 'أرصدة الموردين',
                head: ['المورد', 'الموبايل', 'النوع', 'المستحق (ج.م)', 'متأخر', 'خلال 30', 'خلال 7', 'لسه'],
                rows: store.ops.partners.suppliers.map((supplier) => {
                    const row = aging.find((item) => item.supplierId === supplier.id);
                    return [
                        supplier.name,
                        supplier.phone,
                        supplier.kind,
                        money(supplierOwed(store.ops.partners, supplier.id)),
                        money(row ? row.late : 0),
                        money(row ? row.late30 : 0),
                        money(row ? row.due7 : 0),
                        money(row ? row.current : 0),
                    ];
                }),
                total: ['الإجمالي', '', '', money(totalOwed(store.ops.partners)), '', '', '', ''],
            },
            {
                title: 'آخر الحركات',
                head: ['التاريخ', 'المورد', 'النوع', 'المبلغ (ج.م)', 'ملاحظة'],
                rows: docs.map((doc) => [formatDay(doc.at), name(doc.supplierId), doc.kind === 'invoice' ? 'فاتورة' : 'دفعة', money(doc.amount), doc.note || '']),
            },
        ],
        foot,
    };
}

// ---------- people ----------

export function staffDoc(store: Store, month: string): ReportDoc {
    const staff = store.ops.people.staff;
    const payroll = staff.reduce((sum, member) => sum + member.salary, 0);
    const paid = staff.reduce((sum, member) => sum + paidInMonth(store.ops.people, member.id, month), 0);
    return {
        file: `notqa-staff-${month}`,
        title: `رواتب وحضور ${monthLabel(month)}`,
        meta: meta(store, [`الشهر: ${month}`, `اتطبع: ${stamp()}`]),
        summary: [
            { label: 'إجمالي المرتبات', value: `${payroll} ج.م` },
            { label: 'اتقبض', value: `${paid} ج.م` },
            { label: 'موظفين', value: String(staff.length) },
        ],
        tables: [
            {
                title: 'كشف المرتبات',
                head: ['الموظف', 'الوظيفة', 'الأساس (ج.م)', 'سلف (ج.م)', 'خصم (ج.م)', 'اتقبض (ج.م)', 'المتبقي (ج.م)'],
                rows: staff.map((member) => [
                    member.name,
                    member.job,
                    money(member.salary),
                    money(advancesInMonth(store.ops.people, member.id, month)),
                    money(deductionsInMonth(store.ops.people, member.id, month)),
                    money(paidInMonth(store.ops.people, member.id, month)),
                    money(netSalary(store.ops.people, member, month)),
                ]),
                total: ['الإجمالي', '', money(payroll), '', '', money(paid), ''],
            },
            {
                title: 'ملخص الحضور',
                head: ['الموظف', 'أيام مسجلة', 'تأخير (دقيقة)', 'إضافي (دقيقة)', 'أيام من غير انصراف'],
                rows: staff.map((member) => {
                    const totals = attendanceTotals(dayLines(store.ops.people, member, month));
                    return [member.name, totals.days, totals.late, totals.overtime, totals.missingOut];
                }),
            },
        ],
        notes: ['الغياب مش محسوب: اليوم اللي من غير تسجيل بيظهر كصفر مش كغياب.'],
        foot,
    };
}

export function attendanceDoc(store: Store, month: string): ReportDoc {
    const rows: Cell[][] = [];
    for (const member of store.ops.people.staff) {
        for (const line of dayLines(store.ops.people, member, month)) {
            rows.push([
                member.name,
                line.day,
                line.inMin === null ? '—' : `${String(Math.floor(line.inMin / 60)).padStart(2, '0')}:${String(line.inMin % 60).padStart(2, '0')}`,
                line.outMin === null ? '—' : `${String(Math.floor(line.outMin / 60)).padStart(2, '0')}:${String(line.outMin % 60).padStart(2, '0')}`,
                line.late,
                line.overtime,
            ]);
        }
    }
    return {
        file: `notqa-attendance-${month}`,
        title: `حضور ${monthLabel(month)}`,
        meta: meta(store, [`الشهر: ${month}`, `اتطبع: ${stamp()}`]),
        tables: [
            {
                title: 'كل التسجيلات',
                head: ['الموظف', 'اليوم', 'الحضور', 'الانصراف', 'تأخير (دقيقة)', 'إضافي (دقيقة)'],
                rows,
                note: rows.length ? undefined : 'مفيش تسجيلات حضور في الشهر ده.',
            },
        ],
        foot,
    };
}

// ---------- the counter ----------

export function invoicesDoc(store: Store, day?: string): ReportDoc {
    const invoices = store.ops.front.invoices.filter((invoice) => (day ? dayKey(invoice.at) === day : true)).slice(0, 300);
    const live = invoices.filter((invoice) => !invoice.voidedAt);
    const byMethod = (['cash', 'wallet', 'card'] as PayMethod[]).map((method) => {
        const rows = live.filter((invoice) => invoice.method === method);
        return { method, count: rows.length, total: rows.reduce((sum, invoice) => sum + invoice.total, 0) };
    });
    return {
        file: `notqa-invoices-${day || todayKey()}`,
        title: day ? `فواتير ${formatDay(new Date(`${day}T12:00:00Z`).getTime())}` : 'سجل الفواتير',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'فواتير', value: String(live.length) },
            { label: 'إجمالي', value: `${Math.round(live.reduce((sum, invoice) => sum + invoice.total, 0) * 100) / 100} ج.م` },
            { label: 'ملغية', value: String(invoices.length - live.length) },
        ],
        tables: [
            {
                title: 'الإجمالي بطريقة الدفع',
                head: ['طريقة الدفع', 'فواتير', 'المبلغ (ج.م)'],
                rows: byMethod.map((row) => [PAY_LABEL[row.method], row.count, money(row.total)]),
                total: ['الإجمالي', byMethod.reduce((sum, row) => sum + row.count, 0), money(byMethod.reduce((sum, row) => sum + row.total, 0))],
            },
            {
                title: 'الفواتير',
                head: ['رقم الفاتورة', 'الوقت', 'العميل', 'أصناف', 'الإجمالي (ج.م)', 'الدفع', 'الحالة', 'الكاشير'],
                rows: invoices.map((invoice) => [
                    invoiceLabel(invoice),
                    `${formatDay(invoice.at)} ${formatTime(invoice.at)}`,
                    invoice.customerName || 'زائر',
                    invoice.lines.reduce((sum, line) => sum + line.qty, 0),
                    money(invoice.total),
                    PAY_LABEL[invoice.method],
                    invoice.voidedAt ? `ملغية — ${invoice.voidReason || ''}` : 'سارية',
                    invoice.by,
                ]),
            },
        ],
        foot,
    };
}

export function invoiceDoc(store: Store, invoice: { number: number; at: number; customerName?: string; lines: { name: string; qty: number; price: number }[]; subtotal: number; discount: number; total: number; method: PayMethod; by: string; note?: string; voidedAt?: number; voidReason?: string; id: string }): ReportDoc {
    const shop = store.data.shop;
    const info = shop;
    return {
        file: `notqa-invoice-${invoice.number}`,
        title: `فاتورة ${invoice.number}`,
        meta: [shop.name, shop.area || '', `التاريخ: ${formatDay(invoice.at)} ${formatTime(invoice.at)}`, `الكاشير: ${invoice.by}`],
        summary: [
            { label: 'العميل', value: invoice.customerName || 'زائر' },
            { label: 'طريقة الدفع', value: PAY_LABEL[invoice.method] },
            { label: 'الحالة', value: invoice.voidedAt ? `ملغية — ${invoice.voidReason || ''}` : 'سارية' },
        ],
        tables: [
            {
                title: 'الأصناف',
                head: ['الصنف', 'الكمية', 'السعر (ج.م)', 'الإجمالي (ج.م)'],
                rows: invoice.lines.map((line) => [line.name, line.qty, money(line.price), money(line.qty * line.price)]),
                total: ['', '', 'الإجمالي المدفوع', money(invoice.total)],
            },
            {
                head: ['البند', 'المبلغ (ج.م)'],
                rows: [
                    ['المجموع', money(invoice.subtotal)],
                    ['الخصم', money(invoice.discount)],
                    ['الإجمالي', money(invoice.total)],
                ],
            },
        ],
        notes: [invoice.note ? `ملاحظة: ${invoice.note}` : '', info.invoiceFooter || `شكراً لزيارتك — ${shop.name}`].filter(Boolean),
        foot: `${shop.name}${info.phone ? ` · ${info.phone}` : ''}${info.address ? ` · ${info.address}` : ''}`,
    };
}

export function cashDoc(store: Store, month?: string): ReportDoc {
    const book = store.ops.cash;
    const entries = book.entries.filter((entry) => (month ? monthKey(entry.at) === month : true)).slice(0, 300);
    const totals = cashTotals(book, (entry) => (month ? monthKey(entry.at) === month : true));
    return {
        file: `notqa-cash-${month || todayKey()}`,
        title: month ? `خزينة ${monthLabel(month)}` : 'دفتر الخزينة',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'رصيد الخزينة', value: `${cashBalance(book)} ج.م` },
            { label: 'في الدرج (كاش)', value: `${drawerBalance(book)} ج.م` },
            { label: 'داخل', value: `${totals.in} ج.م` },
            { label: 'خارج', value: `${totals.out} ج.م` },
        ],
        tables: [
            {
                title: 'الحركات',
                head: ['التاريخ', 'النوع', 'البيان', 'البند', 'المبلغ (ج.م)', 'اللي سجّلها'],
                rows: entries.map((entry) => [
                    `${formatDay(entry.at)} ${formatTime(entry.at)}`,
                    CASH_LABEL[entry.kind],
                    entry.note,
                    entry.category || '',
                    money(signedAmount(entry)),
                    entry.by,
                ]),
                total: ['', '', '', 'الصافي', money(entries.reduce((sum, entry) => sum + signedAmount(entry), 0)), ''],
            },
        ],
        foot,
    };
}

export function shiftsDoc(store: Store): ReportDoc {
    const shifts = store.ops.front.shifts.slice(0, 60);
    return {
        file: `notqa-shifts-${todayKey()}`,
        title: 'الورديات',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        tables: [
            {
                title: 'كل الورديات',
                head: ['فتحت', 'اللي فتحها', 'العهدة (ج.م)', 'اتقفلت', 'اللي قفلها', 'العدّ (ج.م)', 'المتوقع (ج.م)', 'الفرق (ج.م)'],
                rows: shifts.map((shift) => {
                    const totals = shiftTotals(store.ops.cash, shift);
                    return [
                        `${formatDay(shift.openedAt)} ${formatTime(shift.openedAt)}`,
                        shift.openedBy,
                        money(shift.openingFloat),
                        shift.closedAt ? `${formatDay(shift.closedAt)} ${formatTime(shift.closedAt)}` : 'مفتوحة',
                        shift.closedBy || '—',
                        shift.counted === undefined ? '—' : money(shift.counted),
                        money(totals.expected),
                        shift.counted === undefined ? '—' : money(shift.counted - totals.expected),
                    ];
                }),
                note: 'الفرق بالسالب معناه الدرج ناقص، وبالموجب زيادة.',
            },
        ],
        foot,
    };
}

export function messagesDoc(store: Store): ReportDoc {
    const log = store.ops.front.messages.slice(0, 200);
    return {
        file: `notqa-messages-${todayKey()}`,
        title: 'الرسايل الجاهزة',
        meta: meta(store, [`اتطبع: ${stamp()}`]),
        summary: [
            { label: 'دفعات', value: String(log.length) },
            { label: 'رسايل', value: String(log.reduce((sum, item) => sum + item.count, 0)) },
            { label: 'تكلفة تقديرية', value: `${Math.round(log.reduce((sum, item) => sum + item.cost, 0) * 100) / 100} ج.م` },
        ],
        tables: [
            {
                title: 'السجل',
                head: ['التاريخ', 'القالب', 'عدد', 'التكلفة (ج.م)', 'اللي عملها'],
                rows: log.map((item) => [`${formatDay(item.at)} ${formatTime(item.at)}`, item.label, item.count, money(item.cost), item.by]),
            },
        ],
        notes: ['الرسايل بتتجهز هنا وبتتبعت من واتساب المحل. البرنامج مش بيسجل إنها اتوصلت، بيسجل إنها اتجهزت.'],
        foot,
    };
}

export function customerDoc(store: Store, customer: Customer): ReportDoc {
    const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
    const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
    const tier = tierOf(life.spend, store.data.shop);
    const entries: Entry[] = store.data.ledger.filter((entry) => entry.customerId === customer.id).slice(0, 200);
    return {
        file: `notqa-customer-${customer.code}-${todayKey()}`,
        title: `كشف حساب ${customer.name}`,
        meta: meta(store, [`الكود: ${customer.code}`, `الموبايل: ${customer.phone}`, `اتطبع: ${stamp()}`]),
        summary: [
            { label: 'النقاط', value: String(balance.points) },
            { label: 'الأختام', value: String(balance.stamps) },
            { label: 'قيمة الشراء', value: `${life.spend} ج.م` },
            { label: 'الزيارات', value: String(life.visits) },
            { label: 'الفئة', value: tierLabel(tier) },
            { label: 'آخر زيارة', value: life.lastAt ? formatDay(life.lastAt) : '—' },
        ],
        tables: [
            {
                title: 'الحركات',
                head: ['التاريخ', 'النوع', 'نقاط', 'أختام', 'المبلغ (ج.م)', 'اللي سجلها'],
                rows: entries.map((entry) => [
                    `${formatDay(entry.at)} ${formatTime(entry.at)}`,
                    entry.kind === 'earn' ? 'شراء' : entry.kind === 'redeem' ? `مكافأة${entry.reward ? ` — ${entry.reward}` : ''}` : 'تراجع',
                    entry.points,
                    entry.stamps,
                    entry.amount === undefined ? '—' : money(entry.amount),
                    entry.by,
                ]),
            },
        ],
        foot,
    };
}

// One small helper the dev console and the branch list use: a branch summary as
// a table, so the project owner can hand a shop its own file.
export function branchesDoc(rows: { name: string; area: string; owner: string; phone: string; cashier: string; state: string }[]): ReportDoc {
    return {
        file: `notqa-branches-${todayKey()}`,
        title: 'الفروع والحسابات',
        meta: [`اتطبع: ${stamp()}`],
        tables: [
            {
                title: 'الفروع',
                head: ['الفرع', 'المنطقة', 'صاحب المحل', 'الموبايل', 'الكاشير', 'حالة كلمة السر'],
                rows: rows.map((row) => [row.name, row.area, row.owner, row.phone, row.cashier, row.state]),
            },
        ],
        foot: 'الملف ده فيه أسماء وأرقام بس. كلمات السر متخزنة مشفرة، ومش موجودة في أي ملف بيطلع من البرنامج.',
    };
}
