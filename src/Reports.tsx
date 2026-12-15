import React, { useMemo, useState , useEffect} from 'react';
import { useLang } from './lib/lang';
import { ServerReports } from './ServerReports';
import { liveSession } from './lib/supabase';
import { linkedShop } from './lib/sync';
import { Callout } from './kit';
import { Kpi, Panel, Table } from './ui';
import { ReportBar } from './ReportBar';
import { storeWord } from './i18n/store';
import { customersDoc, dayDoc, monthDoc, staffDoc, stockDoc } from './lib/docs';
import { checkText } from './lib/checks';
import { useServerPoints } from './serverPoints';
import { CASH_LABEL, PAY_LABEL, agingOf, cashBalance, categoryTotals, dayLabel, dayReport, itemStats, lowStock, monthKey, monthLabel, monthReport, openShift, retailValue, shiftTotals, stockValue, tieOut, totalOwed } from './lib/ops';
import type { CashKind } from './lib/ops';
import { balanceOf, dayKey, daysSince, lifetimeOf, summaryOf, todayKey, tierOf } from './lib/model';
import type { Store } from './store';

type Tab = 'day' | 'month' | 'customers' | 'stock' | 'staff';

const TABS: { id: Tab; key: string; arabic: string }[] = [
    { id: 'day', key: 'reports.tab.day', arabic: 'اليوم' },
    { id: 'month', key: 'reports.tab.month', arabic: 'الشهر' },
    { id: 'customers', key: 'reports.tab.customers', arabic: 'العملاء' },
    { id: 'stock', key: 'reports.tab.stock', arabic: 'المخزون' },
    { id: 'staff', key: 'reports.tab.staff', arabic: 'الموظفين' },
];

// The expense categories are written on the entry in Arabic, because that is
// what the cashier picked at the counter. The dictionary names each one, so the
// report reads in the shop's language; a category typed by hand is left alone.
const EXPENSE_KEYS: Record<string, string> = {
    'إيجار': 'labels.expense.rent',
    'كهربا ومياه': 'labels.expense.utilities',
    'مواصلات ومشاوير': 'labels.expense.transport',
    'تغليف وأكياس': 'labels.expense.packaging',
    'صيانة ونضافة': 'labels.expense.maintenance',
    'إنترنت وتليفون': 'labels.expense.internet',
    'بوفيه': 'labels.expense.buffet',
    'تسويق وإعلان': 'labels.expense.marketing',
    'أخرى': 'labels.expense.other',
};

