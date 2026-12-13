import React, { useState } from 'react';
import { num } from './lib/i18n';
import { Callout } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { formatDay, formatTime } from './lib/model';
import { PAY_KINDS, PAY_LABEL, drawerBalance, egp, openShift, shiftTotals, signedAmount } from './lib/ops';
import type { Shift } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { shiftsDoc } from './lib/docs';

function diffOf(shift: Shift): number | null {
    if (shift.counted === undefined || shift.expected === undefined) return null;
    return Math.round((shift.counted - shift.expected) * 100) / 100;
}

export function Shifts({ store }: { store: Store }) {
    const front = store.ops.front;
    const current = openShift(front);
    const [float, setFloat] = useState('500');
    const [counted, setCounted] = useState('');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);

    const history = front.shifts.filter((shift) => shift.closedAt).slice().sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
    const selected = front.shifts.find((shift) => shift.id === openId) || null;
    const totals = current ? shiftTotals(store.ops.cash, current) : null;

    if (selected) {
        const rows = shiftTotals(store.ops.cash, selected);
        const diff = diffOf(selected);
        const entries = store.ops.cash.entries
            .filter((entry) => entry.at >= selected.openedAt && entry.at <= (selected.closedAt || Date.now()))
            .sort((a, b) => a.at - b.at);
        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">وردية {formatDay(selected.openedAt)}</p>
                        <p className="nq-sub">
                            من {formatTime(selected.openedAt)} لـ {selected.closedAt ? formatTime(selected.closedAt) : 'مفتوحة'} · {selected.openedBy}
                            {selected.closedBy ? ` · قفلها ${selected.closedBy}` : ''}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => setOpenId(null)}>رجوع للورديات</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={`${egp(rows.sales)}`} label="مبيعات الوردية" />
                    <Kpi value={rows.invoiceCount} label="فاتورة" />
                    <Kpi value={`${egp(rows.expected)}`} label="المتوقع في الدرج" />
                    <Kpi value={selected.counted === undefined ? '—' : `${egp(selected.counted)}`} label="اللي اتعدّ" />
                </div>

                {diff !== null ? (
                    <Callout title={diff === 0 ? 'الدرج متطابق' : diff > 0 ? `زيادة ${egp(diff)} ج.م` : `عجز ${egp(-diff)} ج.م`} tone={diff === 0 ? 'note' : 'warning'}>
                        {diff === 0
                            ? 'اللي اتعدّ في الدرج زي المتوقع بالظبط. مفيش فرق محتاج تفسير.'
                            : diff > 0
                              ? `في الدرج ${egp(diff)} ج.م أكتر من المتوقع. يا إما فاتورة اتسجلت ناقصة، يا إما فلوس مش مسجلة.`
                              : `في الدرج ${egp(-diff)} ج.م أقل من المتوقع. الفرق ده مش مصروف مسجل، فلازم يتفسر قبل ما يقفل اليوم.`}
                    </Callout>
                ) : null}

                <Panel title="تقفيل الوردية" sub="الأرقام دي محسوبة من الحركات اللي بين فتح الوردية وقفلها.">
                    <Table
                        head={['طريقة الدفع', 'عدد الفواتير', 'المبلغ']}
                        rows={rows.byMethod.map((row) => [PAY_LABEL[row.method], String(row.count), `${egp(row.total)} ج.م`])}
                    />
                    <ul className="nq-list">
                        <li><span>فكة أول الوردية</span><b>{egp(selected.openingFloat)} ج.م</b></li>
                        <li><span>كاش داخل</span><b>{egp(rows.cashIn)} ج.م</b></li>
                        <li><span>كاش خارج (مصروفات ودفعات)</span><b>{egp(rows.cashOut)} ج.م</b></li>
                        <li><span>منها مصروفات</span><b>{egp(rows.expenses)} ج.م</b></li>
                        <li><span>المتوقع في الدرج</span><b>{egp(rows.expected)} ج.م</b></li>
                        <li><span>اللي اتعدّ</span><b>{selected.counted === undefined ? 'لسه' : `${egp(selected.counted)} ج.م`}</b></li>
                        {diff !== null ? <li><span>الفرق</span><b className={diff === 0 ? '' : 'is-out'}>{diff > 0 ? `+${egp(diff)}` : egp(diff)} ج.م</b></li> : null}
                        {selected.note ? <li><span>ملاحظة</span><b>{num(selected.note)}</b></li> : null}
                    </ul>
                    <p className="nq-fine">المحفظة والفيزا مش في الدرج، فمش داخلين في العدّ. إجماليهم في التقرير اليومي لوحده.</p>
                </Panel>

                <Panel title="حركة الوردية" sub="كل حركة اتكتبت بين الفتح والقفل، بالترتيب.">
                    <ul className="nq-list">
                        {entries.map((entry) => (
                            <li key={entry.id}>
                                <span>
                                    {entry.note}
                                    <br />
                                    <i>
                                        {formatTime(entry.at)} · {PAY_LABEL[entry.method || 'cash']} · {entry.by}
                                    </i>
                                </span>
                                <b className={signedAmount(entry) < 0 ? 'is-out' : ''}>
                                    {signedAmount(entry) > 0 ? '+' : ''}
                                    {egp(signedAmount(entry))}
                                </b>
                            </li>
                        ))}
                    </ul>
                    {entries.length === 0 ? <p className="nq-sub">مفيش حركة في الوردية دي.</p> : null}
                </Panel>

                <Sheet
                    title="تقرير تقفيل وردية"
                    meta={`${store.data.shop.name} · ${formatDay(selected.openedAt)} · ${formatTime(selected.openedAt)} — ${selected.closedAt ? formatTime(selected.closedAt) : 'مفتوحة'}`}
                >
                    <ul className="nq-list">
                        <li><span>فتحها</span><b>{num(selected.openedBy)}</b></li>
                        <li><span>قفلها</span><b>{selected.closedBy || '—'}</b></li>
                    </ul>
                    <Table
                        head={['طريقة الدفع', 'فواتير', 'المبلغ (ج.م)']}
                        rows={rows.byMethod.map((row) => [PAY_LABEL[row.method], String(row.count), egp(row.total)])}
                    />
                    <Table
                        head={['البند', 'المبلغ (ج.م)']}
                        rows={[
                            ['فكة أول الوردية', egp(selected.openingFloat)],
                            ['كاش داخل', egp(rows.cashIn)],
                            ['كاش خارج', egp(rows.cashOut)],
                            ['منها مصروفات', egp(rows.expenses)],
                            ['المتوقع في الدرج', egp(rows.expected)],
                            ['اللي اتعدّ', selected.counted === undefined ? '—' : egp(selected.counted)],
                            ['الفرق', diff === null ? '—' : `${diff > 0 ? '+' : ''}${egp(diff)}`],
                        ]}
                    />
                    <div className="nq-sheet-total">
                        <span>إجمالي مبيعات الوردية</span>
                        <b>{egp(rows.sales)} ج.م</b>
                    </div>
                    <p className="nq-sheet-foot">التقرير من حركات البرنامج على جهاز المحل. الدرج بيقارن الكاش بس؛ المحفظة والفيزا بيتم مطابقتها من كشف المحفظة والبنك.</p>
                </Sheet>
            </>
        );
    }

    return (
        <>
            <ReportBar doc={shiftsDoc(store)} note="كل الورديات والفرق في الدرج، ملف أو ورقة." />
            <div className="nq-kpis">
                <Kpi value={current ? formatTime(current.openedAt) : 'مقفولة'} label="الوردية الحالية" />
                <Kpi value={`${egp(drawerBalance(store.ops.cash))}`} label="كاش الدرج (كل الحركات)" />
                <Kpi value={totals ? `${egp(totals.sales)}` : '0'} label="مبيعات الوردية" />
                <Kpi value={history.length} label="وردية مقفولة" />
            </div>

            {current && totals ? (
                <Panel title="الوردية المفتوحة" sub={`فتحها ${current.openedBy} الساعة ${formatTime(current.openedAt)} بفكة ${egp(current.openingFloat)} ج.م.`}>
                    <Table
                        head={['طريقة الدفع', 'فواتير', 'المبلغ']}
                        rows={totals.byMethod.map((row) => [PAY_LABEL[row.method], String(row.count), `${egp(row.total)} ج.م`])}
                    />
                    <ul className="nq-list">
                        <li><span>كاش داخل الوردية</span><b>{egp(totals.cashIn)} ج.م</b></li>
                        <li><span>كاش خارج الوردية</span><b>{egp(totals.cashOut)} ج.م</b></li>
                        <li><span>متوقع الوردية في الدرج (الفكة + كاش الوردية)</span><b>{egp(totals.expected)} ج.م</b></li>
                    </ul>
                    <Field label="عدّيت كام في الدرج؟ (ج.م)" value={counted} onChange={setCounted} inputMode="decimal" placeholder={String(totals.expected)} />
                    <Field label="ملاحظة (لو فيه فرق)" value={note} onChange={setNote} placeholder="دفعت ٥٠ ج.م من الدرج ومتسجلتش" />
                    <div className="nq-act">
                        <Btn onClick={() => setResult(store.closeShift(Number(counted.replace(/,/g, '')), note))} disabled={!counted}>
                            اقفل الوردية وعدّ الدرج
                        </Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">
                        التقفيل بيسجل المتوقع واللي اتعدّ والفرق في الوردية، وبيظهر في سجلها بعد كده. الفلوس نفسها مش بتتحرك، الوردية بس بتتقفل.
                    </p>
                </Panel>
            ) : (
                <Panel title="افتح وردية" sub="الوردية بتربط كل فاتورة وحركة بالفترة اللي اشتغلت فيها، وتخليك تعرف الفرق في الدرج بدقة.">
                    <Field label="الفكة اللي في الدرج دلوقتي (ج.م)" value={float} onChange={setFloat} inputMode="decimal" placeholder="500" />
                    <div className="nq-act">
                        <Btn onClick={() => setResult(store.openShift(Number(float.replace(/,/g, '')) || 0))}>افتح الوردية</Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">من غير فكة، الفرق بين المتوقع والموجود بيبقى مش مفهوم. اكتب اللي في الدرج فعلًا قبل أول فاتورة.</p>
                </Panel>
            )}

            <Panel title="ورديات مقفولة" sub="كل وردية بالمتوقع واللي اتعدّ والفرق. اضغط عليها تشوف تقريرها.">
                <ul className="nq-pick">
                    {history.map((shift) => {
                        const diff = diffOf(shift);
                        return (
                            <li key={shift.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenId(shift.id)}>
                                    <span>
                                        <b>{formatDay(shift.openedAt)}</b>
                                        <i>
                                            {formatTime(shift.openedAt)} — {shift.closedAt ? formatTime(shift.closedAt) : '—'} · {shift.openedBy}
                                        </i>
                                    </span>
                                    <span className={diff === null || diff === 0 ? 'nq-pick-bal is-clear' : 'nq-pick-bal is-low'}>
                                        {diff === null ? 'من غير عدّ' : diff === 0 ? 'متطابقة' : `${diff > 0 ? '+' : ''}${egp(diff)} ج.م`}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {history.length === 0 ? <p className="nq-sub">مفيش ورديات مقفولة لسه.</p> : null}
            </Panel>

            <Panel title="ليه الوردية مهمة" sub="الرقم اللي بتقفله كل يوم هو اللي بيخلي العجز يبان بدري.">
                <ul className="nq-list">
                    <li><span>فاتورة من غير وردية</span><b>بتتحسب في اليوم، مش في الدرج</b></li>
                    <li><span>مصروف من الدرج</span><b>بيقلل المتوقع في نفس الوردية</b></li>
                    <li><span>محفظة أو فيزا</span><b>مش داخلة في عدّ الدرج</b></li>
                </ul>
                <p className="nq-fine">الجهاز بيحفظ آخر ٢٤ وردية. الأقدم بيتشال من القايمة، والحركات نفسها بتفضل في الخزينة.</p>
            </Panel>
        </>
    );
}
