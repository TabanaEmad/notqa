import React, { useEffect, useMemo, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Callout, CopyButton } from './kit';
import { Kpi, Panel, Table } from './ui';
import { storeWord } from './i18n/store';
import { egp, stockValue } from './lib/ops';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
import type { Store } from './store';
import { liveSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import { linkedShop } from './lib/sync';
import { listCustomers } from './lib/customersApi';
import { listInvoices } from './lib/invoicesApi';
import { listCashEntries } from './lib/cashApi';
import { listItems } from './lib/inventoryApi';

// The export is the shop's own data as one block of JSON: what a migration to a
// server reads first. Accounts and password hashes are not in it.
export function Backup({ store }: { store: Store }) {
    const [showJson, setShowJson] = useState(false);
    // اللي على السيرفر فعلاً. جهاز جديد دفتره فاضي، والنسخة اللي بتعدّ صفر على
    // محل فيه ٢٠ عميل مش نسخة ناقصة — دي كذبة.
    const [server, setServer] = useState<{ customers: number; invoices: number; cash: number; stock: number } | null>(null);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            const [people, bills, cash, items] = await Promise.all([
                listCustomers(session, shopId, { limit: 1000 }),
                listInvoices(session, shopId, { limit: 1000 }),
                listCashEntries(session, shopId, { limit: 1000 }),
                listItems(session, shopId),
            ]);
            if (!alive) return;
            if ('error' in people || 'error' in bills || 'error' in cash || 'error' in items) return;
            const stock = items.items.reduce((sum, row) => sum + (Number(row.price) || 0) * (Number(row.qty) || 0), 0);
            setServer({ customers: people.customers.length, invoices: bills.invoices.length, cash: cash.entries.length, stock });
        })();
        return () => {
            alive = false;
        };
    }, []);
    const payload = useMemo(
        () =>
            JSON.stringify(
                {
                    version: 5,
                    exportedAt: new Date().toISOString(),
                    shop: store.data.shop,
                    customers: store.data.customers,
                    rewards: store.data.rewards,
                    ledger: store.data.ledger,
                    carry: store.data.carry,
                    cash: store.ops.cash,
                    suppliers: store.ops.partners.suppliers,
                    supplierDocs: store.ops.partners.docs,
                    staff: store.ops.people.staff,
                    staffDocs: store.ops.people.docs,
                    punches: store.ops.people.punches,
                    items: store.ops.stock.items,
                    moves: store.ops.stock.moves,
                    invoices: store.ops.front.invoices,
                    shifts: store.ops.front.shifts,
                    messages: store.ops.front.messages,
                    // الملاحظات كانت برا النسخة الاحتياطية، وكانت الحاجة الوحيدة
                    // اللي بتضيع لو المتصفح اتمسح.
                    notes: store.ops.front.notes || [],
                },
                null,
                1,
            ),
        [store.data, store.ops],
    );

    const counts = [
        [sw('backup.count.customers', 'العملاء'), store.data.customers.length],
        [tr('backup.count.loyalty_moves', 'حركات الولاء'), store.data.ledger.length],
        [sw('backup.count.rewards', 'المكافآت'), store.data.rewards.length],
        [tr('backup.count.cash_moves', 'حركات الخزينة'), store.ops.cash.entries.length],
        [sw('backup.count.invoices', 'الفواتير'), store.ops.front.invoices.length],
        [sw('backup.count.shifts', 'الورديات'), store.ops.front.shifts.length],
        [tr('backup.count.messages', 'الرسايل المجهزة'), store.ops.front.messages.length],
        [sw('backup.count.suppliers', 'الموردين'), store.ops.partners.suppliers.length],
        [tr('backup.count.supplier_docs', 'مستندات الموردين'), store.ops.partners.docs.length],
        [sw('backup.count.staff', 'الموظفين'), store.ops.people.staff.length],
        [tr('backup.count.payroll_moves', 'حركات المرتبات'), store.ops.people.docs.length],
        [tr('backup.count.punches', 'تسجيلات الحضور'), store.ops.people.punches.length],
        [sw('backup.count.items', 'الأصناف'), store.ops.stock.items.length],
        [tr('backup.count.stock_moves', 'حركات المخزون'), store.ops.stock.moves.length],
        [sw('backup.count.notes', 'الملاحظات'), (store.ops.front.notes || []).length],
    ] as [string, number][];

    return (
        <>
            <div className="nq-kpis">
                <Kpi value={num(server ? server.customers : store.data.customers.length)} label={server ? tr('backup.kpi.customers_server', 'عميل · من السيرفر') : tr('backup.kpi.customers', 'عميل')} />
                <Kpi value={num(server ? server.invoices : store.ops.front.invoices.length)} label={server ? tr('backup.kpi.invoices_server', 'فاتورة · من السيرفر') : tr('backup.kpi.invoices', 'فاتورة')} />
                <Kpi value={num(server ? server.cash : store.ops.cash.entries.length)} label={server ? tr('backup.kpi.cash_server', 'حركة خزينة · من السيرفر') : tr('backup.kpi.cash', 'حركة خزينة')} />
                <Kpi value={`${egp(server ? server.stock : stockValue(store.ops.stock))}`} label={server ? tr('backup.kpi.stock_server', 'قيمة المخزون · من السيرفر') : tr('backup.kpi.stock_value', 'قيمة المخزون')} />
            </div>

            <Callout title={tr('backup.callout_title', server ? 'المحل على السيرفر، والجهاز ده نسخة شغل' : 'النسخة دي بتشتغل من غير سيرفر، فمفيش نسخة احتياطية تلقائية')} tone="warning">
                {server
                    ? tr(
                          'backup.callout_body_server',
                          'أرقام الكروت فوق من السيرفر. التصدير تحت بيطلع اللي على الجهاز ده بس — مش كل اللي على السيرفر.',
                      )
                    : tr('backup.callout_body', 'البيانات محفوظة في متصفح الجهاز ده بس. لو اتمسحت بيانات المتصفح أو فتحت من موبايل تاني، مش هتلاقي حاجة. التصدير تحت بيطلع نسخة كاملة من بيانات المحل كنص، تقدر تحفظها في ملف على جهازك أو تبعتها لنفسك على واتساب.')}
            </Callout>

            <Panel title={tr('backup.contents.title', 'اللي في الجهاز دلوقتي')} sub={tr('backup.contents.sub', `محل ${store.data.shop.name} · ${store.data.shop.area}. كل رقم هنا عدد سطور محفوظة فعلًا.`, { shop: store.data.shop.name, area: store.data.shop.area })}>
                <Table head={[tr('backup.contents.head_table', 'الجدول'), tr('backup.contents.head_rows', 'عدد السطور')]} rows={counts.map(([label, value]) => [label, num(value)])} />
                <p className="nq-fine">
                    {tr('backup.contents.note', 'كل جدول من دول هو جدول في قاعدة البيانات على السيرفر: العملاء، دفتر الحركات، الخزينة، الفواتير، الورديات، الموردين، الموظفين، الحضور، المخزون، والرسايل. خريطة النقل على Supabase مبنية على نفس الأسماء.')}
                </p>
            </Panel>

            <Panel title={tr('backup.export.title', 'تصدير نسخة')} sub={tr('backup.export.sub', 'نص JSON فيه بيانات المحل كاملة. مفيش فيه كلمات سر ولا حسابات.')}>
                <ul className="nq-list">
                    <li><span>{tr('backup.export.includes', 'بيشمل')}</span><b>{tr('backup.export.includes_value', 'العملاء والحركات والخزينة والفواتير والموردين والموظفين والمخزون')}</b></li>
                    <li><span>{tr('backup.export.excludes', 'مش شامل')}</span><b>{tr('backup.export.excludes_value', 'كلمات السر وحسابات الدخول')}</b></li>
                    <li><span>{tr('backup.export.size', 'الحجم التقريبي')}</span><b>{tr('backup.export.size_value', `${num(Math.round(payload.length / 1024))} كيلوبايت`, { kb: num(Math.round(payload.length / 1024)) })}</b></li>
                    <li><span>{tr('backup.export.date', 'تاريخ التصدير')}</span><b>{dayText(Date.now())}</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <CopyButton text={payload} label={tr('backup.export.copy', 'انسخ النسخة')} />
                    <button type="button" className="nq-btn is-ghost is-small" onClick={() => setShowJson(!showJson)}>
                        {showJson ? tr('backup.export.hide', 'اقفل النص') : tr('backup.export.show', 'اعرض النص')}
                    </button>
                </div>
                {showJson ? (
                    <label className="nq-field">
                        <span>{tr('backup.export.field', 'نسخة البيانات')}</span>
                        <textarea rows={10} readOnly value={payload} onFocus={(event) => event.currentTarget.select()} />
                        <i className="nq-hint">{tr('backup.export.field_hint', 'ده نص للقراءة والنسخ. الصفحة مش بتنزّل ملفات، فانسخه وحطه في ملف على جهازك.')}</i>
                    </label>
                ) : null}
            </Panel>

            <Panel title={tr('backup.real.title', 'النسخة الاحتياطية الحقيقية')} sub={tr('backup.real.sub', 'اللي محتاج سيرفر، وده اللي بيتعمل قبل أي محل حقيقي.')}>
                <ul className="nq-list">
                    <li><span>{tr('backup.real.daily', 'نسخة يومية على السيرفر')}</span><b>{tr('backup.real.daily_value', 'محتاجة Supabase Pro')}</b></li>
                    <li><span>{tr('backup.real.restore', 'استرجاع مجرَّب')}</span><b>{tr('backup.real.restore_value', 'مرة كل شهر على الأقل')}</b></li>
                    <li><span>{tr('backup.real.sync', 'مزامنة بين جهازين')}</span><b>{tr('backup.real.sync_value', 'محتاجة السيرفر')}</b></li>
                    <li><span>{tr('backup.real.audit', 'سجل تدقيق')}</span><b>{tr('backup.real.audit_value', 'محتاج السيرفر')}</b></li>
                </ul>
                <p className="nq-fine">
                    {tr('backup.real.note', 'على الجهاز، النسخة الوحيدة هي اللي بتعملها بنفسك. اعملها آخر كل يوم شغل، واحفظها في مكان تاني غير الجهاز.')}
                </p>
            </Panel>
        </>
    );
}
