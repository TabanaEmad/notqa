import React, { useState } from 'react';
import { num } from './lib/i18n';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { SUPPLIER_TERMS_DAYS, agingOf, egp, supplierDocs, supplierOwed, totalOwed } from './lib/ops';
import { formatDay, formatTime } from './lib/model';
import type { Supplier, SupplierDoc } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { NoteLines } from './Notes';
import { suppliersDoc } from './lib/docs';

function runningRows(partners: Store['ops']['partners'], supplier: Supplier): { doc: SupplierDoc; balance: number }[] {
    const ascending = supplierDocs(partners, supplier.id).slice().sort((a, b) => a.at - b.at);
    let balance = supplier.open;
    return ascending.map((doc) => {
        balance += doc.kind === 'invoice' ? doc.amount : -doc.amount;
        return { doc, balance: Math.round(balance * 100) / 100 };
    });
}

export function Suppliers({ store }: { store: Store }) {
    const partners = store.ops.partners;
    const [openId, setOpenId] = useState<string | null>(null);
    const [showSheet, setShowSheet] = useState(false);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [kind, setKind] = useState('تاجر');
    const [note, setNote] = useState('');
    const [addResult, setAddResult] = useState<Result | null>(null);
    const [invoice, setInvoice] = useState('');
    const [invoiceNote, setInvoiceNote] = useState('');
    const [invoiceDue, setInvoiceDue] = useState('');
    const [invoiceResult, setInvoiceResult] = useState<Result | null>(null);
    const [payment, setPayment] = useState('');
    const [paymentNote, setPaymentNote] = useState('');
    const [payResult, setPayResult] = useState<Result | null>(null);

    const supplier = partners.suppliers.find((item) => item.id === openId) || null;
    const owedAll = totalOwed(partners);
    const aging = agingOf(partners);
    // Everything past its due date counts as late, the same rule the dashboard
    // uses: the older-than-30-days bucket plus the one under it. The split stays
    // visible per supplier, but the headline is the same number in both screens.
    const overdueAll = aging.reduce((sum, row) => sum + row.late + row.late30, 0);
    const overdueOld = aging.reduce((sum, row) => sum + row.late, 0);

    if (supplier) {
        const owed = supplierOwed(partners, supplier.id);
        const docs = supplierDocs(partners, supplier.id);
        const rows = runningRows(partners, supplier);
        const paidThisYear = docs.filter((doc) => doc.kind === 'payment').reduce((sum, doc) => sum + doc.amount, 0);
        const boughtThisYear = docs.filter((doc) => doc.kind === 'invoice').reduce((sum, doc) => sum + doc.amount, 0);

        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">{num(supplier.name)}</p>
                        <p className="nq-sub">{supplier.kind} · {supplier.phone || 'من غير رقم'} · مستحق {egp(owed)} ج.م</p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSheet(false); setInvoiceResult(null); setPayResult(null); }}>رجوع للقائمة</Btn>
                </div>

                <NoteLines store={store} target="supplier" ref={supplier.id} name={supplier.name} />

                <div className="nq-kpis">
                    <Kpi value={egp(owed)} label="مستحق للمورد (ج.م)" />
                    <Kpi value={egp(boughtThisYear)} label="فواتير مسجلة" />
                    <Kpi value={egp(paidThisYear)} label="دفعات مسجلة" />
                    <Kpi value={docs.length} label="حركة في الحساب" />
                </div>

                <Panel title="أعمار الدين" sub="الفواتير اللي لسه عليها فلوس، مقسومة على حسب الاستحقاق. الدفعات بتتخصم من الأقدم الأول.">
                    <ul className="nq-list">
                        <li><span>متأخر أكتر من 30 يوم</span><b className={aging.find((row) => row.supplierId === supplier.id)?.late ? 'is-out' : ''}>{egp(aging.find((row) => row.supplierId === supplier.id)?.late || 0)} ج.م</b></li>
                        <li><span>متأخر لحد 30 يوم</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.late30 || 0)} ج.م</b></li>
                        <li><span>يستحق خلال 7 أيام</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.due7 || 0)} ج.م</b></li>
                        <li><span>لسه وقته</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.current || 0)} ج.م</b></li>
                    </ul>
                    <p className="nq-fine">لو الفاتورة من غير تاريخ استحقاق، البرنامج بيعتبرها مستحقة بعد {SUPPLIER_TERMS_DAYS} يوم من تاريخها.</p>
                </Panel>

                <Panel title="فاتورة توريد جديدة" sub="الفاتورة بتزوّد اللي المحل مديونه للمورد. الفلوس بتخرج من الخزينة وقت الدفعة، مش وقت الفاتورة.">
                    <Field label="قيمة الفاتورة (ج.م)" value={invoice} onChange={setInvoice} inputMode="decimal" placeholder="3400" />
                    <Field label="الفاتورة دي إيه" value={invoiceNote} onChange={setInvoiceNote} placeholder="كفرات وشواحن" />
                    <Field
                        label="تاريخ الاستحقاق (اختياري)"
                        value={invoiceDue}
                        onChange={setInvoiceDue}
                        placeholder="2026-12-28"
                        hint={`بالشكل 2026-12-28. سيبه فاضي والمحل يحسبها بعد ${SUPPLIER_TERMS_DAYS} يوم.`}
                    />
                    <div className="nq-act">
                        <Btn
                            kind="ghost"
                            onClick={() => {
                                const due = invoiceDue.trim() ? new Date(`${invoiceDue.trim()}T12:00:00Z`).getTime() : undefined;
                                const outcome = store.addInvoice(supplier.id, Number(invoice), invoiceNote, due);
                                setInvoiceResult(outcome);
                                if (outcome.ok) {
                                    setInvoice('');
                                    setInvoiceNote('');
                                    setInvoiceDue('');
                                }
                            }}
                            disabled={!invoice}
                        >
                            سجّل الفاتورة
                        </Btn>
                    </div>
                    <Note result={invoiceResult} />
                </Panel>

                <Panel title="دفعة للمورد" sub={`المستحق ${egp(owed)} ج.م. الدفعة بتخرج من الخزينة في نفس اللحظة.`}>
                    <Field label="مبلغ الدفعة (ج.م)" value={payment} onChange={setPayment} inputMode="decimal" placeholder={String(owed)} />
                    <Field label="ملاحظة" value={paymentNote} onChange={setPaymentNote} placeholder="دفعة أولى" onEnter={() => { setPayResult(store.paySupplier(supplier.id, Number(payment), paymentNote)); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { const outcome = store.paySupplier(supplier.id, Number(payment), paymentNote); setPayResult(outcome); if (outcome.ok) { setPayment(''); setPaymentNote(''); } }} disabled={!payment}>
                            ادفع من الخزينة
                        </Btn>
                    </div>
                    <Note result={payResult} />
                </Panel>

                <Panel title="حساب المورد" sub="كل فاتورة ودفعة بترتيبها، والرصيد بعد كل حركة.">
                    <ul className="nq-list">
                        {rows.slice().reverse().map((row) => (
                            <li key={row.doc.id}>
                                <span>
                                    {row.doc.kind === 'invoice' ? 'فاتورة' : 'دفعة'}: {row.doc.note}
                                    <br />
                                    <i>{formatDay(row.doc.at)} · {formatTime(row.doc.at)} · {row.doc.by}</i>
                                </span>
                                <span className="nq-row-end">
                                    <b className={row.doc.kind === 'payment' ? '' : 'is-out'}>{row.doc.kind === 'payment' ? '-' : '+'}{egp(row.doc.amount)}</b>
                                    <i>الباقي {egp(row.balance)}</i>
                                </span>
                            </li>
                        ))}
                    </ul>
                    {rows.length === 0 ? <p className="nq-sub">مفيش فواتير ولا دفعات لسه.</p> : null}
                </Panel>

                <Panel title="كشف حساب للطبع" sub="نفس الأرقام اللي فوق، على شكل ورقة تتدّي للمورد أو تتحفظ في ملف.">
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? 'اقفل الكشف' : 'اعرض الكشف'}</Btn>
                    </div>
                    <p className="nq-fine">
                        الصفحة دي ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، وبيتسلّم كمان كملف PDF جاهز للطبع من نفس الأرقام.
                    </p>
                </Panel>

                {showSheet ? (
                    <Sheet
                        title="كشف حساب مورد"
                        meta={`${store.data.shop.name} · ${supplier.name} · ${supplier.kind} · من أول حركة لحد ${formatDay(Date.now())}`}
                    >
                        <Table
                            head={['التاريخ', 'الحركة', 'مدين', 'دائن', 'الباقي']}
                            rows={rows.map((row) => [
                                formatDay(row.doc.at),
                                `${row.doc.kind === 'invoice' ? 'فاتورة' : 'دفعة'} — ${row.doc.note}`,
                                row.doc.kind === 'invoice' ? egp(row.doc.amount) : '—',
                                row.doc.kind === 'payment' ? egp(row.doc.amount) : '—',
                                egp(row.balance),
                            ])}
                        />
                        <div className="nq-sheet-total">
                            <span>المستحق دلوقتي</span>
                            <b>{egp(owed)} ج.م</b>
                        </div>
                        <p className="nq-sheet-foot">
                            الكشف صادر من {store.data.shop.name} — {store.data.shop.area}. الأرقام من حساب المورد في البرنامج، ومفيش مبلغ مدفوع مش مسجل فيه.
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }

    return (
        <>
            <ReportBar doc={suppliersDoc(store)} note="أرصدة الموردين وأعمار الديون، ملف أو ورقة." />
            <div className="nq-kpis">
                <Kpi value={egp(owedAll)} label="إجمالي المستحق (ج.م)" />
                <Kpi value={egp(overdueAll)} label="منه متأخر (ج.م)" />
                <Kpi value={partners.suppliers.length} label="مورد مسجل" />
                <Kpi value={partners.docs.filter((doc) => doc.kind === 'payment').length} label="دفعة مسجلة" />
                <Kpi value={partners.docs.filter((doc) => doc.kind === 'invoice').length} label="فاتورة مسجلة" />
            </div>

            <Panel title="الموردين" sub="اللي المحل مديونه لكل واحد. اضغط على المورد تشوف حسابه وتدفعله وتطبع كشفه.">
                <ul className="nq-pick">
                    {partners.suppliers.map((item) => {
                        const owed = supplierOwed(partners, item.id);
                        return (
                            <li key={item.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenId(item.id)}>
                                    <span>
                                        <b>{num(item.name)}</b>
                                        <i>
                                            {item.kind} · {item.phone || 'من غير رقم'}
                                            {aging.find((row) => row.supplierId === item.id && row.late + row.late30 > 0.01)
                                                ? ` · متأخر ${egp((aging.find((row) => row.supplierId === item.id)?.late || 0) + (aging.find((row) => row.supplierId === item.id)?.late30 || 0))}`
                                                : ''}
                                        </i>
                                    </span>
                                    <span className={owed > 0 ? 'nq-pick-bal' : 'nq-pick-bal is-clear'}>{owed > 0 ? `مستحق ${egp(owed)}` : 'مسدد'}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {partners.suppliers.length === 0 ? (
                    <Empty
                        title="مفيش موردين لسه"
                        sub="ضيف أول مورد، وبعدها سجّل فواتيره ودفعاته."
                        action="ضيف مورد"
                        onAction={() => document.getElementById('nq-add-supplier')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    />
                ) : null}
            </Panel>

            <Panel title="أعمار الديون" sub="كل مورد والمستحق عليه مقسوم على الاستحقاق. ده اللي بيقولك مين لازم يتدفع الأول.">
                <Table
                    head={['المورد', 'متأخر', 'خلال 30 يوم', 'خلال 7 أيام', 'لسه', 'الإجمالي']}
                    rows={aging.map((row) => [row.name, egp(row.late), egp(row.late30), egp(row.due7), egp(row.current), `${egp(row.total)} ج.م`])}
                />
                {aging.length === 0 ? <p className="nq-sub">مفيش موردين لسه.</p> : null}
                <p className="nq-fine">
                    الإجمالي المتأخر: {egp(overdueAll)} ج.م من إجمالي {egp(owedAll)} ج.م، منهم {egp(overdueOld)} ج.م فاتوا 30 يوم. الدفعة بتتخصم من أقدم فاتورة
                    الأول.
                </p>
            </Panel>

            <Panel title="مورد جديد" sub="اسمه ورقمه ونوعه. الحساب بيبدأ من صفر.">
                <span id="nq-add-supplier" />
                <Field label="اسم المورد" value={name} onChange={setName} placeholder="شركة النور للموبايلات" />
                <Field label="الموبايل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <div className="nq-switch" role="tablist" aria-label="نوع المورد">
                    {['تاجر', 'شركة'].map((option) => (
                        <button key={option} type="button" role="tab" aria-selected={kind === option} className={kind === option ? 'is-on' : ''} onClick={() => setKind(option)}>
                            {option}
                        </button>
                    ))}
                </div>
                <Field label="ملاحظة" value={note} onChange={setNote} placeholder="بيورد إيه، وطريقة الدفع" onEnter={() => { const outcome = store.addSupplier({ name, phone, kind, note }); setAddResult(outcome); if (outcome.ok) { setName(''); setPhone(''); setNote(''); } }} />
                <div className="nq-act">
                    <Btn onClick={() => { const outcome = store.addSupplier({ name, phone, kind, note }); setAddResult(outcome); if (outcome.ok) { setName(''); setPhone(''); setNote(''); } }} disabled={!name.trim()}>
                        ضيف المورد
                    </Btn>
                </div>
                <Note result={addResult} />
            </Panel>
        </>
    );
}
