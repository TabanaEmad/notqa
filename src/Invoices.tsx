import React, { useMemo, useState } from 'react';
import { num } from './lib/i18n';
import { Callout, CopyButton } from './kit';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { formatDay, formatTime } from './lib/model';
import { INVOICE_CAP, PAY_LABEL, dayLabel, egp, invoiceLabel, invoiceText, openShift } from './lib/ops';
import type { Invoice } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { NoteLines } from './Notes';
import { invoiceDoc, invoicesDoc } from './lib/docs';

type Scope = 'today' | 'week' | 'all';

const SCOPES: { id: Scope; label: string }[] = [
    { id: 'today', label: 'النهاردة' },
    { id: 'week', label: 'آخر 7 أيام' },
    { id: 'all', label: 'كل الفواتير' },
];

export function Invoices({ store }: { store: Store }) {
    const { shop } = store.data;
    const [scope, setScope] = useState<Scope>('today');
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const [showSheet, setShowSheet] = useState(false);
    const [voidReason, setVoidReason] = useState('');
    const [showVoid, setShowVoid] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    const all = store.ops.front.invoices;
    const list = useMemo(() => {
        const now = Date.now();
        const q = query.trim();
        return all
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
    }, [all, scope, query]);

    const live = list.filter((invoice) => !invoice.voidedAt);
    const total = Math.round(live.reduce((sum, invoice) => sum + invoice.total, 0) * 100) / 100;
    const average = live.length ? Math.round((total / live.length) * 100) / 100 : 0;
    const pieces = live.reduce((sum, invoice) => sum + invoice.lines.reduce((count, line) => count + line.qty, 0), 0);

    const invoice = all.find((row) => row.id === openId) || null;

    if (invoice) {
        const shift = store.ops.front.shifts.find((row) => row.id === invoice.shiftId) || null;
        const customer = invoice.customerId ? store.data.customers.find((row) => row.id === invoice.customerId) || null : null;
        const receipt = invoiceText(invoice, shop.name, shop.invoiceFooter || '', customer ? customer.code : undefined);
        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">
                            {invoiceLabel(invoice)} {invoice.voidedAt ? '· ملغية' : ''}
                        </p>
                        <p className="nq-sub">
                            {formatDay(invoice.at)} · {formatTime(invoice.at)} · {invoice.customerName || 'زائر من غير كارت'}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSheet(false); setShowVoid(false); setResult(null); }}>رجوع للفواتير</Btn>
                </div>

                <NoteLines store={store} target="invoice" ref={invoice.id} name={invoiceLabel(invoice)} />

                <div className="nq-kpis">
                    <Kpi value={`${egp(invoice.total)}`} label="الإجمالي (ج.م)" />
                    <Kpi value={invoice.lines.reduce((count, line) => count + line.qty, 0)} label="قطعة" />
                    <Kpi value={PAY_LABEL[invoice.method]} label="طريقة الدفع" />
                    <Kpi value={invoice.by} label="الكاشير" />
                </div>

                {invoice.voidedAt ? (
                    <Callout title="الفاتورة دي ملغية" tone="warning">
                        اتلغت بواسطة {invoice.voidedBy} — {invoice.voidReason}. النقاط والفلوس والبضاعة رجعوا، والفاتورة باقية في السجل.
                    </Callout>
                ) : null}

                <Panel title="الأصناف" sub="الأسعار اللي اتباعت بيها فعلاً، مش أسعار النهاردة.">
                    <Table
                        head={['الصنف', 'الكمية', 'السعر', 'الإجمالي']}
                        rows={invoice.lines.map((line) => [line.name, String(line.qty), egp(line.price), egp(line.qty * line.price)])}
                    />
                    <ul className="nq-list">
                        <li><span>المجموع</span><b>{egp(invoice.subtotal)} ج.م</b></li>
                        <li><span>خصم</span><b>{invoice.discount > 0 ? `−${egp(invoice.discount)}` : 'مفيش'} {invoice.discount > 0 ? 'ج.م' : ''}</b></li>
                        <li><span>الإجمالي</span><b>{egp(invoice.total)} ج.م</b></li>
                        <li><span>طريقة الدفع</span><b>{PAY_LABEL[invoice.method]}</b></li>
                        <li><span>العميل</span><b>{invoice.customerName || 'زائر من غير كارت'}</b></li>
                        <li><span>الوردية</span><b>{shift ? `${formatTime(shift.openedAt)} — ${shift.closedAt ? formatTime(shift.closedAt) : 'مفتوحة'}` : 'من غير وردية'}</b></li>
                        {invoice.note ? <li><span>ملاحظة</span><b>{num(invoice.note)}</b></li> : null}
                    </ul>
                    <ReportBar doc={invoiceDoc(store, invoice)} note="الإيصال نفسه: ورقة تتطبع، أو ملف." />
                    <div className="nq-act nq-act-row">
                        <CopyButton text={receipt} label="انسخ الإيصال" />
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? 'اقفل الورقة' : 'اعرض الفاتورة للطبع'}</Btn>
                    </div>
                    {!invoice.voidedAt ? (
                        <>
                            <div className="nq-act nq-act-row">
                                <Btn kind="ghost" small onClick={() => setShowVoid(!showVoid)}>{showVoid ? 'اقفل الإلغاء' : 'إلغاء الفاتورة'}</Btn>
                            </div>
                            {showVoid ? (
                                <div className="nq-quick">
                                    <Field label="سبب الإلغاء" value={voidReason} onChange={setVoidReason} placeholder="العميل رجع البضاعة" />
                                    <div className="nq-act">
                                        <Btn onClick={() => setResult(store.voidInvoice(invoice.id, voidReason))} disabled={!voidReason.trim()}>
                                            أيوه، الغِ الفاتورة
                                        </Btn>
                                    </div>
                                    <p className="nq-fine">الإلغاء بيتم في نفس اليوم، أو في أول ربع ساعة من الفاتورة. بعده محتاج صاحب المحل.</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                    <Note result={result} />
                </Panel>

                {showSheet ? (
                    <Sheet title="فاتورة بيع" meta={`${shop.name} · ${invoiceLabel(invoice)} · ${formatDay(invoice.at)} ${formatTime(invoice.at)}`}>
                        <ul className="nq-list">
                            <li><span>العميل</span><b>{invoice.customerName || 'زائر من غير كارت'}{customer ? ` · كود ${customer.code}` : ''}</b></li>
                            <li><span>الكاشير</span><b>{num(invoice.by)}</b></li>
                        </ul>
                        <Table
                            head={['الصنف', 'الكمية', 'السعر', 'الإجمالي']}
                            rows={invoice.lines.map((line) => [line.name, String(line.qty), egp(line.price), egp(line.qty * line.price)])}
                        />
                        <Table
                            head={['البند', 'المبلغ (ج.م)']}
                            rows={[
                                ['المجموع', egp(invoice.subtotal)],
                                ['الخصم', egp(invoice.discount)],
                                ['الإجمالي المدفوع', egp(invoice.total)],
                                ['طريقة الدفع', PAY_LABEL[invoice.method]],
                            ]}
                        />
                        <div className="nq-sheet-total">
                            <span>الإجمالي</span>
                            <b>{egp(invoice.total)} ج.م</b>
                        </div>
                        <p className="nq-sheet-foot">{shop.invoiceFooter || `شكراً لزيارتك — ${shop.name}`}</p>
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

    return (
        <>
            <ReportBar doc={invoicesDoc(store)} note="سجل الفواتير كله في ملف Excel أو ورقة للطباعة." />
            {!store.ops.front.dropped && all.length >= INVOICE_CAP - 25 ? (
                <Callout title={`فاضل ${INVOICE_CAP - all.length} فاتورة على حد الجهاز`} tone="note">
                    <p className="nq-callout-p">
                        الجهاز بيشيل {INVOICE_CAP} فاتورة. لما تتملى، أقدم فاتورة بتتشال من القايمة (مبلغها بيفضل في الخزينة). نزّل Excel من فوق دلوقتي يبقى عندك نسخة
                        كاملة قبل ما توصل.
                    </p>
                </Callout>
            ) : null}
            {store.ops.front.dropped ? (
                <Callout title={`الجهاز شال ${store.ops.front.dropped} فاتورة قديمة من القايمة`} tone="warning">
                    <p className="nq-callout-p">
                        سجل الفواتير على الجهاز بيوقف عند {INVOICE_CAP} فاتورة. الفواتير اللي اتشالت مش ضايعة من الحساب: مبلغها اتحوّل لرصيد افتتاحي في الخزينة
                        والتقارير، بس تفاصيل بنودها مش متخزنة هنا.
                    </p>
                    <p className="nq-callout-p">نزّل Excel من فوق دلوقتي يبقى عندك نسخة كاملة، والأرشيف اللي مش بيتشال محتاج السيرفر.</p>
                </Callout>
            ) : null}
            <div className="nq-kpis">
                <Kpi value={live.length} label="فاتورة" />
                <Kpi value={`${egp(total)}`} label="إجمالي (ج.م)" />
                <Kpi value={`${egp(average)}`} label="متوسط الفاتورة" />
                <Kpi value={pieces} label="قطعة اتباعت" />
            </div>

            <Panel title="الفواتير" sub="كل فاتورة بتتكتب مرة واحدة بتفاصيل أصنافها وطريقة دفعها. اضغط عليها تشوفها وتطبعها أو تلغيها.">
                <div className="nq-switch nq-switch-three" role="tablist" aria-label="مدة الفواتير">
                    {SCOPES.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={scope === item.id} className={scope === item.id ? 'is-on' : ''} onClick={() => setScope(item.id)}>
                            {item.label}
                        </button>
                    ))}
                </div>
                <Field label="بحث" value={query} onChange={setQuery} placeholder="رقم الفاتورة، اسم العميل، أو ملاحظة" />
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setOpenId(row.id); setShowSheet(false); setShowVoid(false); setVoidReason(''); setResult(null); }}>
                                <span>
                                    <b>
                                        {invoiceLabel(row)} {row.voidedAt ? '· ملغية' : ''}
                                    </b>
                                    <i>
                                        {formatTime(row.at)} · {row.customerName || 'زائر'} · {row.lines.length} بند · {PAY_LABEL[row.method]}
                                    </i>
                                </span>
                                <span className={row.voidedAt ? 'nq-pick-bal is-low' : 'nq-pick-bal'}>{egp(row.total)} ج.م</span>
                            </button>
                        </li>
                    ))}
                </ul>
                {list.length === 0 ? <Empty title="مفيش فواتير في المدة دي" sub="أول ما تسجل بيعة من الكاشير هتظهر هنا." /> : null}
            </Panel>

            <Panel title="ملخص المدة" sub="نفس الأرقام من الفواتير المحفوظة على الجهاز.">
                <ul className="nq-list">
                    <li><span>عدد الفواتير</span><b>{num(live.length)}</b></li>
                    <li><span>إجمالي المبيعات</span><b>{egp(total)} ج.م</b></li>
                    <li><span>متوسط الفاتورة</span><b>{egp(average)} ج.م</b></li>
                    <li><span>فواتير ملغية</span><b>{list.length - live.length}</b></li>
                    <li><span>الوردية المفتوحة</span><b>{openShift(store.ops.front) ? 'فيه وردية مفتوحة' : 'مفيش وردية مفتوحة'}</b></li>
                </ul>
                <p className="nq-fine">
                    الجهاز بيحفظ آخر {INVOICE_CAP} فاتورة، وفيه دلوقتي {all.length}. أول ما توصل للحد، أقدم فاتورة بتتشال من القايمة وحركتها بتفضل في الخزينة
                    والرصيد، والتنبيه اللي فوق بيفضل ظاهر لحد ما تنزّل نسخة. الأرشيف الكامل اللي مش بيتشال محتاج السيرفر.
                </p>
            </Panel>

            {list.length > 0 ? (
                <Panel title="يوم بيوم" sub="مجموع الفواتير في كل يوم ظاهر في القايمة.">
                    <Table
                        head={['اليوم', 'عدد الفواتير', 'الإجمالي']}
                        rows={Array.from(
                            list.reduce((map, row) => {
                                const cell = map.get(formatDay(row.at)) || { count: 0, total: 0 };
                                if (!row.voidedAt) {
                                    cell.count += 1;
                                    cell.total += row.total;
                                }
                                map.set(formatDay(row.at), cell);
                                return map;
                            }, new Map<string, { count: number; total: number }>()),
                        ).map(([day, cell]) => [day, String(cell.count), `${egp(cell.total)} ج.م`])}
                    />
                </Panel>
            ) : null}

            <p className="nq-fine">
                {dayLabel(new Date().toISOString().slice(0, 10))} — الفواتير دي هي نفس الحركات اللي في الخزينة، مربوطة برقمها. تقرير «مطابقة الأرقام» في التقارير بيتأكد من ده كل يوم.
            </p>
        </>
    );
}
