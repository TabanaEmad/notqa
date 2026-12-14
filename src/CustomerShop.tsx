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
// No number on this screen is worked out here. The basket holds what and how many;
// the total, the delivery fee and the value of the points all come back from
// quote_order: one arithmetic, on the server, for the shop and the customer alike.

const LAST_KEY = (code: string) => `notqa.card.order.v1.${code}`;
const CART_KEY = (code: string) => `notqa.card.cart.v1.${code}`;

type Done = {
    id: string;
    title: string;
    qty: number;
    total: number | null;
    at: number;
    token?: string;
    how?: 'pickup' | 'delivery';
};

// A basket line keeps the product's own name and price for the screen; what goes
// to the server is only the product id and how many, because the price is the
// shop's and it is worked out there.
type CartLine = { id: string; title: string; price: number; qty: number; stock: number | null };

function readJson<T>(key: string): T | null {
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

function writeJson(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // a browser that blocks storage just means it lasts this visit
    }
}

function readLast(code: string): Done | null {
    const parsed = readJson<Done>(LAST_KEY(code));
    if (!parsed || typeof parsed.title !== 'string') return null;
    return parsed;
}

// The basket outlives a closed tab: a customer who goes to look for their card,
// or whose phone rings, comes back to what they had.
function readCart(code: string): CartLine[] {
    const rows = readJson<CartLine[]>(CART_KEY(code));
    if (!Array.isArray(rows)) return [];
    return rows
        .filter((row) => row && typeof row.id === 'string' && typeof row.title === 'string' && Number(row.qty) > 0)
        .map((row) => ({ id: row.id, title: row.title, price: Number(row.price) || 0, qty: Math.max(1, Math.round(Number(row.qty) || 1)), stock: row.stock === null || row.stock === undefined ? null : Number(row.stock) }));
}

// The shelf is on the customer's own page, which is Arabic in every language the
// shop picks, so a price is written with the same numerals as the rest of it.
function money(value: number): string {
    return `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ج.م`;
}

const count = (value: number): string => new Intl.NumberFormat('ar-EG').format(value);

const digits = (text: string): string => text.replace(/[^\d٠-٩]/g, '');
const latinDigits = (text: string): string => text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

// أرقام التحويل اللي العميل بيبعت عليها.
//
// صفحة العميل من غير جلسة، فبتقرا الأعمدة دي من صف المحل بالمفتاح العام. لو
// السياسة مانعاها، بيرجع فاضي — وساعتها الشاشة بتقول «التحويل مش متاح دلوقتي»
// بدل ما تسيب خانة فاضية العميل يحوّل عليها وهو مش عارف فين.
type PayInfo = { instapay: string; wallet: string; name: string; note: string };

