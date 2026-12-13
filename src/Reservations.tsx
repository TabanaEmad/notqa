import React, { useEffect, useRef, useState } from 'react';
import { Callout } from './kit';
import { Btn, Empty, Panel } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { isAuthError, isShopError, listOrders, readCustomerCodes, setOrderArchived, setOrderStatus } from './lib/storefront';
import type { Order, OrderStatus } from './lib/storefront';
import { linkShop, linkedShop } from './lib/sync';
import { liveSession, loadProfile, saveSession, sessionState } from './lib/supabase';
import { ServerSignIn } from './ServerAuth';
import type { ServerSession } from './lib/supabase';
import type { Store } from './store';

// The reservations, as they come in: who, which card, what, how much, and when.
//
// A reservation is a hold. Nothing was charged, so there is nothing to refund,
// and the screen says that once at the top so nobody looks for a payment button.
//
// Only the owner can confirm or reject; the database enforces that as well, and
// when it refuses, the refusal is shown as it came instead of being swallowed.
const STEPS: { id: OrderStatus; key: string; arabic: string }[] = [
    { id: 'pending', key: 'res.status.pending', arabic: 'جديد' },
    { id: 'confirmed', key: 'res.status.confirmed', arabic: 'متأكد' },
    { id: 'ready', key: 'res.status.ready', arabic: 'جاهز للاستلام' },
    { id: 'collected', key: 'res.status.collected', arabic: 'اتاخد' },
    { id: 'rejected', key: 'res.status.rejected', arabic: 'مرفوض' },
    { id: 'cancelled', key: 'res.status.cancelled', arabic: 'ملغي' },
];

function statusWord(lang: 'ar' | 'en' | 'it', status: string): string {
    const step = STEPS.find((item) => item.id === status);
    return step ? storeWord(lang, step.key, step.arabic) : status;
}

function whenText(at: string, day: (value: number) => string, time: (value: number) => string): string {
    const ms = new Date(at).getTime();
    if (!Number.isFinite(ms)) return at;
    return `${day(ms)} ${time(ms)}`;
}

