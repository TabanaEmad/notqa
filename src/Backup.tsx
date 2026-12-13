import React, { useMemo, useState } from 'react';
import { num } from './lib/i18n';
import { Callout, CopyButton } from './kit';
import { Kpi, Panel, Table } from './ui';
import { formatDay } from './lib/model';
import { egp, stockValue } from './lib/ops';
import type { Store } from './store';

// The export is the shop's own data as one block of JSON: what a migration to a
// server reads first. Accounts and password hashes are not in it.
export function Backup({ store }: { store: Store }) {
    const [showJson, setShowJson] = useState(false);
    const payload = useMemo(
        () =>
            JSON.stringify(
                {
                    version: 4,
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
                },
                null,
                1,
            ),
        [store.data, store.ops],
    );

    const counts = [
        ['العملاء', store.data.customers.length],
        ['حركات الولاء', store.data.ledger.length],
        ['المكافآت', store.data.rewards.length],
        ['حركات الخزينة', store.ops.cash.entries.length],
        ['الفواتير', store.ops.front.invoices.length],
        ['الورديات', store.ops.front.shifts.length],
        ['الرسايل المجهزة', store.ops.front.messages.length],
        ['الموردين', store.ops.partners.suppliers.length],
        ['مستندات الموردين', store.ops.partners.docs.length],
        ['الموظفين', store.ops.people.staff.length],
        ['حركات المرتبات', store.ops.people.docs.length],
        ['تسجيلات الحضور', store.ops.people.punches.length],
        ['الأصناف', store.ops.stock.items.length],
        ['حركات المخزون', store.ops.stock.moves.length],
    ] as [string, number][];

    return (
        <>
            <div className="nq-kpis">
                <Kpi value={store.data.customers.length} label="عميل" />
                <Kpi value={store.ops.front.invoices.length} label="فاتورة" />
                <Kpi value={store.ops.cash.entries.length} label="حركة خزينة" />
                <Kpi value={`${egp(stockValue(store.ops.stock))}`} label="قيمة المخزون" />
            </div>

            <Callout title="النسخة دي بتشتغل من غير سيرفر، فمفيش نسخة احتياطية تلقائية" tone="warning">
                البيانات محفوظة في متصفح الجهاز ده بس. لو اتمسحت بيانات المتصفح أو فتحت من موبايل تاني، مش هتلاقي حاجة. التصدير تحت بيطلع نسخة كاملة من بيانات المحل كنص، تقدر تحفظها في ملف على جهازك أو تبعتها لنفسك على واتساب.
            </Callout>

            <Panel title="اللي في الجهاز دلوقتي" sub={`محل ${store.data.shop.name} · ${store.data.shop.area}. كل رقم هنا عدد سطور محفوظة فعلًا.`}>
                <Table head={['الجدول', 'عدد السطور']} rows={counts.map(([label, value]) => [label, String(value)])} />
                <p className="nq-fine">
                    كل جدول من دول هو جدول في قاعدة البيانات على السيرفر: العملاء، دفتر الحركات، الخزينة، الفواتير، الورديات، الموردين، الموظفين، الحضور، المخزون، والرسايل. خريطة النقل على Supabase مبنية على نفس الأسماء.
                </p>
            </Panel>

            <Panel title="تصدير نسخة" sub="نص JSON فيه بيانات المحل كاملة. مفيش فيه كلمات سر ولا حسابات.">
                <ul className="nq-list">
                    <li><span>بيشمل</span><b>العملاء والحركات والخزينة والفواتير والموردين والموظفين والمخزون</b></li>
                    <li><span>مش شامل</span><b>كلمات السر وحسابات الدخول</b></li>
                    <li><span>الحجم التقريبي</span><b>{Math.round(payload.length / 1024)} كيلوبايت</b></li>
                    <li><span>تاريخ التصدير</span><b>{formatDay(Date.now())}</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <CopyButton text={payload} label="انسخ النسخة" />
                    <button type="button" className="nq-btn is-ghost is-small" onClick={() => setShowJson(!showJson)}>
                        {showJson ? 'اقفل النص' : 'اعرض النص'}
                    </button>
                </div>
                {showJson ? (
                    <label className="nq-field">
                        <span>نسخة البيانات</span>
                        <textarea rows={10} readOnly value={payload} onFocus={(event) => event.currentTarget.select()} />
                        <i className="nq-hint">ده نص للقراءة والنسخ. الصفحة مش بتنزّل ملفات، فانسخه وحطه في ملف على جهازك.</i>
                    </label>
                ) : null}
            </Panel>

            <Panel title="النسخة الاحتياطية الحقيقية" sub="اللي محتاج سيرفر، وده اللي بيتعمل قبل أي محل حقيقي.">
                <ul className="nq-list">
                    <li><span>نسخة يومية على السيرفر</span><b>محتاجة Supabase Pro</b></li>
                    <li><span>استرجاع مجرَّب</span><b>مرة كل شهر على الأقل</b></li>
                    <li><span>مزامنة بين جهازين</span><b>محتاجة السيرفر</b></li>
                    <li><span>سجل تدقيق</span><b>محتاج السيرفر</b></li>
                </ul>
                <p className="nq-fine">
                    على الجهاز، النسخة الوحيدة هي اللي بتعملها بنفسك. اعملها آخر كل يوم شغل، واحفظها في مكان تاني غير الجهاز.
                </p>
            </Panel>
        </>
    );
}
