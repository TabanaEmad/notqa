import React, { useEffect, useState } from 'react';
import { Panel } from './ui';
import { formatDay, formatTime } from './lib/model';
import { isShopError, listPublicProducts, placeOrder, productImageUrl } from './lib/storefront';
import { customerMessage } from './lib/customerError';
import type { Product } from './lib/storefront';
import { attachDelivery, attachPaymentProof, listPublicZones, quoteOrder, uploadPaymentProof } from './lib/deliveryApi';
import type { PublicZone, Quote } from './lib/deliveryApi';
import { SUPABASE_KEY, SUPABASE_URL } from './lib/supabase';

// The shop's shelf on the customer's own card.
//
// This block is Arabic always, whatever language the shop picked for its own
// screens: the reader is the customer, and the shop cannot know what they read.
// So nothing here goes through the translation layer at all — the words are
// Arabic where they live.
//
// The identity is the card. The code in the link is who they are, exactly like
// the rest of this page: no login, no account, no password. What the customer
// types is a name and a phone number so the shop can call them.
//
// A reservation is a hold, not a payment. Nothing is charged on the web, no card
// details are ever asked for, and the screen says both out loud.
//
// No number on this screen is worked out here. Prices come with the products, and
// the total, the delivery fee and the value of the points all come back from
// quote_order: one arithmetic, on the server, for the shop and the customer alike.

const LAST_KEY = (code: string) => `notqa.card.order.v1.${code}`;

type Done = {
    id: string;
    title: string;
    qty: number;
    total: number | null;
    at: number;
    token?: string;
    how?: 'pickup' | 'delivery';
};

function readLast(code: string): Done | null {
    try {
        const raw = window.localStorage.getItem(LAST_KEY(code));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Done;
        if (!parsed || typeof parsed.title !== 'string') return null;
        return parsed;
    } catch {
        return null;
    }
}

function saveLast(code: string, done: Done) {
    try {
        window.localStorage.setItem(LAST_KEY(code), JSON.stringify(done));
    } catch {
        // a browser that blocks storage just means the note lasts this visit
    }
}

// The shelf is on the customer's own page, which is Arabic in every language the
// shop picks, so a price is written with the same numerals as the rest of it.
function money(value: number): string {
    return `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ج.م`;
}

const count = (value: number): string => new Intl.NumberFormat('ar-EG').format(value);

// أرقام التحويل اللي العميل بيبعت عليها.
//
// صفحة العميل من غير جلسة، فبتقرا الأعمدة دي من صف المحل بالمفتاح العام. لو
// السياسة مانعاها، بيرجع فاضي — وساعتها الشاشة بتقول «التحويل مش متاح دلوقتي»
// بدل ما تسيب خانة فاضية العميل يحوّل عليها وهو مش عارف فين.
type PayInfo = { instapay: string; wallet: string; name: string; note: string };

