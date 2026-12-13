import React, { useEffect, useState } from 'react';
import { Panel } from './ui';
import { formatDay, formatTime } from './lib/model';
import { isShopError, listPublicProducts, placeOrder, productImageUrl } from './lib/storefront';
import { customerMessage } from './lib/customerError';
import type { Product } from './lib/storefront';

// The shop's shelf on the customer's own card.
//
// This block is Arabic always, whatever language the shop picked for its own
// screens: the reader is the customer, and the shop cannot know what they read.
// So nothing here goes through the translation layer at all — the words are
// Arabic where they live.
//
// The identity is the card. The code in the link is who they are, exactly like
// the rest of this page: no login, no account, no password. What the customer
// types is a name and a phone number so the shop can call them when it is ready.
//
// A reservation is a hold, not a payment. Nothing is charged, no card details
// are ever asked for, and the screen says both out loud.
//
// Prices come from the server. The list is the shop's own product function, and
// the total shown after reserving is the sum of the server's prices, because the
// server recomputes the same thing when it writes the reservation down.

const LAST_KEY = (code: string) => `notqa.card.order.v1.${code}`;

type Done = { id: string; title: string; qty: number; total: number; at: number };

function readLast(code: string): Done | null {
    try {
        const raw = window.localStorage.getItem(LAST_KEY(code));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Done;
        if (!parsed || typeof parsed.total !== 'number' || typeof parsed.title !== 'string') return null;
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

export function CustomerShop({ code, shopId, customerName }: { code: string; shopId: string; customerName: string }) {
    const [products, setProducts] = useState<Product[] | null>(null);
    const [problem, setProblem] = useState('');
    const [chosen, setChosen] = useState<Product | null>(null);
    const [qty, setQty] = useState(1);
    const [name, setName] = useState(customerName);
    const [phone, setPhone] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState<Done | null>(() => readLast(code));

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

    async function reserve() {
        if (!chosen || sending) return;
        if (name.trim().length < 2) {
            setError('اكتب اسمك.');
            return;
        }
        if (phone.replace(/[^\d]/g, '').length < 8) {
            setError('اكتب رقم موبايل صح، عشان المحل يكلمك.');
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
        setSending(false);
        if (isShopError(answer)) {
            // The server's own Arabic, word for word: it knows why it refused.
            setError(customerMessage(answer.error));
            return;
        }
        const receipt: Done = { id: answer.id, title: chosen.title, qty, total: chosen.price * qty, at: Date.now() };
        saveLast(code, receipt);
        setDone(receipt);
        setChosen(null);
        setQty(1);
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
                sub="دي حاجات المحل معروضها دلوقتي. تحجز اللي يعجبك بكارتك، وتستلمه من المحل. مفيش دفع على النت ولا بيانات كارت بنك."
            >
                {done ? (
                    <div className="nq-shop-done" role="status">
                        <b>تم الحجز</b>
                        <p>
                            {done.title} × {done.qty} · {money(done.total)}
                        </p>
                        <p className="nq-shop-done-when">
                            حجزت يوم {formatDay(done.at)} الساعة {formatTime(done.at)}
                        </p>
                        <p className="nq-shop-done-fine">
                            المحل شاف الحجز، وهيكلمك على الرقم اللي كتبته لما يبقى جاهز. مفيش أي مبلغ اتخصم منك.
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
                            <b className="nq-shop-total">{money(chosen.price * qty)}</b>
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
                        {error ? (
                            <p className="nq-shop-error" role="alert">
                                {error}
                            </p>
                        ) : null}
                        <div className="nq-shop-reserve-act">
                            <button type="button" className="nq-shop-cta" onClick={() => { void reserve(); }} disabled={sending}>
                                {sending ? 'بيحجز…' : 'أكّد الحجز بكارتك'}
                            </button>
                            <button type="button" className="nq-shop-back" onClick={() => { setChosen(null); setError(''); }}>
                                رجوع
                            </button>
                        </div>
                        <p className="nq-shop-fine">الحجز مش دفع. مفيش فلوس بتتحصل دلوقتي، ومفيش بيانات كارت بنك بتتكتب هنا. الحجز باسم كارتك عند المحل.</p>
                    </div>
                ) : null}
            </Panel>
        </>
    );
}
