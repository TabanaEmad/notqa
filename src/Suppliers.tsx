import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { SUPPLIER_TERMS_DAYS, agingOf, egp, supplierDocs, supplierOwed, totalOwed } from './lib/ops';
import { storeWord } from './i18n/store';
import type { Supplier, SupplierDoc } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { NoteLines } from './Notes';
import { suppliersDoc } from './lib/docs';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);
const noPhone = () => sw('staff.list.no_phone', 'من غير رقم');

// The dates follow the page's language and its numerals: formatDay/formatTime
// in lib/model are Arabic-only.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));
// The kind is a value written into the record in Arabic; the label is a word.
const kindText = (value: string) => (value === 'شركة' ? tr('suppliers.new.kind_company', 'شركة') : value === 'تاجر' ? tr('suppliers.new.kind_trader', 'تاجر') : value);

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
                        <p className="nq-sub">{tr('supplier.detail.meta', `${kindText(supplier.kind)} · ${supplier.phone || noPhone()} · مستحق ${egp(owed)} ج.م`, { kind: kindText(supplier.kind), phone: supplier.phone || noPhone(), owed: egp(owed) })}</p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSheet(false); setInvoiceResult(null); setPayResult(null); }}>{tr('supplier.detail.back', 'رجوع للقائمة')}</Btn>
                </div>

                <NoteLines store={store} target="supplier" ref={supplier.id} name={supplier.name} />

                <div className="nq-kpis">
                    <Kpi value={egp(owed)} label={tr('supplier.kpi.owed', 'مستحق للمورد (ج.م)')} />
                    <Kpi value={egp(boughtThisYear)} label={tr('supplier.kpi.invoices', 'فواتير مسجلة')} />
                    <Kpi value={egp(paidThisYear)} label={tr('supplier.kpi.payments', 'دفعات مسجلة')} />
                    <Kpi value={docs.length} label={tr('supplier.kpi.moves', 'حركة في الحساب')} />
                </div>

                <Panel title={tr('supplier.aging.title', 'أعمار الدين')} sub={tr('supplier.aging.sub', 'الفواتير اللي لسه عليها فلوس، مقسومة على حسب الاستحقاق. الدفعات بتتخصم من الأقدم الأول.')}>
                    <ul className="nq-list">
                        <li><span>{tr('supplier.aging.over30', 'متأخر أكتر من ٣٠ يوم')}</span><b className={aging.find((row) => row.supplierId === supplier.id)?.late ? 'is-out' : ''}>{egp(aging.find((row) => row.supplierId === supplier.id)?.late || 0)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('supplier.aging.to30', 'متأخر لحد ٣٠ يوم')}</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.late30 || 0)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('supplier.aging.due7', 'يستحق خلال ٧ أيام')}</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.due7 || 0)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('supplier.aging.current', 'لسه وقته')}</span><b>{egp(aging.find((row) => row.supplierId === supplier.id)?.current || 0)} {tr('labels.money.unit', 'ج.م')}</b></li>
                    </ul>
                    <p className="nq-fine">{tr('supplier.aging.note', `لو الفاتورة من غير تاريخ استحقاق، البرنامج بيعتبرها مستحقة بعد ${num(SUPPLIER_TERMS_DAYS)} يوم من تاريخها.`, { days: num(SUPPLIER_TERMS_DAYS) })}</p>
                </Panel>

                <Panel title={tr('supplier.new_invoice.title', 'فاتورة توريد جديدة')} sub={tr('supplier.new_invoice.sub', 'الفاتورة بتزوّد اللي المحل مديونه للمورد. الفلوس بتخرج من الخزينة وقت الدفعة، مش وقت الفاتورة.')}>
                    <Field label={tr('supplier.new_invoice.amount', 'قيمة الفاتورة (ج.م)')} value={invoice} onChange={setInvoice} inputMode="decimal" placeholder="3400" />
                    <Field label={tr('supplier.new_invoice.what', 'الفاتورة دي إيه')} value={invoiceNote} onChange={setInvoiceNote} placeholder={tr('supplier.new_invoice.what_placeholder', 'كفرات وشواحن')} />
                    <Field
                        label={tr('supplier.new_invoice.due', 'تاريخ الاستحقاق (اختياري)')}
                        value={invoiceDue}
                        onChange={setInvoiceDue}
                        placeholder="2026-12-28"
                        hint={tr('supplier.new_invoice.due_hint', `بالشكل 2026-12-28. سيبه فاضي والمحل يحسبها بعد ${num(SUPPLIER_TERMS_DAYS)} يوم.`, { days: num(SUPPLIER_TERMS_DAYS) })}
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
                            {tr('supplier.new_invoice.submit', 'سجّل الفاتورة')}
                        </Btn>
                    </div>
                    <Note result={invoiceResult} />
                </Panel>

                <Panel title={tr('supplier.pay.title', 'دفعة للمورد')} sub={tr('supplier.pay.sub', `المستحق ${egp(owed)} ج.م. الدفعة بتخرج من الخزينة في نفس اللحظة.`, { owed: egp(owed) })}>
                    <Field label={tr('supplier.pay.amount', 'مبلغ الدفعة (ج.م)')} value={payment} onChange={setPayment} inputMode="decimal" placeholder={String(owed)} />
                    <Field label={tr('supplier.pay.note', 'ملاحظة')} value={paymentNote} onChange={setPaymentNote} placeholder={tr('supplier.pay.note_placeholder', 'دفعة أولى')} onEnter={() => { setPayResult(store.paySupplier(supplier.id, Number(payment), paymentNote)); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { const outcome = store.paySupplier(supplier.id, Number(payment), paymentNote); setPayResult(outcome); if (outcome.ok) { setPayment(''); setPaymentNote(''); } }} disabled={!payment}>
                            {tr('supplier.pay.submit', 'ادفع من الخزينة')}
                        </Btn>
                    </div>
                    <Note result={payResult} />
                </Panel>

                <Panel title={tr('supplier.account.title', 'حساب المورد')} sub={tr('supplier.account.sub', 'كل فاتورة ودفعة بترتيبها، والرصيد بعد كل حركة.')}>
                    <ul className="nq-list">
                        {rows.slice().reverse().map((row) => (
                            <li key={row.doc.id}>
                                <span>
                                    {row.doc.kind === 'invoice' ? tr('supplier.account.invoice', 'فاتورة') : tr('supplier.account.payment', 'دفعة')}: {row.doc.note}
                                    <br />
                                    <i>{dayText(row.doc.at)} · {timeText(row.doc.at)} · {row.doc.by}</i>
                                </span>
                                <span className="nq-row-end">
                                    <b className={row.doc.kind === 'payment' ? '' : 'is-out'}>{row.doc.kind === 'payment' ? '-' : '+'}{egp(row.doc.amount)}</b>
                                    <i>{tr('supplier.account.left', `الباقي ${egp(row.balance)}`, { amount: egp(row.balance) })}</i>
                                </span>
                            </li>
                        ))}
                    </ul>
                    {rows.length === 0 ? <p className="nq-sub">{tr('supplier.account.empty', 'مفيش فواتير ولا دفعات لسه.')}</p> : null}
                </Panel>

                <Panel title={tr('supplier.statement.title', 'كشف حساب للطبع')} sub={tr('supplier.statement.sub', 'نفس الأرقام اللي فوق، على شكل ورقة تتدّي للمورد أو تتحفظ في ملف.')}>
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? tr('supplier.statement.hide', 'اقفل الكشف') : tr('supplier.statement.show', 'اعرض الكشف')}</Btn>
                    </div>
                    <p className="nq-fine">
                        {tr('supplier.statement.note', 'الصفحة دي ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، وبيتسلّم كمان كملف PDF جاهز للطبع من نفس الأرقام.')}
                    </p>
                </Panel>

                {showSheet ? (
                    <Sheet
                        title={tr('supplier.sheet.title', 'كشف حساب مورد')}
                        meta={tr('supplier.sheet.meta', `${store.data.shop.name} · ${supplier.name} · ${kindText(supplier.kind)} · من أول حركة لحد ${dayText(Date.now())}`, { shop: store.data.shop.name, supplier: supplier.name, kind: kindText(supplier.kind), date: dayText(Date.now()) })}
                    >
                        <Table
                            head={[
                                tr('supplier.sheet.head_date', 'التاريخ'),
                                tr('supplier.sheet.head_move', 'الحركة'),
                                tr('supplier.sheet.head_debit', 'مدين'),
                                tr('supplier.sheet.head_credit', 'دائن'),
                                tr('supplier.sheet.head_left', 'الباقي'),
                            ]}
                            rows={rows.map((row) => [
                                dayText(row.doc.at),
                                `${row.doc.kind === 'invoice' ? tr('supplier.account.invoice', 'فاتورة') : tr('supplier.account.payment', 'دفعة')} — ${row.doc.note}`,
                                row.doc.kind === 'invoice' ? egp(row.doc.amount) : '—',
                                row.doc.kind === 'payment' ? egp(row.doc.amount) : '—',
                                egp(row.balance),
                            ])}
                        />
                        <div className="nq-sheet-total">
                            <span>{tr('supplier.sheet.total', 'المستحق دلوقتي')}</span>
                            <b>{egp(owed)} {tr('labels.money.unit', 'ج.م')}</b>
                        </div>
                        <p className="nq-sheet-foot">
                            {tr('supplier.sheet.foot', `الكشف صادر من ${store.data.shop.name} — ${store.data.shop.area}. الأرقام من حساب المورد في البرنامج، ومفيش مبلغ مدفوع مش مسجل فيه.`, { shop: store.data.shop.name, area: store.data.shop.area })}
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }

    return (
        <>
            <ReportBar doc={suppliersDoc(store)} note={tr('suppliers.reportbar', 'أرصدة الموردين وأعمار الديون، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={egp(owedAll)} label={tr('suppliers.kpi.owed', 'إجمالي المستحق (ج.م)')} />
                <Kpi value={egp(overdueAll)} label={tr('suppliers.kpi.late', 'منه متأخر (ج.م)')} />
                <Kpi value={partners.suppliers.length} label={tr('suppliers.kpi.count', 'مورد مسجل')} />
                <Kpi value={partners.docs.filter((doc) => doc.kind === 'payment').length} label={tr('suppliers.kpi.payments', 'دفعة مسجلة')} />
                <Kpi value={partners.docs.filter((doc) => doc.kind === 'invoice').length} label={tr('suppliers.kpi.invoices', 'فاتورة مسجلة')} />
            </div>

            <Panel title={tr('suppliers.list.title', 'الموردين')} sub={tr('suppliers.list.sub', 'اللي المحل مديونه لكل واحد. اضغط على المورد تشوف حسابه وتدفعله وتطبع كشفه.')}>
                <ul className="nq-pick">
                    {partners.suppliers.map((item) => {
                        const owed = supplierOwed(partners, item.id);
                        return (
                            <li key={item.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenId(item.id)}>
                                    <span>
                                        <b>{num(item.name)}</b>
                                        <i>
                                            {kindText(item.kind)} · {item.phone || noPhone()}
                                            {aging.find((row) => row.supplierId === item.id && row.late + row.late30 > 0.01)
                                                ? tr('suppliers.list.late', ` · متأخر ${egp((aging.find((row) => row.supplierId === item.id)?.late || 0) + (aging.find((row) => row.supplierId === item.id)?.late30 || 0))}`, { amount: egp((aging.find((row) => row.supplierId === item.id)?.late || 0) + (aging.find((row) => row.supplierId === item.id)?.late30 || 0)) })
                                                : ''}
                                        </i>
                                    </span>
                                    <span className={owed > 0 ? 'nq-pick-bal' : 'nq-pick-bal is-clear'}>{owed > 0 ? tr('suppliers.list.owed', `مستحق ${egp(owed)}`, { amount: egp(owed) }) : tr('suppliers.list.settled', 'مسدد')}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {partners.suppliers.length === 0 ? (
                    <Empty
                        title={tr('suppliers.empty.title', 'مفيش موردين لسه')}
                        sub={tr('suppliers.empty.sub', 'ضيف أول مورد، وبعدها سجّل فواتيره ودفعاته.')}
                        action={tr('suppliers.empty.action', 'ضيف مورد')}
                        onAction={() => document.getElementById('nq-add-supplier')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                    />
                ) : null}
            </Panel>

            <Panel title={tr('suppliers.aging.title', 'أعمار الديون')} sub={tr('suppliers.aging.sub', 'كل مورد والمستحق عليه مقسوم على الاستحقاق. ده اللي بيقولك مين لازم يتدفع الأول.')}>
                <Table
                    head={[
                        tr('suppliers.aging.head_supplier', 'المورد'),
                        tr('suppliers.aging.head_late', 'متأخر'),
                        tr('suppliers.aging.head_30', 'خلال ٣٠ يوم'),
                        tr('suppliers.aging.head_7', 'خلال ٧ أيام'),
                        tr('suppliers.aging.head_current', 'لسه'),
                        tr('suppliers.aging.head_total', 'الإجمالي'),
                    ]}
                    rows={aging.map((row) => [row.name, egp(row.late), egp(row.late30), egp(row.due7), egp(row.current), `${egp(row.total)} ${tr('labels.money.unit', 'ج.م')}`])}
                />
                {aging.length === 0 ? <p className="nq-sub">{tr('suppliers.aging.empty', 'مفيش موردين لسه.')}</p> : null}
                <p className="nq-fine">
                    {tr('suppliers.aging.note', `الإجمالي المتأخر: ${egp(overdueAll)} ج.م من إجمالي ${egp(owedAll)} ج.م، منهم ${egp(overdueOld)} ج.م فاتوا ${num(30)} يوم. الدفعة بتتخصم من أقدم فاتورة الأول.`, { late: egp(overdueAll), total: egp(owedAll), old: egp(overdueOld) })}
                </p>
            </Panel>

            <Panel title={tr('suppliers.new.title', 'مورد جديد')} sub={tr('suppliers.new.sub', 'اسمه ورقمه ونوعه. الحساب بيبدأ من صفر.')}>
                <span id="nq-add-supplier" />
                <Field label={tr('suppliers.new.name', 'اسم المورد')} value={name} onChange={setName} placeholder={tr('suppliers.new.name_placeholder', 'شركة النور للموبايلات')} />
                <Field label={tr('suppliers.new.phone', 'الموبايل')} value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <div className="nq-switch" role="tablist" aria-label={tr('suppliers.new.kind_label', 'نوع المورد')}>
                    {['تاجر', 'شركة'].map((option) => (
                        <button key={option} type="button" role="tab" aria-selected={kind === option} className={kind === option ? 'is-on' : ''} onClick={() => setKind(option)}>
                            {kindText(option)}
                        </button>
                    ))}
                </div>
                <Field label={tr('suppliers.new.note', 'ملاحظة')} value={note} onChange={setNote} placeholder={tr('suppliers.new.note_placeholder', 'بيورد إيه، وطريقة الدفع')} onEnter={() => { const outcome = store.addSupplier({ name, phone, kind, note }); setAddResult(outcome); if (outcome.ok) { setName(''); setPhone(''); setNote(''); } }} />
                <div className="nq-act">
                    <Btn onClick={() => { const outcome = store.addSupplier({ name, phone, kind, note }); setAddResult(outcome); if (outcome.ok) { setName(''); setPhone(''); setNote(''); } }} disabled={!name.trim()}>
                        {tr('suppliers.new.submit', 'ضيف المورد')}
                    </Btn>
                </div>
                <Note result={addResult} />
            </Panel>
        </>
    );
}
