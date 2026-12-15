import React, { useEffect, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Callout } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { storeWord } from './i18n/store';
import { PAY_KINDS, PAY_LABEL, egp, openShift, shiftTotals, signedAmount } from './lib/ops';
import { ServerShifts } from './ServerShifts';
import { liveSession } from './lib/supabase';
import { linkedShop } from './lib/sync';
import { NoteLines } from './Notes';
import type { Shift } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { shiftsDoc } from './lib/docs';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);

// The dates follow the page's language and its numerals. formatDay/formatTime
// in lib/model are Arabic-only, so a shift read «11 ديسمبر» in English.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

// The payment method is a key in the record; the label is a word.
const payLabel = (method: keyof typeof PAY_LABEL) => tr(`labels.pay.${method}`, PAY_LABEL[method]);

function diffOf(shift: Shift): number | null {
    if (shift.counted === undefined || shift.expected === undefined) return null;
    return Math.round((shift.counted - shift.expected) * 100) / 100;
}

export function Shifts({ store }: { store: Store }) {
    // المحل اللي على سيرفر بيشوف الورديات من السيرفر بس.
    const [serverMode, setServerMode] = useState(false);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            // محل على السيرفر = شاشة السيرفر دايمًا: الرقم من `shift_expected`،
            // مش حساب تاني في المتصفح يطلع رقم مختلف عن اللي السيرفر بيسجله.
            // نفس القاعدة: محل مربوط بيفضل على شاشة السيرفر بعد انتهاء الجلسة.
            void session;
            if (alive) setServerMode(Boolean(linkedShop()));
        })();
        return () => {
            alive = false;
        };
    }, []);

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
                        <p className="nq-name">{tr('shifts.detail.title', `وردية ${dayText(selected.openedAt)}`, { date: dayText(selected.openedAt) })}</p>
                        <p className="nq-sub">
                            {tr('shifts.detail.sub', `من ${timeText(selected.openedAt)} لـ ${selected.closedAt ? timeText(selected.closedAt) : 'مفتوحة'} · ${selected.openedBy}`, {
                                from: timeText(selected.openedAt),
                                to: selected.closedAt ? timeText(selected.closedAt) : tr('shifts.detail.open', 'مفتوحة'),
                                openedBy: selected.openedBy,
                            })}
                            {selected.closedBy ? tr('shifts.detail.closed_by', ` · قفلها ${selected.closedBy}`, { name: selected.closedBy }) : ''}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => setOpenId(null)}>{tr('shifts.detail.back', 'رجوع للورديات')}</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={`${egp(rows.sales)}`} label={tr('shifts.kpi.sales', 'مبيعات الوردية')} />
                    <Kpi value={rows.invoiceCount} label={tr('shifts.kpi.invoices', 'فاتورة')} />
                    <Kpi value={`${egp(rows.expected)}`} label={tr('shifts.kpi.expected', 'المتوقع في الدرج')} />
                    <Kpi value={selected.counted === undefined ? '—' : `${egp(selected.counted)}`} label={tr('shifts.kpi.counted', 'اللي اتعدّ')} />
                </div>

                {diff !== null ? (
                    <Callout
                        title={
                            diff === 0
                                ? tr('shifts.diff.match', 'الدرج متطابق')
                                : diff > 0
                                  ? tr('shifts.diff.over', `زيادة ${egp(diff)} ج.م`, { amount: egp(diff) })
                                  : tr('shifts.diff.short', `عجز ${egp(-diff)} ج.م`, { amount: egp(-diff) })
                        }
                        tone={diff === 0 ? 'note' : 'warning'}
                    >
                        {diff === 0
                            ? tr('shifts.diff.match_body', 'اللي اتعدّ في الدرج زي المتوقع بالظبط. مفيش فرق محتاج تفسير.')
                            : diff > 0
                              ? tr('shifts.diff.over_body', `في الدرج ${egp(diff)} ج.م أكتر من المتوقع. يا إما فاتورة اتسجلت ناقصة، يا إما فلوس مش مسجلة.`, { amount: egp(diff) })
                              : tr('shifts.diff.short_body', `في الدرج ${egp(-diff)} ج.م أقل من المتوقع. الفرق ده مش مصروف مسجل، فلازم يتفسر قبل ما يقفل اليوم.`, { amount: egp(-diff) })}
                    </Callout>
                ) : null}

                <Panel title={tr('shifts.close.title', 'تقفيل الوردية')} sub={tr('shifts.close.sub', 'الأرقام دي محسوبة من الحركات اللي بين فتح الوردية وقفلها.')}>
                    <Table
                        head={[tr('shifts.table.method', 'طريقة الدفع'), tr('shifts.table.count', 'عدد الفواتير'), tr('shifts.table.amount', 'المبلغ')]}
                        rows={rows.byMethod.map((row) => [payLabel(row.method), num(row.count), `${egp(row.total)} ${tr('labels.money.unit', 'ج.م')}`])}
                    />
                    <ul className="nq-list">
                        <li><span>{tr('shifts.row.float', 'فكة أول الوردية')}</span><b>{egp(selected.openingFloat)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.row.cash_in', 'كاش داخل')}</span><b>{egp(rows.cashIn)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.row.cash_out', 'كاش خارج (مصروفات ودفعات)')}</span><b>{egp(rows.cashOut)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.row.of_expenses', 'منها مصروفات')}</span><b>{egp(rows.expenses)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.kpi.expected', 'المتوقع في الدرج')}</span><b>{egp(rows.expected)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.kpi.counted', 'اللي اتعدّ')}</span><b>{selected.counted === undefined ? tr('shifts.row.later', 'لسه') : `${egp(selected.counted)} ${tr('labels.money.unit', 'ج.م')}`}</b></li>
                        {diff !== null ? <li><span>{tr('shifts.row.diff', 'الفرق')}</span><b className={diff === 0 ? '' : 'is-out'}>{diff > 0 ? `+${egp(diff)}` : egp(diff)} {tr('labels.money.unit', 'ج.م')}</b></li> : null}
                        {selected.note ? <li><span>{tr('shifts.row.note', 'ملاحظة')}</span><b>{num(selected.note)}</b></li> : null}
                    </ul>
                    <p className="nq-fine">{tr('shifts.close.note', 'المحفظة والفيزا مش في الدرج، فمش داخلين في العدّ. إجماليهم في التقرير اليومي لوحده.')}</p>
                </Panel>

                {/* ملاحظة الوردية على شاشتها: نفس الجهاز. */}
                <NoteLines store={store} target="shift" ref={selected.id} name={`${dayText(selected.openedAt)}`} />

                <Panel title={tr('shifts.moves.title', 'حركة الوردية')} sub={tr('shifts.moves.sub', 'كل حركة اتكتبت بين الفتح والقفل، بالترتيب.')}>
                    <ul className="nq-list">
                        {entries.map((entry) => (
                            <li key={entry.id}>
                                <span>
                                    {entry.note}
                                    <br />
                                    <i>
                                        {timeText(entry.at)} · {payLabel(entry.method || 'cash')} · {entry.by}
                                    </i>
                                </span>
                                <b className={signedAmount(entry) < 0 ? 'is-out' : ''}>
                                    {signedAmount(entry) > 0 ? '+' : ''}
                                    {egp(signedAmount(entry))}
                                </b>
                            </li>
                        ))}
                    </ul>
                    {entries.length === 0 ? <p className="nq-sub">{tr('shifts.moves.empty', 'مفيش حركة في الوردية دي.')}</p> : null}
                </Panel>

                <Sheet
                    title={tr('shifts.sheet.title', 'تقرير تقفيل وردية')}
                    meta={`${store.data.shop.name} · ${dayText(selected.openedAt)} · ${timeText(selected.openedAt)} — ${selected.closedAt ? timeText(selected.closedAt) : tr('shifts.detail.open', 'مفتوحة')}`}
                >
                    <ul className="nq-list">
                        <li><span>{tr('shifts.sheet.opened_by', 'فتحها')}</span><b>{num(selected.openedBy)}</b></li>
                        <li><span>{tr('shifts.sheet.closed_by', 'قفلها')}</span><b>{selected.closedBy || '—'}</b></li>
                    </ul>
                    <Table
                        head={[tr('shifts.sheet.head_method', 'طريقة الدفع'), tr('shifts.sheet.head_invoices', 'فواتير'), tr('shifts.sheet.head_amount', 'المبلغ (ج.م)')]}
                        rows={rows.byMethod.map((row) => [payLabel(row.method), num(row.count), egp(row.total)])}
                    />
                    <Table
                        head={[tr('shifts.sheet.head_line', 'البند'), tr('shifts.sheet.head_amount', 'المبلغ (ج.م)')]}
                        rows={[
                            [tr('shifts.row.float', 'فكة أول الوردية'), egp(selected.openingFloat)],
                            [tr('shifts.row.cash_in', 'كاش داخل'), egp(rows.cashIn)],
                            [tr('shifts.row.cash_out', 'كاش خارج'), egp(rows.cashOut)],
                            [tr('shifts.row.of_expenses', 'منها مصروفات'), egp(rows.expenses)],
                            [tr('shifts.kpi.expected', 'المتوقع في الدرج'), egp(rows.expected)],
                            [tr('shifts.kpi.counted', 'اللي اتعدّ'), selected.counted === undefined ? '—' : egp(selected.counted)],
                            [tr('shifts.row.diff', 'الفرق'), diff === null ? '—' : `${diff > 0 ? '+' : ''}${egp(diff)}`],
                        ]}
                    />
                    <div className="nq-sheet-total">
                        <span>{tr('shifts.sheet.total', 'إجمالي مبيعات الوردية')}</span>
                        <b>{egp(rows.sales)} {tr('labels.money.unit', 'ج.م')}</b>
                    </div>
                    <p className="nq-sheet-foot">{tr('shifts.sheet.foot', 'التقرير من حركات البرنامج على جهاز المحل. الدرج بيقارن الكاش بس؛ المحفظة والفيزا بيتم مطابقتها من كشف المحفظة والبنك.')}</p>
                </Sheet>
            </>
        );
    }

    if (serverMode) {
        return <ServerShifts store={store} />;
    }

    return (
        <>
            <ReportBar doc={shiftsDoc(store)} note={tr('shifts.reportbar', 'كل الورديات والفرق في الدرج، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={current ? timeText(current.openedAt) : tr('shifts.kpi.closed', 'مقفولة')} label={tr('shifts.kpi.current', 'الوردية الحالية')} />
                {/* كاش الدرج مبقاش بيتعرض من دفتر الجهاز: الرقم الصح من السيرفر،
                    ورقمين متعارضين على نفس المحل أسوأ من رقم غايب. */}
                <Kpi value="—" label={tr('shifts.kpi.drawer_all', 'كاش الدرج (من السيرفر)')} />
                <Kpi value={totals ? `${egp(totals.sales)}` : '0'} label={tr('shifts.kpi.sales', 'مبيعات الوردية')} />
                <Kpi value={history.length} label={tr('shifts.kpi.closed_count', 'وردية مقفولة')} />
            </div>

            {current && totals ? (
                <Panel title={tr('shifts.open.title', 'الوردية المفتوحة')} sub={tr('shifts.open.sub', `فتحها ${current.openedBy} الساعة ${timeText(current.openedAt)} بفكة ${egp(current.openingFloat)} ج.م.`, { name: current.openedBy, time: timeText(current.openedAt), float: egp(current.openingFloat) })}>
                    <Table
                        head={[tr('shifts.table.method', 'طريقة الدفع'), tr('shifts.table.count', 'فواتير'), tr('shifts.table.amount', 'المبلغ')]}
                        rows={totals.byMethod.map((row) => [payLabel(row.method), num(row.count), `${egp(row.total)} ${tr('labels.money.unit', 'ج.م')}`])}
                    />
                    <ul className="nq-list">
                        <li><span>{tr('shifts.row.cash_in', 'كاش داخل الوردية')}</span><b>{egp(totals.cashIn)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.row.cash_out', 'كاش خارج الوردية')}</span><b>{egp(totals.cashOut)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('shifts.open.row_expected', 'متوقع الوردية في الدرج (الفكة + كاش الوردية)')}</span><b>{egp(totals.expected)} {tr('labels.money.unit', 'ج.م')}</b></li>
                    </ul>

                    {/* الوردية المفتوحة مالهاش شاشة تفاصيل، فملاحظتها مكانها هنا. */}
                    <NoteLines store={store} target="shift" ref={current.id} name={`${dayText(current.openedAt)}`} />
                    <Field label={tr('shifts.open.count_field', 'عدّيت كام في الدرج؟ (ج.م)')} value={counted} onChange={setCounted} inputMode="decimal" placeholder={String(totals.expected)} />
                    <Field label={tr('shifts.open.note_field', 'ملاحظة (لو فيه فرق)')} value={note} onChange={setNote} placeholder={tr('shifts.open.note_placeholder', 'دفعت ٥٠ ج.م من الدرج ومتسجلتش')} />
                    <div className="nq-act">
                        <Btn onClick={() => setResult(store.closeShift(Number(counted.replace(/,/g, '')), note))} disabled={!counted}>
                            {tr('shifts.open.submit', 'اقفل الوردية وعدّ الدرج')}
                        </Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">
                        {tr('shifts.open.note', 'التقفيل بيسجل المتوقع واللي اتعدّ والفرق في الوردية، وبيظهر في سجلها بعد كده. الفلوس نفسها مش بتتحرك، الوردية بس بتتقفل.')}
                    </p>
                </Panel>
            ) : (
                <Panel title={tr('shifts.none.title', 'افتح وردية')} sub={tr('shifts.none.sub', 'الوردية بتربط كل فاتورة وحركة بالفترة اللي اشتغلت فيها، وتخليك تعرف الفرق في الدرج بدقة.')}>
                    <Field label={tr('shifts.none.float', 'الفكة اللي في الدرج دلوقتي (ج.م)')} value={float} onChange={setFloat} inputMode="decimal" placeholder="500" />
                    <div className="nq-act">
                        <Btn onClick={() => setResult(store.openShift(Number(float.replace(/,/g, '')) || 0))}>{tr('shifts.none.open', 'افتح الوردية')}</Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">{tr('shifts.none.note', 'من غير فكة، الفرق بين المتوقع والموجود بيبقى مش مفهوم. اكتب اللي في الدرج فعلًا قبل أول فاتورة.')}</p>
                </Panel>
            )}

            <Panel title={tr('shifts.history.title', 'ورديات مقفولة')} sub={tr('shifts.history.sub', 'كل وردية بالمتوقع واللي اتعدّ والفرق. اضغط عليها تشوف تقريرها.')}>
                <ul className="nq-pick">
                    {history.map((shift) => {
                        const diff = diffOf(shift);
                        return (
                            <li key={shift.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenId(shift.id)}>
                                    <span>
                                        <b>{dayText(shift.openedAt)}</b>
                                        <i>
                                            {timeText(shift.openedAt)} — {shift.closedAt ? timeText(shift.closedAt) : '—'} · {shift.openedBy}
                                        </i>
                                    </span>
                                    <span className={diff === null || diff === 0 ? 'nq-pick-bal is-clear' : 'nq-pick-bal is-low'}>
                                        {diff === null ? tr('shifts.history.no_count', 'من غير عدّ') : diff === 0 ? tr('shifts.history.match', 'متطابقة') : `${diff > 0 ? '+' : ''}${egp(diff)} ${tr('labels.money.unit', 'ج.م')}`}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {history.length === 0 ? <p className="nq-sub">{tr('shifts.history.empty', 'مفيش ورديات مقفولة لسه.')}</p> : null}
            </Panel>

            <Panel title={tr('shifts.why.title', 'ليه الوردية مهمة')} sub={tr('shifts.why.sub', 'الرقم اللي بتقفله كل يوم هو اللي بيخلي العجز يبان بدري.')}>
                <ul className="nq-list">
                    <li><span>{tr('shifts.why.row1', 'فاتورة من غير وردية')}</span><b>{tr('shifts.why.row1_value', 'بتتحسب في اليوم، مش في الدرج')}</b></li>
                    <li><span>{tr('shifts.why.row2', 'مصروف من الدرج')}</span><b>{tr('shifts.why.row2_value', 'بيقلل المتوقع في نفس الوردية')}</b></li>
                    <li><span>{tr('shifts.why.row3', 'محفظة أو فيزا')}</span><b>{tr('shifts.why.row3_value', 'مش داخلة في عدّ الدرج')}</b></li>
                </ul>
                <p className="nq-fine">{tr('shifts.why.note', 'الجهاز بيحفظ آخر ٢٤ وردية. الأقدم بيتشال من القايمة، والحركات نفسها بتفضل في الخزينة.', { cap: num(24) })}</p>
            </Panel>
        </>
    );
}
