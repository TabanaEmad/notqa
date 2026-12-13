import React, { useMemo, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Callout } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { egp, itemStats, lowStock, movesOf, retailValue, stockValue } from './lib/ops';
import { formatDay, formatTime } from './lib/model';
import type { Item } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { stockDoc } from './lib/docs';

export function Inventory({ store }: { store: Store }) {
    const stock = store.ops.stock;
    const canManage = store.can('stock.manage');
    const canCost = store.can('stock.cost');
    const [openId, setOpenId] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [onlyLow, setOnlyLow] = useState(false);
    const [showCount, setShowCount] = useState(false);

    const [qty, setQty] = useState('');
    const [cost, setCost] = useState('');
    const [note, setNote] = useState('');
    const [buyResult, setBuyResult] = useState<Result | null>(null);
    const [takeQty, setTakeQty] = useState('');
    const [reason, setReason] = useState('بيع');
    const [takeResult, setTakeResult] = useState<Result | null>(null);
    const [editPrice, setEditPrice] = useState('');
    const [editMin, setEditMin] = useState('');
    const [editShelf, setEditShelf] = useState('');
    const [editResult, setEditResult] = useState<Result | null>(null);

    const [name, setName] = useState('');
    const [sku, setSku] = useState('');
    const [barcode, setBarcode] = useState('');
    const [shelf, setShelf] = useState('');
    const [supplierId, setSupplierId] = useState('');
    const [newQty, setNewQty] = useState('');
    const [newCost, setNewCost] = useState('');
    const [newPrice, setNewPrice] = useState('');
    const [minQty, setMinQty] = useState('');
    const [addResult, setAddResult] = useState<Result | null>(null);

    const low = lowStock(stock);
    const item = stock.items.find((row) => row.id === openId) || null;

    const list = useMemo(() => {
        const q = query.trim();
        const pool = stock.items.filter((row) => {
            if (onlyLow && row.qty > row.minQty) return false;
            if (!q) return true;
            const upper = q.toUpperCase();
            return row.name.includes(q) || row.sku.toUpperCase().includes(upper) || (row.barcode || '').includes(q);
        });
        return pool.slice().sort((a, b) => (a.qty <= a.minQty ? -1 : 0) - (b.qty <= b.minQty ? -1 : 0) || a.name.localeCompare(b.name, 'ar'));
    }, [onlyLow, query, stock.items]);

    const supplierName = (id?: string) => (id ? store.ops.partners.suppliers.find((row) => row.id === id)?.name || 'مورد محذوف' : 'من غير مورد');

    if (item) {
        const moves = movesOf(stock, item.id);
        const stats = itemStats(stock, item);
        const sold = stats.soldQty;
        const perWeek = sold > 0 ? sold / 4 : 0;
        const cover = perWeek > 0 ? Math.round((item.qty / perWeek) * 10) / 10 : null;
        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">{num(item.name)}</p>
                        <p className="nq-sub">
                            {item.sku || 'من غير كود'} · المتاح {num(item.qty)} · سعر البيع {egp(item.price)} ج.م{item.shelf ? ` · رف ${num(item.shelf)}` : ''}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setBuyResult(null); setTakeResult(null); setEditResult(null); }}>رجوع للأصناف</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={num(item.qty)} label="المتاح" />
                    <Kpi value={egp(item.price)} label="سعر البيع" />
                    {canCost ? <Kpi value={egp(item.cost)} label="تكلفة الوحدة" /> : null}
                    {canCost ? <Kpi value={`${num(stats.marginPct)}%`} label="الهامش" /> : null}
                    <Kpi value={num(stats.soldQty)} label="اتباع" />
                </div>

                {item.qty <= item.minQty ? (
                    <Callout title="الصنف تحت الحد" tone="warning">
                        المتاح {num(item.qty)} والحد الأدنى {num(item.minQty)}. لو خلص، العميل بيمشي. اطلبه من {supplierName(item.supplierId)}.
                    </Callout>
                ) : null}

                <Panel title="الصنف" sub="البيانات اللي بتفرق في الطلب والجرد.">
                    <ul className="nq-list">
                        <li><span>المورد</span><b>{supplierName(item.supplierId)}</b></li>
                        <li><span>الباركود</span><b>{item.barcode || 'من غير باركود'}</b></li>
                        <li><span>الرف</span><b>{item.shelf || 'مش محدد'}</b></li>
                        <li><span>الوحدة</span><b>{item.unit || 'قطعة'}</b></li>
                        <li><span>قيمة المتاح بتكلفة</span><b>{egp(item.qty * item.cost)} ج.م</b></li>
                        <li><span>قيمته بسعر البيع</span><b>{egp(item.qty * item.price)} ج.م</b></li>
                        <li><span>اتبيع منه</span><b>{num(stats.soldQty)} بقيمة {egp(stats.soldValue)} ج.م</b></li>
                        <li><span>اتشرى منه</span><b>{num(stats.boughtQty)}</b></li>
                        <li><span>يغطي كام أسبوع</span><b>{cover === null ? 'مفيش حركة بيع' : `${num(cover)} أسبوع`}</b></li>
                        <li><span>آخر بيع</span><b>{stats.lastSoldAt ? `${formatDay(stats.lastSoldAt)} ${formatTime(stats.lastSoldAt)}` : 'مفيش'}</b></li>
                    </ul>
                    <p className="nq-fine">التغطية محسوبة على متوسط البيع في آخر شهر تقريبًا. لو الأسبوع أقل من واحد، الطلب بقى مستعجل.</p>
                </Panel>

                {canManage ? (
                    <Panel title="تعديل الصنف" sub="السعر وحد التنبيه والرف. التكلفة بتتغير من الشراء، مش من هنا.">
                        <Field label="سعر البيع (ج.م)" value={editPrice || String(item.price)} onChange={setEditPrice} inputMode="decimal" />
                        <Field label="حد التنبيه" value={editMin || String(item.minQty)} onChange={setEditMin} inputMode="numeric" />
                        <Field label="الرف" value={editShelf || item.shelf || ''} onChange={setEditShelf} placeholder="A3" />
                        <div className="nq-act">
                            <Btn
                                kind="ghost"
                                onClick={() =>
                                    setEditResult(
                                        store.setItem(item.id, {
                                            price: Number(editPrice || item.price),
                                            minQty: Number(editMin || item.minQty),
                                            shelf: editShelf || item.shelf || undefined,
                                        }),
                                    )
                                }
                            >
                                احفظ التعديل
                            </Btn>
                        </div>
                        <Note result={editResult} />
                    </Panel>
                ) : null}

                {canManage ? (
                    <Panel title="شراء وزيادة الكمية" sub="الشراء بيدخل الكمية وبيكتب حركة في المخزون ومصروف في الخزينة.">
                        <Field label="الكمية" value={qty} onChange={setQty} inputMode="numeric" placeholder="10" />
                        <Field label="تكلفة الوحدة (ج.م)" value={cost} onChange={setCost} inputMode="decimal" placeholder={String(item.cost)} />
                        <Field label="من مين" value={note} onChange={setNote} placeholder={supplierName(item.supplierId)} onEnter={() => { setBuyResult(store.buyStock(item.id, Number(qty), Number(cost || item.cost), note)); }} />
                        <div className="nq-act">
                            <Btn onClick={() => { const outcome = store.buyStock(item.id, Number(qty), Number(cost || item.cost), note); setBuyResult(outcome); if (outcome.ok) { setQty(''); setCost(''); setNote(''); } }} disabled={!qty}>
                                اشترى وسجّل في الخزينة
                            </Btn>
                        </div>
                        <Note result={buyResult} />
                        <p className="nq-fine">الشراء بيسجل الفلوس خارجة من الخزينة فورًا. لو دفعت للمورد بعدين، سجّلها كفاتورة ودفعة في تبويب الموردين.</p>
                    </Panel>
                ) : null}

                <Panel title="صرف من المخزون" sub="بيع أو تالف أو هدية. البيع العادي بيتسجل من الكاشير، والباقي من هنا.">
                    <Field label="الكمية" value={takeQty} onChange={setTakeQty} inputMode="numeric" placeholder="1" />
                    <div className="nq-switch nq-switch-three" role="tablist" aria-label="سبب الصرف">
                        {['تالف', 'هدية', 'استخدام داخلي'].map((option) => (
                            <button key={option} type="button" role="tab" aria-selected={reason === option} className={reason === option ? 'is-on' : ''} onClick={() => setReason(option)}>
                                {option}
                            </button>
                        ))}
                    </div>
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => { const outcome = store.takeStock(item.id, Number(takeQty), reason); setTakeResult(outcome); if (outcome.ok) setTakeQty(''); }} disabled={!takeQty || !canManage}>
                            {canManage ? 'اخرج من المخزون' : 'مش من صلاحيتك'}
                        </Btn>
                    </div>
                    <Note result={takeResult} />
                </Panel>

                <Panel title="سجل حركة الصنف" sub="كل حركة داخلة أو خارجة، بتاريخها واسم اللي عملها. حركات البيع مربوطة برقم الفاتورة.">
                    <ul className="nq-list">
                        {moves.map((move) => (
                            <li key={move.id}>
                                <span>
                                    {move.r}
                                    {move.invoiceId ? ' · فاتورة' : ''}
                                    <br />
                                    <i>{formatDay(move.at)} · {formatTime(move.at)} · {move.by}</i>
                                </span>
                                <b className={move.q < 0 ? 'is-out' : ''}>{move.q > 0 ? '+' : ''}{move.q}</b>
                            </li>
                        ))}
                    </ul>
                    {moves.length === 0 ? <p className="nq-sub">مفيش حركات على الصنف ده.</p> : null}
                </Panel>

                <Panel title="ورقة جرد للطبع" sub="كل صنف في المخزون، بالكمية المسجلة وخانة فاضية للعدّ الفعلي.">
                    <Btn kind="ghost" small onClick={() => setShowCount(!showCount)}>{showCount ? 'اقفل الورقة' : 'اعرض ورقة الجرد'}</Btn>
                    <p className="nq-fine">الورقة بتظهر هنا على مقاس ورقة، والنص بينسخ للطبع من ملف الـPDF. الفرق بين المسجل والمعدود بيتسجل كحركة تسوية.</p>
                </Panel>

                {showCount ? (
                    <Sheet title="ورقة جرد مخزون" meta={`${store.data.shop.name} · ${formatDay(Date.now())} · ${num(stock.items.length)} صنف`}>
                        <Table
                            head={['الصنف', 'الكود', 'الرف', 'المسجل', 'المعدود', 'الفرق']}
                            rows={stock.items.map((row) => [row.name, row.sku || '—', row.shelf || '—', String(row.qty), '', ''])}
                        />
                        <p className="nq-sheet-foot">
                            اكتب الكمية المعدودة في خانة «المعدود». الفرق بيتسجل في البرنامج كحركة تسوية باسم اللي عدّ، ومش بيتمسح أي رقم قديم.
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }

    return (
        <>
            <ReportBar doc={stockDoc(store)} note={translate(activeLang(), 'stock.reportbar', 'المخزون وقيمته واللي اتباع، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={num(stock.items.length)} label="صنف" />
                {canCost ? <Kpi value={egp(stockValue(stock))} label="قيمة المخزون بتكلفة" /> : null}
                <Kpi value={egp(retailValue(stock))} label="قيمته بسعر البيع" />
                <Kpi value={num(low.length)} label="تحت الحد الأدنى" />
            </div>

            {low.length > 0 ? (
                <Callout title="أصناف محتاجة طلب" tone="warning">
                    {low.map((row) => `${row.name} (${num(row.qty)})`).join(' · ')}
                </Callout>
            ) : null}

            <Panel title="الأصناف" sub="الكمية المتاحة وحد التنبيه. اضغط على الصنف تشوف حركته وتشتري أو تصرف أو تعدّل.">
                <Field label="بحث" value={query} onChange={setQuery} placeholder="اسم الصنف، الكود، أو الباركود" />
                <div className="nq-chips" role="tablist" aria-label="تصفية المخزون">
                    <button type="button" role="tab" aria-selected={!onlyLow} className={!onlyLow ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setOnlyLow(false)}>كل الأصناف</button>
                    <button type="button" role="tab" aria-selected={onlyLow} className={onlyLow ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setOnlyLow(true)}>تحت الحد ({num(low.length)})</button>
                </div>
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setOpenId(row.id); setEditPrice(''); setEditMin(''); setEditShelf(''); }}>
                                <span>
                                    <b>{num(row.name)}</b>
                                    <i>
                                        {row.sku || 'من غير كود'} · سعر البيع {egp(row.price)} ج.م{canCost ? ` · تكلفة ${egp(row.cost)}` : ''}
                                        {row.shelf ? ` · رف ${row.shelf}` : ''}
                                    </i>
                                </span>
                                <span className={row.qty <= row.minQty ? 'nq-pick-bal is-low' : 'nq-pick-bal'}>{num(row.qty)} متاح</span>
                            </button>
                        </li>
                    ))}
                </ul>
                {list.length === 0 ? <p className="nq-sub">مفيش صنف بالاسم ده.</p> : null}
            </Panel>

            {canManage ? (
                <Panel title="صنف جديد" sub="الاسم والسعر والكمية. المورد والرف والباركود بيسهلوا الطلب والجرد بعد كده.">
                    <Field label="اسم الصنف" value={name} onChange={setName} placeholder="شاشة iPhone ١٣" />
                    <Field label="كود الصنف" value={sku} onChange={setSku} placeholder="SCR-13" />
                    <Field label="الباركود" value={barcode} onChange={setBarcode} placeholder="6221031..." hint="لو الصنف عليه باركود، اكتبه عشان تلاقيه بسرعة." />
                    <Field label="الرف" value={shelf} onChange={setShelf} placeholder="A3" />
                    {store.ops.partners.suppliers.length > 0 ? (
                        <>
                            <p className="nq-label">المورد</p>
                            <div className="nq-chips" role="tablist" aria-label="مورد الصنف">
                                <button type="button" role="tab" aria-selected={!supplierId} className={!supplierId ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSupplierId('')}>
                                    من غير مورد
                                </button>
                                {store.ops.partners.suppliers.map((row) => (
                                    <button key={row.id} type="button" role="tab" aria-selected={supplierId === row.id} className={supplierId === row.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSupplierId(row.id)}>
                                        {row.name}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : null}
                    <Field label="الكمية اللي عندك" value={newQty} onChange={setNewQty} inputMode="numeric" placeholder="4" />
                    <Field label="تكلفة الوحدة (ج.م)" value={newCost} onChange={setNewCost} inputMode="decimal" placeholder="1800" />
                    <Field label="سعر البيع (ج.م)" value={newPrice} onChange={setNewPrice} inputMode="decimal" placeholder="2500" />
                    <Field label="حد التنبيه" value={minQty} onChange={setMinQty} inputMode="numeric" placeholder="2" hint="لما الكمية توصل للرقم ده، الصنف بيتحط في قائمة الطلب." />
                    <div className="nq-act">
                        <Btn
                            onClick={() => {
                                const outcome = store.addItem({
                                    name,
                                    sku,
                                    qty: Number(newQty || 0),
                                    cost: Number(newCost || 0),
                                    price: Number(newPrice),
                                    minQty: Number(minQty || 0),
                                    supplierId: supplierId || undefined,
                                    barcode,
                                    shelf,
                                });
                                setAddResult(outcome);
                                if (outcome.ok) {
                                    setName('');
                                    setSku('');
                                    setBarcode('');
                                    setShelf('');
                                    setNewQty('');
                                    setNewCost('');
                                    setNewPrice('');
                                    setMinQty('');
                                }
                            }}
                            disabled={!name.trim() || !newPrice}
                        >
                            ضيف الصنف
                        </Btn>
                    </div>
                    <Note result={addResult} />
                    <p className="nq-fine">لو الصنف دخل بفلوس، سجّل الشراء من كارت الصنف بعد ما تضيفه، عشان الخزينة تعرف الفلوس راحت فين.</p>
                </Panel>
            ) : (
                <p className="nq-fine">إنت داخل كاشير: بتشوف الكميات وأسعار البيع، ومش بتشوف التكلفة ولا بتغيّر المخزون.</p>
            )}

            <Panel title="ملخص المخزون" sub="أرقام بتتحدث مع كل حركة.">
                <ul className="nq-list">
                    <li><span>قيمة المخزون بتكلفة</span><b>{egp(stockValue(stock))} ج.م</b></li>
                    <li><span>قيمته بسعر البيع</span><b>{egp(retailValue(stock))} ج.م</b></li>
                    <li><span>الربح المتوقع لو اتباع كله</span><b>{egp(retailValue(stock) - stockValue(stock))} ج.م</b></li>
                    <li><span>أصناف تحت الحد</span><b>{num(low.length)}</b></li>
                </ul>
                <p className="nq-fine">الجهاز بيحفظ آخر ٩٠ حركة مخزون. الكميات نفسها بتفضل صح، لأن كل حركة بتتطبق على الكمية مباشرة.</p>
            </Panel>
        </>
    );
}
