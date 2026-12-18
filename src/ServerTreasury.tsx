import React, { useEffect, useMemo, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession, storedSession } from './lib/supabase';
import { flushQueue, linkedShop, newSaleId } from './lib/sync';
import { drawerBalance, listCashEntries } from './lib/cashApi';
import { allWork, belongsToWork, enqueueWork } from './lib/workQueue';
import { useWorkChanges, WorkQueueNotice } from './WorkQueueNotice';
import type { CashEntryRow, CashKind, DrawerBalance } from './lib/cashApi';

// الخزينة من السيرفر.
//
// الأرقام كلها من `drawerBalance` (الرصيد التراكمي لكل مكان) و`listCashEntries`
// (الحركة). مفيش جمع على الجهاز، والحركة اللي لسه في الطابور بتظهر كسطر من غير
// رقم ومش بتتضاف للمجموع.

// آخر قراءة من السيرفر بتتحفظ على الجهاز: لما النت يقطع، الشاشة بتعرض آخر
// رصيد معروف ومكتوب جنبه وقت قراءته — مش بتفضّي الرصيد كأن الخزينة بقت صفر.
// المفتاح بالمحل والحساب، فمحل تاني على نفس الجهاز مش بياخد رقم المحل ده.
const LAST_KEY = (scope: string) => `notqa.cash.lastread.v1.${scope}`;

type LastRead = { at: number; balance: DrawerBalance; entries: CashEntryRow[] };

function readLast(scope: string): LastRead | null {
    try {
        const raw = window.localStorage.getItem(LAST_KEY(scope));
        if (!raw) return null;
        const value = JSON.parse(raw) as LastRead;
        if (!value || !value.balance || !Number.isFinite(value.at)) return null;
        return { at: Number(value.at), balance: value.balance, entries: Array.isArray(value.entries) ? value.entries : [] };
    } catch {
        return null;
    }
}

function writeLast(scope: string, value: LastRead) {
    try {
        window.localStorage.setItem(LAST_KEY(scope), JSON.stringify(value));
    } catch {
        // مساحة مقفولة: الشاشة بتشتغل من غير قراءة محفوظة
    }
}

const KIND_WORD: Record<string, string> = {
    expense: 'مصروف',
    income: 'إيراد تاني',
    draw: 'سحب شخصي',
    sale: 'بيع',
    installment: 'قسط',
    salary: 'راتب',
    transfer: 'تحويل بين الأماكن',
    opening: 'رصيد افتتاحي',
};

