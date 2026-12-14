import React, { useEffect, useState } from 'react';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { Btn, Field, Note, Panel } from './ui';
import { formatDay, formatTime } from './lib/model';
import type { Result } from './ui';
import { SUPABASE_KEY, SUPABASE_URL, liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { assignCourier, clearCourier, confirmOrderTransfer, courierCustody, deliverAndInvoice, recordCourierHandover, shopOrders, setOrderStatus } from './lib/deliveryApi';
import { resolveStaffId } from './lib/staffSync';
import type { CustodyRow, OrderStatus, ShopOrder } from './lib/deliveryApi';
import type { Store } from './store';

// تاب الطلبات عند صاحب المحل: اللي جاي من المتجر، بحالته وبفلوسه وبمندوبه.
//
// الشاشة دي مش بتحسب أي رقم: الإجمالي والرسوم والمطلوب عند الاستلام جايين مع
// الطلب من السيرفر، والعهدة من courier_custody. اللي بتعمله إنها تقول للسيرفر
// «الطلب ده بقى كذا» والسيرفر يقرر إذا كان الانتقال مسموح.
//
// وكل خطأ بيتعرض بجملته العربية زي ما جاية. لو السيرفر رفض الانتقال، الجملة
// بتقول من إيه لإيه، واللي مطلوب إن الشاشة تتحدّث.

const STATUS_WORD: Record<string, string> = {
    pending: 'جديد',
    confirmed: 'متأكد',
    preparing: 'بيتجهز',
    ready: 'جاهز للاستلام',
    out: 'مع المندوب',
    collected: 'اتسلّم',
    // السيرفر بيسميها delivered؛ بنعرضها بنفس كلمة «اتسلّم» عشان ما يطلعش
    // نص إنجليزي جوه تاب عربي.
    delivered: 'اتسلّم',
    cancelled: 'ملغي',
};

const statusWord = (status: string): string => STATUS_WORD[String(status || '')] || status || '—';

const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
const money = (value: number) => `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ج.م`;

// Which moves the board offers from where. The server is the judge; these are
// only the buttons that make sense to show.
const MOVES: Record<string, { status: OrderStatus; label: string }[]> = {
    pending: [
        { status: 'confirmed', label: 'تأكيد' },
        { status: 'cancelled', label: 'إلغاء' },
    ],
    confirmed: [
        { status: 'preparing', label: 'بيتجهز' },
        { status: 'cancelled', label: 'إلغاء' },
    ],
    preparing: [
        { status: 'ready', label: 'جاهز' },
        { status: 'cancelled', label: 'إلغاء' },
    ],
    ready: [
        { status: 'out', label: 'خرج للتوصيل' },
        { status: 'cancelled', label: 'إلغاء' },
    ],
    out: [{ status: 'cancelled', label: 'إلغاء' }],
};

// «خرج للتوصيل» is a delivery move only: a pickup order that is ready is
// collected at the counter, it never goes out with a courier.
//
// و«اتسلّم» مش انتقال حالة عادي: لازم تعدّي على deliver_and_invoice عشان الفاتورة
// تتكتب. عشان كده هي شايلة زرار لوحدها، ومش موجودة في اللستة دي.
const movesFor = (order: ShopOrder) => (isFinished(order.status) ? [] : (MOVES[order.status] || [])).filter((step) => step.status !== 'out' || order.fulfillment === 'delivery');
const canCollect = (order: ShopOrder) => order.status === 'ready' || order.status === 'out';
// «خلص» عند السيرفر ممكن تكون collected أو delivered، والاتنين مش لازم يظهر
// عليهم زرار مندوب ولا زرار تسليم تاني.
const isFinished = (status: string) => status === 'collected' || status === 'delivered' || status === 'cancelled';

// رقم الفاتورة لازم يكون uuid (العمود uuid على السيرفر)، وبيتولد مرة واحدة
// وبيتحفظ مع الطلب: إعادة المحاولة بتروح بنفس الرقم، والسيرفر بيرجّع نفس
// الفاتورة بدل ما يكتب بيع تاني.
const INVOICE_ID_KEY = 'notqa.order.invoice.v1';

function invoiceIdFor(orderId: string): string {
    try {
        const raw = window.localStorage.getItem(INVOICE_ID_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        if (map[orderId]) return map[orderId];
        const id = crypto.randomUUID();
        map[orderId] = id;
        window.localStorage.setItem(INVOICE_ID_KEY, JSON.stringify(map));
        return id;
    } catch (error) {
        console.warn('invoice id', error);
        return crypto.randomUUID();
    }
}

const payBadge = (order: ShopOrder): { text: string; tone: 'ok' | 'wait' | 'plain' } => {
    const status = String(order.payStatus || '');
    if (order.payMethod === 'cod' || !order.payMethod) return { text: 'كاش', tone: 'plain' };
    if (status === 'confirmed' || status === 'paid') return { text: 'مدفوع', tone: 'ok' };
    return { text: 'تحويل مستني تأكيد', tone: 'wait' };
};

// The proof lives in a private bucket, so the board asks for a short-lived link
// before it shows it. Nothing is public, and the link dies by itself.
async function signedProof(session: ServerSession, path: string): Promise<string | null> {
    try {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/payment-proofs/${path}`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ expiresIn: 600 }),
        });
        if (!response.ok) return null;
        const body = (await response.json()) as { signedURL?: string; signedUrl?: string };
        const link = body.signedURL || body.signedUrl || '';
        return link ? `${SUPABASE_URL}/storage/v1${link.startsWith('/') ? '' : '/'}${link}` : null;
    } catch {
        return null;
    }
}

const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
const waLink = (phone: string) => `https://wa.me/${phone.replace(/[^\d]/g, '').replace(/^0+/, '20')}`;

export function ShopOrders({ store }: { store: Store }) {
    const { lang } = useLang();
    const t = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);
    const isOwner = store.role === 'owner' || store.role === 'developer';

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [scope, setScope] = useState<'all' | 'pickup' | 'delivery'>('all');
    const [orders, setOrders] = useState<ShopOrder[]>([]);
    const [custody, setCustody] = useState<CustodyRow[]>([]);
    const [problem, setProblem] = useState('');
    const [note, setNote] = useState<Result | null>(null);
    const [busy, setBusy] = useState('');
    const [round, setRound] = useState(0);
    const [openId, setOpenId] = useState<string | null>(null);
    const [proofLink, setProofLink] = useState<string | null>(null);
    const [courierFor, setCourierFor] = useState('');
    const [rejectFor, setRejectFor] = useState('');
    // إلغاء الطلب: السيرفر بيرفض الإلغاء من غير سبب («لازم سبب.»)، فالسؤال
    // بيتسأل هنا في الصفحة — مش في مربع متصفح ممكن يتلغى لوحده ويبان كأن
    // الزرار مش شغال.
    const [cancelFor, setCancelFor] = useState('');
    const [cancelWhy, setCancelWhy] = useState('');
    const [rejectWhy, setRejectWhy] = useState('');
    // The handover: which courier, how much, and the id that makes a retry the
    // same handover instead of a second one.
    const [handoverFor, setHandoverFor] = useState('');
    const [handoverAmount, setHandoverAmount] = useState('');
    const [handoverNote, setHandoverNote] = useState('');
    const [handoverId, setHandoverId] = useState('');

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
        void (async () => {
            const rows = await shopOrders(session, shopId, scope);
            if (!alive) return;
            if ('error' in rows) {
                setProblem(rows.error);
                setOrders([]);
                return;
            }
            setProblem('');
            setOrders(rows.orders);
            const held = await courierCustody(session, shopId);
            if (alive && !('error' in held)) setCustody(held.rows);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, scope, round]);

    if (!session || !shopId) {
        return (
            <Panel title={t('orders.title', 'الطلبات')} sub={t('orders.needsServer', 'الطلبات بتشتغل من حساب السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{t('orders.needsServerNote', 'مفيش طلب بيتعرض قبل ما تسجّل دخول بحساب المحل.')}</p>
            </Panel>
        );
    }

    // القايمة من دفتر الجهاز زي الأول؛ الطبقة هي اللي بترفع الموظف للسيرفر
    // وترجّع الـuuid بتاعه قبل الإسناد، فالـst-... ما يوصلش للسيرفر أبداً.
    const staff = store.ops.people.staff.filter((member) => member.active);
    const openOrder = openId ? orders.find((order) => order.id === openId) || null : null;

    async function move(order: ShopOrder, status: OrderStatus, why?: string) {
        if (!session || busy) return;
        // أي طريق بيوصل لـ«اتسلّم» لازم يعدّي على الفاتورة، وإلا الطلب بيتقفل
        // والفلوس والبضاعة ما بيتسجلوش.
        if (status === 'collected') {
            await deliver(order);
            return;
        }
        if (status === 'cancelled' && !(why || '').trim()) {
            setCancelFor(order.id);
            setCancelWhy('');
            setNote({ ok: false, text: t('orders.cancelNeedsReason', 'الإلغاء محتاج سبب — اكتبه تحت الزرار وبعدها اضغط «ألغي الطلب».') });
            return;
        }
        setBusy(order.id);
        const answer = await setOrderStatus(session, order.id, status, why ? why.trim() : null, order.courierName || null);
        setBusy('');
        if ('error' in answer) {
            // أي رفض من السيرفر بيتقال زي ما هو: السيرفر بيرجّع جملة عربي قصيرة.
            setNote({ ok: false, text: answer.error });
            setRound((value) => value + 1);
            return;
        }
        setCancelFor('');
        setCancelWhy('');
        setNote({ ok: true, text: t('orders.moved', 'الطلب بقى {status}.', { status: statusWord(status) }) });
        setRound((value) => value + 1);
    }

    async function giveCourier(order: ShopOrder, staffId: string) {
        if (!session || busy) return;
        const member = staff.find((item) => item.id === staffId);
        if (!member) return;
        setBusy(order.id);
        // الموظف لازم يوصل السيرفر أول: النداء بياخد uuid، والطبقة بترفع الموظف
        // مرة واحدة وترجّع الـid، أو ترجّع جملة عربية تتقال زي ما هي.
        const resolved = await resolveStaffId(session, shopId, member);
        if (!resolved.ok) {
            setBusy('');
            setNote({ ok: false, text: (resolved as { ok: false; error: string }).error });
            return;
        }
        const answer = await assignCourier(session, order.id, resolved.id, 'out');
        setBusy('');
        setCourierFor('');
        if ('error' in answer) {
            setNote({ ok: false, text: answer.error });
            return;
        }
        setNote({ ok: true, text: t('orders.courierSet', 'المندوب: {name}.', { name: member.name }) });
        setRound((value) => value + 1);
    }

    async function dropCourier(order: ShopOrder) {
        if (!session || busy) return;
        setBusy(order.id);
        const answer = await clearCourier(session, order.id, 'ready');
        setBusy('');
        if ('error' in answer) {
            setNote({ ok: false, text: answer.error });
            return;
        }
        setNote({ ok: true, text: t('orders.courierCleared', 'المندوب اتشال من الطلب.') });
        setRound((value) => value + 1);
    }

    async function answerTransfer(order: ShopOrder, ok: boolean) {
        if (!session || busy) return;
        if (!ok && rejectWhy.trim().length < 3) {
            setNote({ ok: false, text: t('orders.needReason', 'اكتب سبب الرفض.') });
            return;
        }
        setBusy(order.id);
        const answer = await confirmOrderTransfer(session, order.id, ok, ok ? null : rejectWhy.trim());
        setBusy('');
        setRejectFor('');
        setRejectWhy('');
        if ('error' in answer) {
            setNote({ ok: false, text: answer.error });
            return;
        }
        setNote({ ok: true, text: ok ? t('orders.transferOk', 'التحويل اتأكد.') : t('orders.transferNo', 'التحويل اترفض، والعميل هيشوف السبب.') });
        setRound((value) => value + 1);
    }

    // The invoice number is made here, once, and the server points the order at it:
    // a retry sends the same number, so the sale is never counted twice.
    async function deliver(order: ShopOrder) {
        if (!session || busy) return;
        setBusy(order.id);
        const invoiceId = invoiceIdFor(order.id);
        const answer = await deliverAndInvoice(session, order.id, invoiceId);
        if ('error' in answer) {
            setBusy('');
            setNote({ ok: false, text: t('orders.deliverFailed', 'الفاتورة ماتعملتش والطلب زي ما هو.') });
            return;
        }
        // النداء رجع «تم» مش معناه إن الفاتورة اتكتبت: بنقرا الطلب تاني ونتأكد
        // إنه بقى مسلَّم فعلًا قبل ما نقول للراجل إن الفاتورة اتعملت.
        const after = await shopOrders(session, shopId, scope);
        setBusy('');
        const fresh = 'error' in after ? null : after.orders.find((row) => row.id === order.id) || null;
        setRound((value) => value + 1);
        if (fresh && isFinished(fresh.status) && fresh.status !== 'cancelled') {
            setNote({ ok: true, text: t('orders.delivered', 'اتسلّم، والفاتورة اتعملت.') });
            return;
        }
        setNote({
            ok: false,
            text: t('orders.deliverUnclear', 'السيرفر قبل التسليم بس الطلب لسه مش مسلَّم في القراءة الجديدة. افتح الطلب وشوف حالته قبل ما تقول للعميل إن الفاتورة جاهزة.'),
        });
    }

    async function handOver(row: CustodyRow) {
        if (!session || busy) return;
        const held = Number(row.held) || 0;
        const amount = Number(String(handoverAmount).replace(/[^\d.]/g, '')) || 0;
        if (amount <= 0) {
            setNote({ ok: false, text: t('orders.handoverNeed', 'اكتب المبلغ اللي اتورّد.') });
            return;
        }
        if (amount > held) {
            setNote({
                ok: false,
                text: t('orders.handoverTooMuch', 'التوريد أكبر من العهدة: العهدة {held} والمكتوب {amount}.', { held: money(held), amount: money(amount) }),
            });
            return;
        }
        setBusy(row.staff_id);
        const id = handoverId || `ho-${row.staff_id}-${Date.now().toString(36)}`;
        setHandoverId(id);
        const answer = await recordCourierHandover(session, row.staff_id, amount, handoverNote.trim() || null, id);
        setBusy('');
        if ('error' in answer) {
            setNote({ ok: false, text: answer.error });
            return;
        }
        setHandoverFor('');
        setHandoverAmount('');
        setHandoverNote('');
        setHandoverId('');
        setNote({ ok: true, text: t('orders.handoverDone', 'التوريد اتسجل.') });
        setRound((value) => value + 1);
    }

    return (
        <Panel
            title={t('orders.title', 'الطلبات')}
            sub={t('orders.sub', 'الطلبات اللي جاية من المتجر: حالتها، وفلوسها، ومين بيوصّلها. الطلب مايتحذفش، بيتغيّر حالته بس.')}
        >
            <div className="nq-switch nq-switch-two" role="tablist" aria-label={t('orders.how', 'نوع الطلب')}>
                {([
                    ['all', t('orders.all', 'الكل')],
                    ['pickup', t('orders.pickup', 'استلام من المحل')],
                    ['delivery', t('orders.delivery', 'توصيل')],
                ] as const).map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={scope === id} className={scope === id ? 'is-on' : ''} onClick={() => setScope(id)}>
                        {label}
                    </button>
                ))}
            </div>

            {problem ? <p className="nq-note is-err">{problem}</p> : null}
            <Note result={note} />

            {orders.length === 0 && !problem ? <p className="nq-fine">{t('orders.empty', 'مفيش طلبات في الفترة دي.')}</p> : null}

            {openOrder ? (
                <div className="nq-order-detail">
                    <button type="button" className="nq-order-back" onClick={() => { setOpenId(null); setProofLink(null); setCourierFor(''); setRejectFor(''); }}>
                        {t('orders.back', 'رجوع للقايمة')}
                    </button>
                    <header>
                        <b>{openOrder.customerName || t('orders.noName', 'من غير اسم')}</b>
                        <span className={`nq-order-badge is-${payBadge(openOrder).tone}`}>{payBadge(openOrder).text}</span>
                    </header>
                    <p className="nq-order-line">
                        {openOrder.fulfillment === 'delivery' ? t('orders.deliveryTag', 'توصيل') : t('orders.pickupTag', 'استلام من المحل')} · {statusWord(openOrder.status)}
                    </p>

                    {openOrder.address ? (
                        <div className="nq-order-block">
                            <p className="nq-label">{t('orders.address', 'العنوان')}</p>
                            <p className="nq-order-addr">
                                {[openOrder.address.area, openOrder.address.street].filter(Boolean).join('، ')}
                                <br />
                                {[openOrder.address.building ? `عمارة ${openOrder.address.building}` : '', openOrder.address.floor ? `دور ${openOrder.address.floor}` : '', openOrder.address.landmark ? `علامة: ${openOrder.address.landmark}` : ''].filter(Boolean).join(' · ')}
                            </p>
                            <a className="nq-order-linkbtn" href={mapsLink([openOrder.address.area, openOrder.address.street, openOrder.address.building].filter(Boolean).join(' '))} target="_blank" rel="noreferrer">
                                {t('orders.maps', 'افتح في الخرايط')}
                            </a>
                        </div>
                    ) : null}

                    {openOrder.customerPhone ? (
                        <div className="nq-order-block">
                            <p className="nq-label">{t('orders.phone', 'رقم العميل')}</p>
                            <p className="nq-order-phone" dir="ltr">{openOrder.customerPhone}</p>
                            <div className="nq-act nq-act-row">
                                <a className="nq-order-linkbtn" href={`tel:${openOrder.customerPhone}`}>{t('orders.call', 'اتصل')}</a>
                                <a className="nq-order-linkbtn" href={waLink(openOrder.customerPhone)} target="_blank" rel="noreferrer">{t('orders.whatsapp', 'واتساب')}</a>
                            </div>
                        </div>
                    ) : null}

                    <div className="nq-order-block">
                        <p className="nq-label">{t('orders.items', 'الأصناف')}</p>
                        <ul className="nq-order-lines">
                            {openOrder.lines.map((line, i) => (
                                <li key={`d-${i}`}>
                                    <span>
                                        {line.title} × {arNum(line.qty)}
                                    </span>
                                    <b>{money(line.unitPrice * line.qty)}</b>
                                </li>
                            ))}
                        </ul>
                        <p className="nq-order-line">{t('orders.total', 'الإجمالي')} {money(openOrder.total)}</p>
                        {openOrder.deliveryFee > 0 ? <p className="nq-order-line">{t('orders.deliveryFee', 'رسوم التوصيل')} {money(openOrder.deliveryFee)}</p> : null}
                        {openOrder.pointsDiscount > 0 ? <p className="nq-order-line">{t('orders.pointsOff', 'خصم النقط')} − {money(openOrder.pointsDiscount)}</p> : null}
                        {openOrder.codAmount > 0 ? <p className="nq-order-line">{t('orders.cod', 'عند الاستلام')} {money(openOrder.codAmount)}</p> : null}
                    </div>

                    <div className="nq-order-block">
                        <p className="nq-label">{t('orders.payment', 'الدفع')}</p>
                        <p className="nq-order-line">
                            {openOrder.payMethod === 'cod' ? t('orders.payCod', 'كاش عند الاستلام') : openOrder.payMethod === 'instapay' ? t('orders.payInsta', 'إنستا باي') : openOrder.payMethod === 'wallet' ? t('orders.payWallet', 'فودافون كاش') : '—'}
                            {' · '}
                            {payBadge(openOrder).text}
                        </p>
                        {openOrder.payRef ? <p className="nq-order-line">{t('orders.ref', 'رقم العملية')} <span dir="ltr">{openOrder.payRef}</span></p> : null}
                        {openOrder.payProofPath ? (
                            proofLink ? (
                                <a href={proofLink} target="_blank" rel="noreferrer" className="nq-order-proof">
                                    <img src={proofLink} alt={t('orders.proof', 'صورة التحويل')} />
                                </a>
                            ) : (
                                <p className="nq-order-line">{t('orders.proofWait', 'بجهّز صورة التحويل…')}</p>
                            )
                        ) : null}
                    </div>

                    {openOrder.slotDate || openOrder.slotWindow || openOrder.courierName ? (
                        <div className="nq-order-block">
                            <p className="nq-label">{t('orders.slot', 'الميعاد والمندوب')}</p>
                            {openOrder.slotDate || openOrder.slotWindow ? <p className="nq-order-line">{[openOrder.slotDate, openOrder.slotWindow].filter(Boolean).join(' · ')}</p> : null}
                            {openOrder.courierName ? (
                                <p className="nq-order-line">
                                    {openOrder.courierName}
                                    {openOrder.courierPhone ? (
                                        <>
                                            {' · '}
                                            <a href={`tel:${openOrder.courierPhone}`} dir="ltr">{openOrder.courierPhone}</a>
                                        </>
                                    ) : null}
                                </p>
                            ) : null}
                        </div>
                    ) : null}

                    {openOrder.note ? (
                        <div className="nq-order-block">
                            <p className="nq-label">{t('orders.note', 'ملاحظات')}</p>
                            <p className="nq-order-line">{openOrder.note}</p>
                        </div>
                    ) : null}

                    {openOrder.statusHistory.length > 0 ? (
                        <div className="nq-order-block">
                            <p className="nq-label">{t('orders.timeline', 'اللي حصل')}</p>
                            <ol className="nq-order-timeline">
                                {openOrder.statusHistory.map((step, i) => (
                                    <li key={`h-${i}`}>
                                        <b>{statusWord(step.status || '')}</b>
                                        {step.note ? <span>{step.note}</span> : null}
                                        {step.at ? <span>{formatDay(Date.parse(step.at))} · {formatTime(Date.parse(step.at))}</span> : null}
                                    </li>
                                ))}
                            </ol>
                        </div>
                    ) : null}

                    <div className="nq-act nq-act-row">
                        {cancelFor === openOrder.id ? (
                            <div className="nq-act nq-act-row">
                                <Field label={t('orders.reason', 'السبب')} value={cancelWhy} onChange={setCancelWhy} placeholder={t('orders.cancelWhy', 'مثال: العميل غيّر رأيه')} />
                                <Btn small kind="ghost" onClick={() => { void move(openOrder, 'cancelled', cancelWhy); }} disabled={busy === openOrder.id || !cancelWhy.trim()}>
                                    {t('orders.cancelNow', 'ألغي الطلب')}
                                </Btn>
                            </div>
                        ) : null}
                        {movesFor(openOrder).map((step) => (
                            <Btn
                                key={step.status}
                                small
                                kind="ghost"
                                onClick={() => {
                                    if (step.status === 'cancelled') {
                                        setCancelFor(cancelFor === openOrder.id ? '' : openOrder.id);
                                        setCancelWhy('');
                                        return;
                                    }
                                    void move(openOrder, step.status);
                                }}
                                disabled={busy === openOrder.id}
                            >
                                {step.label}
                            </Btn>
                        ))}
                        {isOwner && openOrder.fulfillment === 'delivery' && !isFinished(openOrder.status) ? (
                            <Btn small kind="ghost" onClick={() => setCourierFor(courierFor === openOrder.id ? '' : openOrder.id)} disabled={busy === openOrder.id}>
                                {t('orders.assign', 'اسند مندوب')}
                            </Btn>
                        ) : null}
                        {canCollect(openOrder) ? (
                            <Btn small onClick={() => { void deliver(openOrder); }} disabled={busy === openOrder.id}>
                                {t('orders.deliver', 'اتسلّم واعمل فاتورة')}
                            </Btn>
                        ) : null}
                    </div>
                    {courierFor === openOrder.id ? (
                        <ul className="nq-order-couriers">
                            {staff.map((member) => (
                                <li key={member.id}>
                                    <button type="button" onClick={() => { void giveCourier(openOrder, member.id); }} disabled={busy === openOrder.id}>
                                        {member.name}
                                        <span>{member.phone}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </div>
            ) : (
            <ul className="nq-orders">
                {orders.map((order) => {
                    const badge = payBadge(order);
                    const waiting = order.payMethod && order.payMethod !== 'cod' && badge.tone === 'wait';
                    return (
                        <li key={order.id} className="nq-order">
                            <button type="button" className="nq-order-open" onClick={() => { setOpenId(order.id); setProofLink(null); void (async () => { if (order.payProofPath && session) setProofLink(await signedProof(session, order.payProofPath)); })(); }} aria-label={t('orders.open', 'افتح تفاصيل الطلب')} />
                            <header>
                                <b>{order.customerName || t('orders.noName', 'من غير اسم')}</b>
                                <span className={`nq-order-badge is-${badge.tone}`}>{badge.text}</span>
                            </header>
                            <p className="nq-order-line">
                                {order.fulfillment === 'delivery' ? t('orders.deliveryTag', 'توصيل') : t('orders.pickupTag', 'استلام من المحل')} · {statusWord(order.status)}
                                {order.courierName ? ` · ${order.courierName}` : ''}
                            </p>
                            <ul className="nq-order-lines">
                                {order.lines.map((line, i) => (
                                    <li key={`${order.id}-${i}`}>
                                        <span>
                                            {line.title} × {arNum(line.qty)}
                                        </span>
                                        <b>{money(line.unitPrice * line.qty)}</b>
                                    </li>
                                ))}
                            </ul>
                            <p className="nq-order-total">
                                {t('orders.total', 'الإجمالي')} {money(order.total)}
                                {order.codAmount > 0 ? ` · ${t('orders.cod', 'عند الاستلام')} ${money(order.codAmount)}` : ''}
                            </p>
                            {order.address ? (
                                <p className="nq-order-line">
                                    {[order.address.area, order.address.street, order.address.building, order.address.floor, order.address.landmark].filter(Boolean).join('، ')}
                                </p>
                            ) : null}
                            {order.slotDate || order.slotWindow ? (
                                <p className="nq-order-line">{[order.slotDate, order.slotWindow].filter(Boolean).join(' · ')}</p>
                            ) : null}

                            {waiting ? (
                                <div className="nq-order-transfer">
                                    <p className="nq-order-line">
                                        {t('orders.transferWaiting', 'تحويل مستني تأكيد')}
                                        {order.payRef ? ` · ${t('orders.ref', 'رقم العملية')} ${order.payRef}` : ''}
                                    </p>
                                    {order.payProofPath ? <p className="nq-order-line">{t('orders.hasProof', 'فيه صورة تحويل مرفوعة.')}</p> : null}
                                    <div className="nq-act nq-act-row">
                                        <Btn small onClick={() => { void answerTransfer(order, true); }} disabled={busy === order.id}>
                                            {t('orders.confirmTransfer', 'تأكيد التحويل')}
                                        </Btn>
                                        <Btn small kind="ghost" onClick={() => setRejectFor(rejectFor === order.id ? '' : order.id)} disabled={busy === order.id}>
                                            {t('orders.rejectTransfer', 'رفض')}
                                        </Btn>
                                    </div>
                                    {rejectFor === order.id ? (
                                        <>
                                            <Field label={t('orders.reason', 'السبب')} value={rejectWhy} onChange={setRejectWhy} />
                                            <Btn small kind="ghost" onClick={() => { void answerTransfer(order, false); }} disabled={busy === order.id}>
                                                {t('orders.rejectNow', 'ارفض بالسبب')}
                                            </Btn>
                                        </>
                                    ) : null}
                                </div>
                            ) : null}

                            {cancelFor === order.id ? (
                                <>
                                    <Field label={t('orders.reason', 'السبب')} value={cancelWhy} onChange={setCancelWhy} placeholder={t('orders.cancelWhy', 'مثال: العميل غيّر رأيه')} />
                                    <Btn small kind="ghost" onClick={() => { void move(order, 'cancelled', cancelWhy); }} disabled={busy === order.id || !cancelWhy.trim()}>
                                        {t('orders.cancelNow', 'ألغي الطلب')}
                                    </Btn>
                                </>
                            ) : null}
                            <div className="nq-act nq-act-row">
                                {movesFor(order).map((step) => (
                                    <Btn
                                        key={step.status}
                                        small
                                        kind="ghost"
                                        onClick={() => {
                                            if (step.status === 'cancelled') {
                                                setCancelFor(cancelFor === order.id ? '' : order.id);
                                                setCancelWhy('');
                                                return;
                                            }
                                            void move(order, step.status);
                                        }}
                                        disabled={busy === order.id}
                                    >
                                        {step.label}
                                    </Btn>
                                ))}
                                {isOwner && order.fulfillment === 'delivery' && !isFinished(order.status) ? (
                                    <Btn small kind="ghost" onClick={() => setCourierFor(courierFor === order.id ? '' : order.id)} disabled={busy === order.id}>
                                        {t('orders.assign', 'اسند مندوب')}
                                    </Btn>
                                ) : null}
                                {isOwner && order.fulfillment === 'delivery' && order.courierName ? (
                                    <Btn small kind="ghost" onClick={() => { void dropCourier(order); }} disabled={busy === order.id}>
                                        {t('orders.clear', 'شيل المندوب')}
                                    </Btn>
                                ) : null}
                                {canCollect(order) ? (
                                    <Btn small onClick={() => { void deliver(order); }} disabled={busy === order.id}>
                                        {t('orders.deliver', 'اتسلّم واعمل فاتورة')}
                                    </Btn>
                                ) : null}
                            </div>

                            {courierFor === order.id ? (
                                <ul className="nq-order-couriers">
                                    {staff.length === 0 ? <li>{t('orders.noStaff', 'مفيش مندوبين على السيرفر. ضيفهم من «الناس» وأنزلهم للسيرفر الأول.')}</li> : null}
                                    {staff.map((member) => (
                                        <li key={member.id}>
                                            <button type="button" onClick={() => { void giveCourier(order, member.id); }} disabled={busy === order.id}>
                                                {member.name}
                                                <span>{member.phone}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </li>
                    );
                })}
            </ul>
            )}

            {isOwner && custody.length > 0 ? (
                <div className="nq-order-custody">
                    <p className="nq-label">{t('orders.custody', 'عهدة مع مندوبين')}</p>
                    <ul>
                        {custody.map((row, i) => (
                            <li key={`${row.staff_id || i}`}>
                                <span>{row.staff_name || ''}</span>
                                <b>{money(Number(row.held) || 0)}</b>
                                <Btn
                                    small
                                    kind="ghost"
                                    onClick={() => {
                                        setHandoverFor(handoverFor === row.staff_id ? '' : row.staff_id);
                                        setHandoverAmount(String(Number(row.held) || 0));
                                        setHandoverNote('');
                                        setHandoverId('');
                                    }}
                                    disabled={busy === row.staff_id}
                                >
                                    {t('orders.handover', 'اتورّد {amount} من {name}', { amount: money(Number(row.held) || 0), name: row.staff_name || '' })}
                                </Btn>
                                {handoverFor === row.staff_id ? (
                                    <div className="nq-order-handover">
                                        <Field label={t('orders.handoverAmount', 'المبلغ')} value={handoverAmount} onChange={setHandoverAmount} inputMode="decimal" />
                                        <Field label={t('orders.handoverNote', 'ملاحظة')} value={handoverNote} onChange={setHandoverNote} />
                                        <Btn small onClick={() => { void handOver(row); }} disabled={busy === row.staff_id}>
                                            {t('orders.handoverSave', 'سجّل التوريد')}
                                        </Btn>
                                    </div>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
        </Panel>
    );
}
