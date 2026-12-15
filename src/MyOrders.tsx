import React, { useEffect, useState } from 'react';
import { formatDay, formatTime } from './lib/model';
import { myOrders, orderTrack } from './lib/deliveryApi';
import type { MyOrder, TrackOrder } from './lib/deliveryApi';

// «طلباتي»: كل طلب العميل وحالته، من غير تسجيل دخول.
//
// الكارت هو الهوية، وآخر أربع أرقام من موبايله هي التاني: حاجتين بيعرفهم، ومش
// كلمة سر. الأرقام الأربعة بتتحفظ على الجهاز عشان المرة الجاية تفتح على طول.
//
// مفيش رقم بيتحسب هنا: الإجمالي والرسوم والمطلوب عند الاستلام كلهم جايين من
// السيرفر مع الطلب.

const phone4Key = (code: string) => `notqa.card.phone4.v1.${code}`;
const localOrdersKey = (code: string) => `notqa.card.orders.v1.${code}`;

// الطلبات اللي اتعملت من الكارت على الجهاز ده. بتتعرض فوق قايمة السيرفر لحد ما
// السيرفر يرجّعها، وبعدها بتتشال من هنا (نفس الـid أو نفس التوكن = نفس الطلب).
type LocalOrder = { id: string; title: string; qty: number; total: number | null; at: number; token?: string };

function readLocalOrders(code: string): LocalOrder[] {
    try {
        const raw = window.localStorage.getItem(localOrdersKey(code));
        const rows = raw ? (JSON.parse(raw) as LocalOrder[]) : [];
        return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === 'string') : [];
    } catch {
        return [];
    }
}
const seenKey = (code: string) => `notqa.card.seen.v1.${code}`;

// What the customer last saw of each order. A status that is not in here, or is
// different from it, is news worth a dot.
function readSeen(code: string): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(seenKey(code));
        const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function writeSeen(code: string, seen: Record<string, string>) {
    try {
        window.localStorage.setItem(seenKey(code), JSON.stringify(seen));
    } catch {
        // a browser that blocks storage just means the dot shows again next visit
    }
}

function readPhone4(code: string): string {
    try {
        return window.localStorage.getItem(phone4Key(code)) || '';
    } catch {
        return '';
    }
}

function savePhone4(code: string, value: string) {
    try {
        window.localStorage.setItem(phone4Key(code), value);
    } catch {
        // a browser that blocks storage just means they type it again next visit
    }
}

const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
const money = (value: number) => `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ج.م`;

// The states the server uses, in the customer's words.
// الحالات اللي `my_orders` بترجّعها فعلًا (١١)، بكلام العميل. أي قيمة تانية
// بتتعرض زي ما هي — مش بتختفي ومش بتترجم غلط.
const STATUS: Record<string, string> = {
    pending: 'محجوز — مستني تأكيد المحل',
    confirmed: 'المحل أكّده',
    preparing: 'بيتجهّز',
    ready: 'جاهز',
    out: 'في الطريق',
    delivered: 'اتسلّم',
    collected: 'اتستلم من المحل',
    failed: 'فشل التسليم',
    returned: 'رجع للمحل',
    rejected: 'المحل رفضه',
    cancelled: 'ملغي',
};

const statusWord = (status: string): string => STATUS[String(status || '').toLowerCase()] || status || '—';

// مسار الطلب: أربع خطوات، والقيم اللي السيرفر بيبعتها هي اللي بتحدد الخطوة.
// اللي مش في المسار (ملغي/مرتجع/فشل) بيتعرض مسار منفصل، وأي حالة مش معروفة
// بتتعرض بنصها زي ما هي — مش بتختفي.
const STEPS: { id: string; label: string; from: string[] }[] = [
    { id: 'received', label: 'محجوز', from: ['pending'] },
    { id: 'confirmed', label: 'المحل أكّده', from: ['confirmed'] },
    { id: 'preparing', label: 'بيتجهّز', from: ['preparing'] },
    { id: 'ready', label: 'جاهز', from: ['ready'] },
    { id: 'out', label: 'في الطريق', from: ['out'] },
    { id: 'done', label: 'اتسلّم', from: ['delivered', 'collected'] },
];
const OFF_ROUTE = ['cancelled', 'canceled', 'rejected', 'returned', 'failed'];

