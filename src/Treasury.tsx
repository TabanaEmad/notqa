import React, { useMemo, useRef, useState } from 'react';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { CASH_LABEL, EXPENSE_CATS, cashBalance, cashTotals, categoryTotals, dayLabel, drawerBalance, egp, monthKey, monthReport, signedAmount } from './lib/ops';
import type { CashEntry, CashKind } from './lib/ops';
import { dayKey, formatDay, formatTime } from './lib/model';
import type { Store } from './store';
import { toast } from './motion';
import { ReportBar } from './ReportBar';
import { cashDoc } from './lib/docs';

const KINDS: { id: CashKind; label: string; hint: string }[] = [
    { id: 'expense', label: 'مصروف', hint: 'كهربا، إيجار، مواصلات، تغليف' },
    { id: 'income', label: 'إيراد تاني', hint: 'أي فلوس داخلة مش فاتورة كاشير' },
    { id: 'draw', label: 'سحب شخصي', hint: 'فلوس خدتها إنت من الدرج' },
];

export function Treasury({ store }: { store: Store }) {
    const book = store.ops.cash;
    const today = dayKey(Date.now());
    const [kind, setKind] = useState<CashKind>('expense');
    const [category, setCategory] = useState(EXPENSE_CATS[1]);
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [undoNote, setUndoNote] = useState<Result | null>(null);
    const [opening, setOpening] = useState(String(book.opening));
    // The toast outlives this render, so it reads the store through a ref: the
    // undo has to run against the books as they are when it is pressed, not as
    // they were when the movement was saved.
    const storeRef = useRef(store);
    storeRef.current = store;

    const balance = cashBalance(book);
    const totals = cashTotals(book);
    const todayTotals = cashTotals(book, (entry) => dayKey(entry.at) === today);
    const month = useMemo(() => monthReport(store.ops, monthKey(Date.now())), [store.ops]);
    const monthCats = useMemo(() => categoryTotals(book, (entry) => dayKey(entry.at).startsWith(monthKey(Date.now()))), [book]);
    const drawer = drawerBalance(book);
    const rows = book.entries.slice(0, 14);

    function submit() {
        const outcome = store.addCash(kind, Number(amount.replace(/,/g, '')), note, category);
        setResult(outcome);
        if (outcome.ok) {
            setAmount('');
            setNote('');
            const entryId = outcome.ref;
            if (entryId) {
                toast(outcome.text, {
                    action: {
                        label: 'تراجع',
                        run: () => {
                            const back = storeRef.current.undoCash(entryId);
                            setUndoNote(back);
                            toast(back.text, { tone: back.ok ? 'ok' : 'err' });
                        },
                    },
                });
            }
        }
    }

    function undo(entry: CashEntry) {
        setUndoNote(store.undoCash(entry.id));
    }

    return (
        <>
            <ReportBar doc={cashDoc(store)} note="دفتر الخزينة كامل بكل حركة، ملف أو ورقة." />
            <div className="nq-kpis">
                <Kpi value={`${egp(balance)}`} label="رصيد الخزينة (ج.م)" />
                <Kpi value={`${egp(drawer)}`} label="منه كاش في الدرج" />
                <Kpi value={`${egp(todayTotals.in)}`} label="داخل النهاردة" />
                <Kpi value={`${egp(todayTotals.out)}`} label="خارج النهاردة" />
                <Kpi value={`${egp(month.net)}`} label="صافي الشهر" />
            </div>

            <Panel title="رصيد الخزينة" sub={`${totals.count} حركة في السجل، كلها بتاريخها واسم صاحبها. رصيد أول المدة ${egp(book.opening)} ج.م.`}>
                <ul className="nq-list">
                    <li><span>داخل كله</span><b>{egp(totals.in)} ج.م</b></li>
                    <li><span>خارج كله</span><b>{egp(totals.out)} ج.م</b></li>
                    <li><span>الرصيد دلوقتي</span><b>{egp(balance)} ج.م</b></li>
                </ul>
                <p className="nq-fine">
                    الرصيد الكلي بيشمل المحفظة والفيزا. اللي في الدرج كاش بس، وهو اللي بيتقفل عليه الوردية. الفواتير والدفعات والرواتب بتتسجل هنا لوحدها من شاشتها. الحركة اليدوية بتتكتب في نفس السجل، فمفيش رقمين لرصيد المحل. النسخة دي بتحفظ آخر 90 حركة على الجهاز، والأقدم بيتجمّع في رصيد أول المدة عشان الرصيد يفضل صح.
                </p>
            </Panel>

            <Panel title="حركة جديدة" sub="المصروف والإيراد والسحب الشخصي بس. الفواتير والدفعات والرواتب بتتسجل من شاشتها.">
                <div className="nq-switch nq-switch-three" role="tablist" aria-label="نوع الحركة">
                    {KINDS.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={kind === item.id} className={kind === item.id ? 'is-on' : ''} onClick={() => setKind(item.id)}>
                            {item.label}
                        </button>
                    ))}
                </div>
                <p className="nq-fine" style={{ marginTop: 0, marginBottom: 12 }}>{KINDS.find((item) => item.id === kind)?.hint}</p>
                {kind === 'expense' ? (
                    <>
                        <p className="nq-label">بند المصروف</p>
                        <div className="nq-chips" role="tablist" aria-label="بند المصروف">
                            {EXPENSE_CATS.map((item) => (
                                <button key={item} type="button" role="tab" aria-selected={category === item} className={category === item ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setCategory(item)}>
                                    {item}
                                </button>
                            ))}
                        </div>
                    </>
                ) : null}
                <Field label="المبلغ (ج.م)" value={amount} onChange={setAmount} inputMode="decimal" placeholder="180" />
                <Field label="الحركة دي إيه" value={note} onChange={setNote} placeholder="كهرباء المحل" onEnter={submit} />
                <div className="nq-act">
                    <Btn onClick={submit} disabled={!amount || !note.trim()}>سجّل في الخزينة</Btn>
                </div>
                <Note result={result} />
            </Panel>

            <Panel title="آخر الحركات" sub="آخر 14 حركة. الحركة اليدوية بتتلغي بحركة عكسية في نفس اليوم، والحركة الجاية من فاتورة بتتلغي من مكانها.">
                <ul className="nq-list">
                    {rows.map((entry) => {
                        const signed = signedAmount(entry);
                        const canUndo = !entry.ref && entry.kind !== 'adjust' && dayKey(entry.at) === today;
                        return (
                            <li key={entry.id}>
                                <span>
                                    {CASH_LABEL[entry.kind]}: {entry.note}
                                    <br />
                                    <i>{formatDay(entry.at)} · {formatTime(entry.at)} · {entry.by}{entry.ref ? ' · مربوطة بمصدرها' : ''}</i>
                                </span>
                                <span className="nq-row-end">
                                    <b className={signed < 0 ? 'is-out' : ''}>{signed > 0 ? '+' : ''}{egp(signed)}</b>
                                    {canUndo ? <Btn kind="ghost" small onClick={() => undo(entry)}>تراجع</Btn> : null}
                                </span>
                            </li>
                        );
                    })}
                </ul>
                {rows.length === 0 ? <p className="nq-sub">مفيش حركات لسه.</p> : null}
                <Note result={undoNote} />
            </Panel>

            <Panel title="رصيد أول المدة" sub="الفلوس اللي كانت في الدرج قبل ما تبدأ تستعمل البرنامج.">
                <Field label="رصيد أول المدة (ج.م)" value={opening} onChange={setOpening} inputMode="decimal" onEnter={() => setResult(store.setOpening(Number(opening) || 0))} />
                <div className="nq-act">
                    <Btn kind="ghost" onClick={() => setResult(store.setOpening(Number(opening) || 0))}>احفظ رصيد أول المدة</Btn>
                </div>
                <p className="nq-fine">ده مش حركة، ده نقطة البداية. كل حركة بعده بتتضاف أو تتخصم منه، والرصيد اللي فوق هو الناتج.</p>
            </Panel>

            {monthCats.length > 0 ? (
                <Panel title="المصروفات في الشهر ده" sub="كل بند لوحده، من نفس حركات الخزينة.">
                    <ul className="nq-list">
                        {monthCats.map((row) => (
                            <li key={row.category}>
                                <span>{row.category}<br /><i>{row.count} حركة</i></span>
                                <b>{egp(row.total)} ج.م</b>
                            </li>
                        ))}
                    </ul>
                    <p className="nq-fine">مجموع المصروفات في الشهر: {egp(monthCats.reduce((sum, row) => sum + row.total, 0))} ج.م.</p>
                </Panel>
            ) : null}

            <Panel title="الشهر ده" sub={`من أول ${monthKey(Date.now())} لحد النهاردة، محسوب من نفس السجل.`}>
                <ul className="nq-list">
                    {(['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'] as CashKind[])
                        .filter((item) => month.totals[item] !== 0)
                        .map((item) => (
                            <li key={item}>
                                <span>{CASH_LABEL[item]}</span>
                                <b>{egp(month.totals[item])} ج.م</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-calc">صافي الشهر: <b>{egp(month.net)} ج.م</b> على {month.days.length} يوم فيه حركة.</p>
                <ul className="nq-list">
                    {month.days.slice(0, 5).map((day) => (
                        <li key={day.day}>
                            <span>{dayLabel(day.day)}</span>
                            <span className="nq-row-end"><b className={day.net < 0 ? 'is-out' : ''}>{egp(day.net)} ج.م</b><i>مبيعات {egp(day.sales)}</i></span>
                        </li>
                    ))}
                </ul>
            </Panel>
        </>
    );
}