export function Reports({ store }: { store: Store }) {
    // المحل اللي على سيرفر بيشوف التقارير من السيرفر: رقم واحد لكل حاجة.
    const [serverMode, setServerMode] = useState(false);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            // محل مربوط = شاشة السيرفر دايمًا، حتى لو الجلسة انتهت: الشاشة بتقول
            // «سجّل دخول» بدل ما ترجع بصمت لتقارير دفتر الجهاز.
            // الفيصل هو ربط المحل، مش وجود جلسة قديمة على الجهاز: محل الجهاز
            // اللي عليه جلسة قديمة بيفضل على تقارير دفتره.
            void session;
            if (alive) setServerMode(Boolean(linkedShop()));
        })();
        return () => {
            alive = false;
        };
    }, []);

    const { t, lang, num, money, day } = useLang();
    const today = todayKey();
    const yesterday = dayKey(Date.now() - 86400000);
    const month = monthKey(Date.now());
    const [tab, setTab] = useState<Tab>('day');

    const earn = useMemo(() => store.data.ledger.filter((entry) => entry.kind === 'earn'), [store.data.ledger]);
    const dayReportToday = useMemo(() => dayReport(store.ops, earn, today), [store.ops, earn, today]);
    const prev = useMemo(() => dayReport(store.ops, earn, yesterday), [store.ops, earn, yesterday]);
    const loyaltyDay = useMemo(() => summaryOf(store.data, today), [store.data, today]);
    const monthTotals = useMemo(() => monthReport(store.ops, month), [store.ops, month]);
    const checks = useMemo(() => tieOut(store.ops, earn, today), [store.ops, earn, today]);
    const failing = checks.filter((check) => !check.ok);
    const change = prev.sales > 0 ? Math.round(((dayReportToday.sales - prev.sales) / prev.sales) * 100) : null;
    const doc = useMemo(() => {
        if (tab === 'month') return monthDoc(store, month);
        if (tab === 'customers') return customersDoc(store);
        if (tab === 'stock') return stockDoc(store);
        if (tab === 'staff') return staffDoc(store, month);
        return dayDoc(store, today);
    }, [tab, store, today, month]);
    const shift = openShift(store.ops.front);
    const shiftRow = shift ? shiftTotals(store.ops.cash, shift) : null;

    const customers = useMemo(
        () =>
            store.data.customers.map((customer) => {
                const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
                const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
                return { customer, life, balance, lastDays: life.lastAt === null ? null : daysSince(life.lastAt), tier: tierOf(life.spend, store.data.shop) };
            }),
        [store.data],
    );
    // النقاط والأختام من السيرفر. لو لسه مجاوبش، «—» بدل رقم دفتر الجهاز — وصفر
    // ممنوع، لأنه بيقول «مفيش نقط عند العملاء» وهم عندهم.
    const seatPoints = useServerPoints();
    const openPoints = seatPoints.totalPoints;
    const openStamps = seatPoints.totalStamps;
    const pointsLiability = openPoints === null ? null : Math.round(openPoints * store.data.shop.pointValueEgp * 100) / 100;
    const rewardsTaken = store.data.ledger.filter((entry) => entry.kind === 'redeem').length;
    const monthCategories = useMemo(() => categoryTotals(store.ops.cash, (entry) => dayKey(entry.at).startsWith(month)), [month, store.ops.cash]);
    const aging = useMemo(() => agingOf(store.ops.partners), [store.ops.partners]);

    const items = useMemo(
        () =>
            store.ops.stock.items.map((item) => ({ item, stats: itemStats(store.ops.stock, item) })).sort((a, b) => b.stats.soldQty - a.stats.soldQty),
        [store.ops.stock],
    );
    const dead = items.filter((row) => row.stats.soldQty === 0);
    const soldValue = items.reduce((sum, row) => sum + row.stats.soldValue, 0);

    const payroll = store.ops.people.staff.reduce((sum, member) => sum + member.salary, 0);
    const monthDocs = store.ops.people.docs.filter((doc) => doc.month === month);
    const paidMonth = monthDocs.filter((doc) => doc.kind === 'salary').reduce((sum, doc) => sum + doc.amount, 0);
    const advanceMonth = monthDocs.filter((doc) => doc.kind === 'advance').reduce((sum, doc) => sum + doc.amount, 0);
    const deductionMonth = monthDocs.filter((doc) => doc.kind === 'deduction').reduce((sum, doc) => sum + doc.amount, 0);
    const punchesMonth = store.ops.people.punches.filter((punch) => punch.d.startsWith(month)).length;

    const expenseName = (label: string) => {
        const key = EXPENSE_KEYS[label];
        return key ? t(key, label) : label;
    };
    const percent = (value: number) => storeWord(lang, 'reports.percent', '{value}٪', { value: num(value) });
    // A check's detail is a sentence the book writes in Arabic with the numbers
    // already inside it, so only the digits change with the language here.
    const localize = (text: string) => text.replace(/\d+(?:\.\d+)?/g, (match) => num(Number(match)));

    if (serverMode) return <ServerReports store={store} />;

    return (
        <>
            <div className="nq-kpis">
                <Kpi value={num(dayReportToday.sales)} label={t('reports.kpi.sales_today', 'مبيعات النهاردة')} />
                <Kpi value={num(dayReportToday.cashOut)} label={t('reports.kpi.out_today', 'خارج النهاردة')} />
                <Kpi value={num(dayReportToday.net)} label={t('reports.kpi.net_today', 'صافي النهاردة')} />
                <Kpi value={num(monthTotals.net)} label={t('reports.kpi.net_month', 'صافي الشهر')} />
            </div>

            <div className="nq-chips" role="tablist" aria-label={t('reports.tabs_label', 'نوع التقرير')}>
                {TABS.map((item) => (
                    <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setTab(item.id)}>
                        {t(item.key, item.arabic)}
                    </button>
                ))}
            </div>

            <ReportBar doc={doc} note={t('reports.reportbar', 'نفس أرقام الشاشة: ملف Excel بينفتح على الكمبيوتر، أو ورقة تتطبع على الطابعة.')} />

            {tab === 'day' ? (
                <>
                    <Panel title={t('reports.day.title', 'تقرير {date}', { date: day(Date.now()) })} sub={t('reports.day.sub', 'كل رقم هنا من حركات الخزينة والفواتير. مفيش رقم مكتوب بإيد.')}>
                        <ul className="nq-list">
                            <li><span>{t('reports.day.sales', 'مبيعات (فواتير)')}</span><b>{money(dayReportToday.sales)}</b></li>
                            <li><span>{t('reports.day.invoice_count', 'عدد الفواتير')}</span><b>{num(dayReportToday.salesCount)}</b></li>
                            <li><span>{t('reports.day.other_in', 'إيراد تاني')}</span><b>{money(dayReportToday.otherIn)}</b></li>
                            <li><span>{t('reports.day.expenses', 'مصروفات')}</span><b>{money(dayReportToday.expenses)}</b></li>
                            <li><span>{t('reports.day.purchases', 'شراء مخزون')}</span><b>{money(dayReportToday.purchases)}</b></li>
                            <li><span>{t('reports.day.supplier_payments', 'دفعات موردين')}</span><b>{money(dayReportToday.supplierPayments)}</b></li>
                            <li><span>{t('reports.day.salaries', 'رواتب')}</span><b>{money(dayReportToday.salaries)}</b></li>
                            <li><span>{t('reports.day.advances', 'سلف')}</span><b>{money(dayReportToday.advances)}</b></li>
                            <li><span>{t('reports.day.draws', 'سحب شخصي')}</span><b>{money(dayReportToday.draws)}</b></li>
                        </ul>
                        <p className="nq-calc">
                            {t('reports.day.calc', 'داخل {in} − خارج {out} = صافي {net} ج.م.', { in: num(dayReportToday.cashIn), out: num(dayReportToday.cashOut), net: num(dayReportToday.net) })}
                        </p>
                        <p className="nq-fine">
                            {t('reports.day.yesterday_base', 'إمبارح: مبيعات {sales} ج.م وصافي {net} ج.م.', { sales: num(prev.sales), net: num(prev.net) })}{' '}
                            {change === null
                                ? t('reports.day.no_yesterday', 'مفيش مبيعات مسجلة إمبارح، فمفيش نسبة.')
                                : change === 0
                                  ? t('reports.day.same', 'النهاردة زي إمبارح بالظبط.')
                                  : change > 0
                                    ? t('reports.day.up', 'النهاردة أعلى من إمبارح بـ{change}٪.', { change: num(change) })
                                    : t('reports.day.down', 'النهاردة أقل من إمبارح بـ{change}٪.', { change: num(Math.abs(change)) })}
                        </p>
                        <ul className="nq-list">
                            <li><span>{t('reports.day.loyalty_visits', 'زيارات الولاء النهاردة')}</span><b>{num(loyaltyDay.visits)}</b></li>
                            <li><span>{t('reports.day.new_customers', 'عملاء جداد')}</span><b>{num(loyaltyDay.newCustomers)}</b></li>
                            <li><span>{t('reports.day.rewards', 'مكافآت اتستبدلت')}</span><b>{num(loyaltyDay.rewards)}</b></li>
                            <li><span>{t('reports.day.average', 'متوسط الفاتورة')}</span><b>{money(loyaltyDay.average)}</b></li>
                        </ul>
                    </Panel>

                    <Panel title={t('reports.pay.title', 'طريقة الدفع')} sub={t('reports.pay.sub', 'المحفظة والفيزا مش في الدرج، فبيتم مطابقتها من كشف المحفظة والبنك.')}>
                        <Table
                            head={[t('reports.pay.head_method', 'طريقة الدفع'), t('reports.pay.head_invoices', 'فواتير'), t('reports.pay.head_amount', 'المبلغ')]}
                            rows={dayReportToday.methods.map((row) => [t(`labels.pay.${row.method}`, PAY_LABEL[row.method]), num(row.count), money(row.total)])}
                        />
                        <ul className="nq-list">
                            <li><span>{t('reports.pay.card_sales', 'مبيعات كارت العميل')}</span><b>{money(dayReportToday.loyaltySales)}</b></li>
                            <li><span>{t('reports.pay.walkin_sales', 'مبيعات زوار')}</span><b>{money(dayReportToday.walkInSales)}</b></li>
                            <li>
                                <span>{t('reports.pay.open_shift', 'وردية مفتوحة دلوقتي')}</span>
                                <b>{shiftRow ? t('reports.pay.shift_expected', '{amount} ج.م متوقع في الدرج', { amount: num(shiftRow.expected) }) : t('reports.pay.no_shift', 'مفيش')}</b>
                            </li>
                        </ul>
                    </Panel>

                    {dayReportToday.categories.length > 0 ? (
                        <Panel title={t('reports.cats.title', 'المصروفات النهاردة')} sub={t('reports.cats.sub', 'مصنفة، عشان تعرف الفلوس راحت فين.')}>
                            <Table
                                head={[t('reports.cats.head_line', 'البند'), t('reports.cats.head_times', 'مرات'), t('reports.cats.head_amount', 'المبلغ')]}
                                rows={dayReportToday.categories.map((row) => [expenseName(row.category), num(row.count), money(row.total)])}
                            />
                        </Panel>
                    ) : null}

                    <Panel title={t('reports.checks.title', 'مطابقة الأرقام')} sub={t('reports.checks.sub', 'فحوصات بتتأكد إن كل وحدة بتكتب حركتها في نفس الدفتر. لو واحدة بقت حمرا، يبقى فيه حركة ناقصة.')}>
                        {failing.length === 0 ? (
                            <Callout title={t('reports.checks.all_ok', 'كله متطابق')} tone="note">
                                {t('reports.checks.all_ok_body', 'كل الفحوصات عدّت النهاردة. الفواتير والخزينة والموردين والمرتبات بيقروا نفس الحركات.')}
                            </Callout>
                        ) : (
                            <Callout title={t('reports.checks.failing', '{count} فحص مش مطابق', { count: num(failing.length) })} tone="danger">
                                {t('reports.checks.failing_body', 'في حركة أو أكتر ناقصة من دفتر الخزينة. التقرير مش موثوق لحد ما تتظبط.')}
                            </Callout>
                        )}
                        <ul className="nq-list">
                            {checks.map((check) => {
                                const words = checkText(check, lang);
                                return (
                                <li key={check.id}>
                                    <span>
                                        {words.name}
                                        <br />
                                        <i>{words.detail}</i>
                                    </span>
                                    <b className={check.ok ? '' : 'is-out'}>{check.ok ? t('reports.checks.ok', 'مطابق') : t('reports.checks.not_ok', 'مش مطابق')}</b>
                                </li>
                                );
                            })}
                        </ul>
                    </Panel>

                </>
            ) : null}

            {tab === 'month' ? (
                <>
                    <Panel title={t('reports.month.title', 'تقرير {month}', { month: monthLabel(month, lang) })} sub={t('reports.month.sub', 'مجموع كل نوع حركة في الشهر، من نفس سجل الخزينة.')}>
                        <ul className="nq-list">
                            {(['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'] as CashKind[])
                                .filter((kind) => monthTotals.totals[kind] !== 0)
                                .map((kind) => (
                                    <li key={kind}>
                                        <span>{t(`labels.cash.${kind}`, CASH_LABEL[kind])}</span>
                                        <b>{money(monthTotals.totals[kind])}</b>
                                    </li>
                                ))}
                        </ul>
                        <p className="nq-calc">
                            {t('reports.month.net', 'صافي الشهر {net} ج.م على {days} يوم فيه حركة.', { net: num(monthTotals.net), days: num(monthTotals.days.length) })}
                        </p>
                    </Panel>

                    {monthCategories.length > 0 ? (
                        <Panel title={t('reports.month.cats_title', 'المصروفات في الشهر')} sub={t('reports.month.cats_sub', 'مصنفة، من نفس حركات الخزينة.')}>
                            <Table
                                head={[t('reports.cats.head_line', 'البند'), t('reports.cats.head_times', 'مرات'), t('reports.cats.head_amount', 'المبلغ')]}
                                rows={monthCategories.map((row) => [expenseName(row.category), num(row.count), money(row.total)])}
                            />
                        </Panel>
                    ) : null}

                    <Panel title={t('reports.month.daily_title', 'يوم بيوم')} sub={t('reports.month.daily_sub', 'أيام الشهر اللي فيها حركة، من الأحدث.')}>
                        <Table
                            head={[t('reports.month.head_day', 'اليوم'), t('reports.month.head_sales', 'مبيعات'), t('reports.month.head_net', 'صافي')]}
                            rows={monthTotals.days.map((row) => [dayLabel(row.day, lang), money(row.sales), money(row.net)])}
                        />
                    </Panel>

                </>
            ) : null}

            {tab === 'customers' ? (
                <>
                    <Panel title={t('reports.loyalty.title', 'قيمة الولاء')} sub={t('reports.loyalty.sub', 'الالتزام اللي على المحل ناحية العملاء، محسوب من الأرصدة المفتوحة.')}>
                        <ul className="nq-list">
                            <li><span>{t('reports.loyalty.customers', 'عملاء مسجلين')}</span><b>{num(customers.length)}</b></li>
                            <li><span>{t('reports.loyalty.open_points', 'نقاط مفتوحة')}</span><b>{openPoints === null ? '—' : num(openPoints)}</b></li>
                            <li><span>{t('reports.loyalty.points_value', 'قيمتها بالجنيه')}</span><b>{pointsLiability === null ? '—' : money(pointsLiability)}</b></li>
                            <li><span>{t('reports.loyalty.open_stamps', 'أختام مفتوحة')}</span><b>{openStamps === null ? '—' : num(openStamps)}</b></li>
                            <li><span>{t('reports.loyalty.rewards_taken', 'مكافآت استلموها')}</span><b>{num(rewardsTaken)}</b></li>
                            <li><span>{t('reports.loyalty.lapsed', 'غايبين {days} يوم', { days: num(30) })}</span><b>{num(customers.filter((row) => row.lastDays !== null && row.lastDays >= 30).length)}</b></li>
                        </ul>
                        <p className="nq-fine">
                            {t('reports.loyalty.note', 'قيمة النقاط = النقاط المفتوحة × {value} ج.م. الرقم ده التزام، مش ربح: العميل يقدر يستخدمه في أي وقت.', {
                                value: num(store.data.shop.pointValueEgp),
                            })}
                        </p>
                    </Panel>

                    <Panel title={t('reports.top8.title', 'أعلى {count} عملاء', { count: num(8) })} sub={t('reports.top8.sub', 'بقيمة الشراء المسجلة على الجهاز.')}>
                        <Table
                            head={[
                                t('reports.top8.head_customer', 'العميل'),
                                t('reports.top8.head_tier', 'الفئة'),
                                t('reports.top8.head_visits', 'زيارات'),
                                t('reports.top8.head_spend', 'قيمة الشراء'),
                                t('reports.top8.head_last', 'آخر زيارة'),
                            ]}
                            rows={customers
                                .slice()
                                .sort((a, b) => b.life.spend - a.life.spend)
                                .slice(0, 8)
                                .map((row) => [
                                    row.customer.name,
                                    t(`labels.tier.${row.tier}`, row.tier === 'gold' ? 'ذهبي' : row.tier === 'silver' ? 'فضي' : 'عادي'),
                                    num(row.life.visits),
                                    money(row.life.spend),
                                    row.lastDays === null ? '—' : row.lastDays === 0 ? t('reports.top8.today', 'النهاردة') : t('reports.top8.days', '{days} يوم', { days: num(row.lastDays) }),
                                ])}
                        />
                    </Panel>

                    <Panel title={t('reports.lapsed.title', 'غايبين محتاجين متابعة')} sub={t('reports.lapsed.sub', 'آخر زيارة من {days} يوم أو أكتر، مرتبين بالأقدم.', { days: num(30) })}>
                        <Table
                            head={[
                                t('reports.lapsed.head_customer', 'العميل'),
                                t('reports.lapsed.head_last', 'آخر زيارة'),
                                t('reports.lapsed.head_spend', 'قيمة شرائه'),
                                t('reports.lapsed.head_balance', 'رصيده'),
                            ]}
                            rows={customers
                                .filter((row) => row.lastDays !== null && row.lastDays >= 30)
                                .sort((a, b) => (b.lastDays || 0) - (a.lastDays || 0))
                                .slice(0, 10)
                                .map((row) => [
                                    row.customer.name,
                                    t('reports.top8.days', '{days} يوم', { days: num(row.lastDays) }),
                                    money(row.life.spend),
                                    (() => {
                                        const points = seatPoints.pointsOf({ id: row.customer.id, code: row.customer.code, phone: row.customer.phone });
                                        return points === null ? '—' : t('reports.lapsed.points', '{points} نقطة', { points: num(points) });
                                    })(),
                                ])}
                        />
                        {customers.filter((row) => row.lastDays !== null && row.lastDays >= 30).length === 0 ? (
                            <p className="nq-sub">{t('reports.lapsed.empty', 'مفيش عميل غايب {days} يوم.', { days: num(30) })}</p>
                        ) : null}
                    </Panel>
                </>
            ) : null}

            {tab === 'stock' ? (
                <>
                    <Panel title={t('reports.stock.title', 'المخزون')} sub={t('reports.stock.sub', 'القيمة بتكلفة الشراء، والقيمة بسعر البيع، والفرق بينهم.')}>
                        <ul className="nq-list">
                            <li><span>{t('reports.stock.count', 'عدد الأصناف')}</span><b>{num(store.ops.stock.items.length)}</b></li>
                            <li><span>{t('reports.stock.value_cost', 'قيمة المخزون بتكلفة')}</span><b>{money(stockValue(store.ops.stock))}</b></li>
                            <li><span>{t('reports.stock.value_retail', 'قيمته بسعر البيع')}</span><b>{money(retailValue(store.ops.stock))}</b></li>
                            <li><span>{t('reports.stock.expected_profit', 'الربح المتوقع لو اتباع كله')}</span><b>{money(retailValue(store.ops.stock) - stockValue(store.ops.stock))}</b></li>
                            <li><span>{t('reports.stock.low', 'أصناف تحت الحد')}</span><b>{num(lowStock(store.ops.stock).length)}</b></li>
                            <li><span>{t('reports.stock.dead_count', 'أصناف من غير أي بيع')}</span><b>{num(dead.length)}</b></li>
                            <li><span>{t('reports.stock.sold_value', 'قيمة اللي اتباع')}</span><b>{money(soldValue)}</b></li>
                        </ul>
                    </Panel>

                    <Panel title={t('reports.best.title', 'الأصناف الأكثر بيعًا')} sub={t('reports.best.sub', 'بالكمية اللي خرجت من المخزون كبيع.')}>
                        <Table
                            head={[
                                t('reports.best.head_item', 'الصنف'),
                                t('reports.best.head_sold', 'اتباع'),
                                t('reports.best.head_value', 'قيمة البيع'),
                                t('reports.best.head_available', 'المتاح'),
                                t('reports.best.head_margin', 'الهامش'),
                            ]}
                            rows={items
                                .slice(0, 8)
                                .map((row) => [row.item.name, num(row.stats.soldQty), money(row.stats.soldValue), num(row.item.qty), percent(row.stats.marginPct)])}
                        />
                        {items.length === 0 ? <p className="nq-sub">{t('reports.best.empty', 'مفيش أصناف لسه.')}</p> : null}
                    </Panel>

                    <Panel title={t('reports.dead.title', 'أصناف واقفة')} sub={t('reports.dead.sub', 'موجودة في المخزون ومن غير أي حركة بيع. دي فلوس نايمة على الرف.')}>
                        <Table
                            head={[
                                t('reports.dead.head_item', 'الصنف'),
                                t('reports.dead.head_available', 'المتاح'),
                                t('reports.dead.head_value', 'قيمة بتكلفة'),
                                t('reports.dead.head_since', 'من إمتى'),
                            ]}
                            rows={dead.slice(0, 10).map((row) => [row.item.name, num(row.item.qty), money(row.item.qty * row.item.cost), day(row.item.createdAt)])}
                        />
                        {dead.length === 0 ? <p className="nq-sub">{t('reports.dead.empty', 'كل صنف في المخزون اتباع مرة على الأقل.')}</p> : null}
                    </Panel>

                    <Panel title={t('reports.aging.title', 'أعمار ديون الموردين')} sub={t('reports.aging.sub', 'المستحق مقسوم على حسب الاستحقاق: متأخر، خلال {d30} يوم، خلال {d7} أيام، ولسه.', { d30: num(30), d7: num(7) })}>
                        <Table
                            head={[
                                t('reports.aging.head_supplier', 'المورد'),
                                t('reports.aging.head_late', 'متأخر'),
                                t('reports.aging.head_30', 'خلال {days}', { days: num(30) }),
                                t('reports.aging.head_7', 'خلال {days}', { days: num(7) }),
                                t('reports.aging.head_current', 'لسه'),
                                t('reports.aging.head_total', 'الإجمالي'),
                            ]}
                            rows={aging.map((row) => [row.name, money(row.late), money(row.late30), money(row.due7), money(row.current), money(row.total)])}
                        />
                        <p className="nq-fine">
                            {t('reports.aging.note', 'المستحق الكلي للموردين: {owed} ج.م · رصيد الخزينة: {cash} ج.م.', {
                                owed: num(totalOwed(store.ops.partners)),
                                cash: num(cashBalance(store.ops.cash)),
                            })}
                        </p>
                    </Panel>
                </>
            ) : null}

            {tab === 'staff' ? (
                <>
                    <Panel title={t('reports.payroll.title', 'رواتب {month}', { month: monthLabel(month, lang) })} sub={t('reports.payroll.sub', 'الأساس والسلف والخصومات والمدفوع، من حركات المرتبات.')}>
                        <ul className="nq-list">
                            <li><span>{t('reports.payroll.total', 'إجمالي المرتبات')}</span><b>{money(payroll)}</b></li>
                            <li><span>{t('reports.payroll.paid', 'اتقبض في الشهر')}</span><b>{money(paidMonth)}</b></li>
                            <li><span>{t('reports.payroll.advances', 'سلف الشهر')}</span><b>{money(advanceMonth)}</b></li>
                            <li><span>{t('reports.payroll.deductions', 'خصومات الشهر')}</span><b>{money(deductionMonth)}</b></li>
                            <li><span>{t('reports.payroll.punches', 'تسجيلات حضور')}</span><b>{num(punchesMonth)}</b></li>
                        </ul>
                        <Table
                            head={[
                                t('reports.payroll.head_name', 'الموظف'),
                                t('reports.payroll.head_job', 'الوظيفة'),
                                t('reports.payroll.head_salary', 'المرتب'),
                                t('reports.payroll.head_advance', 'سلف'),
                                t('reports.payroll.head_deduction', 'خصم'),
                                t('reports.payroll.head_paid', 'اتقبض'),
                            ]}
                            rows={store.ops.people.staff.map((member) => [
                                member.name,
                                member.job,
                                money(member.salary),
                                money(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'advance').reduce((sum, doc) => sum + doc.amount, 0)),
                                money(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'deduction').reduce((sum, doc) => sum + doc.amount, 0)),
                                money(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'salary').reduce((sum, doc) => sum + doc.amount, 0)),
                            ])}
                        />
                        <p className="nq-fine">{t('reports.payroll.note', 'الكشف التفصيلي لكل موظف في تبويب «الناس ← الموظفين»، وفيه قسيمة راتب للطبع.')}</p>
                    </Panel>

                    <Panel title={t('reports.attendance.title', 'حضور الشهر')} sub={t('reports.attendance.sub', 'مجموع الأيام والتأخير والإضافي لكل موظف.')}>
                        <Table
                            head={[
                                t('reports.attendance.head_name', 'الموظف'),
                                t('reports.attendance.head_days', 'أيام'),
                                t('reports.attendance.head_late', 'تأخير (دقيقة)'),
                                t('reports.attendance.head_overtime', 'إضافي (دقيقة)'),
                            ]}
                            rows={store.ops.people.staff.map((member) => {
                                const mine = store.ops.people.punches.filter((punch) => punch.s === member.id && punch.d.startsWith(month));
                                const late = mine.reduce((sum, punch) => {
                                    const start = Number(member.shiftStart.split(':')[0]) * 60 + Number(member.shiftStart.split(':')[1]);
                                    return sum + Math.max(0, punch.i - start);
                                }, 0);
                                const extra = mine.reduce((sum, punch) => {
                                    const end = Number(member.shiftEnd.split(':')[0]) * 60 + Number(member.shiftEnd.split(':')[1]);
                                    return sum + (punch.o === null ? 0 : Math.max(0, punch.o - end));
                                }, 0);
                                return [member.name, num(mine.length), num(late), num(extra)];
                            })}
                        />
                        <p className="nq-fine">{t('reports.attendance.note', 'الأرقام من تسجيلات الحضور. اليوم اللي ملهاش تسجيل مش محسوب غياب، ومش محسوب حضور.')}</p>
                    </Panel>
                </>
            ) : null}

            <Panel title={t('reports.limits.title', 'اللي التقرير ده مش بيقوله')} sub={t('reports.limits.sub', 'عشان محدش ياخد رقم ويبني عليه قرار أكبر منه.')}>
                <ul className="nq-list">
                    <li><span>{t('reports.limits.tax', 'ضريبة أو تأمينات')}</span><b>{t('reports.limits.not_counted', 'مش محسوبة')}</b></li>
                    <li><span>{t('reports.limits.unrecorded', 'بضاعة اتاخدت من غير تسجيل')}</span><b>{t('reports.limits.not_included', 'مش داخلة')}</b></li>
                    <li><span>{t('reports.limits.credit', 'فواتير آجلة للعملاء')}</span><b>{t('reports.limits.not_there', 'مش موجودة')}</b></li>
                    <li><span>{t('reports.limits.returns', 'مرتجعات بعد {minutes} دقيقة', { minutes: num(15) })}</span><b>{t('reports.limits.returns_value', 'مسجلة كإلغاء، مش كمرتجع')}</b></li>
                </ul>
                <p className="nq-fine">{t('reports.limits.note', 'البيع بالآجل والمرتجعات والضرايب متأجلة بقرار من الاجتماع، ومكتوبة في صفحة الحماية.')}</p>
            </Panel>
        </>
    );
}