function routeOf(status: string): { step: number; off: boolean; label: string } {
    const key = String(status || '').toLowerCase();
    const step = STEPS.findIndex((row) => row.from.includes(key));
    return { step, off: OFF_ROUTE.includes(key) || step === -1, label: statusWord(status) };
}

// حالة الدفع بكلام عربي؛ أي قيمة مش معروفة بتتعرض زي ما هي.
// حالات الدفع الخمسة اللي السيرفر بيبعتها.
const PAY: Record<string, string> = {
    unpaid: 'متسددش',
    claimed: 'العميل قال حوّل',
    confirmed: 'المحل أكّد التحويل',
    rejected: 'التحويل اترفض',
    refunded: 'اترجّع',
};
const payWord = (status: string): string => PAY[String(status || '').toLowerCase()] || status || '—';

const dayOf = (iso: string): string => {
    const at = Date.parse(iso);
    return Number.isFinite(at) ? formatDay(at) : '';
};

export function MyOrders({ shopId, code }: { shopId: string; code: string }) {
    const [phone4, setPhone4] = useState(() => readPhone4(code));
    const [typed, setTyped] = useState('');
    // السيرفر بيطلب الكود وآخر ٤ أرقام مع بعض عن قصد (الكود لوحده بيخلي أي حد
    // يقرا طلبات الناس)، فالرقم شرط. ولو الرقم محفوظ على الجهاز من مرة قبل كده
    // بنبعته تلقائي من غير ما نسأل.
    const [stage, setStage] = useState<'ask' | 'loading' | 'list' | 'empty' | 'error'>(() => (readPhone4(code) ? 'loading' : 'ask'));
    const [orders, setOrders] = useState<MyOrder[]>([]);
    const [message, setMessage] = useState('');
    const [copied, setCopied] = useState('');
    const [round, setRound] = useState(0);
    // حجز جديد على نفس الجهاز: بنقرا تاني بدل ما نستنى ريلود.
    useEffect(() => {
        const onNew = () => setRound((value) => value + 1);
        // رجوع العميل للتاب: بنقرا الطلبات من السيرفر تاني، عشان الحالة تكون
        // اللي عليها دلوقتي مش اللي كانت وقت ما فتح الصفحة.
        const onVisible = () => {
            if (document.visibilityState === 'visible') setRound((value) => value + 1);
        };
        window.addEventListener('notqa:orders', onNew);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.removeEventListener('notqa:orders', onNew);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, []);
    // How many orders were news when this page was opened. It stays for the visit
    // and clears next time, so the dot is not gone before it is read.
    const [news, setNews] = useState(0);

    useEffect(() => {
        if (!shopId || !phone4) {
            setStage('ask');
            return;
        }
        let alive = true;
        setStage('loading');
        void (async () => {
            const answer = await myOrders(shopId, code, phone4);
            if (!alive) return;
            if ('error' in answer) {
                const wrong = String(answer.code || '') === '42501' || /42501/.test(answer.error);
                setMessage(wrong ? 'الكود أو آخر أربع أرقام مش مظبوطين.' : 'مش قادر أجيب حالة الطلب.');
                setStage('error');
                return;
            }
            setOrders(answer.orders);
            setStage(answer.orders.length === 0 ? 'empty' : 'list');
        })();
        return () => {
            alive = false;
        };
    }, [shopId, code, phone4, round]);

    function usePhone4() {
        const clean = typed.replace(/[^\d٠-٩]/g, '');
        const latin = clean.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
        if (latin.length !== 4) {
            setMessage('اكتب آخر ٤ أرقام من موبايلك.');
            setStage('ask');
            return;
        }
        setMessage('');
        savePhone4(code, latin);
        setPhone4(latin);
        setStage('loading');
    }

    // A dot, not a notification: it says there is news since the last visit, and
    // it is written away the moment the list is on screen.
    useEffect(() => {
        if (stage !== 'list' || orders.length === 0) return;
        const seen = readSeen(code);
        setNews(orders.filter((order) => seen[order.id] !== order.status).length);
        const next: Record<string, string> = { ...seen };
        for (const order of orders) next[order.id] = order.status;
        writeSeen(code, next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stage, orders.length, code]);

    const local = readLocalOrders(code);
    const onServer = new Set(orders.flatMap((order) => [order.id, order.token].filter(Boolean) as string[]));
    const pendingLocal = local.filter((row) => !onServer.has(row.id) && !(row.token && onServer.has(row.token)));

    const trackLink = (order: MyOrder): string => {
        if (typeof window === 'undefined' || !window.location) return '';
        return `${window.location.origin}${window.location.pathname}#/track?s=${shopId}&c=${code}&t=${order.token}`;
    };

    return (
        <section className="nq-myorders" id="notqa-orders">
            <div className="nq-myorders-head">
                <h2>
                    طلباتي
                    {news > 0 ? <span className="nq-myorders-dot" aria-label={`${arNum(news)} طلب اتغيرت حالته`} /> : null}
                </h2>
                <p>
                    {news > 0 ? `${arNum(news)} طلب اتغيرت حالته من آخر مرة فتحت.` : 'كل طلب وحالته دلوقتي، من غير ما تسجّل دخول.'}
                    {stage === 'list' ? ` · ${arNum(orders.length)} طلب على الكارت${phone4 ? ` (بالرقم ${phone4.replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])})` : ''}.` : ''}
                </p>
            </div>

            {stage === 'ask' ? (
                <div className="nq-myorders-ask">
                    <label className="nq-field">
                        <span>آخر ٤ أرقام من موبايلك</span>
                        <input value={typed} onChange={(event) => setTyped(event.target.value)} inputMode="numeric" maxLength={4} placeholder="٤ أرقام" />
                        <i className="nq-hint">آخر ٤ أرقام من رقمك إنت — بيسأل عنها عشان محدش يقدر يقرا طلبات حد تاني بالكود لوحده. بتتحفظ على الموبايل ده.</i>
                    </label>
                    <button type="button" className="nq-myorders-cta" onClick={usePhone4}>
                        ورّيني طلباتي
                    </button>
                    {message ? <p className="nq-myorders-err">{message}</p> : null}
                </div>
            ) : null}

            {stage === 'loading' ? <p className="nq-myorders-note">بجيب طلباتك…</p> : null}

            {stage === 'empty' ? (
                <p className="nq-myorders-note">
                    مفيش طلبات على الكارت ده.
                </p>
            ) : null}

            {stage === 'error' ? (
                <div className="nq-myorders-ask">
                    <p className="nq-myorders-err">{message || 'مش قادر أجيب حالة الطلب.'}</p>
                    <button
                        type="button"
                        className="nq-myorders-cta"
                        onClick={() => {
                            setPhone4('');
                            setTyped('');
                            setStage('ask');
                        }}
                    >
                        اكتب الأرقام تاني
                    </button>
                </div>
            ) : null}

            {pendingLocal.length > 0 ? (
                <div className="nq-myorders-local">
                    <p className="nq-myorders-note">طلبات اتعملت من الكارت ده على الموبايل ده — لسه بتوصل للمحل:</p>
                    {pendingLocal.map((row) => (
                        <article key={row.id} className="nq-myorders-card">
                            <header>
                                <b>اتحجز</b>
                                <span>{dayOf(new Date(row.at).toISOString())}</span>
                            </header>
                            <p className="nq-myorders-sum">
                                {row.title}
                                {row.qty > 0 ? ` × ${arNum(row.qty)}` : ''}
                                {row.total !== null ? ` · ${money(row.total)}` : ''}
                            </p>
                            {row.token ? <p className="nq-myorders-line">رقم الحجز: {row.token}</p> : null}
                        </article>
                    ))}
                </div>
            ) : null}

            {stage === 'list'
                ? orders.map((order) => (
                      <article key={order.id} className="nq-myorders-card">
                          <header>
                              <b>{statusWord(order.status)}</b>
                              <span>
                                  {order.token ? `رقم ${order.token} · ` : ''}
                                  {dayOf(new Date(order.createdAt).toISOString())}
                              </span>
                          </header>
                          {(() => {
                              const route = routeOf(order.status);
                              if (route.off) {
                                  return (
                                      <p className="nq-myorders-route is-off">
                                          المسار: <b>{route.label}</b>
                                      </p>
                                  );
                              }
                              return (
                                  <ol className="nq-myorders-steps">
                                      {STEPS.map((step, index) => (
                                          <li key={step.id} className={index < route.step ? 'is-done' : index === route.step ? 'is-here' : ''}>
                                              <i aria-hidden="true">{index < route.step ? '✓' : index === route.step ? '●' : '○'}</i>
                                              <span>{step.label}</span>
                                          </li>
                                      ))}
                                  </ol>
                              );
                          })()}
                          <ul className="nq-myorders-lines">
                              {order.lines.map((line, i) => (
                                  <li key={`${order.id}-${i}`}>
                                      <span>
                                          {line.title} × {arNum(line.qty)} · {money(line.unit_price)} للواحدة
                                      </span>
                                      <b>{money(line.unit_price * line.qty)}</b>
                                  </li>
                              ))}
                              {order.deliveryFee > 0 ? (
                                  <li>
                                      <span>توصيل</span>
                                      <b>{money(order.deliveryFee)}</b>
                                  </li>
                              ) : null}
                          </ul>
                          <p className="nq-myorders-sum">
                              الإجمالي {money(order.total)}
                              {order.payMethod === 'cod' ? `، تدفع عند الاستلام ${money(order.total)}` : ''}
                              {order.payStatus ? ` · الدفع: ${payWord(order.payStatus)}` : ''}
                          </p>
                          {order.courierName ? <p className="nq-myorders-line">اللي بيوصّل: {order.courierName}</p> : null}
                          {order.slotDate || order.slotWindow ? (
                              <p className="nq-myorders-line">
                                  المتوقع: {order.slotDate ? dayOf(`${order.slotDate}T00:00:00Z`) : ''} {order.slotWindow || ''}
                              </p>
                          ) : null}
                          <p className="nq-myorders-line">آخر مكان: {statusWord(order.status)}</p>
                          {order.token ? (
                              <a className="nq-myorders-link is-go" href={trackLink(order)} target="_blank" rel="noopener">
                                  تابع الطلب
                              </a>
                          ) : (
                              <p className="nq-myorders-line">التتبع المباشر مش متاح للطلب ده — الحالة فوق من السجل.</p>
                          )}
                          {order.token ? <button
                              type="button"
                              className="nq-myorders-link"
                              onClick={() => {
                                  void (async () => {
                                      try {
                                          await navigator.clipboard.writeText(trackLink(order));
                                          setCopied(order.id);
                                          window.setTimeout(() => setCopied(''), 1800);
                                      } catch {
                                          // a browser that blocks the clipboard just means they copy by hand
                                      }
                                  })();
                              }}
                          >
                              {copied === order.id ? 'اتنسخ' : 'انسخ لينك الطلب'}
                          </button> : null}
                      </article>
                  ))
                : null}
        </section>
    );
}

