import React, { useEffect, useMemo, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { drawerBalance, flushCash, listCashEntries, queueCashEntry, queuedCash } from './lib/cashApi';
import type { CashEntryRow, CashKind, DrawerBalance, QueuedCash } from './lib/cashApi';

// الخزينة من السيرفر.
//
// الأرقام كلها من `drawerBalance` (الرصيد التراكمي لكل مكان) و`listCashEntries`
// (الحركة). مفيش جمع على الجهاز، والحركة اللي لسه في الطابور بتظهر كسطر من غير
// رقم ومش بتتضاف للمجموع.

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
    const { lang, num, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [balance, setBalance] = useState<DrawerBalance | null>(null);
    const [entries, setEntries] = useState<CashEntryRow[] | null>(null);
    const [queued, setQueued] = useState<QueuedCash[]>([]);
    const [problem, setProblem] = useState('');
    const [kind, setKind] = useState<CashKind>('expense');
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const [round, setRound] = useState(0);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(linked);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        void (async () => {
            // الحركات اللي في الطابور بتتبعت أول، وبعدين بنقرا الأرقام.
            await flushCash(session);
            const [drawer, rows] = await Promise.all([drawerBalance(session, shopId), listCashEntries(session, shopId, { limit: 100 })]);
            if (!alive) return;
            if ('error' in drawer || 'error' in rows) {
                setProblem('error' in drawer ? drawer.error : (rows as { error: string }).error);
            } else {
                setProblem('');
                setBalance(drawer.balance);
                setEntries(rows.entries);
            }
            // الطابور على الجهاز ممكن يحمل حركات محل تاني (الجهاز اتنقل بين محلات):
            // العدّ بيتفلتر بالمحل المفتوح، وإلا الرقم بيوعد بحركات مش بتاعته.
            setQueued(queuedCash().filter((row) => row.shopId === shopId));
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, round]);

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
        const value = Math.abs(Number(amount.replace(/[^\d.]/g, '')) || 0);
        if (value <= 0) {
            setResult({ ok: false, text: w('cash.needAmount', 'اكتب المبلغ.') });
            return;
        }
        if (!shopId) {
            setResult({ ok: false, text: w('cash.noShop', 'مفيش محل مربوط بالسيرفر.') });
            return;
        }
        // المصروف بيتكتب بالسالب. المستخدم بيكتب المبلغ اللي خرج زي ما هو.
        const signed = kind === 'income' ? value : -value;
        setBusy(true);
        queueCashEntry({ shopId, kind, amount: signed, note: note.trim() || undefined });
        if (session) await flushCash(session);
        setBusy(false);
        setAmount('');
        setNote('');
        setQueued(queuedCash());
        setRound((value) => value + 1);
        setResult({ ok: true, text: w('cash.queued', 'الحركة اتسجلت، وهتظهر في القايمة.') });
    }

    if (!session || !shopId) {
        return (
            <Panel title={w('cash.title', 'الخزينة')} sub={w('cash.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('cash.needsServerNote', 'من غير حساب المحل مفيش أرقام بتتعرض.')}</p>
            </Panel>
        );
    }

    return (
        <Panel title={w('cash.title', 'الخزينة')} sub={w('cash.sub', 'الأرقام من السيرفر: رصيد كل مكان من أول يوم، والحركة من سجل الخزينة.')}>
            {problem ? <p className="nq-note is-err">{problem}</p> : null}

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

            {queued.length > 0 ? <p className="nq-fine">{w('cash.pending', 'في {count} حركة لسه مارفعتش للسيرفر.', { count: num(queued.length) })}</p> : null}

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
                    <Btn onClick={() => void save()} disabled={busy}>{busy ? w('cash.saving', 'بيسجل…') : w('cash.save', 'سجّل الحركة')}</Btn>
                </div>
            </div>
            <Note result={result} />

            {entries === null ? <p className="nq-sub">{w('cash.loading', 'بجيب الحركة…')}</p> : null}
            {entries && entries.length === 0 ? <p className="nq-sub">{w('cash.empty', 'مفيش حركة على السيرفر لسه.')}</p> : null}
            {entries && entries.length > 0 ? (
                <ul className="nq-list">
                    {entries.slice(0, 40).map((row) => (
                        <li key={row.id}>
                            <span>
                                {KIND_WORD[row.kind] || row.kind} · {day(row.occurredAt)} {time(row.occurredAt)}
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
