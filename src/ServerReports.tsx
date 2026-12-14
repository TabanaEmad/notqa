import React, { useEffect, useState } from 'react';
import { Panel } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { listCashEntries } from './lib/cashApi';
import type { CashEntryRow } from './lib/cashApi';
import { listInvoices } from './lib/invoicesApi';
import { ReportBar } from './ReportBar';
import { codeWord } from './lib/report';
import type { ReportDoc } from './lib/report';
import type { InvoiceRow } from './lib/invoicesApi';
import { dayKey } from './lib/model';
import type { Store } from './store';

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

export function ServerReports({ store }: { store: Store }) {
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
    const isReversed = (status: string) => ['reversed', 'void'].includes(String(status || '').toLowerCase());
    const liveBills = bills.filter((row) => !isReversed(row.status));
    const reversed = bills.filter((row) => isReversed(row.status));
    const sales = liveBills.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const reversedTotal = reversed.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
    const pieces = liveBills.reduce((sum, row) => sum + row.lines.reduce((n, line) => n + (Number(line.qty) || 0), 0), 0);
    const entries = cash || [];
    const cashIn = entries.filter((row) => (Number(row.amount) || 0) > 0).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    const cashOut = entries.filter((row) => (Number(row.amount) || 0) < 0).reduce((sum, row) => sum + Math.abs(Number(row.amount) || 0), 0);

    // الملف والورقة من نفس صفوف الشاشة: مفيش رقم بيتحسب هنا تاني.
    // الكودات اللي جاية من السيرفر بتتكتب عربي قبل ما تدخل الملف أو الورقة.
    const statusAr: Record<string, string> = {
        paid: 'مدفوعة', unpaid: 'متسددش', void: 'ملغية', reversed: 'مرتجعة',
        pending: 'جديدة', partial: 'مدفوعة جزء',
    };
    const methodAr: Record<string, string> = { cash: 'كاش', wallet: 'محفظة إلكترونية', instapay: 'إنستاباي', card: 'فيزا', cod: 'عند الاستلام' };
    const kindAr: Record<string, string> = {
        sale: 'بيع', adjust: 'تسوية', expense: 'مصروف', purchase: 'شراء مخزون',
        opening: 'رصيد افتتاحي', installment: 'قسط',
        supplier_payment: 'دفعة مورد', salary: 'راتب', advance: 'سلفة', draw: 'مسحوبات', other_in: 'إيراد تاني',
    };
    // كل كود بيدخل الورقة أو الملف بيمر من هنا. اللي الخريطة ماتعرفوش بيطلع جملة
    // عربية مفهومة، مش الكود الخام.
    const statusWord = (value: string) => codeWord(statusAr, value, 'حالة غير معروفة');
    const methodWord = (value: string) => codeWord(methodAr, value, 'دفع غير معروف');
    const kindWord = (value: string) => codeWord(kindAr, value, 'حركة غير معروفة');
    // صفوف مكتوبة من السيرفر بملاحظة عامة (الرصيد الافتتاحي، القسط): البيان بيقول
    // نفس كلمة النوع، فالعمودين ما يتناقضوش.
    const ownWord: Record<string, string> = { opening: 'رصيد افتتاحي', installment: 'قسط' };
    const periodWord = scope === 'today' ? w('reports.server.today', 'النهاردة') : scope === 'week' ? w('reports.server.week', 'آخر ٧ أيام') : w('reports.server.month', 'آخر ٣٠ يوم');
    const serverDoc: ReportDoc = {
        file: `notqa-server-${scope}-${new Date().toISOString().slice(0, 10)}`,
        title: w('reports.server.title', 'التقارير من السيرفر'),
        meta: [periodWord, new Date().toLocaleString('ar-EG')],
        summary: [
            { label: w('reports.server.count', 'فواتير'), value: liveBills.length },
            { label: w('reports.server.sales', 'المبيعات'), value: sales },
            { label: w('reports.server.reversed', 'مرتجعات'), value: reversedTotal },
            { label: w('reports.server.cash_in', 'داخل الخزينة'), value: cashIn },
            { label: w('reports.server.cash_out', 'خارج الخزينة'), value: cashOut },
        ],
        tables: [
            {
                title: w('reports.server.invoices_table', 'الفواتير'),
                head: ['الرقم', 'التاريخ', 'العميل', 'الإجمالي', 'المدفوع', 'الحالة', 'الدفع'],
                rows: liveBills.map((row) => [
                    row.number || '—',
                    new Date(row.issuedAt).toLocaleDateString('ar-EG'),
                    row.customerName || '—',
                    row.total,
                    row.paid,
                    statusWord(row.status),
                    methodWord(row.paymentMethod),
                ]),
            },
            {
                title: w('reports.server.cash_table', 'حركة الخزينة'),
                head: ['التاريخ', 'النوع', 'البيان', 'المبلغ'],
                rows: entries.map((row) => [
                    new Date(row.occurredAt).toLocaleDateString('ar-EG'),
                    kindWord(row.kind),
                    ownWord[String(row.kind || '').toLowerCase()] || row.note || '—',
                    row.amount,
                ]),
            },
        ],
        notes: [w('reports.server.export_source', 'كل الأرقام في الملف من صفوف السيرفر، زي اللي على الشاشة بالحرف.')],
    };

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
            <ReportBar doc={serverDoc} note={w('reports.server.export_note', 'الملف والورقة من نفس أرقام الشاشة، ومن السيرفر.')} />
            <p className="nq-fine">{w('reports.server.note', 'القسم ده من السيرفر. الحضور والرواتب والورديات القديمة تحت في قسم منفصل، لأنها مش على السيرفر.')}</p>

            <LocalSection store={store} />
        </Panel>
    );
}