// The page the copied link opens: one order, by its tracking token only.
export function TrackPage({ shopId, token, code }: { shopId: string; token: string; code?: string }) {
    const [stage, setStage] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
    const [order, setOrder] = useState<TrackOrder | null>(null);

    useEffect(() => {
        if (!shopId || !token) {
            setStage('missing');
            return;
        }
        let alive = true;
        void (async () => {
            const answer = await orderTrack(shopId, token);
            if (!alive) return;
            if ('error' in answer) {
                setStage('error');
                return;
            }
            if (!answer.order) {
                setStage('missing');
                return;
            }
            setOrder(answer.order);
            setStage('ready');
        })();
        return () => {
            alive = false;
        };
    }, [shopId, token]);

    const pageLink = (() => {
        if (typeof window === 'undefined' || !window.location) return '';
        return `${window.location.origin}${window.location.pathname}#/track?s=${shopId}&c=${code || ''}&t=${token}`;
    })();

    return (
        <div className="nq-play">
            <header className="nq-play-head">
                <p className="nq-play-shop">{order ? order.shop_name : ''}</p>
                <h1>طلبك</h1>
            </header>

            {stage === 'loading' ? <p className="nq-play-note">بجيب حالة الطلب…</p> : null}
            {stage === 'missing' ? <div className="nq-play-note"><b>الطلب مش موجود.</b><p>اللينك ده مش بتاع طلب موجود عند المحل.</p></div> : null}
            {stage === 'error' ? <div className="nq-play-note is-err"><b>مش قادر أجيب حالة الطلب.</b><p>جرّب تاني بعد شوية.</p></div> : null}

            {stage === 'ready' && order ? (
                <>
                    <div className="nq-play-card">
                        <p className="nq-play-score">
                            الحالة: <b>{statusWord(order.status)}</b>
                        </p>
                        {/* نفس شكل مسار الطلب اللي في كارت «طلباتي»: نفس الخطوات،
                            ونفس الحالة اللي السيرفر بعتها، ونفس كلاسات الشكل. مفيش
                            حالة جديدة ولا شرط جديد — الشكل بس. */}
                        {(() => {
                            const route = routeOf(order.status);
                            if (route.off) {
                                return (
                                    <p className="nq-myorders-route is-off">
                                        المسار: <b>{route.label}</b>
                                    </p>
                                );
                            }
                            return (
                                <ol className="nq-myorders-steps">
                                    {STEPS.map((step, index) => (
                                        <li key={step.id} className={index < route.step ? 'is-done' : index === route.step ? 'is-here' : ''}>
                                            <i aria-hidden="true">{index < route.step ? '✓' : index === route.step ? '●' : '○'}</i>
                                            <span>{step.label}</span>
                                        </li>
                                    ))}
                                </ol>
                            );
                        })()}
                        <p className="nq-play-note-line">الإجمالي {money(order.total)}</p>
                        {order.delivery_fee > 0 ? <p className="nq-play-note-line">منها توصيل {money(order.delivery_fee)}</p> : null}
                        {order.cod_amount > 0 ? <p className="nq-play-note-line">تدفع عند الاستلام {money(order.cod_amount)}</p> : null}
                        {order.courier_name ? <p className="nq-play-note-line">اللي بيوصّل: {order.courier_name}</p> : null}
                        {order.slot_date || order.slot_window ? (
                            <p className="nq-play-note-line">
                                المتوقع: {order.slot_date ? dayOf(`${order.slot_date}T00:00:00Z`) : ''} {order.slot_window || ''}
                            </p>
                        ) : null}
                    </div>
                    {order.events.length > 0 ? (
                        <div className="nq-play-card">
                            <p className="nq-play-label">اللي حصل</p>
                            <ol className="nq-track-steps">
                                {order.events.map((step, i) => (
                                    <li key={i}>
                                        <b>{statusWord(step.status || '')}</b>
                                        {step.note ? <span>{step.note}</span> : null}
                                        {step.at ? (
                                            <span>
                                                {formatDay(Date.parse(step.at))} · {formatTime(Date.parse(step.at))}
                                            </span>
                                        ) : null}
                                    </li>
                                ))}
                            </ol>
                        </div>
                    ) : null}
                    <div className="nq-track-act">
                        <a
                            className="nq-play-cta"
                            href={`https://wa.me/?text=${encodeURIComponent(`طلب ${order.order_id.slice(-6)} — ${pageLink}`)}`}
                            target="_blank"
                            rel="noreferrer"
                        >
                            ابعت اللينك واتساب
                        </a>
                        {code ? (
                            <a className="nq-play-closer" href={`#c=${code}&s=${shopId}`}>
                                رجوع للكارت
                            </a>
                        ) : null}
                    </div>
                </>
            ) : null}
        </div>
    );
}
