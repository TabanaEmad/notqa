import React, { useMemo, useState } from 'react';
import { CopyButton } from './kit';
import { Btn, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { balanceOf, customersLabel, dayKey, daysSince, entryText, formatDay, formatTime, pointsLabel, stampsLabel, summaryOf, summaryText, todayKey } from './lib/model';
import { PAY_LABEL, agingOf, cashBalance, dayLabel, dayReport, drawerBalance, egp, lowStock, monthKey, monthReport, openShift, totalOwed } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { dayDoc } from './lib/docs';
import { MethodBars, SalesLine, StampsRing } from './Charts';

const UNDO_WINDOW = 15 * 60 * 1000;

export function Dashboard({ store, onOpen }: { store: Store; onOpen: (group: string, sub: string) => void }) {
    const [undoNote, setUndoNote] = useState<Result | null>(null);
    const { customers, ledger, shop } = store.data;

    const today = todayKey();
    const summary = useMemo(() => summaryOf(store.data, today), [store.data, today]);
    const opsMonth = useMemo(() => monthReport(store.ops, monthKey(Date.now())), [store.ops]);
    const earn = useMemo(() => ledger.filter((entry) => entry.kind === 'earn'), [ledger]);
    const day = useMemo(() => dayReport(store.ops, earn, today), [store.ops, earn, today]);
    const hereToday = store.ops.people.punches.filter((punch) => punch.d === today).length;
    const shift = openShift(store.ops.front);

    const numbers = useMemo(() => {
        const todayVisits = earn.filter((entry) => dayKey(entry.at) === today);
        let points = 0;
        let stamps = 0;
        for (const customer of customers) {
            const balance = balanceOf(store.data.carry, ledger, customer.id);
            points += balance.points;
            stamps += balance.stamps;
        }
        const redeems = ledger.filter((entry) => entry.kind === 'redeem').length;
        const average = earn.length ? Math.round(earn.reduce((sum, entry) => sum + (entry.amount || 0), 0) / earn.length) : 0;
        return { todayVisits: todayVisits.length, points, stamps, redeems, average };
    }, [customers, earn, ledger, store.data.carry, today]);

    // The last seven days, counted the same way as the day report, so the bars
    // and the number under them cannot disagree.
    const week = useMemo(() => {
        const days: { day: string; sales: number; net: number }[] = [];
        for (let back = 6; back >= 0; back -= 1) {
            const key = dayKey(Date.now() - back * 86400000);
            const report = dayReport(store.ops, earn, key);
            days.push({ day: key, sales: report.sales, net: report.net });
        }
        const peak = Math.max(1, ...days.map((row) => row.sales));
        return { days, peak, total: days.reduce((sum, row) => sum + row.sales, 0) };
    }, [earn, store.ops]);

    const lapsed = useMemo(
        () =>
            customers
                .map((customer) => {
                    const mine = ledger.filter((entry) => entry.customerId === customer.id);
                    return { customer, lastDays: mine.length ? daysSince(mine[0].at) : 999 };
                })
                .filter((row) => row.lastDays >= 30),
        [customers, ledger],
    );

    const alerts = useMemo(() => {
        const rows: { title: string; detail: string; group: string; sub: string; action: string; tone: 'warn' | 'note' }[] = [];
        const low = lowStock(store.ops.stock);
        if (low.length > 0) {
            rows.push({
                title: `${low.length} صنف تحت الحد الأدنى`,
                detail: low.slice(0, 3).map((item) => `${item.name} (${item.qty})`).join(' · '),
                group: 'stock',
                sub: '',
                action: 'المخزون',
                tone: 'warn',
            });
        }
        const aging = agingOf(store.ops.partners);
        const overdue = aging.reduce((sum, row) => sum + row.late + row.late30, 0);
        const overdueOld = aging.reduce((sum, row) => sum + row.late, 0);
        if (overdue > 0.01) {
            rows.push({
                title: `مستحق لموردين متأخر ${egp(overdue)} ج.م`,
                detail:
                    overdueOld > 0.01
                        ? `${aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · ')} — منهم ${egp(overdueOld)} ج.م فاتوا 30 يوم`
                        : `${aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · ')} — كلهم متأخرين أقل من 30 يوم`,
                group: 'money',
                sub: 'suppliers',
                action: 'الموردين',
                tone: 'warn',
            });
        }
        if (!shift) {
            rows.push({ title: 'مفيش وردية مفتوحة', detail: 'فاتورة النهاردة مش هتتحسب على وردية، والفرق في الدرج مش هيبان.', group: 'money', sub: 'shifts', action: 'افتح وردية', tone: 'note' });
        }
        const missingOut = store.ops.people.punches.filter((punch) => punch.d === today && punch.o === null).length;
        if (missingOut > 0) {
            rows.push({ title: `${missingOut} موظف مسجل حضور من غير انصراف`, detail: 'ده بيأثر على كشف الحضور وحساب الإضافي.', group: 'people', sub: 'attendance', action: 'الحضور', tone: 'note' });
        }
        if (lapsed.length > 0) {
            rows.push({ title: `${customersLabel(lapsed.length)} غايبين من 30 يوم`, detail: 'الرسايل جاهزة للنسخ في تبويب الرسايل.', group: 'marketing', sub: '', action: 'الرسايل', tone: 'note' });
        }
        return rows;
    }, [lapsed.length, shift, store.ops.people.punches, store.ops.partners, store.ops.stock, today]);

    const change = summary.yesterdayRevenue > 0 ? Math.round(((summary.revenue - summary.yesterdayRevenue) / summary.yesterdayRevenue) * 100) : null;
    const verdict =
        summary.visits === 0
            ? 'مفيش زيارة مسجلة النهاردة لسه.'
            : change === null
              ? `مفيش مبيعات مسجلة إمبارح، فمفيش مقارنة. أعلى فاتورة النهاردة ${summary.top ? summary.top.amount : 0} ج.م لـ${summary.top ? summary.top.name.split(' ')[0] : '—'}.`
              : change === 0
                ? `زي إمبارح بالظبط. أعلى فاتورة ${summary.top ? summary.top.amount : 0} ج.م.`
                : change > 0
                  ? `أعلى من إمبارح بـ${change}٪. أعلى فاتورة ${summary.top ? summary.top.amount : 0} ج.م.`
                  : `أقل من إمبارح بـ${Math.abs(change)}٪. أعلى فاتورة ${summary.top ? summary.top.amount : 0} ج.م.`;

    return (
        <>
            <ReportBar doc={dayDoc(store, todayKey())} note="تقرير النهاردة، ملف Excel أو ورقة للطباعة." />
            <div className="nq-kpis">
                <Kpi value={customers.length} label="عميل مسجل" />
                <Kpi value={numbers.todayVisits} label="زيارة النهاردة" />
                <Kpi value={numbers.points} label="نقاط مفتوحة" />
                <Kpi value={numbers.stamps} label="أختام مفتوحة" />
            </div>

            <div className="nq-charts">
                <SalesLine
                    title="مبيعات آخر 7 أيام"
                    caption={`${Math.round(week.total)} ج.م في الأسبوع`}
                    points={week.days.map((row) => ({ day: row.day, label: dayLabel(row.day), value: row.sales }))}
                />
                <MethodBars title="الدفع النهاردة" rows={day.methods.map((row) => ({ label: PAY_LABEL[row.method], value: row.total, count: row.count }))} />
                <StampsRing
                    title="أختام قربت من المكافأة"
                    caption={`${numbers.stamps} ختم مفتوح`}
                    value={numbers.stamps}
                    target={Math.max(1, customers.length * shop.stampsForFree)}
                />
            </div>

            <Panel title="محتاج انتباهك" sub="الحاجات اللي لو سبتها بتتحول لخسارة: مخزون ناقص، ديون متأخرة، وردية مفتوحة، وناس غايبة.">
                {alerts.length === 0 ? (
                    <p className="nq-sub">كل حاجة في مكانها النهاردة: مفيش صنف تحت الحد، ولا دين متأخر، والوردية مفتوحة، ومفيش غايب محتاج متابعة.</p>
                ) : (
                    <ul className="nq-alerts">
                        {alerts.map((alert) => (
                            <li key={alert.title} className={alert.tone === 'warn' ? 'is-warn' : ''}>
                                <div>
                                    <b>{alert.title}</b>
                                    <i>{alert.detail}</i>
                                </div>
                                <Btn kind="ghost" small onClick={() => onOpen(alert.group, alert.sub)}>
                                    {alert.action}
                                </Btn>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel title="المحل في سطر" sub="أرقام الخزينة والموردين والمخزون والحضور، من نفس الحركات. تفاصيل كل واحدة في تبويبها.">
                <ul className="nq-list">
                    <li><span>رصيد الخزينة</span><b>{egp(cashBalance(store.ops.cash))} ج.م</b></li>
                    <li><span>كاش متوقع في الدرج</span><b>{egp(drawerBalance(store.ops.cash))} ج.م</b></li>
                    <li><span>مستحق للموردين</span><b>{egp(totalOwed(store.ops.partners))} ج.م</b></li>
                    <li><span>أصناف تحت الحد الأدنى</span><b>{lowStock(store.ops.stock).length} من {store.ops.stock.items.length}</b></li>
                    <li><span>حضروا النهاردة</span><b>{hereToday} من {store.ops.people.staff.length}</b></li>
                    <li><span>صافي الشهر</span><b className={opsMonth.net < 0 ? 'is-out' : ''}>{egp(opsMonth.net)} ج.م</b></li>
                </ul>
            </Panel>

            <Panel title="ملخص النهاردة" sub={`كل رقم هنا محسوب من دفتر الحركات، ومقفول على يوم ${formatDay(new Date(`${today}T12:00:00Z`).getTime())}.`}>
                <div className="nq-summary">
                    <div className="nq-summary-main">
                        <b>{summary.revenue}</b>
                        <span>جنيه مبيعات مسجلة</span>
                    </div>
                    <div className="nq-summary-grid">
                        <div><b>{summary.visits}</b><span>زيارة</span></div>
                        <div><b>{summary.customers}</b><span>عميل مختلف</span></div>
                        <div><b>{summary.newCustomers}</b><span>عميل جديد</span></div>
                        <div><b>{summary.rewards}</b><span>مكافأة اتستبدلت</span></div>
                    </div>
                </div>
                <p className="nq-calc">{verdict}</p>
                <ul className="nq-list">
                    <li><span>فواتير النهاردة</span><b>{day.invoices}</b></li>
                    <li><span>متوسط الفاتورة</span><b>{egp(summary.average)} ج.م</b></li>
                    <li><span>مبيعات كارت العميل</span><b>{egp(day.loyaltySales)} ج.م</b></li>
                    <li><span>مبيعات زوار من غير كارت</span><b>{egp(day.walkInSales)} ج.م</b></li>
                    {day.methods
                        .filter((row) => row.total > 0)
                        .map((row) => (
                            <li key={row.method}>
                                <span>{PAY_LABEL[row.method]} ({row.count} فاتورة)</span>
                                <b>{egp(row.total)} ج.م</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-fine">نقاط اتصرفت النهاردة: {summary.pointsIssued} · أختام: {summary.stampsIssued} · إمبارح: {summary.yesterdayRevenue} ج.م.</p>
                <div className="nq-act nq-act-row">
                    <CopyButton text={summaryText(summary, shop)} label="انسخ ملخص اليوم" />
                </div>
                <p className="nq-fine">الملخص بيتحسب من الحركات، مش من أرقام بتتكتب بإيد، فمش بيختلف مع أرصدة العملاء.</p>
            </Panel>

            <Panel title="آخر 7 أيام" sub={`إجمالي الأسبوع ${egp(week.total)} ج.م من الفواتير المسجلة.`}>
                <div className="nq-bars" role="img" aria-label="مبيعات آخر 7 أيام">
                    {week.days.map((row) => (
                        <div className="nq-bar-col" key={row.day}>
                            <span className="nq-bar-value">{row.sales > 0 ? egp(row.sales) : '—'}</span>
                            <div className="nq-bar-fill" style={{ height: `${Math.max(4, Math.round((row.sales / week.peak) * 100))}%` }} />
                            <span className="nq-bar-label">{dayLabel(row.day)}</span>
                        </div>
                    ))}
                </div>
                <p className="nq-fine">الأعمدة من حركات الخزينة، مش من الفواتير بس: أي إيراد مسجل داخل في اليوم.</p>
            </Panel>

            <Panel title="قراءة سريعة" sub="كل رقم هنا محسوب من دفتر الحركات، مش رقم مكتوب بإيد.">
                <ul className="nq-list">
                    <li><span>متوسط الفاتورة (كل الفترات)</span><b>{numbers.average} ج.م</b></li>
                    <li><span>مكافآت اتستبدلت</span><b>{numbers.redeems}</b></li>
                    <li><span>حركات في الدفتر</span><b>{ledger.length}</b></li>
                    <li><span>تكلفة الرسالة الواحدة</span><b>{shop.messageCostEgp} ج.م</b></li>
                    <li><span>غايبين 30 يوم</span><b>{lapsed.length} عميل</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => onOpen('marketing', '')}>افتح الرسايل</Btn>
                    <Btn kind="ghost" small onClick={() => onOpen('reports', '')}>افتح التقارير</Btn>
                </div>
            </Panel>

            <Panel title="آخر الحركة" sub="آخر 6 حركات على المحل. أي حركة من أقل من ربع ساعة تقدر تلغيها.">
                <ul className="nq-list">
                    {ledger.slice(0, 6).map((entry) => {
                        const customer = customers.find((item) => item.id === entry.customerId);
                        const canUndo = entry.kind !== 'undo' && Date.now() - entry.at < UNDO_WINDOW;
                        return (
                            <li key={entry.id}>
                                <span>
                                    {entry.kind === 'earn'
                                        ? `فاتورة ${entry.amount} ج.م${customer ? ` — ${customer.name.split(' ')[0]}` : ''}`
                                        : entry.kind === 'undo'
                                          ? 'حركة ملغية'
                                          : `استبدال ${entry.reward || ''}`}
                                    <br />
                                    <i>{formatDay(entry.at)} · {formatTime(entry.at)} · {entry.by}</i>
                                </span>
                                <span className="nq-row-end">
                                    <b>{entryText(entry)}</b>
                                    {canUndo ? <Btn kind="ghost" small onClick={() => setUndoNote(store.undoEntry(entry.id))}>تراجع</Btn> : null}
                                </span>
                            </li>
                        );
                    })}
                </ul>
                {ledger.length === 0 ? <p className="nq-sub">مفيش حركات لسه.</p> : null}
                <Note result={undoNote} />
                <p className="nq-fine">
                    التراجع بيكتب حركة عكسية في الدفتر بدل ما يمسح الأصل، وللفاتورة بيرجّع النقاط والفلوس والبضاعة مع بعض. الرصيد الحالي: {pointsLabel(numbers.points)} و{stampsLabel(numbers.stamps)} مفتوحة عند العملاء.
                </p>
            </Panel>
        </>
    );
}