export function ServerTreasury() {
    const { t, lang, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);
    const kindWord = (kind: string): string => {
        if (kind === 'installment') return w('cash.kind.installment', KIND_WORD[kind]);
        if (kind === 'transfer') return w('cash.kind.transfer', KIND_WORD[kind]);
        if (kind === 'opening') return w('cash.kind.opening', KIND_WORD[kind]);
        return t(`labels.cash.${kind}`, KIND_WORD[kind] || kind);
    };

    const changes = useWorkChanges();
    const shopId = linkedShop() || '';
    const userId = storedSession()?.user.id;
    const queued = allWork().filter((row) => row.kind === 'cash' && row.state === 'pending' && belongsToWork(row, shopId, userId));
    const scope = `${shopId}:${userId}`;
    const [read, setRead] = useState<{ scope: string; balance: DrawerBalance | null; entries: CashEntryRow[] | null; problem: string; at: number; stale: boolean } | null>(null);
    const visibleRead = read?.scope === scope ? read : null;
    const balance = visibleRead?.balance || null;
    const entries = visibleRead?.entries || null;
    const problem = visibleRead?.problem || '';
    const [kind, setKind] = useState<CashKind>('expense');
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        if (!userId || !shopId) return;
        let alive = true;
        void (async () => {
            const session = await liveSession();
            if (!alive) return;
            const last = readLast(scope);
            if (!session) {
                setRead({
                    scope,
                    problem: t('work.read_unavailable', 'قراءة السيرفر مش متاحة دلوقتي.'),
                    balance: last?.balance || null,
                    entries: last?.entries || null,
                    at: last?.at || 0,
                    stale: Boolean(last),
                });
                return;
            }
            const [drawer, rows] = await Promise.all([drawerBalance(session, shopId), listCashEntries(session, shopId, { limit: 100 })]);
            if (!alive) return;
            const problem = 'error' in drawer ? drawer.error : 'error' in rows ? rows.error : '';
            if (drawer.ok && rows.ok) {
                const at = Date.now();
                writeLast(scope, { at, balance: drawer.balance, entries: rows.entries });
                setRead({ scope, problem: '', balance: drawer.balance, entries: rows.entries, at, stale: false });
                return;
            }
            // قراءة فشلت: اللي اتقرا آخر مرة بيفضل على الشاشة بوقته، بدل ما الرصيد يفضى.
            setRead({
                scope,
                problem,
                balance: drawer.ok ? drawer.balance : last?.balance || null,
                entries: rows.ok ? rows.entries : last?.entries || null,
                at: last?.at || 0,
                stale: true,
            });
        })();
        return () => { alive = false; };
    }, [userId, shopId, scope, changes]);

    const lines = useMemo(() => {
        if (!balance) return [];
        const find = (place: string) => balance.places.find((row) => String(row.place || '').trim() === place);
        return [
            { key: 'drawer', label: w('cash.place.drawer', 'الدرج'), value: balance.drawer },
            { key: 'custody', label: w('cash.place.custody', 'عهدة مع مندوبين'), value: balance.custody },
            { key: 'account', label: w('cash.place.account', 'حساب / تحويل'), value: balance.account },
            ...balance.places
                .filter((row) => !['drawer', 'custody', 'account'].includes(String(row.place || '').trim()))
                .map((row) => ({ key: String(row.place || ''), label: String(row.place || ''), value: Number(row.balance) || 0 })),
        ].filter((row) => row.value !== 0 || find(row.key));
    }, [balance, lang]);

    async function save() {
        const value = Number(amount.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace('٫', '.').trim());
        if (!Number.isFinite(value) || value <= 0) {
            setResult({ ok: false, text: w('cash.needAmount', 'اكتب المبلغ.') });
            return;
        }
        if (!shopId) {
            setResult({ ok: false, text: w('cash.noShop', 'مفيش محل مربوط بالسيرفر.') });
            return;
        }
        // المصروف بيتكتب بالسالب. المستخدم بيكتب المبلغ اللي خرج زي ما هو.
        const signed = kind === 'income' ? value : -value;
        const id = newSaleId();
        // وقت الحركة هو وقت ما المستخدم داس «سجّل»، مش وقت ما الطابور رفعها
        // للسيرفر. الحركة اللي اتسجلت والنت مفصول بتوصل بتاريخها الصح.
        const at = Date.now();
        const cash = { id, shopId, kind, amount: signed, note: note.trim() || undefined, occurredAt: at };
        if (!userId || !enqueueWork({ kind: 'cash', cash }, id, shopId, userId, at)) {
            setResult({ ok: false, text: t('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') });
            return;
        }
        setAmount('');
        setNote('');
        setResult({ ok: true, text: t('work.saved', 'العملية اتحفظت على الجهاز للطابور. مش محسوبة في أرقام السيرفر لحد ما توصل.') });
        void liveSession().then((session) => session && flushQueue(session));
    }

    if (!userId || !shopId) {
        return (
            <Panel title={w('cash.title', 'الخزينة')} sub={w('cash.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <WorkQueueNotice />
                <p className="nq-fine">{w('cash.needsServerNote', 'من غير حساب المحل مفيش أرقام بتتعرض.')}</p>
            </Panel>
        );
    }

    return (
        <Panel title={w('cash.title', 'الخزينة')} sub={w('cash.sub', 'الأرقام من السيرفر: رصيد كل مكان من أول يوم، والحركة من سجل الخزينة.')}>
            <WorkQueueNotice />
            {problem ? <p className="nq-note is-err">{problem}</p> : null}
            {visibleRead?.stale && visibleRead.at ? (
                <p className="nq-note" role="status">
                    <b>{w('cash.last_read', 'آخر قراءة')}</b>
                    {' · '}
                    {w('cash.last_read_at', 'الأرقام اللي تحت دي آخر قراءة من السيرفر: {when}. مش رصيد دلوقتي.', {
                        when: `${day(visibleRead.at)} ${time(visibleRead.at)}`,
                    })}
                </p>
            ) : null}
            {visibleRead?.stale && !visibleRead.at ? (
                <p className="nq-fine">{w('cash.last_read_none', 'مفيش قراءة محفوظة على الجهاز لسه، فالرصيد مش معروف دلوقتي.')}</p>
            ) : null}

            <ul className="nq-list">
                {lines.map((row) => (
                    <li key={row.key}>
                        <span>{row.label}</span>
                        <b>{money(row.value)}</b>
                    </li>
                ))}
                {balance ? (
                    <li>
                        <span>{w('cash.total', 'الإجمالي')}</span>
                        <b>{money(balance.total)}</b>
                    </li>
                ) : null}
            </ul>

            {queued.some((row) => !entries?.some((entry) => entry.id === row.id)) ? (
                <details>
                    <summary>{t('work.cash_not_counted', 'حركات محلية معلّقة. مش مضافة لرصيد السيرفر.')}</summary>
                    <ul>{queued.map((row) => row.kind === 'cash' && !entries?.some((entry) => entry.id === row.id) ? (
                        <li key={row.id}>{kindWord(row.cash.kind)} · {row.cash.note ? `${row.cash.note} · ` : ''}{day(row.at)} {time(row.at)} · <bdi>{money(row.cash.amount)}</bdi></li>
                    ) : null)}</ul>
                </details>
            ) : null}

            <div className="nq-quick">
                <Field label={w('cash.kind', 'نوع الحركة')} value={kind === 'expense' ? w('cash.kind.expense', 'مصروف') : kind === 'income' ? w('cash.kind.income', 'إيراد تاني') : w('cash.kind.draw', 'سحب شخصي')} onChange={() => {}} />
                <div className="nq-chips">
                    {(['expense', 'income', 'draw'] as CashKind[]).map((id) => (
                        <button key={id} type="button" className={kind === id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setKind(id)}>
                            {id === 'expense' ? w('cash.kind.expense', 'مصروف') : id === 'income' ? w('cash.kind.income', 'إيراد تاني') : w('cash.kind.draw', 'سحب شخصي')}
                        </button>
                    ))}
                </div>
                <Field label={w('cash.amount', 'المبلغ (ج.م)')} value={amount} onChange={setAmount} inputMode="decimal" placeholder="50" />
                <Field label={w('cash.note', 'ملاحظة')} value={note} onChange={setNote} placeholder={w('cash.note_placeholder', 'كهربا، مواصلات، إلخ')} />
                <div className="nq-act">
                    <Btn onClick={() => void save()}>{w('cash.save', 'سجّل الحركة')}</Btn>
                </div>
            </div>
            <Note result={result} />

            {entries === null && !problem ? <p className="nq-sub">{w('cash.loading', 'بجيب الحركة…')}</p> : null}
            {entries && entries.length === 0 ? <p className="nq-sub">{w('cash.empty', 'مفيش حركة على السيرفر لسه.')}</p> : null}
            {entries && entries.length > 0 ? (
                <ul className="nq-list">
                    {entries.slice(0, 40).map((row) => (
                        <li key={row.id}>
                            <span>
                                {kindWord(row.kind)} · {day(row.occurredAt)} {time(row.occurredAt)}
                                {row.kind === 'opening' ? '' : row.note ? ` · ${row.note}` : ''}
                                {row.invoiceNumber ? ` · ${row.invoiceNumber}` : ''}
                            </span>
                            <b>{money(row.amount)}</b>
                        </li>
                    ))}
                </ul>
            ) : null}
        </Panel>
    );
}
