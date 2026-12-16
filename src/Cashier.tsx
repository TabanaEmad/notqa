import React, { useMemo, useState , useEffect} from 'react';
import { CopyButton } from './kit';
import { Btn, Field, Note, Panel, Table } from './ui';
import type { Result } from './ui';
import { CustomerCard, PrintCard, WhatsAppPreview, lastVisitText } from './Card';
import { findCustomers, formatTime, pointsFor, pointsLabel, stampFor, stampsLabel } from './lib/model';
import { PAY_KINDS, PAY_LABEL, egp, invoiceLabel, invoiceText, invoiceTotals } from './lib/ops';
import type { PayMethod } from './lib/ops';
import type { Store } from './store';
import { SUPABASE_KEY, SUPABASE_URL, liveSession } from './lib/supabase';
import {ensureLinkedShop, flushQueue, linkedShop, pendingSales, resolveCustomer, saleUploadProblem} from './lib/sync';
import { resolveShopId } from './serverShop';
import { itemQty, listItems } from './lib/inventoryApi';
import { findCustomerByPhone, listCustomers } from './lib/customersApi';
import { listRewards } from './lib/rewardsApi';
import type { ServerReward } from './lib/rewardsApi';
import type { CustomerRow } from './lib/customersApi';
import { CountUp } from './motion';
import { printReport } from './lib/report';
import { invoiceDoc } from './lib/docs';
import { serverInvoiceNumber } from './lib/invoiceNumbers';
import { NoteLines } from './Notes';
import { useLang } from './lib/lang';

type Line = { key: string; itemId?: string; name: string; qty: number; price: number };

let lineSeed = 0;
function newLine(name: string, price: number, itemId?: string): Line {
    lineSeed += 1;
    return { key: `ln-${lineSeed}`, itemId, name, qty: 1, price };
}