export function Reservations({ store }: { store: Store }) {
    const { lang, day, time, money, num } = useLang();
    const t = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [orders, setOrders] = useState<Order[] | null>(null);
    const [codes, setCodes] = useState<Record<string, string>>({});
    const [problem, setProblem] = useState('');
    const [note, setNote] = useState('');
    const [busyId, setBusyId] = useState('');
    // Same three beats as the offers and ads tabs: the sentence, a button, the
    // form inside the tab, and one button to read the reservations again.
    const [signIn, setSignIn] = useState(false);
    // A reservation is never deleted: it is somebody's order. The list shows the
    // live work by default and keeps the finished ones one tap away, so a shop
    // that has been open a year is not scrolling through last winter.
    const [scope, setScope] = useState<'live' | 'all' | 'archived'>('live');
    // Finished reservations the owner has put away. They are still rows, still in
    // the shop's history, and still readable when he asks for them.
    const [archived, setArchived] = useState<Order[] | null>(null);
    const shopRef = useRef('');
    const sessionRef = useRef<ServerSession | null>(null);

    async function load(shop: string, live: ServerSession | null, quiet?: boolean) {
        if (!live) return;
        if (!quiet) setProblem('');
        const rows = await listOrders(live, shop, 'active');
        const putAway = await listOrders(live, shop, 'archived');
        if (!isShopError(putAway)) setArchived(putAway);
        if (isShopError(rows)) {
            // Same rule as the products tab: a refused session is dropped and the
            // sign-in block comes back, rather than a screen that cannot read.
            if (isAuthError(rows)) {
                // Same rule as the products tab: no raw token talk on a shop
                // screen. One plain sentence, and the form to sign in again.
                console.warn('server session refused', rows.code, rows.error);
                saveSession(null);
                setSession(null);
                sessionRef.current = null;
                setShopId('');
                shopRef.current = '';
                setSignIn(true);
                setProblem('');
                if (!quiet) setOrders([]);
                return;
            }
            setProblem(rows.error);
            if (!quiet) setOrders([]);
            return;
        }
        setProblem('');
        setOrders(rows);
        if (Object.keys(codes).length === 0) {
            const map = await readCustomerCodes(live, shop);
            if (!isShopError(map)) setCodes(map);
        }
    }

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            if (live && (await sessionState(live)) === 'refused') {
                saveSession(null);
                if (!alive) return;
                setSession(null);
                sessionRef.current = null;
                setShopId('');
                shopRef.current = '';
                setSignIn(true);
                setOrders([]);
                return;
            }
            const shop = linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(shop);
            shopRef.current = shop;
            sessionRef.current = live;
            if (!shop || !live) {
                setOrders([]);
                return;
            }
            await load(shop, live);
        })();
        return () => {
            alive = false;
        };
    }, []);

    // New reservations arrive while the shop is busy, so this screen keeps
    // itself current without anyone tapping: one small read every 45 seconds,
    // and it stops the moment the screen is closed.
    useEffect(() => {
        const timer = window.setInterval(() => {
            if (shopRef.current && sessionRef.current) void load(shopRef.current, sessionRef.current, true);
        }, 45000);
        return () => window.clearInterval(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    async function afterSignIn() {
        setSignIn(false);
        setOrders(null);
        const live = await liveSession();
        setSession(live);
        sessionRef.current = live;
        let shop = linkedShop() || '';
        if (live && !shop) {
            const profile = await loadProfile(live);
            if (!('error' in profile) && profile.shops.length === 1) {
                shop = profile.shops[0].id;
                linkShop(shop);
            }
        }
        setShopId(shop);
        shopRef.current = shop;
        if (shop && live) await load(shop, live);
    }

    async function move(order: Order, status: OrderStatus) {
        if (!session || busyId) return;
        if (status === 'rejected' && !window.confirm(t('res.askReject', 'ترفض الحجز ده؟ العميل هيشوفه مرفوض.'))) return;
        if (status === 'cancelled' && !window.confirm(t('res.askCancel', 'تلغي الحجز ده؟ العميل هيشوفه ملغي.'))) return;
        setBusyId(order.id);
        const done = await setOrderStatus(session, order.id, status);
        setBusyId('');
        if (isShopError(done)) {
            // The database owns the allowed moves. When it refuses one, its own
            // Arabic says why (a move that is not allowed, or a role that may not
            // make it), and that is what the shop reads.
            setNote(done.error);
            await load(shopId, session, true);
            return;
        }
        setNote('');
        await load(shopId, session, true);
    }

    // Archiving and taking back out. The screen only offers them to the owner,
    // and only on a finished reservation; the database enforces the same, so a
    // refusal is shown as it came.
    async function putAway(order: Order, archived: boolean) {
        if (!session || busyId) return;
        setBusyId(order.id);
        const done = await setOrderArchived(session, order.id, archived);
        setBusyId('');
        if (isShopError(done)) {
            setNote(done.error);
            await load(shopId, session, true);
            return;
        }
        setNote('');
        if (!archived) setScope('all');
        await load(shopId, session, true);
    }

    const list = orders || [];
    const isLive = (status: OrderStatus) => status === 'pending' || status === 'confirmed' || status === 'ready';
    const away = archived || [];
    const shown = scope === 'archived' ? away : scope === 'live' ? list.filter((order) => isLive(order.status)) : list;
    const hidden = list.length - shown.length;
    const finished = (status: OrderStatus) => status === 'collected' || status === 'rejected' || status === 'cancelled';

    return (
        <>
            <Panel title={t('res.title', 'الحجوزات')} sub={t('res.sub', 'الحجوزات اللي العملاء عملوها من كروتهم. الحجز حجز مش دفع: مفيش فلوس بتتحرك لحد ما العميل يبقى عند الكاشير.')}>
                {!session ? (
                    signIn ? (
                        <div className="nq-adsignin">
                            <p className="nq-hint">{t('products.signInWhy', 'الحجوزات بتتقرا من السيرفر، مش من الجهاز. دخول بحساب المحل على السيرفر، والنموذج بيفتح هنا.')}</p>
                            <ServerSignIn />
                            <div className="nq-act nq-act-row">
                                <Btn small kind="teal" onClick={() => { void afterSignIn(); }}>
                                    {t('products.signInDone', 'دخلت — اقرا الحجوزات')}
                                </Btn>
                            </div>
                        </div>
                    ) : (
                        <Callout title={t('products.noServer', 'الحجوزات بتتقرا من السيرفر، والجهاز ده مش داخل بحساب سيرفر.')} tone="note">
                            <p className="nq-callout-p">{t('products.noServerWhy', 'ادخل بحساب السيرفر هنا نفسه، والنموذج بيفتح جوه التاب.')}</p>
                            <div className="nq-act">
                                <Btn small onClick={() => setSignIn(true)}>
                                    {t('products.signIn', 'سجّل دخول السيرفر')}
                                </Btn>
                            </div>
                        </Callout>
                    )
                ) : null}
                {session && !shopId ? (
                    <Callout title={t('products.noShop', 'الحساب ده لسه مالوش فرع على السيرفر.')} tone="note">
                        <p className="nq-callout-p">{t('products.noShopWhy', 'افتح تاب «السيرفر» واربط المحل، وبعدها ارجع هنا.')}</p>
                    </Callout>
                ) : null}
                {problem ? (
                    <Callout title={t('res.problem', 'جزء من اللستة مش مقروء')} tone="warning">
                        <p className="nq-callout-p">{problem}</p>
                    </Callout>
                ) : null}
                {note ? (
                    <Callout title={t('res.noteTitle', 'ملاحظة')} tone="warning">
                        <p className="nq-callout-p">{note}</p>
                    </Callout>
                ) : null}
                <div className="nq-act nq-act-row">
                    <button type="button" className="nq-shop-refresh" onClick={() => { void load(shopId, session); }} disabled={!session || !shopId}>
                        {t('res.refresh', 'حدّث')}
                    </button>
                </div>
                <p className="nq-fine">{t('res.autoNote', 'اللستة بتتحدث لوحدها كل ٤٥ ثانية طول ما الشاشة دي مفتوحة.')}</p>
                {orders === null ? (
                    <p className="nq-sub">{t('res.loading', 'بيقرا الحجوزات…')}</p>
                ) : list.length === 0 ? (
                    <Empty title={t('res.empty', 'مفيش حجوزات لسه')} sub={t('res.emptySub', 'لما عميل يحجز من كارتة، الحجز هيبان هنا.')} />
                ) : (
                    <>
                        <div className="nq-chips" role="tablist" aria-label={t('res.scopeLabel', 'الحجوزات اللي تتعرض')}>
                            <button type="button" role="tab" aria-selected={scope === 'live'} className={scope === 'live' ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setScope('live')}>
                                {t('res.scopeLive', 'الشغال')} ({num(list.filter((order) => isLive(order.status)).length)})
                            </button>
                            <button type="button" role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setScope('all')}>
                                {t('res.scopeAll', 'الكل')} ({num(list.length)})
                            </button>
                            {store.role === 'owner' ? (
                                <button type="button" role="tab" aria-selected={scope === 'archived'} className={scope === 'archived' ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setScope('archived')}>
                                    {t('res.scopeArchived', 'المؤرشف')} ({num(away.length)})
                                </button>
                            ) : null}
                        </div>
                        {scope === 'live' && hidden > 0 ? (
                            <p className="nq-fine">{t('res.hiddenOlder', 'فيه {count} حجز خلص أو اتلغى، مش مخفي ولا متمسوح — اضغط «الكل» تشوفهم.', { count: num(hidden) })}</p>
                        ) : null}
                        {shown.length === 0 ? (
                            <p className="nq-sub">
                                {scope === 'archived'
                                    ? t('res.noArchived', 'مفيش حجز مؤرشف. الأرشيف بيتمسحش لوحده، وبيتحط فيه اللي خلص خلاص.')
                                    : t('res.noLive', 'مفيش حجز شغال دلوقتي. اللي خلص موجود تحت «الكل».')}
                            </p>
                        ) : null}
                    <ul className="nq-res-list">
                        {shown.map((order) => {
                            const card = order.customer_id ? codes[order.customer_id] : '';
                            // The database decides these moves and refuses the rest:
                            // pending -> confirmed | rejected | cancelled, confirmed ->
                            // ready | cancelled, ready -> collected | cancelled. Collected,
                            // rejected and cancelled are the end of the line.
                            const moves: { status: OrderStatus; label: string }[] = [];
                            if (order.status === 'pending') {
                                moves.push({ status: 'confirmed', label: t('res.confirm', 'أكّد') });
                                moves.push({ status: 'rejected', label: t('res.reject', 'ارفض') });
                                moves.push({ status: 'cancelled', label: t('res.cancel', 'الغِ') });
                            } else if (order.status === 'confirmed') {
                                moves.push({ status: 'ready', label: t('res.ready', 'جاهز للاستلام') });
                                moves.push({ status: 'collected', label: t('res.collected', 'اتاخد') });
                                moves.push({ status: 'cancelled', label: t('res.cancel', 'الغِ') });
                            } else if (order.status === 'ready') {
                                moves.push({ status: 'collected', label: t('res.collected', 'اتاخد') });
                                moves.push({ status: 'cancelled', label: t('res.cancel', 'الغِ') });
                            }
                            return (
                                <li key={order.id} className={`nq-res is-${order.status}`}>
                                    <div className="nq-res-head">
                                        <span className={`nq-res-chip is-${order.status}`}>{statusWord(lang, order.status)}</span>
                                        <b>{money(order.total)}</b>
                                    </div>
                                    <p className="nq-res-who">
                                        <b>{order.customer_name}</b>
                                        {card ? <span className="nq-res-card">{t('res.cardPrefix', 'كارت {code}', { code: card })}</span> : null}
                                    </p>
                                    <p className="nq-res-line">
                                        {(order.lines || []).map((line) => (
                                            <span key={`${order.id}-${line.product_id}`}>
                                                {line.title} × {num(line.qty)} · {money(line.unit_price)}
                                            </span>
                                        ))}
                                    </p>
                                    <p className="nq-res-meta">
                                        <span dir="ltr">{order.customer_phone}</span> · {whenText(order.created_at, day, time)}
                                    </p>
                                    {order.note ? <p className="nq-res-note">{t('res.note', 'ملاحظة من العميل')}: {order.note}</p> : null}
                                    {store.role === 'owner' && scope === 'archived' ? (
                                        <div className="nq-res-act">
                                            <button type="button" disabled={busyId === order.id} onClick={() => { void putAway(order, false); }}>
                                                {t('res.restore', 'رجّعه')}
                                            </button>
                                        </div>
                                    ) : null}
                                    {moves.length > 0 && store.role === 'owner' ? (
                                        <div className="nq-res-act">
                                            {moves.map((step) => (
                                                <button
                                                    key={step.status}
                                                    type="button"
                                                    className={step.status === 'confirmed' || step.status === 'collected' ? 'is-main' : step.status === 'rejected' || step.status === 'cancelled' ? 'is-quiet' : ''}
                                                    disabled={busyId === order.id}
                                                    onClick={() => { void move(order, step.status); }}
                                                >
                                                    {step.label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                    {/* Archiving is offered only where the database allows it: the
                                        owner, a finished reservation, and not from inside the archive. */}
                                    {store.role === 'owner' && scope !== 'archived' && finished(order.status) ? (
                                        <div className="nq-res-act">
                                            <button type="button" className="is-quiet" disabled={busyId === order.id} onClick={() => { void putAway(order, true); }}>
                                                {t('res.archive', 'أرشف')}
                                            </button>
                                        </div>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ul>
                    </>
                )}
            </Panel>
        </>
    );
}
