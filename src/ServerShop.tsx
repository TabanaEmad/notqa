import React, { useEffect, useMemo, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { Btn, Empty, Kpi, Panel, Table } from './ui';
import { formatDay, formatTime } from './lib/model';
import { egp } from './lib/ops';
import { isError, readDayReport, readMemberships, readShopSnapshot } from './lib/remote';
import type { DayReportRow, InvoiceRow, MemberRow, ShopSnapshot } from './lib/remote';
import { flushQueue, linkShop, pendingSales } from './lib/sync';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import type { Store } from './store';

// The shop as the server has it, next to the shop as this device has it.
//
// Two rules shape the screen:
// 1. It says which one it is showing. Every number is labelled «من السيرفر» or
//    «من كتب الجهاز ده», so nobody has to guess where a figure came from.
// 2. When the two disagree it shows both numbers and names each source. It never
//    says "there is a difference" and leaves the shopkeeper to work out which is
//    right, and it never overwrites either side on its own.

function today(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function localToday(store: Store): { count: number; total: number } {
    const key = formatDay(Date.now());
    const rows = store.ops.front.invoices.filter((invoice) => !invoice.voidedAt && formatDay(invoice.at) === key);
    return { count: rows.length, total: Math.round(rows.reduce((sum, row) => sum + row.total, 0) * 100) / 100 };
}

export function ServerShop({ store }: { store: Store }) {
    const [session, setSession] = useState<ServerSession | null>(null);
    const [members, setMembers] = useState<MemberRow[] | null>(null);
    const [shopId, setShopId] = useState<string>('');
    const [snapshot, setSnapshot] = useState<ShopSnapshot | null>(null);
    const [report, setReport] = useState<DayReportRow | null>(null);
    const [problem, setProblem] = useState<string>('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let alive = true;
        (async () => {
            const live = await liveSession();
            if (!alive) return;
            setSession(live);
            if (!live) {
                setLoading(false);
                return;
            }
            const rows = await readMemberships(live);
            if (!alive) return;
            if (isError(rows)) {
                setProblem(rows.error);
                setLoading(false);
                return;
            }
            setMembers(rows);
            setShopId(rows[0]?.shop_id || '');
            // Remember where the counter sends its sales. One shop on the account
            // is the usual case; with more than one the cashier's choice sticks.
            if (rows.length === 1) linkShop(rows[0].shop_id);
            setLoading(false);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        setLoading(true);
        setProblem('');
        (async () => {
            const [data, day] = await Promise.all([readShopSnapshot(session, shopId), readDayReport(session, shopId, today())]);
            if (!alive) return;
            if (isError(data)) setProblem(`مش قادر أقرا بيانات الفرع من السيرفر: ${data.error}`);
            else setSnapshot(data);
            if (isError(day)) setProblem((current) => current || `مش قادر أقرا تقرير اليوم من السيرفر: ${day.error}`);
            else setReport(day);
            setLoading(false);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId]);

    const [queue, setQueue] = useState(() => pendingSales());
    const [flushing, setFlushing] = useState(false);
    const [flushNote, setFlushNote] = useState('');
    const local = useMemo(() => localToday(store), [store]);
    const shopName = members?.find((row) => row.shop_id === shopId)?.shops?.name || '';

    if (!session) {
        return (
            <Panel title="الفرع على السيرفر" sub="محتاج تدخل بحساب السيرفر الأول.">
                <Empty title="مفيش حساب سيرفر على الجهاز ده" sub="ادخل بحساب السيرفر من شاشة الدخول، وبعدها هتلاقي فرعك هنا." />
            </Panel>
        );
    }

    if (members && members.length === 0) {
        return (
            <Panel title="الفرع على السيرفر" sub={session.user.email}>
                <Empty title="الحساب ده لسه مالوش فرع على السيرفر" sub="اعمل فرع من «محل جديد» على السيرفر، وبعدها هتلاقي بياناته هنا." />
            </Panel>
        );
    }

    const serverSales = report ? Number(report.sales) : null;
    // A difference is either a different total or a different count. Comparing the
    // total alone would call 250 ج.م from one invoice and 250 ج.م from three the
    // same, which is exactly the kind of quiet agreement this screen must not do.
    const differs = serverSales !== null && (Math.abs(serverSales - local.total) > 0.01 || (report ? report.sales_count : 0) !== local.count);

    return (
        <>
            <Panel
                title="الفرع على السيرفر"
                sub={shopName ? `${shopName} · ${session.user.email}` : session.user.email}
            >
                <p className="nq-fine">
                    كل رقم في الشاشة دي مكتوب جنبه مصدره: «من السيرفر» يعني مقروء من قاعدة بيانات السيرفر دلوقتي، و«من كتب الجهاز ده» يعني محسوب من الفواتير
                    المحفوظة على المتصفح. الاتنين مش بيعدّلوا بعض.
                </p>
                {members && members.length > 1 ? (
                    <label className="nq-field">
                        <span>الفرع</span>
                        <select value={shopId} onChange={(event) => setShopId(event.target.value)}>
                            {members.map((row) => (
                                <option key={row.shop_id} value={row.shop_id}>{row.shops?.name || row.shop_id}</option>
                            ))}
                        </select>
                    </label>
                ) : null}
                {problem ? (
                    <Callout title="في حاجة مش مقروءة" tone="warning">
                        <p className="nq-callout-p">{problem}</p>
                    </Callout>
                ) : null}
                {loading ? <p className="nq-sub">بيقرا من السيرفر…</p> : null}
            </Panel>

            {snapshot && report ? (
                <>
                    <div className="nq-kpis">
                        <Kpi value={snapshot.customers.length} label="عميل · من السيرفر" />
                        <Kpi value={snapshot.items.length} label="صنف · من السيرفر" />
                        <Kpi value={snapshot.invoices.length} label="فاتورة · من السيرفر" />
                        <Kpi value={egp(Number(report.sales))} label="مبيعات النهاردة · من السيرفر" />
                    </div>

                    <Panel title="مبيعات النهاردة: السيرفر والجهاز" sub="نفس اليوم من المصدرين، كل واحد باسمه.">
                        <Table
                            head={['المصدر', 'عدد الفواتير', 'الإجمالي']}
                            rows={[
                                ['من السيرفر (invoices)', String(report.sales_count), `${egp(Number(report.sales))} ج.م`],
                                ['من كتب الجهاز ده (الفواتير المحفوظة هنا)', String(local.count), `${egp(local.total)} ج.م`],
                            ]}
                        />
                        {differs ? (
                            <Callout title="الرقمين مختلفين" tone="warning">
                                <p className="nq-callout-p">
                                    السيرفر بيقول {egp(Number(report.sales))} ج.م في {report.sales_count} فاتورة. الجهاز ده بيقول {egp(local.total)} ج.م في{' '}
                                    {local.count} فاتورة. الرقمين من مصدرين مختلفين، ومفيش واحد اتكتب فوق التاني.
                                </p>
                                <p className="nq-callout-p">
                                    السيرفر هو الأصل لما البيانات تتنقل عليه. اللي على الجهاز ده فواتير اتسجلت هنا ولسه ماوصلتش السيرفر.
                                </p>
                            </Callout>
                        ) : (
                            <p className="nq-fine">
                                الرقمين متساويين النهاردة: {egp(Number(report.sales))} ج.م في {report.sales_count} فاتورة، من السيرفر ومن كتب الجهاز.
                            </p>
                        )}
                    </Panel>

                    <Panel
                        title="فواتير على الجهاز لسه ماوصلتش السيرفر"
                        sub="كل بيعة بتتكتب على الجهاز الأول، وبعدها بتتبعت للسيرفر برقم محفوظ قبل الإرسال، فإعادة المحاولة مش بتعمل فاتورة تانية."
                    >
                        <ul className="nq-list">
                            <li><span>مستنية الإرسال</span><b>{queue.length}</b></li>
                            <li><span>آخر محاولة</span><b>{queue.length && queue[queue.length - 1].lastError ? queue[queue.length - 1].lastError : 'مفيش'}</b></li>
                        </ul>
                        {queue.length === 0 ? <p className="nq-fine">مفيش حاجة مستنية: كل الفواتير اللي على الجهاز وصلت السيرفر.</p> : null}
                        <div className="nq-act nq-act-row">
                            <Btn
                                kind="ghost"
                                small
                                disabled={flushing || queue.length === 0}
                                onClick={async () => {
                                    if (!session) return;
                                    setFlushing(true);
                                    const result = await flushQueue(session);
                                    setQueue(pendingSales());
                                    setFlushing(false);
                                    setFlushNote(
                                        result.failed === 0
                                            ? `اتبعتت ${result.sent} فاتورة.`
                                            : `اتبعتت ${result.sent}، وفاضل ${result.failed}${result.lastError ? `: ${result.lastError}` : ''}`,
                                    );
                                }}
                            >
                                {flushing ? 'بيبعت…' : 'ابعت اللي مستني'}
                            </Btn>
                        </div>
                        {flushNote ? <p className="nq-fine">{flushNote}</p> : null}
                    </Panel>

                    <Panel title="آخر الفواتير على السيرفر" sub="من جدول invoices وبنودها من invoice_items.">
                        {snapshot.invoices.length === 0 ? (
                            <Empty title="مفيش فواتير على السيرفر لسه" sub="أول بيع يتكتب بـcreate_invoice هيظهر هنا." />
                        ) : (
                            <ul className="nq-pick">
                                {snapshot.invoices.slice(0, 10).map((invoice: InvoiceRow) => (
                                    <li key={invoice.id}>
                                        <div className="nq-pick-row nq-pick-row-static">
                                            <span>
                                                <b>{invoice.number}</b>
                                                <i>
                                                    {formatDay(new Date(invoice.issued_at).getTime())} · {formatTime(new Date(invoice.issued_at).getTime())} ·{' '}
                                                    {invoice.invoice_items.length} بند · {invoice.status === 'paid' ? 'مدفوعة' : invoice.status === 'partial' ? 'مدفوعة جزئيًا' : 'غير مدفوعة'}
                                                </i>
                                            </span>
                                            <span className="nq-pick-bal">{egp(Number(invoice.total))} ج.م</span>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <Panel title="العملاء على السيرفر" sub="من جدول customers.">
                        {snapshot.customers.length === 0 ? (
                            <Empty title="مفيش عملاء على السيرفر" sub="أول عميل يتضاف هيتكتب هنا." />
                        ) : (
                            <Table
                                head={['العميل', 'الكود', 'موافق على الرسايل']}
                                rows={snapshot.customers.slice(0, 20).map((row) => [row.name, row.code, row.consent ? 'أيوه' : 'لأ'])}
                            />
                        )}
                        <div className="nq-act nq-act-row">
                            <CopyButton text={shopId} label="انسخ رقم الفرع على السيرفر" />
                        </div>
                        <p className="nq-fine">رقم الفرع على السيرفر: {shopId}</p>
                    </Panel>
                </>
            ) : null}

            {!loading && !snapshot && !problem ? (
                <Panel title="الفرع على السيرفر">
                    <Empty title="مفيش بيانات" sub="اختار فرع، أو اتأكد إن الحساب عضو في فرع." />
                </Panel>
            ) : null}

            <Panel title="رحّل بيانات الجهاز مرة واحدة" sub="لسه مش متاح.">
                <p className="nq-sub">
                    المحل اللي عنده فواتير على الجهاز من قبل السيرفر هيحتاج خطوة واحدة تنقل القديم كرصيد افتتاحي، بدل ما يفضل ورا. المكان محجوز هنا، والخطوة نفسها
                    مش متعمولة بعد.
                </p>
                <Callout title="ليه مش دلوقتي؟" tone="note">
                    <p className="nq-callout-p">الترحيل لازم يتحسب على السيرفر مرة واحدة بس، ويرفض يشتغل مرتين، ويتكتب في سجل المحل. ده شغل الدالة، مش شغل الشاشة.</p>
                </Callout>
            </Panel>

            {members ? (
                <Panel title="حسابك على السيرفر" sub={session.user.email}>
                    <ul className="nq-list">
                        {members.map((row) => (
                            <li key={row.shop_id}>
                                <span>{row.shops?.name || row.shop_id}</span>
                                <b>{row.role === 'owner' ? 'صاحب المحل' : row.role === 'cashier' ? 'كاشير' : row.role}</b>
                            </li>
                        ))}
                    </ul>
                </Panel>
            ) : null}
        </>
    );
}