export function Cashier({ store, initialId, onDraft }: { store: Store; initialId?: string | null; onDraft?: (draft: { count: number; total: number } | null) => void }) {
    const { t, money, num, day: dayText, time: timeText } = useLang();
    // Points and stamps are counted by name in Arabic and by number elsewhere, so
    // the screen asks the dictionary rather than the Arabic-only helper.
    const pointsText = (n: number) =>
        n === 0
            ? t('labels.points.zero', 'من غير نقاط')
            : n === 1
              ? t('labels.points.one', 'نقطة واحدة')
              : n === 2
                ? t('labels.points.two', 'نقطتين')
                : n <= 10
                  ? t('labels.points.few', `${num(n)} نقاط`, { count: num(n) })
                  : t('labels.points.many', `${num(n)} نقطة`, { count: num(n) });
    const stampsText = (n: number) =>
        n === 0
            ? t('labels.stamps.zero', 'من غير أختام')
            : n === 1
              ? t('labels.stamps.one', 'ختم واحد')
              : n === 2
                ? t('labels.stamps.two', 'ختمين')
                : n <= 10
                  ? t('labels.stamps.few', `${num(n)} أختام`, { count: num(n) })
                  : t('labels.stamps.many', `${num(n)} ختم`, { count: num(n) });
    const { shop } = store.data;
    const canCost = store.can('stock.cost');

    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState<string | null>(initialId || null);
    const [guest, setGuest] = useState(false);
    const [view, setView] = useState<'invoice' | 'card' | 'print'>('invoice');

    const [lines, setLines] = useState<Line[]>([]);
    // أصناف المحل من السيرفر: البيع بيروح للسيرفر، فلازم يكون مربوط بصنف موجود
    // هناك — وإلا المخزون ماينقصش والبيعة تعدّي من غير مخزون.
    const [serverItems, setServerItems] = useState<{ id: string; name: string; price: number; qty: number; sku?: string; barcode?: string; shelf?: string }[]>([]);
    // البند الحر مش مسموح بالكتابة على طول: لازم يتفعّل بشكل صريح.
    const [freeLine, setFreeLine] = useState(false);
    const [itemQuery, setItemQuery] = useState('');
    const [customName, setCustomName] = useState('');
    const [customPrice, setCustomPrice] = useState('');
    const [discount, setDiscount] = useState('');
    // المدفوع دلوقتي. فاضي = الإجمالي (دفع كامل). أقل من الإجمالي = الباقي آجل
    // على العميل، وبيتسجل على الفاتورة وعلى السيرفر (p_paid).
    const [paidNow, setPaidNow] = useState('');
    const [method, setMethod] = useState<PayMethod>('cash');
    const [note, setNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [lastInvoice, setLastInvoice] = useState<string | null>(null);
    // After a cash sale the counter shows the change before anything else: what
    // was due, what was handed over, and what goes back. It is one screen, one
    // number, and it never waits for an animation to be correct.
    const [change, setChange] = useState<{ invoiceId: string; received: string } | null>(null);
    // رقم الفاتورة بييجي من السيرفر بعد الرفع. الشاشة لازم تسمعه، وإلا الإيصال
    // يفضل «معلّق» على فاتورة اترقّمت خلاص.
    const [, setNumberTick] = useState(0);
    useEffect(() => {
        const heard = () => {
            setNumberTick((value) => value + 1);
            // جملة النجاح اللي تحت الإيصال اتكتبت وقت البيع وفيها «معلّق». أول ما
            // رقم السيرفر يوصل، بنكتبه هو — الشاشة والمطبوع رقم واحد.
            setResult((current) => {
                if (!current || !current.ok || !lastInvoice) return current;
                const number = serverInvoiceNumber(lastInvoice);
                if (!number || !current.text.includes('معلّق')) return current;
                return { ...current, text: current.text.replace('معلّق', number) };
            });
        };
        window.addEventListener('notqa:invoice-number', heard);
        return () => window.removeEventListener('notqa:invoice-number', heard);
    }, [lastInvoice]);

    const [voidReason, setVoidReason] = useState('');
    const [showVoid, setShowVoid] = useState(false);
    const [voidResult, setVoidResult] = useState<Result | null>(null);
    const [redeemResult, setRedeemResult] = useState<Result | null>(null);

    // عملاء السيرفر: الكاشير على جهاز جديد مش عنده دفتر الجهاز، والعميل الحقيقي
    // موجود على السيرفر بس. البحث لازم يقرا الاتنين، وإلا مفيش نقاط ولا أختام
    // لأي حد مسجّل من جهاز تاني.
    const [serverPeople, setServerPeople] = useState<CustomerRow[]>([]);
    // مكافآت المحل من السيرفر: القايمة اللي بتتعرض هي اللي موجودة هناك فعلاً.
    const [serverRewards, setServerRewards] = useState<ServerReward[] | null>(null);
    const [rewardNote, setRewardNote] = useState('');
    // المكافأة اللي الكاشير اختارها. مفيش خصم دلوقتي: الخصم بيحصل مع حفظ
    // الفاتورة على السيرفر، عشان لو الفاتورة اتلغت أو اترجعت النقاط ترجع.
    const [pickedReward, setPickedReward] = useState<ServerReward | null>(null);
    const [serverPick, setServerPick] = useState<{ text: string } | null>(null);
    // عميل بنفس الموبايل على السيرفر: بنوقف وننسأل قبل ما نعمل كود تاني.
    const [dupFound, setDupFound] = useState<{ id: string; code: string; name: string; phone: string } | null>(null);

    const [quickName, setQuickName] = useState('');
    const [quickPhone, setQuickPhone] = useState('');
    const [quickBirthday, setQuickBirthday] = useState('');
    const [quickResult, setQuickResult] = useState<Result | null>(null);

    const matches = useMemo(() => findCustomers(store.data.customers, query).slice(0, 6), [store.data.customers, query]);
    // اللي على السيرفر ومش على الجهاز. اللي على الجهاز فوق، والباقي هنا.
    const serverMatches = useMemo(() => {
        const q = query.trim().toLowerCase();
        const digits = q.replace(/\D/g, '');
        const known = (row: CustomerRow) =>
            store.data.customers.some(
                (local) => local.code.toUpperCase() === (row.code || '').toUpperCase() || (row.phone && local.phone === row.phone),
            );
        const pool = serverPeople.filter((row) => !known(row));
        if (!q) return store.data.customers.length === 0 ? pool.slice(0, 5) : [];
        return pool
            .filter((row) => {
                const phone = String(row.phone || '').replace(/\D/g, '');
                const byName = String(row.name || '').toLowerCase().includes(q);
                const byCode = String(row.code || '').toLowerCase().includes(q);
                const byPhone = digits.length >= 3 && phone.includes(digits);
                return byName || byCode || byPhone;
            })
            .slice(0, 6);
    }, [serverPeople, query, store.data.customers]);
    const itemMatches = useMemo(() => {
        const q = itemQuery.trim();
        const pool = serverItems.length > 0 ? serverItems : store.ops.stock.items;
        if (!q) return pool.slice(0, 5);
        const upper = q.toUpperCase();
        return pool.filter((item) => item.name.includes(q) || item.sku.toUpperCase().includes(upper) || (item.barcode || '').includes(q)).slice(0, 6);
    }, [store.ops.stock.items, serverItems, itemQuery]);

    const customer = store.data.customers.find((item) => item.id === selected) || null;
    const balance = customer ? store.balance(customer.id) : null;
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            try {
                const rewards = await listRewards(session, shopId);
                if (alive) {
                    if ('error' in rewards) setRewardNote(rewards.error);
                    else setServerRewards(rewards.rewards);
                }
            } catch (error) {
                console.warn('rewards', error);
            }
            try {
                const people = await listCustomers(session, shopId, { limit: 500 });
                if (!alive) return;
                if ('error' in people) setServerPick({ text: people.error });
                else setServerPeople(people.customers);
            } catch (error) {
                console.warn('customers', error);
            }
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            try {
                const answer = await listItems(session, shopId);
                if (!alive || 'error' in answer) return;
                setServerItems(answer.items.map((row) => ({ id: row.id, name: row.name, price: Number(row.price) || 0, qty: Number(row.qty) || 0, sku: row.sku, shelf: '' })));
            } catch (error) {
                console.warn('inventory_items', error);
            }
        })();
        return () => {
            alive = false;
        };
    }, []);

    // قيمة المكافأة بالفلوس = النقاط × قيمة النقطة عند المحل. لازم تدخل في الخصم
    // اللي بيروح مع الفاتورة للسيرفر: `create_invoice_redeem` بتخصم النقاط بس،
    // والفلوس بتيجي من `p_discount` — من غيرها العميل بيدفع كامل ويفقد نقاطه.
    const rewardMoney = pickedReward && pickedReward.costPoints > 0
        ? Math.round(pickedReward.costPoints * Number(shop.pointValueEgp || 0) * 100) / 100
        : 0;
    const typedDiscount = Number(discount.replace(/,/g, '')) || 0;
    const saleDiscount = Math.round((typedDiscount + rewardMoney) * 100) / 100;
    const totals = invoiceTotals(lines, saleDiscount);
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
    // جملة النجاح بتتقري وقت الرندر: أول ما رقم السيرفر يوصل، «معلّق» بتبقى الرقم
    // نفسه — الشاشة والمطبوع رقم واحد، من غير ما نستنى حدث.
    const shownResult = result && result.ok && invoice && result.text.includes('معلّق')
        ? { ...result, text: result.text.replace('معلّق', invoiceLabel(invoice)) }
        : result;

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

    // عميل السيرفر بينزل نسخة على الجهاز بنفس الكود، وبعدها البيع بياخد مساره
    // العادي (نقاط وأختام وخزينة ومخزون).
    function pickServer(row: CustomerRow) {
        const made = store.importCustomer({ serverId: row.id, name: row.name, phone: row.phone, code: row.code, points: row.points, stamps: row.stamps });
        if (!made.ok || !made.ref) {
            setServerPick({ text: made.text || t('cashier.server.import_failed', 'العميل ده ماقدرش ينزل على الجهاز. جرّب تاني.') });
            return;
        }
        setServerPick(null);
        pick(made.ref);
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

    async function submit() {
        // بند مكتوب بالإيد = بند مش من المخزن: بيتباع ومش بيخصم من الرف. لازم
        // الراجل يقول إنه عارف ده قبل ما الفاتورة تتكتب.
        if (lines.some((line) => !line.itemId)) {
            if (!window.confirm(t('cashier.free_confirm', 'الفاتورة فيها بند مش مربوط بالمخزن، مش هيخصم منه. متأكد؟'))) return;
        }
        // صنف السيرفر: الكمية بتتسأل السيرفر نفسه، مش مخزون الجهاز. القايمة اللي
        // الكاشير اختار منها والتحقق لازم يكونوا من نفس المصدر.
        const serverIds = lines.map((line) => line.itemId).filter((id): id is string => Boolean(id) && !store.ops.stock.items.some((row) => row.id === id));
        if (serverIds.length > 0) {
            const live = await liveSession();
            const shopId = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!live || !shopId) {
                setResult({ ok: false, text: t('cashier.need_server', 'الصنف ده على السيرفر، ومحتاج تسجيل دخول عشان الكمية تتحقق.') });
                return;
            }
            for (const itemId of Array.from(new Set(serverIds))) {
                const need = lines.filter((line) => line.itemId === itemId).reduce((sum, line) => sum + line.qty, 0);
                const answer = await itemQty(live, shopId, itemId);
                if ('error' in answer) {
                    setResult({ ok: false, text: answer.error });
                    return;
                }
                if (need > answer.qty) {
                    const name = lines.find((line) => line.itemId === itemId)?.name || '';
                    setResult({ ok: false, text: t('cashier.stock_short', 'المتاح من {item} {qty} بس.', { item: name, qty: num(answer.qty) }) });
                    return;
                }
            }
        }
        const typedPaid = Number(paidNow.replace(/,/g, ''));
        const paid = paidNow.trim() === '' ? undefined : Math.max(0, Math.round((Number.isFinite(typedPaid) ? typedPaid : 0) * 100) / 100);
        const outcome = store.sell({
            customerId: guest ? null : selected,
            rewardId: pickedReward ? pickedReward.id : undefined,
            lines: lines.map((line) => ({ itemId: line.itemId, name: line.name, qty: line.qty, price: line.price })),
            discount: saleDiscount,
            method,
            note,
            paid,
        });
        // الاستبدال بيتخصم على السيرفر مع الفاتورة (`create_invoice_redeem`).
        // مفيش خصم محلي ومفيش رسالة نجاح قبل ما الـrpc يرجع: الشاشة كانت
        // بتقول «تم استبدال» والسيرفر لسه ما شافش حاجة، فالنقاط كانت بتتحسب
        // مرتين — مرة محليًا ومرة من الفاتورة.
        if (outcome.ok && pickedReward && customer) {
            const live = await liveSession();
            if (!live) {
                setRedeemResult({
                    ok: false,
                    text: t('cashier.redeem.needs_server', 'الاستبدال بيتخصم على السيرفر — سجّل دخول الأول. الفاتورة محفوظة على الجهاز وهتترفع أول ما تدخل.'),
                });
            } else {
                await flushQueue(live);
                const rejected = outcome.ref ? saleUploadProblem(outcome.ref) : undefined;
                const waiting = pendingSales().some((row) => row.localInvoiceId === outcome.ref);
                setRedeemResult(
                    rejected ? { ok: false, text: rejected } : waiting
                        ? {
                              ok: false,
                              text: t('cashier.redeem.not_yet', 'الفاتورة لسه ماوصلتش للسيرفر، فالمكافأة لسه مااتخصمتش. هتترفع لوحدها، وبص على طابور السيرفر لو التأخير طال.'),
                          }
                        : {
                              ok: true,
                              text: t('cashier.redeem.done_server', 'الفاتورة اتسجلت على السيرفر والمكافأة اتخصمت من رصيده هناك.'),
                          },
                );
            }
            setPickedReward(null);
        }
        // وانت أوفلاين: الفاتورة على الجهاز بس، والكاشير لازم يعرف ده مش يفكرها
        // وصلت السيرفر.
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setResult(outcome.ok && offline
            ? { ...outcome, text: `${outcome.text} ${t('cashier.offline_note', 'الفاتورة اتسجلت على الجهاز، وهتترفع للسيرفر أول ما النت يرجع.')}` }
            : outcome);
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

    // التسجيل التاني بنفس الموبايل مش بيتعمل بصمت: بنسأل الأول، وبنعرض العميل
    // اللي موجود أصلاً عشان يتفتح بدل ما يتكرر بكود تاني.
    async function quickAdd(force = false) {
        setDupFound(null);
        if (!force) {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (session && shopId) {
                const found = await findCustomerByPhone(session, shopId, quickPhone);
                if ('error' in found) {
                    setQuickResult({ ok: false, text: found.error });
                    return;
                }
                if (found.customer) {
                    setDupFound(found.customer);
                    return;
                }
            }
        }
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
                <Panel
                    title={t('cashier.change.title', 'الباقي')}
                    sub={paid ? t('cashier.change.sub_invoice', `فاتورة ${invoiceLabel(paid)} · ${paid.customerName || 'زائر'}`, { invoice: invoiceLabel(paid), customer: paid.customerName || t('cashier.who.guest', 'زائر من غير كارت') }) : t('cashier.change.sub_saved', 'فاتورة اتسجلت.')}
                >
                    <div className="nq-change">
                        <div className="nq-change-line">
                            <span>{t('cashier.change.due', 'المطلوب')}</span>
                            <b>{money(due)}</b>
                        </div>
                        <Field
                            label={t('cashier.change.received', 'المستلم من العميل (ج.م)')}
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
                            <span>{enough ? t('cashier.change.back', 'الباقي للعميل') : t('cashier.change.short', 'ناقص')}</span>
                            <b>
                                <CountUp value={Math.abs(back)} ms={200} format={(value) => num(Math.round(value))} />
                                <i>{t('labels.money.unit', 'ج.م')}</i>
                            </b>
                        </div>
                        {freshBalance ? (
                            <p className="nq-fine">
                                {t('cashier.change.balance_after', `رصيده بقى ${pointsText(freshBalance.points)} و${stampsText(freshBalance.stamps)}.`, { points: pointsText(freshBalance.points), stamps: stampsText(freshBalance.stamps) })}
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
                            {t('cashier.change.done', 'تم')}
                        </Btn>
                        {paid ? (
                            <Btn kind="ghost" onClick={() => printReport(invoiceDoc(store, paid))}>
                                {t('cashier.change.print', 'اطبع الإيصال')}
                            </Btn>
                        ) : null}
                    </div>
                    <Note result={shownResult} />
                </Panel>
            </>
        );
    }

    // ---------- no customer yet ----------
    if (!customer && !guest) {
        return (
            <>
                <Panel
                    title={t('cashier.pick.title', 'الكاشير')}
                    sub={t('cashier.pick.sub', 'امسح كارت العميل بكاميرا الموبايل، أو دوّر بالاسم أو بآخر ٤ أرقام من موبايله أو بكود العميل. لو العميل مش معاه كارت، سجّل الفاتورة كزائر.')}
                >
                    <Field
                        label={t('cashier.pick.search', 'بحث عن عميل')}
                        value={query}
                        onChange={setQuery}
                        placeholder={t('cashier.pick.search_placeholder', 'اسم، آخر ٤ أرقام، أو كود')}
                        inputMode="text"
                    />
                    <ul className="nq-pick">
                        {matches.map((item) => {
                            const bal = store.balance(item.id);
                            return (
                                <li key={item.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => pick(item.id)}>
                                        <span>
                                            <b>{item.name}</b>
                                            <i>{item.phone.slice(-4)} · {item.code} · {lastVisitText(store, item, t, num)}</i>
                                        </span>
                                        <span className="nq-pick-bal">
                                            {pointsText(bal.points)} · {stampsText(bal.stamps)}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                    <ul className="nq-pick">
                        {serverMatches.map((row) => (
                            <li key={row.id}>
                                <button type="button" className="nq-pick-row" onClick={() => pickServer(row)}>
                                    <span>
                                        <b>{row.name}</b>
                                        <i>
                                            {String(row.phone || '').slice(-4)} · {row.code} · {t('cashier.pick.from_server', 'من السيرفر')}
                                        </i>
                                    </span>
                                    <span className="nq-pick-bal">
                                        {pointsText(row.points)} · {stampsText(row.stamps)}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                    {serverPick ? <p className="nq-sub">{serverPick.text}</p> : null}
                    {matches.length === 0 && serverMatches.length === 0 ? (
                        <p className="nq-sub">
                            {t('cashier.pick.not_found', 'مفيش عميل بالاسم أو الكود أو الرقم ده — دوّرنا في السيرفر كمان. سجّله من هنا في نفس الشاشة، أو سجّل الفاتورة كزائر.')}
                        </p>
                    ) : null}

                    <div className="nq-act nq-act-row">
                        <Btn
                            kind="ghost"
                            onClick={() => {
                                setGuest(true);
                                setView('invoice');
                                resetSale();
                            }}
                        >
                            {t('cashier.pick.guest', 'فاتورة زائر من غير كارت')}
                        </Btn>
                    </div>
                    <p className="nq-fine">{t('cashier.pick.guest_note', 'فاتورة الزائر بتتسجل في الخزينة والمخزون زي أي فاتورة، بس مش بتاخد نقاط ولا أختام.')}</p>
                </Panel>

                <Panel title={t('cashier.new.title', 'عميل جديد')} sub={t('cashier.new.sub', 'الاسم والموبايل بس، وتاريخ الميلاد لو حبيت — بيفتحلك قايمة أعياد الميلاد بعد كده.')}>
                    <Field label={t('cashier.new.name', 'الاسم')} value={quickName} onChange={setQuickName} placeholder={t('cashier.new.name_placeholder', 'مثال: منى حسن')} />
                    <Field label={t('cashier.new.phone', 'الموبايل')} value={quickPhone} onChange={setQuickPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                    <Field
                        label={t('cashier.new.birthday', 'تاريخ الميلاد (اختياري)')}
                        value={quickBirthday}
                        onChange={setQuickBirthday}
                        placeholder={t('cashier.new.birthday_placeholder', '14-03')}
                        hint={t('cashier.new.birthday_hint', 'يوم-شهر، أو ١٩٩٧-٠٣-١٤ لو عايز السن.')}
                    />
                    {dupFound ? (
                        <div className="nq-act">
                            <p className="nq-sub">
                                {t('cashier.new.dup', 'فيه عميل بنفس الرقم بالفعل: {name} (كود {code}). تحب تفتحه ولا تسجّل واحد جديد؟', { name: dupFound.name || '—', code: dupFound.code || '—' })}
                            </p>
                            <Btn
                                kind="ghost"
                                onClick={() => {
                                    const made = store.importCustomer({ serverId: dupFound.id, name: dupFound.name, phone: dupFound.phone, code: dupFound.code });
                                    if (!made.ok || !made.ref) {
                                        setQuickResult({ ok: false, text: made.text || '' });
                                        return;
                                    }
                                    setDupFound(null);
                                    setQuickResult(null);
                                    setQuickName('');
                                    setQuickPhone('');
                                    setQuickBirthday('');
                                    setQuery('');
                                    pick(made.ref);
                                }}
                            >
                                {t('cashier.new.dup_open', 'افتح العميل الموجود')}
                            </Btn>
                            <Btn kind="ghost" onClick={() => { void quickAdd(true); }}>
                                {t('cashier.new.dup_force', 'سجّل واحد جديد رغم كده')}
                            </Btn>
                            <Btn kind="ghost" onClick={() => setDupFound(null)}>
                                {t('cashier.new.dup_cancel', 'خلاص، بلاش')}
                            </Btn>
                        </div>
                    ) : (
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={() => { void quickAdd(); }} disabled={!quickName.trim() || !quickPhone.trim()}>{t('cashier.new.submit', 'سجّله وابدأ الفاتورة')}</Btn>
                        </div>
                    )}
                    <Note result={quickResult} />
                    <p className="nq-fine">{t('cashier.new.note', 'التسجيل بياخد ١٠ ثواني. الموافقة على رسايل واتساب بتتسجل معاه، وتقدر تلغيها من ملف العميل.')}</p>
                </Panel>
            </>
        );
    }

    const who = customer ? customer.name : t('cashier.who.guest', 'زائر من غير كارت');

    return (
        <>
            <div className="nq-bar">
                <div>
                    <p className="nq-name">{who}</p>
                    <p className="nq-sub">
                        {customer
                            ? t('cashier.customer_line', `${customer.phone} · كود ${customer.code} · ${lastVisitText(store, customer, t, num)}`, {
                                  phone: customer.phone,
                                  code: customer.code,
                                  last: lastVisitText(store, customer, t, num),
                              })
                            : t('cashier.who.guest_note', 'فاتورة من غير كارت: مفيش نقاط ولا أختام')}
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
                    {t('cashier.who.change', 'غيّر العميل')}
                </Btn>
            </div>

            {customer ? (
                <div className="nq-switch nq-switch-three" role="tablist" aria-label={t('cashier.tabs.label', 'شاشة الكاشير')}>
                    <button type="button" role="tab" aria-selected={view === 'invoice'} className={view === 'invoice' ? 'is-on' : ''} onClick={() => setView('invoice')}>
                        {t('cashier.tab.invoice', 'فاتورة')}
                    </button>
                    <button type="button" role="tab" aria-selected={view === 'card'} className={view === 'card' ? 'is-on' : ''} onClick={() => setView('card')}>
                        {t('cashier.tab.card', 'كارت العميل')}
                    </button>
                    <button type="button" role="tab" aria-selected={view === 'print'} className={view === 'print' ? 'is-on' : ''} onClick={() => setView('print')}>
                        {t('cashier.tab.print', 'كارت للطباعة')}
                    </button>
                </div>
            ) : null}

            {view === 'invoice' ? (
                <>
                    {invoice ? (
                        <Panel
                            title={t('cashier.receipt.title', `إيصال ${invoiceLabel(invoice)}`, { invoice: invoiceLabel(invoice) })}
                            sub={t('cashier.receipt.sub', `${timeText(invoice.at)} · ${t(`labels.pay.${invoice.method}`, PAY_LABEL[invoice.method])} · الكاشير ${invoice.by}`, {
                                time: timeText(invoice.at),
                                method: t(`labels.pay.${invoice.method}`, PAY_LABEL[invoice.method]),
                                cashier: invoice.by,
                            }) + (invoice.voidedAt ? ` · ${t('cashier.receipt.voided_tag', 'ملغية')}` : '')}
                        >
                            <Table
                                head={[t('cashier.table.item', 'الصنف'), t('cashier.table.qty', 'الكمية'), t('cashier.table.price', 'السعر'), t('cashier.table.total', 'الإجمالي')]}
                                rows={invoice.lines.map((line) => [line.name, num(line.qty), money(line.price), money(line.qty * line.price)])}
                            />
                            <ul className="nq-list">
                                <li><span>{t('cashier.sum.subtotal', 'المجموع')}</span><b>{money(invoice.subtotal)}</b></li>
                                {invoice.discount > 0 ? <li><span>{t('cashier.sum.discount', 'خصم')}</span><b>−{money(invoice.discount)}</b></li> : null}
                                <li><span>{t('cashier.sum.paid_total', 'الإجمالي المدفوع')}</span><b>{money(invoice.total)}</b></li>
                                <li><span>{t('cashier.sum.method', 'طريقة الدفع')}</span><b>{t(`labels.pay.${invoice.method}`, PAY_LABEL[invoice.method])}</b></li>
                            </ul>
                            <div className="nq-act nq-act-row">
                                <CopyButton text={invoiceText(invoice, shop.name, shop.invoiceFooter || '', customer ? customer.code : undefined)} label={t('cashier.receipt.copy', 'انسخ الإيصال')} />
                                <Btn kind="ghost" small onClick={resetSale}>{t('cashier.receipt.new', 'فاتورة جديدة')}</Btn>
                            </div>
                            {invoice.voidedAt ? (
                                <p className="nq-note is-err">{t('cashier.void.was_voided', `الفاتورة دي اتلغت: ${invoice.voidReason}`, { reason: invoice.voidReason })}</p>
                            ) : (
                                <>
                                    <div className="nq-act nq-act-row">
                                        <Btn kind="ghost" small onClick={() => setShowVoid(!showVoid)}>
                                            {showVoid ? t('cashier.void.close', 'اقفل الإلغاء') : t('cashier.void.open', 'إلغاء الفاتورة')}
                                        </Btn>
                                    </div>
                                    {showVoid ? (
                                        <div className="nq-quick">
                                            <Field
                                                label={t('cashier.void.reason', 'سبب الإلغاء')}
                                                value={voidReason}
                                                onChange={setVoidReason}
                                                placeholder={t('cashier.void.reason_placeholder', 'العميل رجع البضاعة')}
                                            />
                                            <div className="nq-act">
                                                <Btn
                                                    onClick={() => {
                                                        if (!voidReason.trim()) {
                                                            setVoidResult({ ok: false, text: t('cashier.void.need_reason', 'اكتب سبب الإرجاع الأول.') });
                                                            return;
                                                        }
                                                        setVoidResult(store.voidInvoice(invoice.id, voidReason));
                                                    }}
                                                >
                                                    {t('cashier.void.confirm', 'أيوه، الغِ الفاتورة')}
                                                </Btn>
                                            </div>
                                            <p className="nq-fine">{t('cashier.void.note', 'الإلغاء بيرجّع النقاط والأختام، وبيكتب حركة عكسية في الخزينة، وبيرجّع البضاعة للمخزون. الفاتورة والأصل بيفضلوا مكتوبين.')}</p>
                                            <Note result={voidResult} />
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </Panel>
                    ) : null}

                    <Panel
                        title={t('cashier.new_invoice.title', 'فاتورة جديدة')}
                        sub={t('cashier.new_invoice.sub', `نقطة لكل ${num(shop.pointsPerEgp)} جنيه، وختم لكل زيارة ${num(shop.stampMinEgp)} جنيه أو أكتر.`, {
                            per: num(shop.pointsPerEgp),
                            min: num(shop.stampMinEgp),
                        })}
                    >
                        <Field
                            label={t('cashier.find_item', 'دوّر على صنف في المخزون')}
                            value={itemQuery}
                            onChange={setItemQuery}
                            placeholder={t('cashier.find_item_placeholder', 'اسم الصنف أو الكود')}
                        />
                        <ul className="nq-pick">
                            {itemMatches.map((item) => (
                                <li key={item.id}>
                                    <button type="button" className="nq-pick-row" onClick={() => addItem(item.id, item.name, item.price)} disabled={item.qty <= 0}>
                                        <span>
                                            <b>{item.name}</b>
                                            <i>
                                                {item.sku || t('cashier.item.no_sku', 'من غير كود')} · {t('cashier.item.available', `${num(item.qty)} متاح`, { qty: num(item.qty) })}
                                                {item.shelf ? ` · ${t('cashier.item.shelf', `رف ${item.shelf}`, { shelf: item.shelf })}` : ''}
                                            </i>
                                        </span>
                                        <span className="nq-pick-bal">{money(item.price)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {itemMatches.length === 0 ? <p className="nq-sub">{t('cashier.item.none', 'مفيش صنف بالاسم ده في المخزون. تقدر تكتبه بإيدك تحت.')}</p> : null}

                        {lines.length > 0 ? (
                            <div className="nq-lines">
                                {lines.map((line) => (
                                    <div className="nq-line" key={line.key}>
                                        <div className="nq-line-main">
                                            <b>{line.name}</b>
                                            <i>{line.itemId ? t('cashier.line.from_stock', 'من المخزون') : t('cashier.line.free', 'بند حر — مش من المخزن')}</i>
                                        </div>
                                        <div className="nq-line-qty">
                                            <button type="button" aria-label={t('cashier.line.decrease', 'قلل الكمية')} onClick={() => step(line.key, -1)}>−</button>
                                            <span>{num(line.qty)}</span>
                                            <button type="button" aria-label={t('cashier.line.increase', 'زود الكمية')} onClick={() => step(line.key, 1)}>+</button>
                                        </div>
                                        <label className="nq-line-price">
                                            <span>{t('cashier.line.price', 'السعر')}</span>
                                            <input value={String(line.price)} inputMode="decimal" onChange={(event) => setPrice(line.key, event.target.value)} />
                                        </label>
                                        <b className="nq-line-total">{money(line.qty * line.price)}</b>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="nq-sub">{t('cashier.lines.empty', 'الفاتورة فاضية. اضغط على صنف فوق، أو اكتب بند تحت.')}</p>
                        )}

                        <div className="nq-quick">
                            <p className="nq-label">{t('cashier.custom.label', 'بند من غير مخزون (خدمة، تركيب، منتج مش مسجل)')}</p>
                            <label className="nq-fine" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                <input type="checkbox" checked={freeLine} onChange={(event) => setFreeLine(event.target.checked)} />
                                {t('cashier.free.toggle', 'بند حر (مش من المخزن) — هيتباع من غير ما ينقص من الرف')}
                            </label>
                            {freeLine ? null : <p className="nq-fine">{t('cashier.free.hint', 'اختار الصنف من القايمة فوق عشان المخزون ينقص. البند الحر للخدمات والتركيب بس.')}</p>}
                            {freeLine ? (
                                <Field label={t('cashier.custom.name', 'الاسم')} value={customName} onChange={setCustomName} placeholder={t('cashier.custom.name_placeholder', 'تركيب سكرينة')} />
                            ) : null}
                            {freeLine ? (
                                <>
                                    <Field
                                        label={t('cashier.custom.price', 'السعر (ج.م)')}
                                        value={customPrice}
                                        onChange={setCustomPrice}
                                        inputMode="decimal"
                                        placeholder={num(50)}
                                        onEnter={addCustom}
                                    />
                                    <div className="nq-act">
                                        <Btn kind="ghost" small onClick={addCustom} disabled={!customName.trim() || !customPrice}>
                                            {t('cashier.custom.add', 'ضيف البند')}
                                        </Btn>
                                    </div>
                                </>
                            ) : null}
                        </div>

                        <Field
                            label={t('cashier.discount', 'خصم (ج.م)')}
                            value={discount}
                            onChange={setDiscount}
                            inputMode="decimal"
                            placeholder={num(0)}
                            hint={t('cashier.discount_hint', 'الخصم بيقلل الإجمالي، والنقاط بتتحسب على اللي اتدفع بعد الخصم.')}
                        />
                        <Field
                            label={t('cashier.note', 'ملاحظة على الفاتورة (اختياري)')}
                            value={note}
                            onChange={setNote}
                            placeholder={t('cashier.note_placeholder', 'اتفقنا على التركيب بكرة')}
                        />

                        <Field
                            label={t('cashier.paid_now', 'المدفوع دلوقتي (فاضي = كامل)')}
                            value={paidNow}
                            onChange={setPaidNow}
                            inputMode="decimal"
                            placeholder={num(totals.total)}
                            hint={t('cashier.paid_now_hint', 'لو العميل دفع جزء، اكتبه هنا. الباقي بيتسجل آجل على العميل وبيبان في كشفه.')}
                        />
                        <p className="nq-label">{t('cashier.method', 'طريقة الدفع')}</p>
                        <div className="nq-switch nq-switch-three" role="tablist" aria-label={t('cashier.method', 'طريقة الدفع')}>
                            {PAY_KINDS.map((kind) => (
                                <button key={kind} type="button" role="tab" aria-selected={method === kind} className={method === kind ? 'is-on' : ''} onClick={() => setMethod(kind)}>
                                    {t(`labels.pay.${kind}`, PAY_LABEL[kind])}
                                </button>
                            ))}
                        </div>

                        <ul className="nq-list">
                            <li><span>{t('cashier.sum.subtotal', 'المجموع')}</span><b>{money(totals.subtotal)}</b></li>
                            <li><span>{t('cashier.sum.discount', 'خصم')}</span><b>−{money(Math.max(0, totals.subtotal - totals.total))}</b></li>
                            {rewardMoney > 0 ? (
                                <li>
                                    <span>{t('cashier.sum.reward', 'مكافأة {name}', { name: pickedReward ? pickedReward.name : '' })}</span>
                                    <b>−{money(rewardMoney)}</b>
                                </li>
                            ) : null}
                            <li>
                                <span>{t('cashier.sum.total', 'الإجمالي')}</span>
                                <b>
                                    <CountUp value={totals.total} ms={400} format={(value) => num(Math.round(value * 100) / 100)} />
                                    {' '}
                                    {t('labels.money.unit', 'ج.م')}
                                </b>
                            </li>
                            {customer ? (
                                <>
                                    <li>
                                        <span>{t('cashier.sum.earn', 'هياخد')}</span>
                                        <b>
                                            {pointsText(points)} {stamps ? t('cashier.sum.stamp', 'وختم') : ''}
                                        </b>
                                    </li>
                                    <li>
                                        <span>{t('cashier.sum.balance_after', 'رصيده بعد الفاتورة')}</span>
                                        <b>
                                            {pointsText((balance ? balance.points : 0) + points)} و
                                            {stampsText((balance ? balance.stamps : 0) + stamps)}
                                        </b>
                                    </li>
                                </>
                            ) : (
                                <li><span>{t('cashier.sum.points', 'النقاط')}</span><b>{t('cashier.sum.guest_points', 'زائر: مفيش نقاط')}</b></li>
                            )}
                        </ul>

                        <div className="nq-act">
                            {/* فاتورة استبدال: البضاعة اتاخدت بالنقاط، فالإجمالي ٠
                                ومع ذلك لازم تتسجل — الخصم هو المكافأة. */}
                            <Btn onClick={() => void submit()} disabled={lines.length === 0 || (totals.total <= 0 && !pickedReward)}>
                                {t('cashier.submit', `سجّل الفاتورة (${money(totals.total)})`, { total: num(totals.total) })}
                            </Btn>
                        </div>
                        <Note result={shownResult} />
                        <p className="nq-fine">{t('cashier.submit_note', 'الفاتورة بتتكتب مرة واحدة: إيصال بتفاصيل الأصناف، وحركة في الخزينة بطريقة الدفع، وحركة في المخزون لكل صنف، ونقاط العميل لو معاه كارت. لو الكاشير داس مرتين، نفس الفاتورة للعميل نفسه خلال دقيقة ونص بتترفض.')}</p>
                    </Panel>

                    {customer ? (
                        <Panel
                            title={t('cashier.redeem.title', 'استبدال مكافأة')}
                            sub={t('cashier.redeem.sub', `رصيده دلوقتي ${pointsText(balance ? balance.points : 0)} و${stampsText(balance ? balance.stamps : 0)}.`, {
                                points: pointsText(balance ? balance.points : 0),
                                stamps: stampsText(balance ? balance.stamps : 0),
                            })}
                        >
                            {serverRewards !== null && serverRewards.length === 0 ? (
                                <p className="nq-sub">{t('cashier.redeem.none', 'مفيش مكافآت متعرّفة على المحل — اعملها الأول من تاب المكافآت.')}</p>
                            ) : null}
                            {rewardNote ? <p className="nq-sub">{rewardNote}</p> : null}
                            <ul className="nq-rewards">
                                {(serverRewards && serverRewards.length > 0 ? serverRewards : store.data.rewards).map((reward) => {
                                    const byStamps = reward.costStamps > 0;
                                    const enough = byStamps ? (balance ? balance.stamps : 0) >= reward.costStamps : (balance ? balance.points : 0) >= reward.costPoints;
                                    const need = byStamps
                                        ? stampsText(reward.costStamps - (balance ? balance.stamps : 0))
                                        : pointsText(reward.costPoints - (balance ? balance.points : 0));
                                    return (
                                        <li key={reward.id} className={enough ? 'is-ok' : ''}>
                                            <div>
                                                <p className="nq-name">{reward.name}</p>
                                                <p className="nq-sub">
                                                    {byStamps
                                                        ? t('cashier.redeem.stamps', `${num(reward.costStamps)} أختام`, { count: num(reward.costStamps) })
                                                        : t('cashier.redeem.points', `${num(reward.costPoints)} نقطة`, { count: num(reward.costPoints) })}
                                                </p>
                                            </div>
                                            {enough ? (
                                                <Btn
                                                    small
                                                    kind={pickedReward && pickedReward.id === reward.id ? 'teal' : 'ghost'}
                                                    onClick={() => setPickedReward(pickedReward && pickedReward.id === reward.id ? null : { id: reward.id, name: reward.name, costPoints: reward.costPoints, costStamps: reward.costStamps })}
                                                >
                                                    {pickedReward && pickedReward.id === reward.id ? t('cashier.redeem.picked', 'مختارة — هتتخصم عند الحفظ') : t('cashier.redeem.pick', 'استبدل')}
                                                </Btn>
                                            ) : (
                                                <span className="nq-need">{t('cashier.redeem.need', `فاضل ${need}`, { need })}</span>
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
                            {t('cashier.cost_note', `تكلفة البنود في الفاتورة دي ${money(lines.reduce((sum, line) => {
                                const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                return sum + line.qty * (item ? item.cost : 0);
                            }, 0))}، والفرق قبل الخصم ${money(lines.reduce((sum, line) => {
                                const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                return sum + line.qty * line.price - line.qty * (item ? item.cost : 0);
                            }, 0))}. الرقم ده لصاحب المحل بس.`, {
                                cost: money(lines.reduce((sum, line) => {
                                    const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                    return sum + line.qty * (item ? item.cost : 0);
                                }, 0)),
                                margin: money(lines.reduce((sum, line) => {
                                    const item = line.itemId ? store.ops.stock.items.find((row) => row.id === line.itemId) : null;
                                    return sum + line.qty * line.price - line.qty * (item ? item.cost : 0);
                                }, 0)),
                            })}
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
                    <Panel title={t('cashier.print.title', 'الطباعة')} sub={t('cashier.print.sub', 'الشكل ده هو نفسه اللي في ملف الكروت المطبوع.')}>
                        <p className="nq-sub">{t('cashier.print.p1', 'الصفحة دي مش بتفتح نافذة طباعة، فالكروت بتتطبع من ملف PDF جاهز على مقاس A٤، ٨ كروت في الصفحة. الكود المربع في الكارت هو نفسه اللي هنا، بيفتح على العميل ده لما الكاشير يمسحه.')}</p>
                        <p className="nq-fine">{t('cashier.print.p2', 'الكارت المطبوع فيه اسم المحل، كود العميل، والكود المربع. مفيش رقم موبايل ولا رصيد، فلو الكارت ضاع مش بيطلع حاجة عن العميل.')}</p>
                    </Panel>
                </>
            ) : null}
        </>
    );
}
