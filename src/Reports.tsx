import React, { useMemo, useState } from 'react';
import { Callout } from './kit';
import { Btn, Kpi, Panel, Sheet, Table } from './ui';
import { CASH_LABEL, PAY_LABEL, agingOf, cashBalance, categoryTotals, dayLabel, dayReport, egp, itemStats, lowStock, monthKey, monthLabel, monthReport, openShift, retailValue, shiftTotals, stockValue, tieOut, totalOwed } from './lib/ops';
import type { CashKind } from './lib/ops';
import { balanceOf, customersLabel, dayKey, daysSince, formatDay, formatTime, lifetimeOf, summaryOf, todayKey, tierLabel, tierOf } from './lib/model';
import type { Store } from './store';

type Tab = 'day' | 'month' | 'customers' | 'stock' | 'staff';

const TABS: { id: Tab; label: string }[] = [
    { id: 'day', label: 'اليوم' },
    { id: 'month', label: 'الشهر' },
    { id: 'customers', label: 'العملاء' },
    { id: 'stock', label: 'المخزون' },
    { id: 'staff', label: 'الموظفين' },
];

export function Reports({ store }: { store: Store }) {
    const today = todayKey();
    const yesterday = dayKey(Date.now() - 86400000);
    const month = monthKey(Date.now());
    const [tab, setTab] = useState<Tab>('day');
    const [showDay, setShowDay] = useState(false);
    const [showMonth, setShowMonth] = useState(false);

    const earn = useMemo(() => store.data.ledger.filter((entry) => entry.kind === 'earn'), [store.data.ledger]);
    const day = useMemo(() => dayReport(store.ops, earn, today), [store.ops, earn, today]);
    const prev = useMemo(() => dayReport(store.ops, earn, yesterday), [store.ops, earn, yesterday]);
    const loyaltyDay = useMemo(() => summaryOf(store.data, today), [store.data, today]);
    const monthTotals = useMemo(() => monthReport(store.ops, month), [store.ops, month]);
    const checks = useMemo(() => tieOut(store.ops, earn, today), [store.ops, earn, today]);
    const failing = checks.filter((check) => !check.ok);
    const change = prev.sales > 0 ? Math.round(((day.sales - prev.sales) / prev.sales) * 100) : null;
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
    const openPoints = customers.reduce((sum, row) => sum + row.balance.points, 0);
    const openStamps = customers.reduce((sum, row) => sum + row.balance.stamps, 0);
    const pointsLiability = Math.round(openPoints * store.data.shop.pointValueEgp * 100) / 100;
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

    return (
        <>
            <div className="nq-kpis">
                <Kpi value={egp(day.sales)} label="مبيعات النهاردة" />
                <Kpi value={egp(day.cashOut)} label="خارج النهاردة" />
                <Kpi value={egp(day.net)} label="صافي النهاردة" />
                <Kpi value={egp(monthTotals.net)} label="صافي الشهر" />
            </div>

            <div className="nq-chips" role="tablist" aria-label="نوع التقرير">
                {TABS.map((item) => (
                    <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setTab(item.id)}>
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === 'day' ? (
                <>
                    <Panel title={`تقرير ${formatDay(Date.now())}`} sub="كل رقم هنا من حركات الخزينة والفواتير. مفيش رقم مكتوب بإيد.">
                        <ul className="nq-list">
                            <li><span>مبيعات (فواتير)</span><b>{egp(day.sales)} ج.م</b></li>
                            <li><span>عدد الفواتير</span><b>{day.salesCount}</b></li>
                            <li><span>إيراد تاني</span><b>{egp(day.otherIn)} ج.م</b></li>
                            <li><span>مصروفات</span><b>{egp(day.expenses)} ج.م</b></li>
                            <li><span>شراء مخزون</span><b>{egp(day.purchases)} ج.م</b></li>
                            <li><span>دفعات موردين</span><b>{egp(day.supplierPayments)} ج.م</b></li>
                            <li><span>رواتب</span><b>{egp(day.salaries)} ج.م</b></li>
                            <li><span>سلف</span><b>{egp(day.advances)} ج.م</b></li>
                            <li><span>سحب شخصي</span><b>{egp(day.draws)} ج.م</b></li>
                        </ul>
                        <p className="nq-calc">
                            داخل <b>{egp(day.cashIn)}</b> − خارج <b>{egp(day.cashOut)}</b> = صافي <b>{egp(day.net)}</b> ج.م.
                        </p>
                        <p className="nq-fine">
                            إمبارح: مبيعات {egp(prev.sales)} ج.م وصافي {egp(prev.net)} ج.م.{' '}
                            {change === null ? 'مفيش مبيعات مسجلة إمبارح، فمفيش نسبة.' : change === 0 ? 'النهاردة زي إمبارح بالظبط.' : change > 0 ? `النهاردة أعلى من إمبارح بـ${change}٪.` : `النهاردة أقل من إمبارح بـ${Math.abs(change)}٪.`}
                        </p>
                        <ul className="nq-list">
                            <li><span>زيارات الولااء النهاردة</span><b>{loyaltyDay.visits}</b></li>
                            <li><span>عملاء جداد</span><b>{loyaltyDay.newCustomers}</b></li>
                            <li><span>مكافآت اتستبدلت</span><b>{loyaltyDay.rewards}</b></li>
                            <li><span>متوسط الفاتورة</span><b>{egp(loyaltyDay.average)} ج.م</b></li>
                        </ul>
                    </Panel>

                    <Panel title="طريقة الدفع" sub="المحفظة والفيزا مش في الدرج، فبيتم مطابقتها من كشف المحفظة والبنك.">
                        <Table
                            head={['طريقة الدفع', 'فواتير', 'المبلغ']}
                            rows={day.methods.map((row) => [PAY_LABEL[row.method], String(row.count), `${egp(row.total)} ج.م`])}
                        />
                        <ul className="nq-list">
                            <li><span>مبيعات كارت العميل</span><b>{egp(day.loyaltySales)} ج.م</b></li>
                            <li><span>مبيعات زوار</span><b>{egp(day.walkInSales)} ج.م</b></li>
                            <li><span>وردية مفتوحة دلوقتي</span><b>{shiftRow ? `${egp(shiftRow.expected)} ج.م متوقع في الدرج` : 'مفيش'}</b></li>
                        </ul>
                    </Panel>

                    {day.categories.length > 0 ? (
                        <Panel title="المصروفات النهاردة" sub="مصنفة، عشان تعرف الفلوس راحت فين.">
                            <Table head={['البند', 'مرات', 'المبلغ']} rows={day.categories.map((row) => [row.category, String(row.count), `${egp(row.total)} ج.م`])} />
                        </Panel>
                    ) : null}

                    <Panel title="مطابقة الأرقام" sub="فحوصات بتتأكد إن كل وحدة بتكتب حركتها في نفس الدفتر. لو واحدة بقت حمرا، يبقى فيه حركة ناقصة.">
                        {failing.length === 0 ? (
                            <Callout title="كله متطابق" tone="note">
                                كل الفحوصات عدّت النهاردة. الفواتير والخزينة والموردين والمرتبات بيقروا نفس الحركات.
                            </Callout>
                        ) : (
                            <Callout title={`${failing.length} فحص مش مطابق`} tone="danger">
                                في حركة أو أكتر ناقصة من دفتر الخزينة. التقرير مش موثوق لحد ما تتظبط.
                            </Callout>
                        )}
                        <ul className="nq-list">
                            {checks.map((check) => (
                                <li key={check.name}>
                                    <span>
                                        {check.name}
                                        <br />
                                        <i>{check.detail}</i>
                                    </span>
                                    <b className={check.ok ? '' : 'is-out'}>{check.ok ? 'مطابق' : 'مش مطابق'}</b>
                                </li>
                            ))}
                        </ul>
                    </Panel>

                    <Panel title="تقرير اليوم للطبع" sub="ورقة يوم كامل: المبيعات بكل طريقة دفع، المصروفات، المطابقة، والوردية.">
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => setShowDay(!showDay)}>{showDay ? 'اقفل الورقة' : 'اعرض الورقة'}</Btn>
                        </div>
                    </Panel>

                    {showDay ? (
                        <Sheet title="تقرير يوم" meta={`${store.data.shop.name} · ${formatDay(Date.now())} · ${formatTime(Date.now())}`}>
                            <Table
                                head={['طريقة الدفع', 'فواتير', 'المبلغ (ج.م)']}
                                rows={day.methods.map((row) => [PAY_LABEL[row.method], String(row.count), egp(row.total)])}
                            />
                            <Table
                                head={['البند', 'المبلغ (ج.م)']}
                                rows={[
                                    ['مبيعات', egp(day.sales)],
                                    ['إيراد تاني', egp(day.otherIn)],
                                    ['مصروفات', egp(day.expenses)],
                                    ['شراء مخزون', egp(day.purchases)],
                                    ['دفعات موردين', egp(day.supplierPayments)],
                                    ['رواتب', egp(day.salaries)],
                                    ['سلف', egp(day.advances)],
                                    ['سحب شخصي', egp(day.draws)],
                                    ['الداخل', egp(day.cashIn)],
                                    ['الخارج', egp(day.cashOut)],
                                    ['الصافي', egp(day.net)],
                                ]}
                            />
                            <div className="nq-sheet-total">
                                <span>صافي اليوم</span>
                                <b>{egp(day.net)} ج.م</b>
                            </div>
                            <p className="nq-sheet-foot">
                                {shiftRow ? `الوردية المفتوحة: متوقع ${egp(shiftRow.expected)} ج.م في الدرج. ` : 'مفيش وردية مفتوحة. '}
                                الفحوصات: {checks.filter((check) => check.ok).length} من {checks.length} مطابقة. التقرير من حركات البرنامج على جهاز المحل.
                            </p>
                        </Sheet>
                    ) : null}
                </>
            ) : null}

            {tab === 'month' ? (
                <>
                    <Panel title={`تقرير ${monthLabel(month)}`} sub="مجموع كل نوع حركة في الشهر، من نفس سجل الخزينة.">
                        <ul className="nq-list">
                            {(['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'] as CashKind[])
                                .filter((kind) => monthTotals.totals[kind] !== 0)
                                .map((kind) => (
                                    <li key={kind}>
                                        <span>{CASH_LABEL[kind]}</span>
                                        <b>{egp(monthTotals.totals[kind])} ج.م</b>
                                    </li>
                                ))}
                        </ul>
                        <p className="nq-calc">صافي الشهر <b>{egp(monthTotals.net)}</b> ج.م على {monthTotals.days.length} يوم فيه حركة.</p>
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => setShowMonth(!showMonth)}>{showMonth ? 'اقفل الورقة' : 'اعرض تقرير الشهر'}</Btn>
                        </div>
                    </Panel>

                    {monthCategories.length > 0 ? (
                        <Panel title="المصروفات في الشهر" sub="مصنفة، من نفس حركات الخزينة.">
                            <Table head={['البند', 'مرات', 'المبلغ']} rows={monthCategories.map((row) => [row.category, String(row.count), `${egp(row.total)} ج.م`])} />
                        </Panel>
                    ) : null}

                    <Panel title="يوم بيوم" sub="أيام الشهر اللي فيها حركة، من الأحدث.">
                        <Table head={['اليوم', 'مبيعات', 'صافي']} rows={monthTotals.days.map((row) => [dayLabel(row.day), `${egp(row.sales)} ج.م`, `${egp(row.net)} ج.م`])} />
                    </Panel>

                    {showMonth ? (
                        <Sheet title="تقرير شهر" meta={`${store.data.shop.name} · ${monthLabel(month)}`}>
                            <Table
                                head={['البند', 'المبلغ (ج.م)']}
                                rows={(['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'] as CashKind[]).map((kind) => [CASH_LABEL[kind], egp(monthTotals.totals[kind])])}
                            />
                            <div className="nq-sheet-total">
                                <span>صافي الشهر</span>
                                <b>{egp(monthTotals.net)} ج.م</b>
                            </div>
                            <Table head={['اليوم', 'مبيعات', 'صافي']} rows={monthTotals.days.map((row) => [dayLabel(row.day), egp(row.sales), egp(row.net)])} />
                            <p className="nq-sheet-foot">التقرير من حركات البرنامج على جهاز المحل. مفيش ضريبة ولا تأمينات محسوبة، ومفيش مرتجعات مش مسجلة.</p>
                        </Sheet>
                    ) : null}
                </>
            ) : null}

            {tab === 'customers' ? (
                <>
                    <Panel title="قيمة الولااء" sub="الالتزام اللي على المحل ناحية العملاء، محسوب من الأرصدة المفتوحة.">
                        <ul className="nq-list">
                            <li><span>عملاء مسجلين</span><b>{customersLabel(customers.length)}</b></li>
                            <li><span>نقاط مفتوحة</span><b>{openPoints}</b></li>
                            <li><span>قيمتها بالجنيه</span><b>{egp(pointsLiability)} ج.م</b></li>
                            <li><span>أختام مفتوحة</span><b>{openStamps}</b></li>
                            <li><span>مكافآت استلموها</span><b>{rewardsTaken}</b></li>
                            <li><span>غايبين 30 يوم</span><b>{customers.filter((row) => row.lastDays !== null && row.lastDays >= 30).length}</b></li>
                        </ul>
                        <p className="nq-fine">قيمة النقاط = النقاط المفتوحة × {store.data.shop.pointValueEgp} ج.م. الرقم ده التزام، مش ربح: العميل يقدر يستخدمه في أي وقت.</p>
                    </Panel>

                    <Panel title="أعلى 8 عملاء" sub="بقيمة الشراء المسجلة على الجهاز.">
                        <Table
                            head={['العميل', 'الفئة', 'زيارات', 'قيمة الشراء', 'آخر زيارة']}
                            rows={customers
                                .slice()
                                .sort((a, b) => b.life.spend - a.life.spend)
                                .slice(0, 8)
                                .map((row) => [
                                    row.customer.name,
                                    tierLabel(row.tier),
                                    String(row.life.visits),
                                    `${egp(row.life.spend)} ج.م`,
                                    row.lastDays === null ? '—' : row.lastDays === 0 ? 'النهاردة' : `${row.lastDays} يوم`,
                                ])}
                        />
                    </Panel>

                    <Panel title="غايبين محتاجين متابعة" sub="آخر زيارة من 30 يوم أو أكتر، مرتبين بالأقدم.">
                        <Table
                            head={['العميل', 'آخر زيارة', 'قيمة شرائه', 'رصيده']}
                            rows={customers
                                .filter((row) => row.lastDays !== null && row.lastDays >= 30)
                                .sort((a, b) => (b.lastDays || 0) - (a.lastDays || 0))
                                .slice(0, 10)
                                .map((row) => [row.customer.name, `${row.lastDays} يوم`, `${egp(row.life.spend)} ج.م`, `${row.balance.points} نقطة`])}
                        />
                        {customers.filter((row) => row.lastDays !== null && row.lastDays >= 30).length === 0 ? <p className="nq-sub">مفيش عميل غايب 30 يوم.</p> : null}
                    </Panel>
                </>
            ) : null}

            {tab === 'stock' ? (
                <>
                    <Panel title="المخزون" sub="القيمة بتكلفة الشراء، والقيمة بسعر البيع، والفرق بينهم.">
                        <ul className="nq-list">
                            <li><span>عدد الأصناف</span><b>{store.ops.stock.items.length}</b></li>
                            <li><span>قيمة المخزون بتكلفة</span><b>{egp(stockValue(store.ops.stock))} ج.م</b></li>
                            <li><span>قيمته بسعر البيع</span><b>{egp(retailValue(store.ops.stock))} ج.م</b></li>
                            <li><span>الربح المتوقع لو اتباع كله</span><b>{egp(retailValue(store.ops.stock) - stockValue(store.ops.stock))} ج.م</b></li>
                            <li><span>أصناف تحت الحد</span><b>{lowStock(store.ops.stock).length}</b></li>
                            <li><span>أصناف من غير أي بيع</span><b>{dead.length}</b></li>
                            <li><span>قيمة اللي اتباع</span><b>{egp(soldValue)} ج.م</b></li>
                        </ul>
                    </Panel>

                    <Panel title="الأصناف الأكثر بيعًا" sub="بالكمية اللي خرجت من المخزون كبيع.">
                        <Table
                            head={['الصنف', 'اتباع', 'قيمة البيع', 'المتاح', 'الهامش']}
                            rows={items
                                .slice(0, 8)
                                .map((row) => [row.item.name, String(row.stats.soldQty), `${egp(row.stats.soldValue)} ج.م`, String(row.item.qty), `${row.stats.marginPct}%`])}
                        />
                        {items.length === 0 ? <p className="nq-sub">مفيش أصناف لسه.</p> : null}
                    </Panel>

                    <Panel title="أصناف واقفة" sub="موجودة في المخزون ومن غير أي حركة بيع. دي فلوس نايمة على الرف.">
                        <Table
                            head={['الصنف', 'المتاح', 'قيمة بتكلفة', 'من إمتى']}
                            rows={dead.slice(0, 10).map((row) => [row.item.name, String(row.item.qty), `${egp(row.item.qty * row.item.cost)} ج.م`, formatDay(row.item.createdAt)])}
                        />
                        {dead.length === 0 ? <p className="nq-sub">كل صنف في المخزون اتباع مرة على الأقل.</p> : null}
                    </Panel>

                    <Panel title="أعمار ديون الموردين" sub="المستحق مقسوم على حسب الاستحقاق: متأخر، خلال 30 يوم، خلال 7 أيام، ولسه.">
                        <Table
                            head={['المورد', 'متأخر', 'خلال 30', 'خلال 7', 'لسه', 'الإجمالي']}
                            rows={aging.map((row) => [row.name, egp(row.late), egp(row.late30), egp(row.due7), egp(row.current), `${egp(row.total)} ج.م`])}
                        />
                        <p className="nq-fine">المستحق الكلي للموردين: {egp(totalOwed(store.ops.partners))} ج.م · رصيد الخزينة: {egp(cashBalance(store.ops.cash))} ج.م.</p>
                    </Panel>
                </>
            ) : null}

            {tab === 'staff' ? (
                <>
                    <Panel title={`رواتب ${monthLabel(month)}`} sub="الأساس والسلف والخصومات والمدفوع، من حركات المرتبات.">
                        <ul className="nq-list">
                            <li><span>إجمالي المرتبات</span><b>{egp(payroll)} ج.م</b></li>
                            <li><span>اتقبض في الشهر</span><b>{egp(paidMonth)} ج.م</b></li>
                            <li><span>سلف الشهر</span><b>{egp(advanceMonth)} ج.م</b></li>
                            <li><span>خصومات الشهر</span><b>{egp(deductionMonth)} ج.م</b></li>
                            <li><span>تسجيلات حضور</span><b>{punchesMonth}</b></li>
                        </ul>
                        <Table
                            head={['الموظف', 'الوظيفة', 'المرتب', 'سلف', 'خصم', 'اتقبض']}
                            rows={store.ops.people.staff.map((member) => [
                                member.name,
                                member.job,
                                egp(member.salary),
                                egp(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'advance').reduce((sum, doc) => sum + doc.amount, 0)),
                                egp(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'deduction').reduce((sum, doc) => sum + doc.amount, 0)),
                                egp(monthDocs.filter((doc) => doc.staffId === member.id && doc.kind === 'salary').reduce((sum, doc) => sum + doc.amount, 0)),
                            ])}
                        />
                        <p className="nq-fine">الكشف التفصيلي لكل موظف في تبويب «الناس ← الموظفين»، وفيه قسيمة راتب للطبع.</p>
                    </Panel>

                    <Panel title="حضور الشهر" sub="مجموع الأيام والتأخير والإضافي لكل موظف.">
                        <Table
                            head={['الموظف', 'أيام', 'تأخير (دقيقة)', 'إضافي (دقيقة)']}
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
                                return [member.name, String(mine.length), String(late), String(extra)];
                            })}
                        />
                        <p className="nq-fine">الأرقام من تسجيلات الحضور. اليوم اللي ملهاش تسجيل مش محسوب غياب، ومش محسوب حضور.</p>
                    </Panel>
                </>
            ) : null}

            <Panel title="اللي التقرير ده مش بيقوله" sub="عشان محدش ياخد رقم ويبني عليه قرار أكبر منه.">
                <ul className="nq-list">
                    <li><span>ضريبة أو تأمينات</span><b>مش محسوبة</b></li>
                    <li><span>بضاعة اتاخدت من غير تسجيل</span><b>مش داخلة</b></li>
                    <li><span>فواتير آجلة للعملاء</span><b>مش موجودة</b></li>
                    <li><span>مرتجعات بعد 15 دقيقة</span><b>مسجلة كإلغاء، مش كمرتجع</b></li>
                </ul>
                <p className="nq-fine">البيع بالآجل والمرتجعات والضرايب متأجلة بقرار من الاجتماع، ومكتوبة في صفحة الحماية.</p>
            </Panel>
        </>
    );
}
