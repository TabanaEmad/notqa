import React, { useEffect, useMemo, useState } from 'react';
import { liveSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { createItem, getItemDetail, listItems } from './lib/inventoryApi';
import type { ItemDetail, ServerItem } from './lib/inventoryApi';
import { activeLang, num, translate } from './lib/i18n';
import { Callout } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { egp, itemStats, lowStock, movesOf, retailValue, stockValue } from './lib/ops';
import { storeWord } from './i18n/store';
import { NoteLines } from './Notes';
import type { Item } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { stockDoc } from './lib/docs';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens: English and Italian come from the
// dictionary, and a missing key falls back to the Arabic sentence.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);

// The dates on this screen follow the page's language and print the page's
// numerals. formatDay/formatTime in lib/model are Arabic-only, so a stock
// movement read «11 ديسمبر» in English.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

// The reason on a movement is written into the record in Arabic. These are the
// values the app itself writes; anything else was typed by a person and shows
// exactly as it was typed.
const MOVE_REASON: Record<string, [string, string]> = {
    'بيع': ['stock.move.sale', 'Sale'],
    'شراء': ['stock.move.purchase', 'Purchase'],
    'تالف': ['stock.move.damaged', 'Damaged'],
    'هدية': ['stock.move.gift', 'Gift'],
    'استخدام داخلي': ['stock.move.internal', 'Internal use'],
    'تسوية': ['stock.move.adjust', 'Adjustment'],
};
const reasonText = (value: string): string => {
    const entry = MOVE_REASON[value];
    return entry ? storeWord(activeLang(), entry[0], value) : value;
};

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
    // أصناف السيرفر: نفس اللي الكاشير بيبيع منه. أي صنف محلي لسه مارفعش بيظهر
    // تحتها بعلامة، مش يختفي.
    const [serverItems, setServerItems] = useState<ServerItem[]>([]);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            const answer = await listItems(session, shopId);
            if (alive && !('error' in answer)) setServerItems(answer.items);
        })();
        return () => {
            alive = false;
        };
    }, []);
    // ملف صنف السيرفر: بيتفتح بالضغط على الصنف، والبيانات كلها من الطبقة.
    const [openServerItem, setOpenServerItem] = useState<string | null>(null);
    const [detail, setDetail] = useState<ItemDetail | null>(null);
    const [detailProblem, setDetailProblem] = useState('');
    useEffect(() => {
        if (!openServerItem) return;
        let alive = true;
        setDetail(null);
        setDetailProblem('');
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            const answer = await getItemDetail(session, shopId, openServerItem);
            if (!alive) return;
            if ('error' in answer) {
                setDetailProblem(answer.error);
                return;
            }
            setDetail(answer.detail);
        })();
        return () => {
            alive = false;
        };
    }, [openServerItem]);

    const serverCodes = new Set(serverItems.map((row) => row.name));
    const localOnly = serverItems.length > 0 ? stock.items.filter((row) => !serverCodes.has(row.name)) : [];
    // المتاح لازم يساوي مجموع حركات الصنف. لو اختلفوا، الفرق بيبان في سطر صغير
    // بدل ما يفضل مستخبي — وأي جرد بعد كده بيطابق.
    const movesQty = item ? stock.moves.filter((row) => row.it === item.id).reduce((sum, row) => sum + (Number(row.q) || 0), 0) : 0;
    // «اتبيع منه» يستبعد الفواتير الملغية: حركة البيع بتفضل في الدفتر، والملغية
    // مش بيعة.
    const voidedInvoices = new Set(store.ops.front.invoices.filter((row) => row.voidedAt).map((row) => row.id));
    const soldNet = item
        ? stock.moves
              .filter((row) => row.it === item.id && row.q < 0 && !(row.invoiceId && voidedInvoices.has(row.invoiceId)))
              .reduce((sum, row) => sum + -row.q, 0)
        : 0;
    const soldValueNet = item
        ? stock.moves
              .filter((row) => row.it === item.id && row.q < 0 && !(row.invoiceId && voidedInvoices.has(row.invoiceId)))
              .reduce((sum, row) => sum + -row.q * (row.price || item.price), 0)
        : 0;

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

    const supplierName = (id?: string) => (id ? store.ops.partners.suppliers.find((row) => row.id === id)?.name || tr('stock.supplier.deleted', 'مورد محذوف') : tr('stock.supplier.none', 'من غير مورد'));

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
                            {tr('stock.detail.meta', `${item.sku || tr('cashier.item.no_sku', 'من غير كود')} · المتاح ${num(item.qty)} · سعر البيع ${egp(item.price)} ج.م${item.shelf ? ` · رف ${num(item.shelf)}` : ''}`, {
                                sku: item.sku || tr('cashier.item.no_sku', 'من غير كود'),
                                qty: num(item.qty),
                                price: egp(item.price),
                                shelf: item.shelf ? tr('stock.detail.shelf_part', ` · رف ${num(item.shelf)}`, { shelf: num(item.shelf) }) : '',
                            })}
                        </p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setBuyResult(null); setTakeResult(null); setEditResult(null); }}>{tr('stock.detail.back', 'رجوع للأصناف')}</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={num(item.qty)} label={tr('stock.kpi.available', 'المتاح')} />
                    <Kpi value={num(movesQty)} label={tr('stock.kpi.moves', 'حركات المخزون')} />
                    {movesQty !== item.qty ? (
                        <p className="nq-fine">
                            {tr('stock.moves.gap', 'المتاح {qty} وحركات المخزون {moves}: فيه فرق من قبل ما الحركات تتسجل.', {
                                qty: num(item.qty),
                                moves: num(movesQty),
                            })}
                        </p>
                    ) : null}
                    <Kpi value={egp(item.price)} label={tr('stock.kpi.price', 'سعر البيع')} />
                    {canCost ? <Kpi value={egp(item.cost)} label={tr('stock.kpi.cost', 'تكلفة الوحدة')} /> : null}
                    {canCost ? <Kpi value={`${num(stats.marginPct)}%`} label={tr('stock.kpi.margin', 'الهامش')} /> : null}
                    <Kpi value={num(stats.soldQty)} label={tr('stock.kpi.sold', 'اتباع')} />
                </div>

                {item.qty <= item.minQty ? (
                    <Callout title={tr('stock.low.title', 'الصنف تحت الحد')} tone="warning">
                        {tr('stock.low.body', `المتاح ${num(item.qty)} والحد الأدنى ${num(item.minQty)}. لو خلص، العميل بيمشي. اطلبه من ${supplierName(item.supplierId)}.`, {
                            qty: num(item.qty),
                            min: num(item.minQty),
                            supplier: supplierName(item.supplierId),
                        })}
                    </Callout>
                ) : null}

                <Panel title={tr('stock.info.title', 'الصنف')} sub={tr('stock.info.sub', 'البيانات اللي بتفرق في الطلب والجرد.')}>
                    <ul className="nq-list">
                        <li><span>{tr('stock.info.supplier', 'المورد')}</span><b>{supplierName(item.supplierId)}</b></li>
                        <li><span>{tr('stock.info.barcode', 'الباركود')}</span><b>{item.barcode || tr('stock.info.no_barcode', 'من غير باركود')}</b></li>
                        <li><span>{tr('stock.info.shelf', 'الرف')}</span><b>{item.shelf || tr('stock.info.no_shelf', 'مش محدد')}</b></li>
                        <li><span>{tr('stock.info.unit', 'الوحدة')}</span><b>{item.unit || tr('stock.info.unit_piece', 'قطعة')}</b></li>
                        <li><span>{tr('stock.info.value_cost', 'قيمة المتاح بتكلفة')}</span><b>{egp(item.qty * item.cost)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('stock.info.value_retail', 'قيمته بسعر البيع')}</span><b>{egp(item.qty * item.price)} {tr('labels.money.unit', 'ج.م')}</b></li>
                        <li><span>{tr('stock.info.sold', 'اتبيع منه')}</span><b>{tr('stock.info.sold_value', `${num(soldNet)} بقيمة ${egp(Math.round(soldValueNet * 100) / 100)} ج.م`, { qty: num(soldNet), value: egp(Math.round(soldValueNet * 100) / 100) })}</b></li>
                        <li><span>{tr('stock.info.bought', 'اتشرى منه')}</span><b>{num(stats.boughtQty)}</b></li>
                        <li><span>{tr('stock.info.cover', 'يغطي كام أسبوع')}</span><b>{cover === null ? tr('stock.info.cover_none', 'مفيش حركة بيع') : tr('stock.info.cover_weeks', `${num(cover)} أسبوع`, { weeks: num(cover) })}</b></li>
                        <li><span>{tr('stock.info.last_sold', 'آخر بيع')}</span><b>{stats.lastSoldAt ? `${dayText(stats.lastSoldAt)} ${timeText(stats.lastSoldAt)}` : tr('stock.info.never', 'مفيش')}</b></li>
                    </ul>
                    <p className="nq-fine">{tr('stock.info.note', 'التغطية محسوبة على متوسط البيع في آخر شهر تقريبًا. لو الأسبوع أقل من واحد، الطلب بقى مستعجل.')}</p>
                </Panel>

                {/* ملاحظة الصنف مكانها هنا: تتكتب وتتقري على نفس الجهاز. */}
                <NoteLines store={store} target="item" ref={item.id} name={item.name} />

                {canManage ? (
                    <Panel title={tr('stock.edit.title', 'تعديل الصنف')} sub={tr('stock.edit.sub', 'السعر وحد التنبيه والرف. التكلفة بتتغير من الشراء، مش من هنا.')}>
                        <Field label={tr('stock.edit.price', 'سعر البيع (ج.م)')} value={editPrice || String(item.price)} onChange={setEditPrice} inputMode="decimal" />
                        <Field label={tr('stock.edit.min', 'حد التنبيه')} value={editMin || String(item.minQty)} onChange={setEditMin} inputMode="numeric" />
                        <Field label={tr('stock.edit.shelf', 'الرف')} value={editShelf || item.shelf || ''} onChange={setEditShelf} placeholder="A3" />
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
                                {tr('stock.edit.save', 'احفظ التعديل')}
                            </Btn>
                        </div>
                        <Note result={editResult} />
                    </Panel>
                ) : null}

                {canManage ? (
                    <Panel title={tr('stock.buy.title', 'شراء وزيادة الكمية')} sub={tr('stock.buy.sub', 'الشراء بيدخل الكمية وبيكتب حركة في المخزون ومصروف في الخزينة.')}>
                        <Field label={tr('stock.buy.qty', 'الكمية')} value={qty} onChange={setQty} inputMode="numeric" placeholder="10" />
                        <Field label={tr('stock.buy.cost', 'تكلفة الوحدة (ج.م)')} value={cost} onChange={setCost} inputMode="decimal" placeholder={String(item.cost)} />
                        <Field label={tr('stock.buy.from', 'من مين')} value={note} onChange={setNote} placeholder={supplierName(item.supplierId)} onEnter={() => { setBuyResult(store.buyStock(item.id, Number(qty), Number(cost || item.cost), note)); }} />
                        <div className="nq-act">
                            <Btn onClick={() => { const outcome = store.buyStock(item.id, Number(qty), Number(cost || item.cost), note); setBuyResult(outcome); if (outcome.ok) { setQty(''); setCost(''); setNote(''); } }} disabled={!qty}>
                                {tr('stock.buy.submit', 'اشترى وسجّل في الخزينة')}
                            </Btn>
                        </div>
                        <Note result={buyResult} />
                        <p className="nq-fine">{tr('stock.buy.note', 'الشراء بيسجل الفلوس خارجة من الخزينة فورًا. لو دفعت للمورد بعدين، سجّلها كفاتورة ودفعة في تبويب الموردين.')}</p>
                    </Panel>
                ) : null}

                <Panel title={tr('stock.take.title', 'صرف من المخزون')} sub={tr('stock.take.sub', 'بيع أو تالف أو هدية. البيع العادي بيتسجل من الكاشير، والباقي من هنا.')}>
                    <Field label={tr('stock.buy.qty', 'الكمية')} value={takeQty} onChange={setTakeQty} inputMode="numeric" placeholder="1" />
                    <div className="nq-switch nq-switch-three" role="tablist" aria-label={tr('stock.take.reason_label', 'سبب الصرف')}>
                        {([['تالف', 'damaged'], ['هدية', 'gift'], ['استخدام داخلي', 'internal']] as const).map(([option, key]) => (
                            <button key={option} type="button" role="tab" aria-selected={reason === option} className={reason === option ? 'is-on' : ''} onClick={() => setReason(option)}>
                                {tr(`stock.take.${key}`, option)}
                            </button>
                        ))}
                    </div>
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => { const outcome = store.takeStock(item.id, Number(takeQty), reason); setTakeResult(outcome); if (outcome.ok) setTakeQty(''); }} disabled={!takeQty || !canManage}>
                            {canManage ? tr('stock.take.submit', 'اخرج من المخزون') : tr('stock.take.not_allowed', 'مش من صلاحيتك')}
                        </Btn>
                    </div>
                    <Note result={takeResult} />
                </Panel>

                <Panel title={tr('stock.moves.title', 'سجل حركة الصنف')} sub={tr('stock.moves.sub', 'كل حركة داخلة أو خارجة، بتاريخها واسم اللي عملها. حركات البيع مربوطة برقم الفاتورة.')}>
                    <ul className="nq-list">
                        {moves.map((move) => (
                            <li key={move.id}>
                                <span>
                                    {reasonText(move.r)}
                                    {move.invoiceId ? tr('stock.moves.invoice', ' · فاتورة') : ''}
                                    <br />
                                    <i>{dayText(move.at)} · {timeText(move.at)} · {move.by}</i>
                                </span>
                                <b className={move.q < 0 ? 'is-out' : ''}>{move.q > 0 ? '+' : ''}{move.q}</b>
                            </li>
                        ))}
                    </ul>
                    {moves.length === 0 ? <p className="nq-sub">{tr('stock.moves.empty', 'مفيش حركات على الصنف ده.')}</p> : null}
                </Panel>

                <Panel title={tr('stock.count.title', 'ورقة جرد للطبع')} sub={tr('stock.count.sub', 'كل صنف في المخزون، بالكمية المسجلة وخانة فاضية للعدّ الفعلي.')}>
                    <Btn kind="ghost" small onClick={() => setShowCount(!showCount)}>{showCount ? tr('stock.count.hide', 'اقفل الورقة') : tr('stock.count.show', 'اعرض ورقة الجرد')}</Btn>
                    <p className="nq-fine">{tr('stock.count.note', 'الورقة بتظهر هنا على مقاس ورقة، والنص بينسخ للطبع من ملف الـPDF. الفرق بين المسجل والمعدود بيتسجل كحركة تسوية.')}</p>
                </Panel>

                {showCount ? (
                    <Sheet title={tr('stock.count.sheet_title', 'ورقة جرد مخزون')} meta={tr('stock.count.sheet_meta', `${store.data.shop.name} · ${dayText(Date.now())} · ${num(stock.items.length)} صنف`, { shop: store.data.shop.name, date: dayText(Date.now()), count: num(stock.items.length) })}>
                        <Table
                            head={[
                                tr('stock.count.head_item', 'الصنف'),
                                tr('stock.count.head_code', 'الكود'),
                                tr('stock.count.head_shelf', 'الرف'),
                                tr('stock.count.head_recorded', 'المسجل'),
                                tr('stock.count.head_counted', 'المعدود'),
                                tr('stock.count.head_diff', 'الفرق'),
                            ]}
                            rows={stock.items.map((row) => [row.name, row.sku || '—', row.shelf || '—', String(row.qty), '', ''])}
                        />
                        <p className="nq-sheet-foot">
                            {tr('stock.count.foot', 'اكتب الكمية المعدودة في خانة «المعدود». الفرق بيتسجل في البرنامج كحركة تسوية باسم اللي عدّ، ومش بيتمسح أي رقم قديم.')}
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
                {/* الملخص من نفس مصدر القايمة: أصناف السيرفر لما تكون موجودة. */}
                <Kpi value={num(serverItems.length > 0 ? serverItems.length : stock.items.length)} label={tr('stock.kpi.count', 'صنف')} />
                {canCost ? (
                    <Kpi
                        value={serverItems.length > 0 ? '—' : egp(stockValue(stock))}
                        label={tr('stock.kpi.value_cost', 'قيمة المخزون بتكلفة')}
                    />
                ) : null}
                <Kpi
                    value={egp(serverItems.length > 0 ? serverItems.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.price) || 0), 0) : retailValue(stock))}
                    label={tr('stock.kpi.value_retail', 'قيمته بسعر البيع')}
                />
                <Kpi
                    value={num(serverItems.length > 0 ? serverItems.filter((row) => (Number(row.qty) || 0) <= (Number(row.minQty) || 0)).length : low.length)}
                    label={tr('stock.kpi.low', 'تحت الحد الأدنى')}
                />
            </div>

            {low.length > 0 ? (
                <Callout title={tr('stock.order.title', 'أصناف محتاجة طلب')} tone="warning">
                    {low.map((row) => `${row.name} (${num(row.qty)})`).join(' · ')}
                </Callout>
            ) : null}

            <Panel title={tr('stock.list.title', 'الأصناف')} sub={serverItems.length > 0 ? tr('stock.list.sub_server', 'الأصناف من السيرفر. أي صنف على الجهاز لسه مارفعش بيظهر تحتها بعلامة.') : tr('stock.list.sub', 'الكمية المتاحة وحد التنبيه. اضغط على الصنف تشوف حركته وتشتري أو تصرف أو تعدّل.')}>
                {serverItems.length > 0 ? (
                    <>
                        <ul className="nq-list">
                            {serverItems.map((row) => (
                                <li key={row.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => setOpenServerItem(row.id)}>
                                        <span>
                                            {row.name} · {row.sku || tr('cashier.item.no_sku', 'من غير كود')} · {tr('stock.kpi.available', 'المتاح')} {num(row.qty)}
                                        </span>
                                        <b>{egp(row.price)}</b>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {localOnly.length > 0 ? (
                            <p className="nq-fine">{tr('stock.list.local_only', 'فيه {count} صنف على الجهاز لسه مارفعش للسيرفر.', { count: num(localOnly.length) })}</p>
                        ) : null}
                    </>
                ) : null}
                <Field label={tr('stock.list.search', 'بحث')} value={query} onChange={setQuery} placeholder={tr('stock.list.search_placeholder', 'اسم الصنف، الكود، أو الباركود')} />
                <div className="nq-chips" role="tablist" aria-label={tr('stock.list.filter_label', 'تصفية المخزون')}>
                    <button type="button" role="tab" aria-selected={!onlyLow} className={!onlyLow ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setOnlyLow(false)}>{tr('stock.list.all', 'كل الأصناف')}</button>
                    <button type="button" role="tab" aria-selected={onlyLow} className={onlyLow ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setOnlyLow(true)}>{tr('stock.list.only_low', `تحت الحد (${num(low.length)})`, { count: num(low.length) })}</button>
                </div>
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setOpenId(row.id); setEditPrice(''); setEditMin(''); setEditShelf(''); }}>
                                <span>
                                    <b>{num(row.name)}</b>
                                    <i>
                                        {row.sku || tr('cashier.item.no_sku', 'من غير كود')} · {tr('stock.list.row_price', `سعر البيع ${egp(row.price)} ج.م`, { price: egp(row.price) })}{canCost ? tr('stock.list.row_cost', ` · تكلفة ${egp(row.cost)}`, { cost: egp(row.cost) }) : ''}
                                        {row.shelf ? tr('stock.detail.shelf_part', ` · رف ${num(row.shelf)}`, { shelf: num(row.shelf) }) : ''}
                                    </i>
                                </span>
                                <span className={row.qty <= row.minQty ? 'nq-pick-bal is-low' : 'nq-pick-bal'}>{tr('stock.list.available', `${num(row.qty)} متاح`, { qty: num(row.qty) })}</span>
                            </button>
                        </li>
                    ))}
                </ul>
                {list.length === 0 ? <p className="nq-sub">{tr('stock.list.empty', 'مفيش صنف بالاسم ده.')}</p> : null}
            </Panel>

            {openServerItem ? (
                <Panel
                    title={detail ? tr('stock.server.file_title', 'صنف من السيرفر: {name}', { name: detail.item.name }) : tr('stock.server.loading', 'بجيب الصنف من السيرفر…')}
                    sub={tr('stock.server.file_sub', 'البيانات دي من السيرفر. الحركات بتتقرا من سجل المخزون هناك.')}
                >
                    {detailProblem ? <p className="nq-note is-err">{detailProblem}</p> : null}

                    {/* ملاحظة الصنف اللي على السيرفر: نفس المفتاح اللي الشاشة بتفتحه. */}
                    {detail ? <NoteLines store={store} target="item" ref={openServerItem} name={detail.item.name} /> : null}
                    {detail ? (
                        <ul className="nq-list">
                            <li><span>{tr('stock.kpi.available', 'المتاح')}</span><b>{num(detail.item.qty)}</b></li>
                            <li><span>{tr('stock.kpi.moves', 'حركات المخزون')}</span><b>{detail.movesSum === null ? tr('stock.server.hidden', 'مش متاحة للحساب ده') : num(detail.movesSum)}</b></li>
                            <li><span>{tr('stock.info.price', 'سعر البيع')}</span><b>{egp(detail.item.price)}</b></li>
                            {detail.item.sku ? <li><span>{tr('stock.new.sku', 'كود الصنف')}</span><b>{detail.item.sku}</b></li> : null}
                        </ul>
                    ) : null}
                    {detail && detail.movesSum !== null && detail.movesSum !== detail.item.qty ? (
                        <p className="nq-fine">
                            {tr('stock.moves.gap', 'المتاح {qty} وحركات المخزون {moves}: فيه فرق من قبل ما الحركات تتسجل.', {
                                qty: num(detail.item.qty),
                                moves: num(detail.movesSum),
                            })}
                        </p>
                    ) : null}
                    {detail && detail.moves.length > 0 ? (
                        <>
                            <p className="nq-label">{tr('stock.server.moves', 'آخر الحركات')}</p>
                            <ul className="nq-list">
                                {detail.moves.slice(0, 15).map((row) => (
                                    <li key={row.id}>
                                        <span>
                                            {row.reason || row.source} · {dayText(row.occurredAt)}
                                        </span>
                                        <b>{num(row.qtyDelta)}</b>
                                    </li>
                                ))}
                            </ul>
                            {detail.truncated ? <p className="nq-fine">{tr('stock.server.truncated', 'الحركات أطول من إنها تتجمع كلها هنا، والمجموع محسوب على آخر ٥٠٠٠ حركة.')}</p> : null}
                        </>
                    ) : null}
                    <div className="nq-act nq-act-row">
                        <Btn small kind="ghost" onClick={() => setOpenServerItem(null)}>{tr('stock.server.close', 'اقفل')}</Btn>
                    </div>
                </Panel>
            ) : null}

            {canManage ? (
                <Panel title={tr('stock.new.title', 'صنف جديد')} sub={tr('stock.new.sub', 'الاسم والسعر والكمية. المورد والرف والباركود بيسهلوا الطلب والجرد بعد كده.')}>
                    <Field label={tr('stock.new.name', 'اسم الصنف')} value={name} onChange={setName} placeholder={tr('stock.new.name_placeholder', 'شاشة iPhone ١٣')} />
                    <Field label={tr('stock.new.sku', 'كود الصنف')} value={sku} onChange={setSku} placeholder="SCR-13" />
                    <Field label={tr('stock.new.barcode', 'الباركود')} value={barcode} onChange={setBarcode} placeholder="6221031..." hint={tr('stock.new.barcode_hint', 'لو الصنف عليه باركود، اكتبه عشان تلاقيه بسرعة.')} />
                    <Field label={tr('stock.info.shelf', 'الرف')} value={shelf} onChange={setShelf} placeholder="A3" />
                    {store.ops.partners.suppliers.length > 0 ? (
                        <>
                            <p className="nq-label">{tr('stock.new.supplier_label', 'المورد')}</p>
                            <div className="nq-chips" role="tablist" aria-label={tr('stock.new.supplier_aria', 'مورد الصنف')}>
                                <button type="button" role="tab" aria-selected={!supplierId} className={!supplierId ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSupplierId('')}>
                                    {tr('stock.supplier.none', 'من غير مورد')}
                                </button>
                                {store.ops.partners.suppliers.map((row) => (
                                    <button key={row.id} type="button" role="tab" aria-selected={supplierId === row.id} className={supplierId === row.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSupplierId(row.id)}>
                                        {row.name}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : null}
                    <Field label={tr('stock.new.qty', 'الكمية اللي عندك')} value={newQty} onChange={setNewQty} inputMode="numeric" placeholder="4" />
                    <Field label={tr('stock.new.cost', 'تكلفة الوحدة (ج.م)')} value={newCost} onChange={setNewCost} inputMode="decimal" placeholder="1800" />
                    <Field label={tr('stock.new.price', 'سعر البيع (ج.م)')} value={newPrice} onChange={setNewPrice} inputMode="decimal" placeholder="2500" />
                    <Field label={tr('stock.new.min', 'حد التنبيه')} value={minQty} onChange={setMinQty} inputMode="numeric" placeholder="2" hint={tr('stock.new.min_hint', 'لما الكمية توصل للرقم ده، الصنف بيتحط في قائمة الطلب.')} />
                    <div className="nq-act">
                        <Btn
                            onClick={() => {
                                // التحقق هنا قبل أي نداء: الزرار اللي مابيعملش حاجة ولا
                                // بيقول حاجة أسوأ من رسالة تقول الناقص.
                                if (name.trim().length < 2) {
                                    setAddResult({ ok: false, text: tr('stock.new.need_name', 'اكتب اسم الصنف.') });
                                    return;
                                }
                                if (newQty.trim() && !Number.isFinite(Number(newQty))) {
                                    setAddResult({ ok: false, text: tr('stock.new.need_qty', 'الكمية لازم تكون رقم.') });
                                    return;
                                }
                                if (!newPrice.trim() || !(Number(newPrice) > 0)) {
                                    setAddResult({ ok: false, text: tr('stock.new.need_price', 'اكتب سعر بيع أكبر من صفر.') });
                                    return;
                                }
                                // محل على سيرفر: الصنف بيتعمل بـcreateItem عشان الحركة
                                // الافتتاحية تتكتب هناك معاه (qty = مجموع الحركات).
                                void (async () => {
                                    const session = await liveSession();
                                    const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
                                    if (session && shopId) {
                                        const created = await createItem(session, shopId, {
                                            name,
                                            price: Number(newPrice),
                                            qty: Number(newQty || 0),
                                            sku,
                                            minQty: Number(minQty || 0),
                                        });
                                        if ('error' in created) {
                                            setAddResult({ ok: false, text: created.error });
                                            return;
                                        }
                                    }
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
                                })();
                            }}
                        >
                            {tr('stock.new.submit', 'ضيف الصنف')}
                        </Btn>
                    </div>
                    <Note result={addResult} />
                    <p className="nq-fine">{tr('stock.new.note', 'لو الصنف دخل بفلوس، سجّل الشراء من كارت الصنف بعد ما تضيفه، عشان الخزينة تعرف الفلوس راحت فين.')}</p>
                </Panel>
            ) : (
                <p className="nq-fine">{tr('stock.cashier_note', 'إنت داخل كاشير: بتشوف الكميات وأسعار البيع، ومش بتشوف التكلفة ولا بتغيّر المخزون.')}</p>
            )}

            <Panel title={tr('stock.summary.title', 'ملخص المخزون')} sub={tr('stock.summary.sub', 'أرقام بتتحدث مع كل حركة.')}>
                <ul className="nq-list">
                    <li><span>{tr('stock.summary.cost', 'قيمة المخزون بتكلفة')}</span><b>{egp(stockValue(stock))} {tr('labels.money.unit', 'ج.م')}</b></li>
                    <li><span>{tr('stock.summary.retail', 'قيمته بسعر البيع')}</span><b>{egp(retailValue(stock))} {tr('labels.money.unit', 'ج.م')}</b></li>
                    <li><span>{tr('stock.summary.profit', 'الربح المتوقع لو اتباع كله')}</span><b>{egp(retailValue(stock) - stockValue(stock))} {tr('labels.money.unit', 'ج.م')}</b></li>
                    <li><span>{tr('stock.summary.low', 'أصناف تحت الحد')}</span><b>{num(low.length)}</b></li>
                </ul>
                <p className="nq-fine">{tr('stock.summary.note', 'الجهاز بيحفظ آخر ٩٠ حركة مخزون. الكميات نفسها بتفضل صح، لأن كل حركة بتتطبق على الكمية مباشرة.', { cap: num(90) })}</p>
            </Panel>
        </>
    );
}
