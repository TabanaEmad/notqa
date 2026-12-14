import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import { DayMoney } from './DayMoney';
import { ServerTreasury } from './ServerTreasury';
import { liveSession } from './lib/supabase';
import { linkedShop } from './lib/sync';
import type { Result } from './ui';
import { CASH_LABEL, EXPENSE_CATS, cashBalance, cashTotals, categoryTotals, dayLabel, drawerBalance, egp, monthKey, monthReport, signedAmount } from './lib/ops';
import type { CashEntry, CashKind } from './lib/ops';
import { dayKey, formatDay, formatTime } from './lib/model';
import type { Store } from './store';
import { toast } from './motion';
import { ReportBar } from './ReportBar';
import { cashDoc } from './lib/docs';
import { useLang } from './lib/lang';

// The three kinds, with the dictionary key each one reads. The words are not
// kept here: this screen is one of the screens the shop's language covers.
const KINDS: { id: CashKind; label: string; hint: string }[] = [
    { id: 'expense', label: 'treasury.kind.expense', hint: 'treasury.kind.expense_hint' },
    { id: 'income', label: 'treasury.kind.income', hint: 'treasury.kind.income_hint' },
    { id: 'draw', label: 'treasury.kind.draw', hint: 'treasury.kind.draw_hint' },
];

const KIND_AR: Record<string, { label: string; hint: string }> = {
    expense: { label: 'مصروف', hint: 'كهربا، إيجار، مواصلات، تغليف' },
    income: { label: 'إيراد تاني', hint: 'أي فلوس داخلة مش فاتورة كاشير' },
    draw: { label: 'سحب شخصي', hint: 'فلوس خدتها إنت من الدرج' },
};

// The expense categories are stored in Arabic in the book, so the chip shows the
// translated word and saves the same stored one: the books do not change with
// the language.
const CAT_KEY: Record<string, string> = {
    'كهربا ومياه': 'labels.expense.utilities',
    'إيجار': 'labels.expense.rent',
    'مواصلات ومشاوير': 'labels.expense.transport',
    'تغليف وأكياس': 'labels.expense.packaging',
    'إنترنت وتليفون': 'labels.expense.internet',
    'صيانة ونضافة': 'labels.expense.maintenance',
    'تسويق وإعلانات': 'labels.expense.marketing',
    'بوفيه': 'labels.expense.buffet',
    'أخرى': 'labels.expense.other',
};

const CAT_AR: Record<string, string> = {
    'كهربا ومياه': 'كهربا ومياه',
    'إيجار': 'إيجار',
    'مواصلات ومشاوير': 'مواصلات ومشاوير',
    'تغليف وأكياس': 'تغليف وأكياس',
    'إنترنت وتليفون': 'إنترنت وتليفون',
    'صيانة ونضافة': 'صيانة ونضافة',
    'تسويق وإعلانات': 'تسويق وإعلانات',
    'بوفيه': 'بوفيه',
    'أخرى': 'أخرى',
};

