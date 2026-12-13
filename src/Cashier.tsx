import React, { useMemo, useState } from 'react';
import { CopyButton } from './kit';
import { Btn, Field, Note, Panel, Table } from './ui';
import type { Result } from './ui';
import { CustomerCard, PrintCard, WhatsAppPreview, lastVisitText } from './Card';
import { findCustomers, formatTime, pointsFor, pointsLabel, stampFor, stampsLabel } from './lib/model';
import { PAY_KINDS, PAY_LABEL, egp, invoiceLabel, invoiceText, invoiceTotals } from './lib/ops';
import type { PayMethod } from './lib/ops';
import type { Store } from './store';
import { CountUp } from './motion';
import { printReport } from './lib/report';
import { invoiceDoc } from './lib/docs';
import { NoteLines } from './Notes';

type Line = { key: string; itemId?: string; name: string; qty: number; price: number };

let lineSeed = 0;
function newLine(name: string, price: number, itemId?: string): Line {
    lineSeed += 1;
    return { key: `ln-${lineSeed}`, itemId, name, qty: 1, price };
}

export function Cashier({ store, initialId, onDraft }: { store: Store; initialId?: string | null; onDraft?: (draft: { count: number; total: number } | null) => void }) {
    const { shop } = store.data;
    const canCost = store.can('stock.cost');

    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState<string | null>(initialId || null);
    const [guest, setGuest] = useState(false);
    const [view, setView] = useState<'invoice' | 'card' | 'print'>('invoice');

    const [lines, setLines] = useState<Line[]>([]);
    const [itemQuery, setItemQuery] = useState('');
    const [customName, setCustomName] = useState('');
    const [customPrice, setCustomPrice] = useState('');
    const [discount, setDiscount] = useState('');
    const [method, setMethod] = useState<PayMethod>('cash');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [lastInvoice, setLastInvoice] = useState<string | null>(null);
    // After a cash sale the counter shows the change before anything else: what
    // was due, what was handed over, and what goes back. It is one screen, one
    // number, and it never waits for an animation to be correct.
    const [change, setChange] = useState<{ invoiceId: string; received: string } | null>(null);
    const [voidReason, setVoidReason] = useState('');
    const [showVoid, setShowVoid] = useState(false);
    const [voidResult, setVoidResult] = useState<Result | null>(null);
    const [redeemResult, setRedeemResult] = useState<Result | null>(null);

    const [quickName, setQuickName] = useState('');
    const [quickPhone, setQuickPhone] = useState('');
    const [quickBirthday, setQuickBirthday] = useState('');
    const [quickResult, setQuickResult] = useState<Result | null>(null);

    const matches = useMemo(() => findCustomers(store.data.customers, query).slice(0, 6), [store.data.customers, query]);
    const itemMatches = useMemo(() => {
        const q = itemQuery.trim();
        const pool = store.ops.stock.items;
        if (!q) return pool.slice(0, 5);
        const upper = q.toUpperCase();
        return pool.filter((item) => item.name.includes(q) || item.sku.toUpperCase().includes(upper) || (item.barcode || '').includes(q)).slice(0, 6);
    }, [store.ops.stock.items, itemQuery]);

    const customer = store.data.customers.find((item) => item.id === selected) || null;
    const balance = customer ? store.balance(customer.id) : null;
    const totals = invoiceTotals(lines, Number(discount.replace(/,/g, '')) || 0);
    const points = customer ? pointsFor(totals.total, shop) : 0;
    const stamps = customer ? stampFor(totals.total, shop) : 0;

    // The sale button above the bar reads this: how many lines are on the
    // counter and what they come to. It clears when the screen closes.
    React.useEffect(() => {
        if (!onDraft) return;
        onDraft(lines.length ? { count: lines.reduce((sum, line) => sum + line.qty, 0), total: totals.total } : null);
        return () => onDraft(null);
    }, [onDraft, lines, totals.total]);
    const invoice = lastInvoice ? store.ops.front.invoices.find((row) => row.id === lastInvoice) || null : null;

    function resetSale() {
        setLines([]);
        setDiscount('');
        setNote('');
        setItemQuery('');
        setCustomName('');
        setCustomPrice('');
        setLastInvoice(null);
        setResult(null);
        setShowVoid(false);
        setVoidReason('');
        setVoidResult(null);
    }

    function pick(customerId: string) {
        setSelected(customerId);
        setGuest(false);
        setView('invoice');
        resetSale();
        setRedeemResult(null);
    }

    function addItem(itemId: string, name: string, price: number) {
        setLines((current) => {
            const found = current.find((line) => line.itemId === itemId);
            if (found) return current.map((line) => (line.itemId === itemId ? { ...line, qty: line.qty + 1 } : line));
            return [...current, newLine(name, price, itemId)];
        });
        setItemQuery('');
        setLastInvoice(null);
    }

    function addCustom() {
        const price = Number(customPrice.replace(/,/g, ''));
        if (!customName.trim() || !Number.isFinite(price) || price <= 0) return;
        setLines((current) => [...current, newLine(customName.trim(), price)]);
        setCustomName('');
        setCustomPrice('');
        setLastInvoice(null);
    }

    function step(key: string, delta: number) {
        setLines((current) =>
            current
                .map((line) => (line.key === key ? { ...line, qty: Math.max(0, line.qty + delta) } : line))
                .filter((line) => line.qty > 0),
        );
        setLastInvoice(null);
    }

    function setPrice(key: string, value: string) {
        const price = Number(value.replace(/,/g, ''));
        setLines((current) => current.map((line) => (line.key === key ? { ...line, price: Number.isFinite(price) ? price : 0 } : line)));
        setLastInvoice(null);
    }

    function submit() {
        const outcome = store.sell({
            customerId: guest ? null : selected,
            lines: lines.map((line) => ({ itemId: line.itemId, name: line.name, qty: line.qty, price: line.price })),
            discount: Number(discount.replace(/,/g, '')) || 0,
            method,
            note,
        });
        setResult(outcome);
        if (outcome.ok && outcome.ref) {
            setLastInvoice(outcome.ref);
            if (method === 'cash') setChange({ invoiceId: outcome.ref, received: '' });
            setLines([]);
            setDiscount('');
            setNote('');
            setItemQuery('');
            setVoidResult(null);
            setShowVoid(false);
        }
    }

    function quickAdd() {
        const outcome = store.addCustomer(quickName, quickPhone, true, { birthday: quickBirthday });
        setQuickResult(outcome);
        if (outcome.ok && outcome.ref) {
            pick(outcome.ref);
            setQuickName('');
            setQuickPhone('');
            setQuickBirthday('');
            setQuery('');
        }
    }

    // ---------- the change screen ----------
    if (change) {
        const paid = store.ops.front.invoices.find((row) => row.id === change.invoiceId) || null;
        const due = paid ? paid.total : 0;
        const received = Number(change.received.replace(/,/g, '')) || 0;
        const back = Math.round((received - due) * 100) / 100;
        const enough = received >= due;
        const freshBalance = customer ? store.balance(customer.id) : null;

        return (
            <>
                <Panel title="الباقي" sub={paid ? `فاتورة ${invoiceLabel(paid)} · ${paid.customerName || 'زائر'}` : 'فاتورة اتسجلت.'}>
                    <div className="nq-change">
                        <div className="nq-change-line">
                            <span>المطلوب</span>
                            <b>{egp(due)} ج.م</b>
                        </div>
                        <Field
                            label="المستلم من العميل (ج.م)"
                            value={change.received}
                            onChange={(value) => setChange({ ...change, received: value })}
                            inputMode="decimal"
                            placeholder="0"
                            onEnter={() => {
                                if (enough) {
                                    setChange(null);
                                    setSelected(null);
                                    setGuest(false);
                                }
                            }}
                        />
                        <div className="nq-change-quick">
                            {[Math.ceil(due), Math.ceil((due + 1) / 50) * 50, Math.ceil((due + 1) / 100) * 100, Math.ceil((due + 1) / 500) * 500]
                                .filter((value, index, all) => value >= due && all.indexOf(value) === index)
                                .slice(0, 4)
                                .map((value) => (
                                    <button key={value} type="button" onClick={() => setChange({ ...change, received: String(value) })}>
                                        {value}
                                    </button>
                                ))}
                        </div>
                        <div className={enough ? 'nq-change-big' : 'nq-change-big is-short'}>
                            <span>{enough ? 'الباقي للعميل' : 'ناقص'}</span>
                            <b>
                                <CountUp value={Math.abs(back)} ms={200} format={(value) => egp(Math.round(value))} />
                                <i>ج.م</i>
                            </b>
                        </div>
                        {freshBalance ? (
                            <p className="nq-fine">
                                رصيده بقى {pointsLabel(freshBalance.points)} و{stampsLabel(freshBalance.stamps)}.
                            </p>
                        ) : null}
                    </div>

                    <div className="nq-act nq-act-row">
                        <Btn
                            onClick={() => {
                                setChange(null);
                                setSelected(null);
                                setGuest(false);
                            }}
                        >
                            تم
                        </Btn>
                        {paid ? (
                            <Btn kind="ghost" onClick={() => printReport(invoiceDoc(store, paid))}>
                                اطبع الإيصال
                            </Btn>
                        ) : null}
                    </div>
                    <Note result={result} />
                </Panel>
            </>
        );
    }

    // ---------- no customer yet ----------
    if (!customer && !guest) {
        return (
            <>
                <Panel title="الكاشير" sub="امسح كارت العميل بكاميرا الموبايل، أو دوّر بالاسم أو بآخر 4 أرقام من موبايله أو بكود العميل. لو العميل مش معاه كارت، سجّل الفاتورة كزائر.">
                    <Field label="بحث عن عميل" value={query} onChange={setQuery} placeholder="اسم، آخر 4 أرقام، أو كود" inputMode="text" />
                    <ul className="nq-pick">
                        {matches.map((item) => {
                            const bal = store.balance(item.id);
                            return (
                                <li key={item.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => pick(item.id)}>
                                        <span>
                                            <b>{item.name}</b>
                                            <i>{item.phone.slice(-4)} · {item.code} · {lastVisitText(store, item)}</i>
                                        </span>
                                        <span className="nq-pick-bal">{pointsLabel(bal.points)} · {stampsLabel(bal.stamps)}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                    {matches.length === 0 ? <p className="nq-sub">مفيش عميل بالاسم ده. سجّله من هنا في نفس الشاشة، أو سجّل الفاتورة كزائر.</p> : null}

                    <div className="nq-act nq-act-row">
                        <Btn
                            kind="ghost"
                            onClick={() => {
                                setGuest(true);
                                setView('invoice');
                                resetSale();
                            }}
                        >
                            فاتورة زائر من غير كارت
                        </Btn>
                    </div>
                    <p className="nq-fine">فاتورة الزائر بتتسجل في الخزينة والمخزون زي أي فاتورة، بس مش بتاخد نقاط ولا أختام.</p>
                </Panel>

                <Panel title="عميل جديد" sub="الاسم والموبايل بس، وتاريخ الميلاد لو حبيت — بيفتحلك قايمة أعياد الميلاد بعد كده.">
                    <Field label="الاسم" value={quickName} onChange={setQuickName} placeholder="مثال: منى حسن" />
                    <Field label="الموبايل" value={quickPhone} onChange={setQuickPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                    <Field label="تاريخ الميلاد (اختياري)" value={quickBirthday} onChange={setQuickBirthday} placeholder="14-03" hint="يوم-شهر، أو 1997-03-14 لو عايز السن." />
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={quickAdd} disabled={!quickName.trim() || !quickPhone.trim()}>سجّله وابدأ الفاتورة</Btn>
                    </div>
                    <Note result={quickResult} />
                    <p className="nq-fine">التسجيل بياخد 10 ثواني. الموافقة على رسايل واتساب بتتسجل معاه، وتقدر تلغيها من ملف العميل.</p>
                </Panel>
            </>
        );
    }

    const who = customer ? customer.name : 'زائر من غير كارت';

    return (
        <>
            <div className="nq-bar">
                <div>
                    <p className="nq-name">{who}</p>
                    <p className="nq-sub">
                        {customer ? `${customer.phone} · كود ${customer.code} · ${lastVisitText(store, customer)}` : 'فاتورة من غير كارت: مفيش نقاط ولا أختام'}
                    </p>
                    {/* The note about this customer, where the cashier meets them. */}
                    {customer ? <NoteLines store={store} target="customer" ref={customer.id} name={customer.name} /> : null}
                </div>
                <Btn
                    kind="ghost"
                    small
                    onClick={() => {
                        setSelected(null);
                        setGuest(false);
                        setQuery('');
                        resetSale();
                        setRedeemResult(null);
                    }}
                >
                    غيّر العميل
                </Btn>
            </div>

            {customer ? (
                <div className="nq-switch nq-switch-three" role="tablist" aria-label="شاشة الكاشير">
                    <button type="button" role="tab" aria-selected={view === 'invoice'} className={view === 'invoice' ? 'is-on' : ''} onClick={() => setView('invoice')}>فاتورة</button>
                    <button type="button" role="tab" aria-selected={view === 'card'} className={view === 'card' ? 'is-on' : ''} onClick={() => setView('card')}>كارت العميل</button>
                    <button type="button" role="tab" aria-selected={view === 'print'} className={view === 'print' ? 'is-on' : ''} onClick={() => setView('print')}>كارت للطباعة</button>
                </div>
            ) : null}

            {view === 'invoice' ? (
                <>
                    {invoice ? (
                        <Panel
                            title={`إيصال ${invoiceLabel(invoice)}`}
                            sub={`${formatTime(invoice.at)} · ${PAY_LABEL[invoice.method]} · الكاشير ${invoice.by}${invoice.voidedAt ? ' · ملغية' : ''}`}
                        >
                            <Table
                                head={['الصنف', 'الكمية', 'السعر', 'الإجمالي']}
                                rows={invoice.lines.map((line) => [line.name, String(line.qty), egp(line.price), egp(line.qty * line.price)])}
                            />
                            <ul className="nq-list">
                                <li><span>المجموع</span><b>{egp(invoice.subtotal)} ج.م</b></li>
                                {invoice.discount > 0 ? <li><span>خصم</span><b>−{egp(invoice.discount)} ج.م</b></li> : null}
                                <li><span>الإجمالي المدفوع</span><b>{egp(invoice.total)} ج.م</b></li>
                                <li><span>طريقة الدفع</span><b>{PAY_LABEL[invoice.method]}</b></li>
                            </ul>
                            <div className="nq-act nq-act-row">
                                <CopyButton text={invoiceText(invoice, shop.name, shop.invoiceFooter || '', customer ? customer.code : undefined)} label="انسخ الإيصال" />
                                <Btn kind="ghost" small onClick={resetSale}>فاتورة جديدة</Btn>
                            </div>
                            {invoice.voidedAt ? (
                                <p className="nq-note is-err">الفاتورة دي اتلغت: {invoice.voidReason}</p>
                            ) : (
                                <>
                                    <div className="nq-act nq-act-row">
                                        <Btn kind="ghost" small onClick={() => setShowVoid(!showVoid)}>{showVoid ? 'اقفل الإلغاء' : 'إلغاء الفاتورة'}</Btn>
                                    </div>
                                    {showVoid ? (
                                        <div className="nq-quick">
                                            <Field label="سبب الإلغاء" value={voidReason} onChange={setVoidReason} placeholder="العميل رجع البضاعة" />
                                            <div className="nq-act">
                                                <Btn onClick={() => setVoidResult(store.voidInvoice(invoice.id, voidReason))} disabled={!voidReason.trim()}>
                                                    أيوه، الغِ الفاتورة
                                                </Btn>
                                            </div>
                                            <p className="nq-fine">
                                                الإلغاء بيرجّع النقاط والأختام، وبيكتب حركة عكسية في الخزينة، وبيرجّع البضاعة للمخزون. الفاتورة والأصل بيفضلوا مكتوبين.
                                            </p>
                                            <Note result={voidResult} />
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </Panel>
                    ) : null}

                    <Panel title="فاتورة جديدة" sub={`نقطة لكل ${shop.pointsPerEgp} جنيه، وختم لكل زيارة ${shop.stampMinEgp} جنيه أو أكتر.`}>
                        <Field label="دوّر على صنف في المخزون" value={itemQuery} onChange={setItemQuery} placeholder="اسم الصنف أو الكود" />
                        <ul className="nq-pick">
                            {itemMatches.map((item) => (
                                <li key={item.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => addItem(item.id, item.name, item.price)} disabled={item.qty <= 0}>
                                        <span>
                                            <b>{item.name}</b>
                                            <i>{item.sku || 'من غير كود'} · {item.qty} متاح{item.shelf ? ` · رف ${item.shelf}` : ''}</i>
                                        </span>
                                        <span className="nq-pick-bal">{egp(item.price)} ج.م</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {itemMatches.length === 0 ? <p className="nq-sub">مفيش صنف بالاسم ده في المخزون. تقدر تكتبه بإيدك تحت.</p> : null}

                        {lines.length > 0 ? (
                            <div className="nq-lines">
                                {lines.map((line) => (
                                    <div className="nq-line" key={line.key}>
                                        <div className="nq-line-main">
                                            <b>{line.name}</b>
                                            <i>{line.itemId ? 'من المخزون' : 'بند مكتوب'}</i>
                                        </div>
                                        <div className="nq-line-qty">
                                            <button type="button" aria-label="قلل الكمية" onClick={() => step(line.key, -1)}>−</button>
                                            <span>{line.qty}</span>
                                            <button type="button" aria-label="زود الكمية" onClick={() => step(line.key, 1)}>+</button>
                                        </div>
                                        <label className="nq-line-price">
                                            <span>السعر</span>
                                            <input value={String(line.price)} inputMode="decimal" onChange={(event) => setPrice(line.key, event.target.value)} />
                                        </label>
                                        <b className="nq-line-total">{egp(line.qty * line.price)}</b>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="nq-sub">الفاتورة فاضية. اضغط على صنف فوق، أو اكتب بند تحت.</p>
                        )}

                        <div className="nq-quick">
                            <p className="nq-label">بند من غير مخزون (خدمة، تركيب، منتج مش مسجل)</p>
                            <Field label="الاسم" value={customName} onChange={setCustomName} placeholder="تركيب سكرينة" />
                            <Field label="السعر (ج.م)" value={customPrice} onChange={setCustomPrice} inputMode="decimal" placeholder="50" onEnter={addCustom} />
                            <div className="nq-act">
                                <Btn kind="ghost" small onClick={addCustom} disabled={!customName.trim() || !customPrice}>ضيف البند</Btn>
                            </div>
                        </div>

                        <Field label="خصم (ج.م)" value={discount} onChange={setDiscount} inputMode="decimal" placeholder="0" hint="الخصم بيقلل الإجمالي، والنقاط بتتحسب على اللي اتدفع بعد الخصم." />
                        <Field label="ملاحظة على الفاتورة (اختياري)" value={note} onChange={setNote} placeholder="اتفقنا على التركيب بكرة" />

                        <p className="nq-label">طريقة الدفع</p>
                        <div className="nq-switch nq-switch-three" role="tablist" aria-label="طريقة الدفع">
                            {PAY_KINDS.map((kind) => (
                                <button key={kind} type="button" role="tab" aria-selected={method === kind} className={method === kind ? 'is-on' : ''} onClick={() => setMethod(kind)}>
                                    {PAY_LABEL[kind]}
                                </button>
                            ))}
                        </div>

                        <ul className="nq-list">
                            <li><span>المجموع</span><b>{egp(totals.subtotal)} ج.م</b></li>
                            <li><span>الخصم</span><b>−{egp(Math.max(0, totals.subtotal - totals.total))} ج.م</b></li>
                            <li>
                                <span>الإجمالي</span>
                                <b>
                                    <CountUp value={totals.total} ms={400} format={(value) => egp(Math.round(value * 100) / 100)} /> ج.م
                                </b>
                            </li>
                            {customer ? (
                                <>
                                    <li><span>هياخد</span><b>{pointsLabel(points)} {stamps ? 'وختم' : ''}</b></li>
                                    <li>
                                        <span>رصيده بعد الفاتورة</span>
                                        <b>{pointsLabel((balance ? balance.points : 0) + points)} و{stampsLabel((balance ? balance.stamps : 0) + stamps)}</b>
                                    </li>
                                </>
                            ) : (
                                <li><span>النقاط</span><b>زائر: مفيش نقاط</b></li>
                            )}
                        </ul>

                        <div className="nq-act">
                            <Btn onClick={submit} disabled={lines.length === 0 || totals.total <= 0}>
                                {`سجّل الفاتورة (${egp(totals.total)} ج.م)`}
                            </Btn>
                        </div>
                        <Note result={result} />
                        <p className="nq-fine">
                            الفاتورة بتتكتب مرة واحدة: إيصال بتفاصيل الأصناف، وحركة في الخزينة بطريقة الدفع، وحركة في المخزون لكل صنف، ونقاط العميل لو معاه كارت. لو الكاشير داس مرتين، نفس الفاتورة للعميل نفسه خلال دقيقة ونص بتترفض.
                        </p>
                    </Panel>

                    {customer ? (
                        <Panel title="استبدال مكافأة" sub={`رصيده دلوقتي ${pointsLabel(balance ? balance.points : 0)} و${stampsLabel(balance ? balance.stamps : 0)}.`}>
                            <ul className="nq-rewards">
                                {store.data.rewards.map((reward) => {
                                    const byStamps = reward.costStamps > 0;
                                    const enough = byStamps ? (balance ? balance.stamps : 0) >= reward.costStamps : (balance ? balance.points : 0) >= reward.costPoints;
                                    const need = byStamps
                                        ? stampsLabel(reward.costStamps - (balance ? balance.stamps : 0))
                                        : pointsLabel(reward.costPoints - (balance ? balance.points : 0));
                                    return (
                                        <li key={reward.id} className={enough ? 'is-ok' : ''}>
                                            <div>
                                                <p className="nq-name">{reward.name}</p>
                                                <p className="nq-sub">{byStamps ? `${reward.costStamps} أختام` : `${reward.costPoints} نقطة`}</p>
                                            </div>
                                            {enough ? (
                                                <Btn small kind="teal" onClick={() => setRedeemResult(store.redeem(customer.id, reward.id))}>استبدل</Btn>
                                            ) : (
                                                <span className="nq-need">فاضل {need}</span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                            <Note result={redeemResult} />
                        </Panel>
                    ) : null}

                    {canCost && lines.length > 0 ? (
                        <p className="nq-fine">
                            تكلفة البنود في الفاتورة دي{' '}
                            {egp(
                                lines.reduce((sum, line) => {
                                    const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                    return sum + line.qty * (item ? item.cost : 0);
                                }, 0),
                            )}{' '}
                            ج.م، والفرق قبل الخصم{' '}
                            {egp(
                                lines.reduce((sum, line) => {
                                    const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                    return sum + line.qty * line.price - line.qty * (item ? item.cost : 0);
                                }, 0),
                            )}{' '}
                            ج.م. الرقم ده لصاحب المحل بس.
                        </p>
                    ) : null}
                </>
            ) : null}

            {view === 'card' && customer ? (
                <>
                    <CustomerCard store={store} customer={customer} />
                    <WhatsAppPreview store={store} customer={customer} />
                </>
            ) : null}

            {view === 'print' && customer ? (
                <>
                    <PrintCard store={store} customer={customer} />
                    <Panel title="الطباعة" sub="الشكل ده هو نفسه اللي في ملف الكروت المطبوع.">
                        <p className="nq-sub">
                            الصفحة دي مش بتفتح نافذة طباعة، فالكروت بتتطبع من ملف PDF جاهز على مقاس A4، 8 كروت في الصفحة. الكود المربع في الكارت هو نفسه اللي هنا، بيفتح على العميل ده لما الكاشير يمسحه.
                        </p>
                        <p className="nq-fine">الكارت المطبوع فيه اسم المحل، كود العميل، والكود المربع. مفيش رقم موبايل ولا رصيد، فلو الكارت ضاع مش بيطلع حاجة عن العميل.</p>
                    </Panel>
                </>
            ) : null}
        </>
    );
}