async function readPayInfo(shopId: string): Promise<PayInfo | null> {
    if (!shopId) return null;
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/shops?select=instapay_address,wallet_number,wallet_name,pay_note&id=eq.${encodeURIComponent(shopId)}&limit=1`,
            { headers: { apikey: SUPABASE_KEY, Accept: 'application/json' } },
        );
        if (!response.ok) return null;
        const rows = (await response.json()) as { instapay_address?: string | null; wallet_number?: string | null; wallet_name?: string | null; pay_note?: string | null }[];
        const row = Array.isArray(rows) ? rows[0] : null;
        if (!row) return null;
        return {
            instapay: (row.instapay_address || '').trim(),
            wallet: (row.wallet_number || '').trim(),
            name: (row.wallet_name || '').trim(),
            note: (row.pay_note || '').trim(),
        };
    } catch {
        return null;
    }
}

const digits = (text: string): string => text.replace(/[^\d٠-٩]/g, '');
const latinDigits = (text: string): string => text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export function CustomerShop({
    code,
    shopId,
    customerName,
    points,
}: {
    code: string;
    shopId: string;
    customerName: string;
    // What the card already holds. Shown as a count only: what those points are
    // worth is the server's answer in the quote, never a multiplication here.
    points?: number;
}) {
    const [products, setProducts] = useState<Product[] | null>(null);
    const [problem, setProblem] = useState('');
    const [chosen, setChosen] = useState<Product | null>(null);
    const [qty, setQty] = useState(1);
    const [name, setName] = useState(customerName);
    const [phone, setPhone] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState<Done | null>(() => readLast(code));

    // How they get it, where it goes, and how they pay.
    const [how, setHow] = useState<'pickup' | 'delivery'>('pickup');
    const [zones, setZones] = useState<PublicZone[]>([]);
    const [zonesProblem, setZonesProblem] = useState('');
    // Whether the areas list has come back yet: until it has, the delivery button
    // must not be judged.
    const [zonesReady, setZonesReady] = useState(false);
    const [zone, setZone] = useState('');
    const [governorate, setGovernorate] = useState('');
    const [area, setArea] = useState('');
    const [street, setStreet] = useState('');
    const [building, setBuilding] = useState('');
    const [floor, setFloor] = useState('');
    const [landmark, setLandmark] = useState('');
    const [slotDate, setSlotDate] = useState('');
    const [slotWindow, setSlotWindow] = useState('');
    const [pay, setPay] = useState<'cod' | 'instapay' | 'wallet'>('cod');
    const [payRef, setPayRef] = useState('');
    const [proofFile, setProofFile] = useState<File | null>(null);
    const [usePoints, setUsePoints] = useState('');
    // أرقام التحويل بتاعة المحل، ومن غيرها التحويل مقفول.
    const [payInfo, setPayInfo] = useState<PayInfo | null>(null);

    // The server's answer about what this basket costs.
    const [quote, setQuote] = useState<Quote | null>(null);
    const [quoteProblem, setQuoteProblem] = useState('');
    const [quoting, setQuoting] = useState(false);

    // An order that was written but whose delivery details did not land. The
    // order is never placed twice: the same one is finished.
    const [halfDone, setHalfDone] = useState<{ orderId: string; token: string; needProof: boolean } | null>(null);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const rows = await listPublicProducts(shopId);
            if (!alive) return;
            if (isShopError(rows)) {
                setProblem(customerMessage(rows.error));
                setProducts([]);
                return;
            }
            setProducts(rows);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const info = await readPayInfo(shopId);
            if (alive) setPayInfo(info);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    // The areas are the shop's own list, and only the ones it delivers to.
    useEffect(() => {
        let alive = true;
        void (async () => {
            const answer = await listPublicZones(shopId);
            if (!alive) return;
            setZonesReady(true);
            if ('error' in answer) {
                setZonesProblem(customerMessage(answer.error, 'مناطق التوصيل مش متاحة دلوقتي.'));
                setZones([]);
                return;
            }
            setZonesProblem('');
            setZones(answer.zones);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    // Every change to the basket asks the server again. This is a read: it moves
    // nothing, and it is the only place a total comes from.
    const pointsAsked = Math.max(0, Number(latinDigits(usePoints)) || 0);
    useEffect(() => {
        if (!chosen) return;
        let alive = true;
        setQuoting(true);
        const timer = window.setTimeout(() => {
            void (async () => {
                const answer = await quoteOrder(
                    shopId,
                    code,
                    [{ product_id: chosen.id, qty }],
                    how === 'delivery' ? zone || null : null,
                    pointsAsked,
                );
                if (!alive) return;
                setQuoting(false);
                if ('error' in answer) {
                    setQuote(null);
                    setQuoteProblem('مش قادر أحسب الإجمالي، جرّب تاني.');
                    return;
                }
                setQuoteProblem('');
                setQuote(answer.quote);
            })();
        }, 250);
        return () => {
            alive = false;
            window.clearTimeout(timer);
        };
    }, [chosen, qty, zone, how, pointsAsked, shopId, code]);

    const pointsCeiling = quote ? Math.max(0, quote.points_balance) : Math.max(0, points || 0);

    // The server keeps the address in pieces, not as one line: the courier reads
    // the street and the building, and the shop searches by area.
    function addressObject() {
        const where = [governorate.trim(), area.trim()].filter(Boolean).join('، ');
        return {
            area: where,
            street: street.trim(),
            building: building.trim(),
            floor: floor.trim(),
            landmark: landmark.trim(),
        };
    }

    function checkForm(): string {
        if (name.trim().length < 2) return 'اكتب اسمك.';
        if (digits(phone).length < 8) return 'اكتب رقم موبايل صح، عشان المحل يكلمك.';
        if (how === 'delivery') {
            if (zones.length === 0) return 'التوصيل مش متاح دلوقتي، اختار استلام من المحل.';
            if (!zone) return 'اختار منطقة التوصيل من القايمة.';
            if (area.trim().length < 2) return 'اكتب المنطقة (الحي) اللي نوصل فيها.';
            if (street.trim().length < 2) return 'اكتب اسم الشارع.';
        }
        if (pay !== 'cod') {
            const number = pay === 'instapay' ? payInfo && payInfo.instapay : payInfo && payInfo.wallet;
            if (!number) return 'التحويل مش متاح دلوقتي، اختار كاش عند الاستلام.';
            if (payRef.trim().length < 3) return 'اكتب رقم العملية اللي في التحويل.';
        }
        return '';
    }

    // The photo and the reference go on the order after it exists: the proof needs
    // the order's own folder, and the tracking token is the key that opens it.
    async function sendProof(orderId: string, token: string): Promise<boolean> {
        if (pay === 'cod') return true;
        let path = '';
        if (proofFile) {
            const upload = await uploadPaymentProof(shopId, orderId, proofFile);
            if ('error' in upload) return false;
            path = upload.path;
        }
        const answer = await attachPaymentProof(orderId, token, path, payRef.trim() || null);
        return !('error' in answer);
    }

    async function finish(orderId: string) {
        const answer = await attachDelivery(orderId, shopId, code, {
            // Without this the server saves a pickup order with no fee.
            fulfillment: how,
            address: how === 'delivery' ? addressObject() : null,
            zone: how === 'delivery' ? zone : null,
            slotDate: slotDate || null,
            slotWindow: slotWindow.trim() || null,
            payMethod: pay,
            points: pointsAsked,
        });
        if ('error' in answer) {
            setHalfDone({ orderId, token: '', needProof: false });
            setError('الحجز اتسجل، بس بيانات التوصيل ماتسجلتش.');
            return false;
        }
        const proofLanded = await sendProof(orderId, answer.token);
        if (!proofLanded) {
            setHalfDone({ orderId, token: answer.token, needProof: true });
            setError('الحجز اتسجل، بس بيانات التحويل ماتسجلتش.');
            return false;
        }
        const receipt: Done = {
            id: orderId,
            title: chosen ? chosen.title : 'حجز',
            qty,
            total: quote ? quote.total : null,
            at: Date.now(),
            token: answer.token,
            how,
        };
        saveLast(code, receipt);
        setDone(receipt);
        setHalfDone(null);
        setChosen(null);
        setQty(1);
        setError('');
        return true;
    }

    async function reserve() {
        if (!chosen || sending) return;
        const wrong = checkForm();
        if (wrong) {
            setError(wrong);
            return;
        }
        if (quoteProblem) {
            setError('مش قادر أحسب الإجمالي، جرّب تاني.');
            return;
        }
        setError('');
        setSending(true);
        const answer = await placeOrder({
            shopId,
            code,
            name: name.trim(),
            phone: phone.trim(),
            lines: [{ product_id: chosen.id, qty }],
        });
        if (isShopError(answer)) {
            setSending(false);
            // The server's own Arabic, word for word: it knows why it refused.
            setError(customerMessage(answer.error));
            return;
        }
        await finish(answer.id);
        setSending(false);
    }

    async function finishHalfDone() {
        if (!halfDone || sending) return;
        setSending(true);
        if (!halfDone.token) {
            // The delivery details never landed: finish them on the same order.
            await finish(halfDone.orderId);
        } else {
            const landed = await sendProof(halfDone.orderId, halfDone.token);
            if (landed) {
                const receipt: Done = {
                    id: halfDone.orderId,
                    title: chosen ? chosen.title : 'حجز',
                    qty,
                    total: quote ? quote.total : null,
                    at: Date.now(),
                    token: halfDone.token,
                    how,
                };
                saveLast(code, receipt);
                setDone(receipt);
                setHalfDone(null);
                setError('');
            } else {
                setError('الحجز اتسجل، بس بيانات التحويل ماتسجلتش.');
            }
        }
        setSending(false);
    }

    // The count comes from the server with the product. A sold-out thing stays on
    // the shelf with «خلص» on it rather than vanishing: the customer who came for
    // it deserves to see that it exists and is gone, not to wonder.
    const list = products || [];
    const soldOut = (item: Product) => item.stock !== undefined && item.stock !== null && item.stock <= 0;
    const ceiling = chosen && chosen.stock !== null && chosen.stock !== undefined ? Math.max(1, Math.min(5, chosen.stock)) : 5;

    return (
        <>
            <Panel
                title="اطلب من المحل"
                sub="دي حاجات المحل معروضها دلوقتي. تحجز اللي يعجبك بكارتك، وتستلمه من المحل أو نوصّلهولك. مفيش دفع على النت ولا بيانات كارت بنك."
            >
                {done ? (
                    <div className="nq-shop-done" role="status">
                        <b>تم الحجز</b>
                        <p>
                            {done.title} × {done.qty}
                            {done.total !== null ? ` · ${money(done.total)}` : ''}
                        </p>
                        <p className="nq-shop-done-when">
                            حجزت يوم {formatDay(done.at)} الساعة {formatTime(done.at)}
                        </p>
                        {done.token ? (
                            <>
                                <p className="nq-shop-code-line">
                                    حجزك رقم <b className="nq-shop-code">{done.token}</b>، تقدر تتابعه من صفحتك.
                                </p>
                                <button
                                    type="button"
                                    className="nq-shop-again"
                                    onClick={() => {
                                        void (async () => {
                                            try {
                                                await navigator.clipboard.writeText(done.token as string);
                                            } catch {
                                                // a browser that blocks the clipboard just means they copy it by hand
                                            }
                                        })();
                                    }}
                                >
                                    انسخ كود الحجز
                                </button>
                            </>
                        ) : null}
                        <p className="nq-shop-done-fine">
                            المحل شاف الحجز، وهيكلمك على الرقم اللي كتبته. مفيش أي مبلغ اتخصم منك على النت.
                        </p>
                        <button type="button" className="nq-shop-again" onClick={() => setDone(null)}>
                            احجز حاجة تانية
                        </button>
                    </div>
                ) : null}

                {products === null ? <p className="nq-sub">بجيب حاجات المحل…</p> : null}
                {problem ? <p className="nq-shop-problem">{problem}</p> : null}
                {products !== null && list.length === 0 && !problem ? (
                    <p className="nq-sub">المحل لسه مضيفش حاجات للبيع. بص تاني بعدين.</p>
                ) : null}

                {list.length > 0 && !chosen ? (
                    <ul className="nq-shop-grid">
                        {list.map((product) => {
                            const src = productImageUrl(product.image_path);
                            return (
                                <li key={product.id} className="nq-shop-card">
                                    {src ? (
                                        <img src={src} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
                                    ) : (
                                        <span className="nq-shop-card-empty" aria-hidden="true">▢</span>
                                    )}
                                    <b>{product.title}</b>
                                    {product.description ? <p>{product.description}</p> : null}
                                    <span className="nq-shop-card-price">{money(product.price)}</span>
                                    {soldOut(product) ? (
                                        <button type="button" className="is-out" disabled>
                                            خلص
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setChosen(product);
                                                setQty(1);
                                                setError('');
                                                setQuote(null);
                                                setQuoteProblem('');
                                            }}
                                        >
                                            احجز بكارتك
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                ) : null}

                {chosen ? (
                    <div className="nq-shop-reserve">
                        <div className="nq-shop-reserve-head">
                            {productImageUrl(chosen.image_path) ? (
                                <img src={productImageUrl(chosen.image_path) as string} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
                            ) : null}
                            <div>
                                <b>{chosen.title}</b>
                                <p>{money(chosen.price)} للواحدة</p>
                            </div>
                        </div>
                        <div className="nq-shop-qty">
                            <span>الكمية</span>
                            <div>
                                <button type="button" onClick={() => setQty((value) => Math.max(1, value - 1))} aria-label="أقل">
                                    −
                                </button>
                                <b>{qty}</b>
                                <button type="button" onClick={() => setQty((value) => Math.min(ceiling, value + 1))} aria-label="أكتر">
                                    +
                                </button>
                            </div>
                        </div>
                        <label className="nq-field">
                            <span>اسمك</span>
                            <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                        </label>
                        <label className="nq-field">
                            <span>رقم موبايلك</span>
                            <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" placeholder="01xxxxxxxxx" />
                            <i className="nq-hint">عشان المحل يكلمك لما الحجز يبقى جاهز.</i>
                        </label>

                        <p className="nq-shop-step">إزاي تستلم</p>
                        <div className="nq-shop-choice" role="tablist" aria-label="إزاي تستلم">
                            <button type="button" role="tab" aria-selected={how === 'pickup'} className={how === 'pickup' ? 'is-on' : ''} onClick={() => { setHow('pickup'); setError(''); }}>
                                هتستلم من المحل
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={how === 'delivery'}
                                className={how === 'delivery' ? 'is-on' : ''}
                                disabled={zonesReady && zones.length === 0}
                                onClick={() => { setHow('delivery'); setError(''); }}
                            >
                                توصيل
                            </button>
                        </div>

                        {how === 'delivery' ? (
                            <div className="nq-shop-delivery">
                                {zonesProblem ? <p className="nq-shop-error" role="alert">{zonesProblem}</p> : null}
                                {zones.length === 0 ? (
                                    <p className="nq-shop-error" role="status">التوصيل مش متاح دلوقتي، اختار استلام من المحل.</p>
                                ) : null}
                                {zones.length > 0 ? <p className="nq-shop-step">منطقة التوصيل</p> : null}
                                {zones.length > 0 ? (
                                    <div className="nq-shop-zones" role="tablist" aria-label="منطقة التوصيل">
                                        {zones.map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={zone === item.id}
                                                className={zone === item.id ? 'is-on' : ''}
                                                onClick={() => { setZone(item.id); setError(''); }}
                                            >
                                                {item.name}
                                                <span>{money(item.fee)}</span>
                                            </button>
                                        ))}
                                    </div>
                                ) : null}
                                {quote && quote.fee > 0 ? <p className="nq-shop-fee">رسوم التوصيل {money(quote.fee)}</p> : null}
                                <label className="nq-field">
                                    <span>المحافظة</span>
                                    <input value={governorate} onChange={(event) => { setGovernorate(event.target.value); setError(''); }} autoComplete="address-level1" />
                                </label>
                                <label className="nq-field">
                                    <span>المنطقة (الحي)</span>
                                    <input value={area} onChange={(event) => { setArea(event.target.value); setError(''); }} autoComplete="address-level2" />
                                </label>
                                <label className="nq-field">
                                    <span>الشارع</span>
                                    <input value={street} onChange={(event) => { setStreet(event.target.value); setError(''); }} autoComplete="address-line1" />
                                </label>
                                <div className="nq-shop-two">
                                    <label className="nq-field">
                                        <span>العمارة</span>
                                        <input value={building} onChange={(event) => { setBuilding(event.target.value); setError(''); }} inputMode="numeric" />
                                    </label>
                                    <label className="nq-field">
                                        <span>الدور</span>
                                        <input value={floor} onChange={(event) => { setFloor(event.target.value); setError(''); }} inputMode="numeric" />
                                    </label>
                                </div>
                                <label className="nq-field">
                                    <span>علامة مميزة</span>
                                    <input value={landmark} onChange={(event) => { setLandmark(event.target.value); setError(''); }} placeholder="جنب مسجد، فوق صيدلية…" />
                                </label>
                                <label className="nq-field">
                                    <span>ميعاد تحبه (اختياري)</span>
                                    <input type="date" value={slotDate} onChange={(event) => setSlotDate(event.target.value)} />
                                </label>
                                <label className="nq-field">
                                    <span>فترة اليوم (اختياري)</span>
                                    <input value={slotWindow} onChange={(event) => setSlotWindow(event.target.value)} placeholder="مثال: ٤ لـ٧" />
                                </label>
                            </div>
                        ) : null}

                        <p className="nq-shop-step">إزاي تدفع</p>
                        <div className="nq-shop-choice" role="tablist" aria-label="إزاي تدفع">
                            <button type="button" role="tab" aria-selected={pay === 'cod'} className={pay === 'cod' ? 'is-on' : ''} onClick={() => { setPay('cod'); setError(''); }}>
                                كاش عند الاستلام
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={pay === 'instapay'}
                                className={pay === 'instapay' ? 'is-on' : ''}
                                disabled={!payInfo || !payInfo.instapay}
                                onClick={() => { setPay('instapay'); setError(''); }}
                            >
                                إنستا باي
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={pay === 'wallet'}
                                className={pay === 'wallet' ? 'is-on' : ''}
                                disabled={!payInfo || !payInfo.wallet}
                                onClick={() => { setPay('wallet'); setError(''); }}
                            >
                                فودافون كاش
                            </button>
                        </div>

                        {pay !== 'cod' ? (
                            <div className="nq-shop-transfer">
                                {(() => {
                                    const number = pay === 'instapay' ? payInfo && payInfo.instapay : payInfo && payInfo.wallet;
                                    if (!number) {
                                        return (
                                            <p className="nq-shop-error" role="alert">
                                                التحويل مش متاح دلوقتي، اختار كاش عند الاستلام.
                                            </p>
                                        );
                                    }
                                    return (
                                        <>
                                            <div className="nq-shop-topay" role="status">
                                                <p className="nq-shop-topay-label">حوّل على</p>
                                                <p className="nq-shop-topay-number" dir="ltr">{number}</p>
                                                {payInfo && payInfo.name ? <p className="nq-shop-topay-name">{payInfo.name}</p> : null}
                                                {payInfo && payInfo.note ? <p className="nq-shop-fine">{payInfo.note}</p> : null}
                                            </div>
                                            <label className="nq-field">
                                                <span>رقم العملية</span>
                                                <input value={payRef} onChange={(event) => { setPayRef(event.target.value); setError(''); }} placeholder="الرقم اللي في رسالة التحويل" />
                                            </label>
                                            <label className="nq-field">
                                                <span>ارفع صورة التحويل</span>
                                                <input
                                                    type="file"
                                                    accept="image/*"
                                                    onChange={(event) => setProofFile(event.target.files && event.target.files[0] ? event.target.files[0] : null)}
                                                />
                                                <i className="nq-hint">{proofFile ? `الصورة: ${proofFile.name}` : 'صورة من شاشة التحويل بتسرّع التأكيد.'}</i>
                                            </label>
                                        </>
                                    );
                                })()}
                            </div>
                        ) : null}

                        <p className="nq-shop-step">نقطك</p>
                        <label className="nq-field">
                            <span>استخدم نقطك</span>
                            <input
                                value={usePoints}
                                onChange={(event) => setUsePoints(event.target.value)}
                                inputMode="numeric"
                                placeholder={pointsCeiling > 0 ? `لحد ${count(pointsCeiling)} نقطة` : 'مفيش نقط تستخدمها'}
                            />
                            <i className="nq-hint">
                                {quote && quote.points_balance > 0
                                    ? `عندك ${count(quote.points_balance)} نقطة.`
                                    : typeof points === 'number' && points > 0
                                        ? `عندك ${count(points)} نقطة.`
                                        : 'لسه مفيش نقط على كارتك.'}
                            </i>
                        </label>

                        <div className="nq-shop-sum" role="status">
                            {quoteProblem ? (
                                <p className="nq-shop-error">{quoteProblem}</p>
                            ) : quote ? (
                                <>
                                    {quote.products > 0 ? (
                                        <p className="nq-shop-sum-line">
                                            <span>الأصناف</span>
                                            <b>{money(quote.products)}</b>
                                        </p>
                                    ) : null}
                                    {how === 'delivery' && quote.fee > 0 ? (
                                        <p className="nq-shop-sum-line">
                                            <span>رسوم التوصيل</span>
                                            <b>{money(quote.fee)}</b>
                                        </p>
                                    ) : null}
                                    {quote.discount > 0 ? (
                                        <p className="nq-shop-sum-line">
                                            <span>خصم النقط</span>
                                            <b>− {money(quote.discount)}</b>
                                        </p>
                                    ) : null}
                                    <p className="nq-shop-sum-total">
                                        <span>الإجمالي</span>
                                        <b>{money(quote.total)}</b>
                                    </p>
                                </>
                            ) : (
                                <p className="nq-sub">بحسب…</p>
                            )}
                        </div>

                        {error ? (
                            <p className="nq-shop-error" role="alert">
                                {error}
                            </p>
                        ) : null}
                        <div className="nq-shop-reserve-act">
                            {halfDone ? (
                                <button type="button" className="nq-shop-cta" onClick={() => { void finishHalfDone(); }} disabled={sending}>
                                    {sending ? 'بيكمّل…' : 'كمّل البيانات'}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="nq-shop-cta"
                                    onClick={() => { void reserve(); }}
                                    disabled={sending || quoting || Boolean(quoteProblem)}
                                >
                                    {sending ? 'بيحجز…' : 'تأكيد الحجز'}
                                </button>
                            )}
                            <button
                                type="button"
                                className="nq-shop-back"
                                onClick={() => {
                                    setChosen(null);
                                    setError('');
                                    setHalfDone(null);
                                    setQuote(null);
                                    setQuoteProblem('');
                                }}
                            >
                                رجوع
                            </button>
                        </div>
                        <p className="nq-shop-fine">الحجز مش دفع. مفيش بيانات كارت بنك بتتكتب هنا، ومفيش مبلغ بيتخصم منك على النت. الحجز باسم كارتك عند المحل.</p>
                    </div>
                ) : null}
            </Panel>
        </>
    );
}
