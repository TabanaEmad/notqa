import React, { useEffect, useState } from 'react';
import { Panel } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { ensureLinkedShop, linkedShop } from './lib/sync';
import { listCashEntries } from './lib/cashApi';
import type { CashEntryRow } from './lib/cashApi';
import { listInvoices } from './lib/invoicesApi';
import type { InvoiceRow } from './lib/invoicesApi';

// التقارير من السيرفر: مبيعات وفواتير وخزينة ومرتجعات لفترة مختارة.
//
// كل رقم هنا من صفوف السيرفر. مفيش أي جمع على الجهاز غير عدّ الصفوف اللي
// السيرفر رجّعها، ومفيش رقم من دفتر الجهاز في القسم ده خالص.

type Scope = 'today' | 'week' | 'month';

const dayStartOf = (offsetDays: number): string => {
    const date = new Date();
    date.setDate(date.getDate() - offsetDays);
    return date.toISOString().slice(0, 10);
};

export function ServerReports() {
    const { lang, num, money } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [scope, setScope] = useState<Scope>('today');
    const [invoices, setInvoices] = useState<InvoiceRow[] | null>(null);
    const [cash, setCash] = useState<CashEntryRow[] | null>(null);
    const [problem, setProblem] = useState('');

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await ensureLinkedShop(live) : null) || linkedShop() || '';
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
        const from = scope === 'today' ? dayStartOf(0) : scope === 'week' ? dayStartOf(6) : dayStartOf(29);
        void (async () => {
            const [bills, entries] = await Promise.all([
                listInvoices(session, shopId, { from, limit: 500 }),
                listCashEntries(session, shopId, { from, limit: 1000 }),
            ]);
            if (!alive) return;
            if ('error' in bills || 'error' in entries) {
                setProblem('error' in bills ? bills.error : (entries as { error: string }).error);
                setInvoices([]);
                setCash([]);
                return;
            }
            setProblem('');
            setInvoices(bills.invoices);
            setCash(entries.entries);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, scope]);

    if (!session || !shopId) {
        return (
            <Panel title={w('reports.server.title', 'التقارير من السيرفر')} sub={w('reports.server.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('reports.server.needsServerNote', 'من غير حساب المحل مفيش تقارير.')}</p>
            </Panel>
        );
    }

    const bills = invoices || [];
    const liveBills = bills.filter((row) => String(row.status || '') !== 'reversed');
    const reversed = bills.filter((row) => String(row.status || '') === 'reversed');
    const sales = liveBills.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const reversedTotal = reversed.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const pieces = liveBills.reduce((sum, row) => sum + row.lines.reduce((n, line) => n + (Number(line.qty) || 0), 0), 0);
    const entries = cash || [];
    const cashIn = entries.filter((row) => (Number(row.amount) || 0) > 0).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    const cashOut = entries.filter((row) => (Number(row.amount) || 0) < 0).reduce((sum, row) => sum + Math.abs(Number(row.amount) || 0), 0);

    return (
        <Panel
            title={w('reports.server.title', 'التقارير من السيرفر')}
            sub={w('reports.server.sub', 'مبيعات وفواتير وخزينة ومرتجعات للفترة المختارة، من صفوف السيرفر.')}
        >
            <div className="nq-switch nq-switch-three" role="tablist" aria-label={w('reports.server.range', 'الفترة')}>
                {(['today', 'week', 'month'] as Scope[]).map((id) => (
                    <button key={id} type="button" role="tab" aria-selected={scope === id} className={scope === id ? 'is-on' : ''} onClick={() => setScope(id)}>
                        {id === 'today' ? w('reports.server.today', 'النهاردة') : id === 'week' ? w('reports.server.week', 'آخر ٧ أيام') : w('reports.server.month', 'آخر ٣٠ يوم')}
                    </button>
                ))}
            </div>
            {problem ? <p className="nq-note is-err">{problem}</p> : null}
            <ul className="nq-list">
                <li><span>{w('reports.server.count', 'فواتير')}</span><b>{num(liveBills.length)}</b></li>
                <li><span>{w('reports.server.sales', 'المبيعات')}</span><b>{money(sales)}</b></li>
                <li><span>{w('reports.server.pieces', 'قطع')}</span><b>{num(pieces)}</b></li>
                <li><span>{w('reports.server.reversed', 'مرتجعات')}</span><b>{num(reversed.length)}{reversedTotal > 0 ? ` · ${money(reversedTotal)}` : ''}</b></li>
                <li><span>{w('reports.server.cash_in', 'داخل الخزينة')}</span><b>{money(cashIn)}</b></li>
                <li><span>{w('reports.server.cash_out', 'خارج الخزينة')}</span><b>{money(cashOut)}</b></li>
            </ul>
            <p className="nq-fine">{w('reports.server.note', 'الحضور والرواتب مش على السيرفر، فمكانهم قسم «بيانات محلية» في باندل جاي — مش بيتعرضوا هنا عشان ما يبقاش رقمين لنفس الحاجة.')}</p>
        </Panel>
    );
}