// القسم المحلي: بس اللي مالهوش مقابل على السيرفر — الحضور، الرواتب، والورديات
// اللي اتسجلت على الجهاز. مفيش مبيعات ولا فواتير ولا خزينة هنا، عشان ما يبقاش
// رقمين لنفس الحاجة على نفس الشاشة.
function LocalSection({ store }: { store: Store }) {
    const { lang, num, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const punches = store.ops.people.punches || [];
    const today = dayKey(Date.now());
    const todayPunches = punches.filter((row) => String(row.d || '').slice(0, 10) === today || String(row.s || '').slice(0, 10) === today);
    const staff = (store.ops.people.staff || []).filter((member) => member.active);
    const salaries = staff.filter((member) => (Number(member.salary) || 0) > 0);
    const oldShifts = (store.ops.front.shifts || []).filter((row) => row.closedAt);

    const empty = todayPunches.length === 0 && salaries.length === 0 && oldShifts.length === 0;

    return (
        <div className="nq-order-block">
            <p className="nq-label">{w('reports.local.title', 'بيانات محلية (مش على السيرفر)')}</p>
            <p className="nq-fine">{w('reports.local.sub', 'الأرقام دي على الجهاز ده بس، ومالهاش نسخة على السيرفر.')}</p>
            {empty ? (
                <p className="nq-sub">{w('reports.local.empty', 'مفيش بيانات محلية على الجهاز ده.')}</p>
            ) : (
                <ul className="nq-list">
                    {todayPunches.length > 0 ? (
                        <li>
                            <span>{w('reports.local.attendance', 'حضور النهاردة')}</span>
                            <b>{num(todayPunches.length)}</b>
                        </li>
                    ) : null}
                    {salaries.length > 0 ? (
                        <li>
                            <span>{w('reports.local.salaries', 'رواتب مسجلة على الجهاز')}</span>
                            <b>{num(salaries.length)}</b>
                        </li>
                    ) : null}
                    {oldShifts.length > 0 ? (
                        <li>
                            <span>{w('reports.local.shifts', 'ورديات قديمة على الجهاز')}</span>
                            <b>{num(oldShifts.length)}</b>
                        </li>
                    ) : null}
                </ul>
            )}
            {oldShifts.length > 0 ? (
                <ul className="nq-list">
                    {oldShifts.slice(0, 5).map((row) => (
                        <li key={row.id}>
                            <span>{day(row.openedAt)} {time(row.openedAt)}</span>
                            <b>{money(row.openingFloat || 0)}</b>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