async function readPayInfo(shopId: string): Promise<PayInfo | null> {
    if (!shopId) return null;
    try {
        // الدالة دي هي اللي بتطلّع بيانات المحل للعميل من غير جلسة، ومعاها أرقام
        // التحويل. القراءة المباشرة من جدول المحلات محجوبة بالسياسة، فبترجع فاضي
        // وتبقى خانة التحويل مقفولة على العميل وهو عنده رقم يحوّل عليه.
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_public`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ p_shop: shopId }),
        });
        if (!response.ok) return null;
        const answer = (await response.json()) as
            | { instapay_address?: string | null; wallet_number?: string | null; wallet_name?: string | null; pay_note?: string | null }[]
            | { instapay_address?: string | null; wallet_number?: string | null; wallet_name?: string | null; pay_note?: string | null }
            | null;
        const row = Array.isArray(answer) ? answer[0] : answer;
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

// رصيد الكارت من السيرفر.
//
// الرابط اللي مع العميل فيه صورة الرصيد وقت ما الكارت اتطبع، واللي بيقراه دلوقتي
// هو الحقيقة. الدالة محتاجة آخر ٤ أرقام من موبايله، فبنسأله مرة واحدة، بنحفظهم
// على جهازه، وبعد كده بنقرا لوحدنا كل ما يفتح صفحته.
const PHONE4_KEY = 'notqa.card.phone4.v1';

function phone4Map(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(PHONE4_KEY);
        return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
        return {};
    }
}

function savedPhone4(code: string): string {
    return phone4Map()[code] || '';
}

function savePhone4(code: string, value: string) {
    try {
        const map = phone4Map();
        map[code] = value;
        window.localStorage.setItem(PHONE4_KEY, JSON.stringify(map));
    } catch {
        // التخزين مقفول: هنسأله تاني المرة الجاية
    }
}

type LiveCard = { points: number; stamps: number; stampsForFree: number; pointValue: number };

async function readLiveCard(shopId: string, code: string, phone4: string): Promise<LiveCard | { error: string }> {
    if (!shopId || !code) return { error: 'مفيش كارت.' };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/card_public`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ p_shop: shopId, p_code: code, p_phone4: phone4 }),
        });
        const text = await response.text();
        let body: unknown = null;
        try {
            body = JSON.parse(text);
        } catch {
            body = null;
        }
        if (!response.ok) {
            // جملة السيرفر العربي بتتعرض زي ما هي (زي «محاولات كتير»)، وأي كود أو
            // تفاصيل تقنية بتطلع في الكونسول وبس.
            const message = body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string' ? (body as { message: string }).message : '';
            const clean = message.length > 0 && /[\u0600-\u06FF]/.test(message) && !/PGRST|schema|transaction|error/i.test(message);
            if (!clean) console.warn('card_public', response.status, text);
            return { error: clean ? message : 'مش قادر أجيب رصيدك دلوقتي.' };
        }
        const row = (Array.isArray(body) ? body[0] : body) as { points?: number; stamps?: number; stamps_for_free?: number; point_value?: number } | null;
        if (!row) return { error: 'مفيش رصيد على الكارت ده.' };
        return {
            points: Number(row.points) || 0,
            stamps: Number(row.stamps) || 0,
            stampsForFree: Number(row.stamps_for_free) || 0,
            pointValue: Number(row.point_value) || 0,
        };
    } catch (error) {
        console.warn('card_public', error);
        return { error: 'مش قادر أجيب رصيدك دلوقتي.' };
    }
}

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
    const [cart, setCart] = useState<CartLine[]>(() => readCart(code));
    const [checkout, setCheckout] = useState(false);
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
    // الرصيد الحقيقي، وآخر ٤ أرقام اللي الدالة محتاجاها.
    const [live, setLive] = useState<LiveCard | null>(null);
    const [askPhone4, setAskPhone4] = useState(false);
    const [phone4, setPhone4] = useState('');
    const [phone4Busy, setPhone4Busy] = useState(false);
    const [phone4Note, setPhone4Note] = useState('');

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

    // The basket is the customer's, so it is kept on their own device.
    useEffect(() => {
        writeJson(CART_KEY(code), cart);
        // The bar at the bottom of the page counts what is in the basket, and it
        // lives outside this component.
        try {
            window.dispatchEvent(new Event('notqa:cart'));
        } catch {
            // no window events is not a reason to lose the basket
        }
    }, [cart, code]);

    // Every change to the basket asks the server again. This is a read: it moves
    // nothing, and it is the only place a total comes from.
    const pointsAsked = Math.max(0, Number(latinDigits(usePoints)) || 0);
    const basket = cart.map((line) => ({ product_id: line.id, qty: line.qty }));
    const basketKey = cart.map((line) => `${line.id}x${line.qty}`).join(',');
    useEffect(() => {
        if (cart.length === 0) {
            setQuote(null);
            setQuoteProblem('');
            return;
        }
        let alive = true;
        setQuoting(true);
        const timer = window.setTimeout(() => {
            void (async () => {
                const answer = await quoteOrder(shopId, code, basket, how === 'delivery' ? zone || null : null, pointsAsked);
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
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [basketKey, zone, how, pointsAsked, shopId, code, cart.length]);

    const cardPoints = live ? live.points : points;
    const pointsCeiling = quote ? Math.max(0, quote.points_balance) : Math.max(0, cardPoints || 0);

    function add(product: Product) {
        setError('');
        setCart((current) => {
            const found = current.find((line) => line.id === product.id);
            if (found) {
                const ceiling = product.stock === null || product.stock === undefined ? found.qty + 1 : Math.min(found.qty + 1, Math.max(1, product.stock));
                return current.map((line) => (line.id === product.id ? { ...line, qty: ceiling } : line));
            }
            return [
                ...current,
                {
                    id: product.id,
                    title: product.title,
                    price: product.price,
                    qty: 1,
                    stock: product.stock === null || product.stock === undefined ? null : product.stock,
                },
            ];
        });
    }

    function setQty(id: string, qty: number) {
        setCart((current) => current.map((line) => (line.id === id ? { ...line, qty: Math.max(1, Math.min(qty, line.stock === null ? 20 : Math.max(1, line.stock))) } : line)));
    }

    function drop(id: string) {
        setCart((current) => current.filter((line) => line.id !== id));
    }

    function addressObject() {
        // The server keeps the address in pieces, not as one line: the courier reads
        // the street and the building, and the shop searches by area.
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
        if (cart.length === 0) return 'السلة فاضية. اختار حاجة الأول.';
        // The customer is told which line, and how many are actually there.
        for (const line of cart) {
            if (line.stock !== null && line.qty > line.stock) {
                return `${line.title}: المتاح ${count(Math.max(0, line.stock))} بس.`;
            }
        }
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

    function receiptOf(orderId: string, token: string): Done {
        return {
            id: orderId,
            title: cart.length === 1 ? cart[0].title : `${count(cart.length)} أصناف`,
            qty: cart.reduce((sum, line) => sum + line.qty, 0),
            total: quote ? quote.total : null,
            at: Date.now(),
            token,
            how,
        };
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
        const receipt = receiptOf(orderId, answer.token);
        writeJson(LAST_KEY(code), receipt);
        setDone(receipt);
        setHalfDone(null);
        setCart([]);
        setCheckout(false);
        setError('');
        return true;
    }

    // كل ما الصفحة تفتح: لو آخر ٤ أرقام محفوظين من مرة قبل كده، الرصيد بيتبعت
    // لوحده من غير ما نسأله تاني.
    useEffect(() => {
        const saved = savedPhone4(code);
        if (!saved || !shopId) return;
        let alive = true;
        void (async () => {
            const answer = await readLiveCard(shopId, code, saved);
            if (!alive) return;
            if ('error' in answer) {
                setPhone4Note(answer.error);
                return;
            }
            setLive(answer);
        })();
        return () => {
            alive = false;
        };
    }, [shopId, code]);

    async function refreshBalance() {
        const digits = latinDigits(phone4).replace(/\D/g, '').slice(0, 4);
        if (digits.length !== 4) {
            setPhone4Note('اكتب آخر ٤ أرقام من رقم موبايلك.');
            return;
        }
        setPhone4Busy(true);
        setPhone4Note('');
        const answer = await readLiveCard(shopId, code, digits);
        setPhone4Busy(false);
        if ('error' in answer) {
            setPhone4Note(answer.error);
            return;
        }
        savePhone4(code, digits);
        setLive(answer);
        setAskPhone4(false);
        setPhone4('');
    }

    async function reserve() {
        if (cart.length === 0 || sending) return;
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
            lines: cart.map((line) => ({ product_id: line.id, qty: line.qty })),
        });
        if (isShopError(answer)) {
            setSending(false);
            // The server's own Arabic, word for word: it knows why it refused. It
            // names the line that is short, and that name is what the customer sees.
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
            await finish(halfDone.orderId);
        } else {
            const landed = await sendProof(halfDone.orderId, halfDone.token);
            if (landed) {
                const receipt = receiptOf(halfDone.orderId, halfDone.token);
                writeJson(LAST_KEY(code), receipt);
                setDone(receipt);
                setHalfDone(null);
                setCart([]);
                setCheckout(false);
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
    // A thing with no stock is not on the shelf: it disappears rather than sitting
    // there saying «خلص». The shop's own rule: no sale without stock.
    const list = (products || []).filter((item) => !(item.stock !== undefined && item.stock !== null && item.stock <= 0));
    const soldOut = (item: Product) => item.stock !== undefined && item.stock !== null && item.stock <= 0;
    const inCart = (id: string) => cart.find((line) => line.id === id);
    const basketCount = cart.reduce((sum, line) => sum + line.qty, 0);

    return (
        <>
            <Panel
                title="اطلب من المحل"
                sub="دي حاجات المحل معروضها دلوقتي. ضيف اللي يعجبك للسلة، وتستلمه من المحل أو نوصّلهولك. مفيش دفع على النت ولا بيانات كارت بنك."
            >
                {done ? (
                    <div className="nq-shop-done" role="status">
                        <b>تم الحجز</b>
                        <p>
                            {done.title}
                            {done.qty > 0 ? ` · ${count(done.qty)} قطعة` : ''}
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
                <div className="nq-shop-balance">
                    {live ? (
                        <p>
                            عندك <b>{count(live.points)}</b> نقطة
                            {live.stampsForFree > 0 ? ` و${count(live.stamps)} من ${count(live.stampsForFree)} أختام` : ''}.
                        </p>
                    ) : askPhone4 ? (
                        <p>اكتب آخر ٤ أرقام من رقم موبايلك، ونشوف رصيدك.</p>
                    ) : (
                        <p>الرصيد اللي في الكارت صورة وقت الطباعة. حدّثه تشوفه دلوقتي.</p>
                    )}
                    {askPhone4 ? (
                        <div className="nq-shop-p4">
                            <input
                                value={phone4}
                                onChange={(event) => setPhone4(event.target.value)}
                                inputMode="numeric"
                                maxLength={4}
                                placeholder="٤ أرقام"
                                aria-label="آخر ٤ أرقام من الموبايل"
                            />
                            <button type="button" onClick={() => void refreshBalance()} disabled={phone4Busy}>
                                {phone4Busy ? 'بجيب…' : 'اعرض رصيدي'}
                            </button>
                        </div>
                    ) : (
                        <button type="button" className="nq-shop-again" onClick={() => { setAskPhone4(true); setPhone4Note(''); }}>
                            حدّث رصيدي
                        </button>
                    )}
                    {phone4Note ? <p className="nq-shop-problem">{phone4Note}</p> : null}
                </div>
                {products !== null && list.length === 0 && !problem ? (
                    <p className="nq-sub">المحل لسه مضيفش حاجات للبيع. بص تاني بعدين.</p>
                ) : null}

                {list.length > 0 && !checkout ? (
                    <ul className="nq-shop-grid">
                        {list.map((product) => {
                            const src = productImageUrl(product.image_path);
                            const mine = inCart(product.id);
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
                                        <button type="button" onClick={() => add(product)}>
                                            {mine ? `في السلة (${count(mine.qty)}) · زوّد` : 'ضيف للسلة'}
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                ) : null}

                {cart.length > 0 && !checkout ? (
                    <div className="nq-shop-cart">
                        <p className="nq-shop-step">السلة</p>
                        <ul>
                            {cart.map((line) => (
                                <li key={line.id}>
                                    <div className="nq-shop-cart-name">
                                        <b>{line.title}</b>
                                        <span>{money(line.price)} للواحدة</span>
                                    </div>
                                    <div className="nq-shop-qty">
                                        <div>
                                            <button type="button" onClick={() => setQty(line.id, line.qty - 1)} aria-label="أقل">
                                                −
                                            </button>
                                            <b>{count(line.qty)}</b>
                                            <button type="button" onClick={() => setQty(line.id, line.qty + 1)} aria-label="أكتر">
                                                +
                                            </button>
                                        </div>
                                    </div>
                                    <button type="button" className="nq-shop-cart-drop" onClick={() => drop(line.id)}>
                                        شيل
                                    </button>
                                </li>
                            ))}
                        </ul>
                        <div className="nq-shop-sum" role="status">
                            {quoteProblem ? (
                                <p className="nq-shop-error">{quoteProblem}</p>
                            ) : quote ? (
                                <p className="nq-shop-sum-total">
                                    <span>الإجمالي</span>
                                    <b>{money(quote.total)}</b>
                                </p>
                            ) : (
                                <p className="nq-sub">بحسب…</p>
                            )}
                        </div>
                        <button
                            type="button"
                            className="nq-shop-cta"
                            onClick={() => {
                                setError('');
                                setCheckout(true);
                            }}
                            disabled={quoting || Boolean(quoteProblem)}
                        >
                            كمّل الطلب ({count(basketCount)})
                        </button>
                    </div>
                ) : null}

                {checkout && cart.length > 0 ? (
                    <div className="nq-shop-reserve">
                        <p className="nq-shop-step">الطلب</p>
                        <ul className="nq-shop-cart-lines">
                            {cart.map((line) => (
                                <li key={line.id}>
                                    <span>
                                        {line.title} × {count(line.qty)}
                                    </span>
                                    <b>{money(line.price * line.qty)}</b>
                                </li>
                            ))}
                        </ul>

                        <label className="nq-field">
                            <span>اسمك</span>
                            <input value={name} onChange={(event) => { setName(event.target.value); setError(''); }} autoComplete="name" />
                        </label>
                        <label className="nq-field">
                            <span>رقم موبايلك</span>
                            <input value={phone} onChange={(event) => { setPhone(event.target.value); setError(''); }} inputMode="tel" autoComplete="tel" placeholder="01xxxxxxxxx" />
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
                                onChange={(event) => { setUsePoints(event.target.value); setError(''); }}
                                inputMode="numeric"
                                placeholder={pointsCeiling > 0 ? `لحد ${count(pointsCeiling)} نقطة` : 'مفيش نقط تستخدمها'}
                            />
                            <i className="nq-hint">
                                {quote && quote.points_balance > 0
                                    ? `عندك ${count(quote.points_balance)} نقطة.`
                                    : typeof cardPoints === 'number' && cardPoints > 0
                                        ? `عندك ${count(cardPoints)} نقطة.`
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
                                    setCheckout(false);
                                    setError('');
                                    setHalfDone(null);
                                }}
                            >
                                رجوع للسلة
                            </button>
                        </div>
                        <p className="nq-shop-fine">الحجز مش دفع. مفيش بيانات كارت بنك بتتكتب هنا، ومفيش مبلغ بيتخصم منك على النت. الحجز باسم كارتك عند المحل.</p>
                    </div>
                ) : null}
            </Panel>
        </>
    );
}