export function Treasury({ store }: { store: Store }) {
    // المحل اللي على سيرفر بيشوف الخزينة من السيرفر بس: رقم واحد للفلوس.
    // الجهاز اللي مش على سيرفر بيفضل على دفتره زي ما هو.
    const [serverMode, setServerMode] = useState(false);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const linked = linkedShop() || '';
            if (alive) setServerMode(Boolean(session && linked));
        })();
        return () => {
            alive = false;
        };
    }, []);

    const { t, money, num, lang, day: dayText, time: timeText } = useLang();
    const catText = (name: string) => t(CAT_KEY[name] || 'labels.expense.other', CAT_AR[name] || name);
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
    const monthName = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : lang === 'it' ? 'it-IT' : 'en-GB', { month: 'long', year: 'numeric' }).format(new Date());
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
                        label: t('treasury.last.undo', 'تراجع'),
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

    if (serverMode) {
        return (
            <>
                <DayMoney />
                <ServerTreasury />
            </>
        );
    }

    return (
        <>
            <DayMoney />
            <ReportBar doc={cashDoc(store)} note={t('treasury.reportbar', 'دفتر الخزينة كامل بكل حركة، ملف أو ورقة.')} />
            {/* أرقام الفلوس من دفتر الجهاز اتشالت من هنا: الرقم الصح في «فلوس
                النهاردة» من السيرفر، ورقمين لنفس الحاجة على شاشة واحدة ممنوعين. */}
            <div className="nq-kpis">
                <Kpi value={num(todayTotals.in)} label={t('treasury.kpi.in_today', 'داخل النهاردة (دفتر الجهاز)')} />
                <Kpi value={num(todayTotals.out)} label={t('treasury.kpi.out_today', 'خارج النهاردة (دفتر الجهاز)')} />
            </div>

            <Panel
                title={t('treasury.balance.title', 'رصيد الخزينة')}
                sub={t('treasury.balance.sub', `${num(totals.count)} حركة في السجل، كلها بتاريخها واسم صاحبها. رصيد أول المدة ${money(book.opening)}.`, { count: num(totals.count), opening: money(book.opening) })}
            >
                <ul className="nq-list">
                    <li><span>{t('treasury.balance.in', 'داخل كله')}</span><b>{money(totals.in)}</b></li>
                    <li><span>{t('treasury.balance.out', 'خارج كله')}</span><b>{money(totals.out)}</b></li>
                    <li><span>{t('treasury.balance.now', 'الرصيد دلوقتي')}</span><b>{money(balance)}</b></li>
                </ul>
                <p className="nq-fine">{t('treasury.balance.note', 'الرصيد الكلي بيشمل المحفظة والفيزا. اللي في الدرج كاش بس، وهو اللي بيتقفل عليه الوردية. الفواتير والدفعات والرواتب بتتسجل هنا لوحدها من شاشتها. الحركة اليدوية بتتكتب في نفس السجل، فمفيش رقمين لرصيد المحل. النسخة دي بتحفظ آخر ٩٠ حركة على الجهاز، والأقدم بيتجمّع في رصيد أول المدة عشان الرصيد يفضل صح.')}</p>
            </Panel>

            <Panel title={t('treasury.new.title', 'حركة جديدة')} sub={t('treasury.new.sub', 'المصروف والإيراد والسحب الشخصي بس. الفواتير والدفعات والرواتب بتتسجل من شاشتها.')}>
                <div className="nq-switch nq-switch-three" role="tablist" aria-label={t('treasury.new.kind_label', 'نوع الحركة')}>
                    {KINDS.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={kind === item.id} className={kind === item.id ? 'is-on' : ''} onClick={() => setKind(item.id)}>
                            {t(item.label, KIND_AR[item.id].label)}
                        </button>
                    ))}
                </div>
                <p className="nq-fine" style={{ marginTop: 0, marginBottom: 12 }}>
                    {t(KINDS.find((item) => item.id === kind)?.hint || '', KIND_AR[kind].hint)}
                </p>
                {kind === 'expense' ? (
                    <>
                        <p className="nq-label">{t('treasury.new.category_label', 'بند المصروف')}</p>
                        <div className="nq-chips" role="tablist" aria-label={t('treasury.new.category_label', 'بند المصروف')}>
                            {EXPENSE_CATS.map((item) => (
                                <button key={item} type="button" role="tab" aria-selected={category === item} className={category === item ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setCategory(item)}>
                                    {catText(item)}
                                </button>
                            ))}
                        </div>
                    </>
                ) : null}
                <Field label={t('treasury.new.amount', 'المبلغ (ج.م)')} value={amount} onChange={setAmount} inputMode="decimal" placeholder={num(180)} />
                <Field label={t('treasury.new.note', 'الحركة دي إيه')} value={note} onChange={setNote} placeholder={t('treasury.new.note_placeholder', 'كهرباء المحل')} onEnter={submit} />
                <div className="nq-act">
                    <Btn onClick={submit} disabled={!amount || !note.trim()}>{t('treasury.new.submit', 'سجّل في الخزينة')}</Btn>
                </div>
                <Note result={result} />
            </Panel>

            <Panel title={t('treasury.last.title', 'آخر الحركات')} sub={t('treasury.last.sub', `آخر ${num(14)} حركة. الحركة اليدوية بتتلغي بحركة عكسية في نفس اليوم، والحركة الجاية من فاتورة بتتلغي من مكانها.`, { count: num(14) })}>
                <ul className="nq-list">
                    {rows.map((entry) => {
                        const signed = signedAmount(entry);
                        const canUndo = !entry.ref && entry.kind !== 'adjust' && dayKey(entry.at) === today;
                        return (
                            <li key={entry.id}>
                                <span>
                                    {t(`labels.cash.${entry.kind}`, CASH_LABEL[entry.kind])}: {entry.note}
                                    <br />
                                    <i>
                                        {dayText(entry.at)} · {timeText(entry.at)} · {entry.by}
                                        {entry.ref ? ` · ${t('treasury.last.linked', 'مربوطة بمصدرها')}` : ''}
                                    </i>
                                </span>
                                <span className="nq-row-end">
                                    <b className={signed < 0 ? 'is-out' : ''}>{signed > 0 ? '+' : ''}{money(signed)}</b>
                                    {canUndo ? <Btn kind="ghost" small onClick={() => undo(entry)}>{t('treasury.last.undo', 'تراجع')}</Btn> : null}
                                </span>
                            </li>
                        );
                    })}
                </ul>
                {rows.length === 0 ? <p className="nq-sub">{t('treasury.last.empty', 'مفيش حركات لسه.')}</p> : null}
                <Note result={undoNote} />
            </Panel>

            <Panel title={t('treasury.opening.title', 'رصيد أول المدة')} sub={t('treasury.opening.sub', 'الفلوس اللي كانت في الدرج قبل ما تبدأ تستعمل البرنامج.')}>
                <Field label={t('treasury.opening.field', 'رصيد أول المدة (ج.م)')} value={opening} onChange={setOpening} inputMode="decimal" onEnter={() => setResult(store.setOpening(Number(opening) || 0))} />
                <div className="nq-act">
                    <Btn kind="ghost" onClick={() => setResult(store.setOpening(Number(opening) || 0))}>{t('treasury.opening.save', 'احفظ رصيد أول المدة')}</Btn>
                </div>
                <p className="nq-fine">{t('treasury.opening.note', 'ده مش حركة، ده نقطة البداية. كل حركة بعده بتتضاف أو تتخصم منه، والرصيد اللي فوق هو الناتج.')}</p>
            </Panel>

            {monthCats.length > 0 ? (
                <Panel title={t('treasury.cats.title', 'المصروفات في الشهر ده')} sub={t('treasury.cats.sub', 'كل بند لوحده، من نفس حركات الخزينة.')}>
                    <ul className="nq-list">
                        {monthCats.map((row) => (
                            <li key={row.category}>
                                <span>
                                    {catText(row.category)}
                                    <br />
                                    <i>{t('treasury.cats.count', `${num(row.count)} حركة`, { count: num(row.count) })}</i>
                                </span>
                                <b>{money(row.total)}</b>
                            </li>
                        ))}
                    </ul>
                    <p className="nq-fine">
                        {t('treasury.cats.total', `مجموع المصروفات في الشهر: ${money(monthCats.reduce((sum, row) => sum + row.total, 0))}.`, { total: money(monthCats.reduce((sum, row) => sum + row.total, 0)) })}
                    </p>
                </Panel>
            ) : null}

            <Panel title={t('treasury.month.title', 'الشهر ده')} sub={t('treasury.month.sub', `من أول ${monthName} لحد النهاردة، محسوب من نفس السجل.`, { month: monthName })}>
                <ul className="nq-list">
                    {(['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'] as CashKind[])
                        .filter((item) => month.totals[item] !== 0)
                        .map((item) => (
                            <li key={item}>
                                <span>{t(`labels.cash.${item}`, CASH_LABEL[item])}</span>
                                <b>{money(month.totals[item])}</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-calc">
                    {t('treasury.month.net', `صافي الشهر: ${money(month.net)} على ${num(month.days.length)} يوم فيه حركة.`, { net: money(month.net), days: num(month.days.length) })}
                </p>
                <ul className="nq-list">
                    {month.days.slice(0, 5).map((day) => (
                        <li key={day.day}>
                            <span>{dayLabel(day.day, lang)}</span>
                            <span className="nq-row-end">
                                <b className={day.net < 0 ? 'is-out' : ''}>{money(day.net)}</b>
                                <i>{t('treasury.month.sales', `مبيعات ${money(day.sales)}`, { total: money(day.sales) })}</i>
                            </span>
                        </li>
                    ))}
                </ul>
            </Panel>
        </>
    );
}
