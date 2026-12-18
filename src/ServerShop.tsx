import React, { useEffect, useMemo, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { Btn, Empty, Kpi, Panel, Table } from './ui';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { egp } from './lib/ops';
import { isError, readDayReport, readMemberships, readShopSnapshot } from './lib/remote';
import type { DayReportRow, InvoiceRow, MemberRow, ShopSnapshot } from './lib/remote';
import { flushQueue, linkShop, pendingSales } from './lib/sync';
import { WorkQueueNotice } from './WorkQueueNotice';
import { cleanReason } from './serverInvoices';
import { countInvoices } from './lib/invoicesApi';
import { liveSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import type { ServerSession } from './lib/supabase';
import type { Store } from './store';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

// The dates follow the page's language and its numerals: formatDay/formatTime
// in lib/model are Arabic-only.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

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
    const key = dayText(Date.now());
    const rows = store.ops.front.invoices.filter((invoice) => !invoice.voidedAt && dayText(invoice.at) === key);
    return { count: rows.length, total: Math.round(rows.reduce((sum, row) => sum + row.total, 0) * 100) / 100 };
}

export function ServerShop({ store }: { store: Store }) {
    const [session, setSession] = useState<ServerSession | null>(null);
    const [members, setMembers] = useState<MemberRow[] | null>(null);
    const [shopId, setShopId] = useState<string>('');
    const [snapshot, setSnapshot] = useState<ShopSnapshot | null>(null);
    const [report, setReport] = useState<DayReportRow | null>(null);
    // اليوم اللي `day_report` اتقرا بيه. صفوف «النهاردة» بتتفلتر عليه هو، مش على
    // إجمالي كل الفواتير اللي جاية في اللقطة.
    const [reportDay, setReportDay] = useState('');
    const [todayLiveInvoiceCount, setTodayLiveInvoiceCount] = useState<number | null>(null);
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
            // نفس المحل اللي الشاشات التانية بتقرا منه: من الجلسة، مش أول صف
            // في القايمة.
            const mine = (await resolveShopId(live)) || '';
            const known = rows.some((row) => row.shop_id === mine);
            setShopId(known ? mine : rows[0]?.shop_id || '');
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
            const day = today();
            const [data, dayReport, totalToday, reversedToday] = await Promise.all([
                readShopSnapshot(session, shopId),
                readDayReport(session, shopId, day),
                countInvoices(session, shopId, { from: day, to: day }),
                countInvoices(session, shopId, { from: day, to: day, statuses: ['void'] }),
            ]);
            if (!alive) return;
            setReportDay(day);
            setTodayLiveInvoiceCount(totalToday.ok && reversedToday.ok ? Math.max(totalToday.count - reversedToday.count, 0) : null);
            if (isError(data)) setProblem(tr('servershop.error.snapshot', `مش قادر أقرا بيانات الفرع من السيرفر: ${data.error}`, { error: data.error }));
            else setSnapshot(data);
            if (isError(dayReport)) setProblem((current) => current || tr('servershop.error.day', `مش قادر أقرا تقرير اليوم من السيرفر: ${dayReport.error}`, { error: dayReport.error }));
            else setReport(dayReport);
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
            <Panel title={tr('servershop.title', 'الفرع على السيرفر')} sub={tr('servershop.no_session_sub', 'محتاج تدخل بحساب السيرفر الأول.')}>
                <Empty title={tr('servershop.no_session_title', 'مفيش حساب سيرفر على الجهاز ده')} sub={tr('servershop.no_session_body', 'ادخل بحساب السيرفر من شاشة الدخول، وبعدها هتلاقي فرعك هنا.')} />
            </Panel>
        );
    }

    if (members && members.length === 0) {
        return (
            <Panel title={tr('servershop.title', 'الفرع على السيرفر')} sub={session.user.email}>
                <Empty title={tr('servershop.no_branch_title', 'الحساب ده لسه مالوش فرع على السيرفر')} sub={tr('servershop.no_branch_body', 'اعمل فرع من «محل جديد» على السيرفر، وبعدها هتلاقي بياناته هنا.')} />
            </Panel>
        );
    }

    // رقمين مختلفين، وكل واحد باسمه:
    // - «مبيعات الدرج قبل التسويات» = `day_report.sales`، وفيه الفواتير الملغية.
    // - «صافي المبيعات» = الفواتير الحيّة (غير `reversed`/`void`) — نفس استعلام
    //   لوحة صاحب المحل بالحرف، عشان الرقمين يتطابقوا على الشاشتين.
    const serverSales = report ? Number(report.sales) : null;
    const isReversedStatus = (status: string) => ['void'].includes(String(status || '').toLowerCase());
    const liveBills = snapshot ? snapshot.invoices.filter((row) => !isReversedStatus(row.status)) : [];
    const liveSales = liveBills.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    // فواتير اليوم بس. اللقطة بترجع كل الفواتير، فإجماليها بيتحط في سطره لوحده
    // بره جدول «النهاردة».
    const cairoDay = (at: number) =>
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
    const todayBills = reportDay ? liveBills.filter((row) => cairoDay(new Date(row.issued_at || 0).getTime()) === reportDay) : [];
    const todayNet = todayBills.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    // A difference is either a different total or a different count. Comparing the
    // total alone would call 250 ج.م from one invoice and 250 ج.م from three the
    // same, which is exactly the kind of quiet agreement this screen must not do.
    const differs = serverSales !== null && (Math.abs(serverSales - local.total) > 0.01 || (report ? report.sales_count : 0) !== local.count);

    return (
        <>
            <Panel
                title={tr('servershop.title', 'الفرع على السيرفر')}
                sub={shopName ? `${shopName} · ${session.user.email}` : session.user.email}
            >
                <p className="nq-fine">
                    {tr('servershop.sources_note', 'كل رقم في الشاشة دي مكتوب جنبه مصدره: «من السيرفر» يعني مقروء من قاعدة بيانات السيرفر دلوقتي، و«من كتب الجهاز ده» يعني محسوب من الفواتير المحفوظة على المتصفح. الاتنين مش بيعدّلوا بعض.')}
                </p>
                {members && members.length > 1 ? (
                    <label className="nq-field">
                        <span>{sw('servershop.branch', 'الفرع')}</span>
                        <select value={shopId} onChange={(event) => setShopId(event.target.value)}>
                            {Array.from(new Map(members.map((row) => [row.shop_id, row])).values()).map((row) => (
                                <option key={row.shop_id} value={row.shop_id}>{row.shops?.name || row.shop_id}</option>
                            ))}
                        </select>
                    </label>
                ) : null}
                {problem ? (
                    <Callout title={tr('servershop.problem_title', 'في حاجة مش مقروءة')} tone="warning">
                        <p className="nq-callout-p">{problem}</p>
                    </Callout>
                ) : null}
                {loading ? <p className="nq-sub">{tr('servershop.reading', 'بيقرا من السيرفر…')}</p> : null}
            </Panel>

            {snapshot && report ? (
                <>
                    <div className="nq-kpis">
                        <Kpi value={snapshot.counts.customers === null ? '—' : num(snapshot.counts.customers)} label={tr('servershop.kpi.customers', 'عميل · من السيرفر')} />
                        <Kpi value={snapshot.counts.items === null ? '—' : num(snapshot.counts.items)} label={tr('servershop.kpi.items', 'صنف · من السيرفر')} />
                        <Kpi value={snapshot.counts.invoices === null ? '—' : num(snapshot.counts.invoices)} label={tr('servershop.kpi.invoices', 'فاتورة · من السيرفر')} />
                        <Kpi value={egp(Number(report.sales))} label={tr('servershop.kpi.sales', 'مبيعات الدرج قبل التسويات · من السيرفر')} />
                        <Kpi value={egp(liveSales)} label={tr('servershop.kpi.net_sales', 'صافي الفواتير الحيّة · كل الفترات · من السيرفر')} />
                    </div>

                    <p className="nq-fine">
                        {tr('servershop.all_periods', 'إجمالي الفواتير الحيّة على السيرفر (كل الفترات، مش النهاردة): {count} فاتورة · {total} ج.م.', {
                            count: snapshot.counts.liveInvoices === null ? '—' : num(snapshot.counts.liveInvoices),
                            total: egp(liveSales),
                        })}
                    </p>
                    <Panel title={tr('servershop.compare.title', 'مبيعات النهاردة: السيرفر والجهاز')} sub={tr('servershop.compare.sub', 'نفس اليوم من المصدرين، كل واحد باسمه.')}>
                        <Table
                            head={[tr('servershop.compare.head.source', 'المصدر'), tr('servershop.compare.head.count', 'عدد الفواتير'), tr('servershop.compare.head.total', 'الإجمالي')]}
                            rows={[
                                [tr('servershop.compare.server_row', 'من السيرفر — مبيعات الدرج قبل التسويات'), num(report.sales_count), `${egp(Number(report.sales))} ${tr('labels.money.unit', 'ج.م')}`],
                                [tr('servershop.compare.net_row', 'من السيرفر — صافي المبيعات النهاردة (الفواتير الحيّة)'), todayLiveInvoiceCount === null ? '—' : num(todayLiveInvoiceCount), `${egp(todayNet)} ${tr('labels.money.unit', 'ج.م')}`],
                                [tr('servershop.compare.device_row', 'من كتب الجهاز ده (الفواتير المحفوظة هنا)'), num(local.count), `${egp(local.total)} ${tr('labels.money.unit', 'ج.م')}`],
                            ]}
                        />
                        {differs ? (
                            <Callout title={tr('servershop.differs_title', 'الرقمين مختلفين')} tone="warning">
                                <p className="nq-callout-p">
                                    {tr('servershop.differs_body', `السيرفر بيقول ${egp(Number(report.sales))} ج.م في ${num(report.sales_count)} فاتورة. الجهاز ده بيقول ${egp(local.total)} ج.م في ${num(local.count)} فاتورة. الرقمين من مصدرين مختلفين، ومفيش واحد اتكتب فوق التاني.`, { server: egp(Number(report.sales)), serverCount: num(report.sales_count), device: egp(local.total), deviceCount: num(local.count) })}
                                </p>
                                <p className="nq-callout-p">
                                    {tr('servershop.differs_note', 'السيرفر هو الأصل لما البيانات تتنقل عليه. اللي على الجهاز ده فواتير اتسجلت هنا ولسه ماوصلتش السيرفر.')}
                                </p>
                            </Callout>
                        ) : (
                            <p className="nq-fine">
                                {tr('servershop.same_note', `الرقمين متساويين النهاردة: ${egp(Number(report.sales))} ج.م في ${num(report.sales_count)} فاتورة، من السيرفر ومن كتب الجهاز.`, { total: egp(Number(report.sales)), count: num(report.sales_count) })}
                            </p>
                        )}
                    </Panel>

                    <Panel
                        title={sw('servershop.queue.title', 'فواتير على الجهاز لسه ماوصلتش السيرفر')}
                        sub={sw('servershop.queue.sub', 'كل بيعة بتتكتب على الجهاز الأول، وبعدها بتتبعت للسيرفر برقم محفوظ قبل الإرسال، فإعادة المحاولة مش بتعمل فاتورة تانية.')}
                    >
                        <ul className="nq-list">
                            <li><span>{sw('servershop.queue.waiting', 'مستنية الإرسال')}</span><b>{num(queue.length)}</b></li>
                            <li><span>{sw('servershop.queue.last_try', 'آخر محاولة')}</span><b>{queue.length && queue[queue.length - 1].lastError ? cleanReason(queue[queue.length - 1].lastError) : sw('servershop.queue.none', 'مفيش')}</b></li>
                        </ul>
                        <WorkQueueNotice />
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
                                    setFlushNote(result.lastError ? cleanReason(result.lastError) : '');
                                }}
                            >
                                {flushing ? sw('servershop.queue.sending', 'بيبعت…') : sw('servershop.queue.send', 'ابعت اللي مستني')}
                            </Btn>
                        </div>
                        {flushNote ? <p className="nq-fine">{flushNote}</p> : null}
                    </Panel>

                    <Panel title={tr('servershop.invoices.title', 'آخر الفواتير على السيرفر')} sub={tr('servershop.invoices.sub', 'من جدول invoices وبنودها من invoice_items.')}>
                        {snapshot.invoices.length === 0 ? (
                            <Empty title={tr('servershop.invoices.empty_title', 'مفيش فواتير على السيرفر لسه')} sub={tr('servershop.invoices.empty_body', 'أول بيع يتكتب بـcreate_invoice هيظهر هنا.')} />
                        ) : (
                            <ul className="nq-pick">
                                {snapshot.invoices.slice(0, 10).map((invoice: InvoiceRow) => (
                                    <li key={invoice.id}>
                                        <div className="nq-pick-row nq-pick-row-static">
                                            <span>
                                                <b>{invoice.number}</b>
                                                <i>
                                                    {dayText(new Date(invoice.issued_at).getTime())} · {timeText(new Date(invoice.issued_at).getTime())} ·{' '}
                                                    {sw('servershop.invoices.lines', `${num(invoice.invoice_items.length)} بند`, { count: num(invoice.invoice_items.length) })} · {invoice.status === 'paid' ? tr('servershop.invoices.paid', 'مدفوعة') : invoice.status === 'partial' ? tr('servershop.invoices.partial', 'مدفوعة جزئيًا') : tr('servershop.invoices.unpaid', 'متسددش')}
                                                </i>
                                            </span>
                                            <span className="nq-pick-bal">{egp(Number(invoice.total))} {tr('labels.money.unit', 'ج.م')}</span>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <Panel title={tr('servershop.customers.title', 'العملاء على السيرفر')} sub={tr('servershop.customers.sub', 'من جدول customers.')}>
                        {snapshot.customers.length === 0 ? (
                            <Empty title={tr('servershop.customers.empty_title', 'مفيش عملاء على السيرفر')} sub={tr('servershop.customers.empty_body', 'أول عميل يتضاف هيتكتب هنا.')} />
                        ) : (
                            <Table
                                head={[tr('servershop.customers.head.customer', 'العميل'), tr('servershop.customers.head.code', 'الكود'), tr('servershop.customers.head.consent', 'موافق على الرسايل')]}
                                rows={snapshot.customers.slice(0, 20).map((row) => [row.name, row.code, row.consent ? tr('servershop.customers.yes', 'أيوه') : tr('servershop.customers.no', 'لأ')])}
                            />
                        )}
                        <div className="nq-act nq-act-row">
                            <CopyButton text={shopId} label={tr('servershop.copy_branch_id', 'انسخ رقم الفرع على السيرفر')} />
                        </div>
                        <p className="nq-fine">{tr('servershop.branch_id', `رقم الفرع على السيرفر: ${shopId}`, { id: shopId })}</p>
                    </Panel>
                </>
            ) : null}

            {!loading && !snapshot && !problem ? (
                <Panel title={tr('servershop.title', 'الفرع على السيرفر')}>
                    <Empty title={tr('servershop.no_data_title', 'مفيش بيانات')} sub={tr('servershop.no_data_body', 'اختار فرع، أو اتأكد إن الحساب عضو في فرع.')} />
                </Panel>
            ) : null}

            <Panel title={sw('servershop.move.title', 'رحّل بيانات الجهاز مرة واحدة')} sub={sw('servershop.move.sub', 'لسه مش متاح.')}>
                <p className="nq-sub">
                    {sw('servershop.move.body', 'المحل اللي عنده فواتير على الجهاز من قبل السيرفر هيحتاج خطوة واحدة تنقل القديم كرصيد افتتاحي، بدل ما يفضل ورا. المكان محجوز هنا، والخطوة نفسها مش متعمولة بعد.')}
                </p>
                <Callout title={sw('servershop.move.why_title', 'ليه مش دلوقتي؟')} tone="note">
                    <p className="nq-callout-p">{sw('servershop.move.why_body', 'الترحيل لازم يتحسب على السيرفر مرة واحدة بس، ويرفض يشتغل مرتين، ويتكتب في سجل المحل. ده شغل الدالة، مش شغل الشاشة.')}</p>
                </Callout>
            </Panel>

            {members ? (
                <Panel title={tr('servershop.account.title', 'حسابك على السيرفر')} sub={session.user.email}>
                    <ul className="nq-list">
                        {members.map((row) => (
                            <li key={row.shop_id}>
                                <span>{row.shops?.name || row.shop_id}</span>
                                <b>{row.role === 'owner' ? tr('role.owner', 'صاحب المحل') : row.role === 'cashier' ? tr('role.cashier', 'كاشير') : row.role}</b>
                            </li>
                        ))}
                    </ul>
                </Panel>
            ) : null}
        </>
    );
}
