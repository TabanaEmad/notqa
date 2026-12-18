import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QUEUE_REASON, isQueueError, isQueueNotInstalled, queueCancel, queueJoin, queueMine, queuePublic } from './lib/queueApi';
import type { QueueView } from './lib/queueApi';
import './queue.css';

// صفحة العميل: دوره في الطابور.
//
// زي صفحة اللعبة بالحرف: بتفتح من لينك أو QR من غير تسجيل دخول، ومفيش فيها أي
// رقم بيتحسب على الجهاز. الترتيب وفاضل قبله كام والوقت المتوقع كلهم جايين من
// السيرفر في نفس النداء، والصفحة بتعرضهم زي ما وصلوا.
//
// الصفحة دي للعميل، فكلامها عربي على طول زي الكارت: لغة المحل للإدارة، مش
// للعميل اللي واقف مستني.
//
// الوقت المتوقع لما السيرفر ميقدرش يحسبه (المحل لسه ماسجلش أدوار كفاية) بيوصل
// null، والصفحة بتقول الحالة دي صريحة — مش بتعرض صفر ولا رقم من عندها.

const DEVICE_KEY = 'notqa.queue.device.v1';
const TOKEN_KEY = (shopId: string) => `notqa.queue.ticket.v1.${shopId}`;
// كل قد إيه الصفحة بتسأل السيرفر تاني. الطابور بيتحرك بالنداءات، و٢٠ ثانية
// كفاية إن العميل يشوف دوره بيتقدم من غير ما يفضل يعمل refresh بإيده.
const POLL_MS = 20000;

function deviceId(): string {
    try {
        const saved = window.localStorage.getItem(DEVICE_KEY);
        if (saved) return saved;
        const fresh = typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        window.localStorage.setItem(DEVICE_KEY, fresh);
        return fresh;
    } catch {
        return `d-${Date.now().toString(36)}`;
    }
}

function savedToken(shopId: string): string {
    try {
        return window.localStorage.getItem(TOKEN_KEY(shopId)) || '';
    } catch {
        return '';
    }
}

function keepToken(shopId: string, token: string): void {
    try {
        if (token) window.localStorage.setItem(TOKEN_KEY(shopId), token);
        else window.localStorage.removeItem(TOKEN_KEY(shopId));
    } catch {
        // جهاز بيمنع التخزين: الدور بيفضل شغال في الفتحة دي بس
    }
}

const arNum = (value: number): string => new Intl.NumberFormat('ar-EG').format(Math.max(0, Math.round(value)));

function clockText(iso: string | null): string {
    if (!iso) return '';
    const at = new Date(iso).getTime();
    if (!Number.isFinite(at)) return '';
    try {
        return new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' }).format(at);
    } catch {
        return '';
    }
}

// دقايق بكلام: أقل من ساعة بالدقايق، وبعدها بالساعات والدقايق.
function waitText(minutes: number): string {
    const total = Math.max(0, Math.round(minutes));
    if (total < 60) return `${arNum(total)} دقيقة`;
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours === 1) return rest ? `ساعة و${arNum(rest)} دقيقة` : 'ساعة';
    if (hours === 2) return rest ? `ساعتين و${arNum(rest)} دقيقة` : 'ساعتين';
    return rest ? `${arNum(hours)} ساعات و${arNum(rest)} دقيقة` : `${arNum(hours)} ساعة`;
}

type Stage = 'loading' | 'form' | 'ticket' | 'problem';

export function WaitQueue({ shopId, token: linkToken }: { shopId: string; token: string }) {
    const [stage, setStage] = useState<Stage>('loading');
    const [view, setView] = useState<QueueView | null>(null);
    const [token, setToken] = useState(linkToken || '');
    const [problem, setProblem] = useState('');
    const [notice, setNotice] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [recover, setRecover] = useState(false);
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState(false);
    const [copied, setCopied] = useState(false);
    const [updatedAt, setUpdatedAt] = useState(0);
    const tokenRef = useRef(token);
    tokenRef.current = token;

    const show = useCallback((next: QueueView) => {
        setView(next);
        setUpdatedAt(Date.now());
        setStage(next.mine ? 'ticket' : 'form');
    }, []);

    const load = useCallback(async (quiet?: boolean) => {
        if (!shopId) {
            setStage('problem');
            setProblem('اللينك ناقص رقم المحل. خد اللينك من المحل تاني.');
            return;
        }
        const mineToken = tokenRef.current || savedToken(shopId);
        const data = await queuePublic(shopId, mineToken);
        if (isQueueError(data)) {
            if (!quiet) {
                setStage('problem');
                setProblem(isQueueNotInstalled(data) ? 'الطابور لسه مش متفعّل على المحل ده.' : data.error);
            }
            return;
        }
        if (data.ok === false) {
            setStage('problem');
            setProblem(QUEUE_REASON[data.reason] || 'مش قادر أفتح الطابور دلوقتي.');
            return;
        }
        if (data.mine && data.mine.token !== tokenRef.current) {
            tokenRef.current = data.mine.token;
            setToken(data.mine.token);
            keepToken(shopId, data.mine.token);
        }
        if (!data.mine && tokenRef.current) {
            // الدور اللي على الجهاز خلص أو اتلغى: اللينك القديم ما يفضلش معلّق.
            tokenRef.current = '';
            setToken('');
            keepToken(shopId, '');
        }
        setProblem('');
        show(data);
    }, [shopId, show]);

    useEffect(() => {
        void load();
    }, [load]);

    // التحديث التلقائي: بس والدور لسه شغال والصفحة ظاهرة.
    useEffect(() => {
        if (stage !== 'ticket') return;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            void load(true);
        }, POLL_MS);
        return () => window.clearInterval(timer);
    }, [stage, load]);

    async function join() {
        if (busy) return;
        setBusy(true);
        setNotice('');
        const data = await queueJoin(shopId, name.trim(), phone.trim(), deviceId());
        setBusy(false);
        if (isQueueError(data)) {
            setNotice(data.error);
            return;
        }
        if (data.ok === false) {
            setNotice(QUEUE_REASON[data.reason] || 'مش قادر أسجّل دورك دلوقتي.');
            return;
        }
        if (data.mine) {
            tokenRef.current = data.mine.token;
            setToken(data.mine.token);
            keepToken(shopId, data.mine.token);
        }
        setNotice('');
        show(data);
    }

    async function findMine() {
        if (busy) return;
        setBusy(true);
        setNotice('');
        const data = await queueMine(shopId, phone.trim(), deviceId());
        setBusy(false);
        if (isQueueError(data)) {
            setNotice(data.error);
            return;
        }
        if (data.ok === false) {
            setNotice(QUEUE_REASON[data.reason] || 'مفيش دور بالرقم ده النهاردة.');
            return;
        }
        if (data.mine) {
            tokenRef.current = data.mine.token;
            setToken(data.mine.token);
            keepToken(shopId, data.mine.token);
        }
        setNotice('');
        show(data);
    }

    async function cancelMine() {
        if (busy || !view?.mine) return;
        setBusy(true);
        const data = await queueCancel(shopId, view.mine.token);
        setBusy(false);
        setAsking(false);
        if (isQueueError(data)) {
            setNotice(data.error);
            return;
        }
        if (data.ok === false) {
            setNotice(QUEUE_REASON[data.reason] || 'مش قادر ألغي الدور دلوقتي.');
            void load(true);
            return;
        }
        tokenRef.current = '';
        setToken('');
        keepToken(shopId, '');
        setNotice('الدور اتلغى. لو غيرت رأيك، خد دور جديد.');
        show(data);
    }

    function ticketLink(): string {
        if (!view?.mine) return '';
        return `${window.location.origin}${window.location.pathname}#/q?s=${shopId}&t=${view.mine.token}`;
    }

    async function copyLink() {
        const link = ticketLink();
        if (!link) return;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 2200);
                return;
            }
        } catch {
            // الطريق القديم تحت
        }
        try {
            const box = document.createElement('textarea');
            box.value = link;
            box.setAttribute('readonly', 'true');
            box.style.position = 'fixed';
            box.style.opacity = '0';
            document.body.appendChild(box);
            box.select();
            document.execCommand('copy');
            document.body.removeChild(box);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2200);
        } catch {
            setNotice('المتصفح رفض النسخ التلقائي — اختار اللينك من العنوان وانسخه.');
        }
    }

    const mine = view?.mine || null;
    const shopName = view?.shop || 'المحل';
    const open = view?.open ?? false;

    return (
        <div className="nq-q">
            <header className="nq-q-head">
                <p className="nq-q-shop">{shopName}</p>
                <h1>دورك في الطابور</h1>
                <p className="nq-q-sub">
                    خد رقمك من هنا، وشوف فاضل قبلك كام والوقت المتوقع لدورك. الصفحة بتتحدّث لوحدها كل شوية.
                </p>
            </header>

            {stage === 'loading' ? <p className="nq-q-note">بجهّز الطابور…</p> : null}

            {stage === 'problem' ? (
                <div className="nq-q-card is-err">
                    <b>حصلت مشكلة.</b>
                    <p>{problem || 'جرّب تاني بعد شوية.'}</p>
                    <button type="button" className="nq-q-cta" onClick={() => { setStage('loading'); void load(); }}>
                        جرّب تاني
                    </button>
                </div>
            ) : null}

            {stage === 'form' ? (
                <div className="nq-q-card">
                    {open ? (
                        <>
                            <p className="nq-q-label">{recover ? 'رقم موبايلك اللي خدت بيه دور' : 'اسمك'}</p>
                            {!recover ? (
                                <input
                                    className="nq-q-input"
                                    value={name}
                                    onChange={(event) => setName(event.target.value)}
                                    maxLength={40}
                                    placeholder="الاسم اللي ينادوا بيه"
                                    autoComplete="name"
                                />
                            ) : null}
                            <p className="nq-q-label">رقم موبايلك</p>
                            <input
                                className="nq-q-input"
                                value={phone}
                                onChange={(event) => setPhone(event.target.value)}
                                inputMode="tel"
                                placeholder="01xxxxxxxxx"
                                autoComplete="tel"
                            />
                            <p className="nq-q-fine">
                                {recover
                                    ? 'بنلاقي دورك النهاردة بالرقم ده. لو مفيش، تقدر تخد دور جديد.'
                                    : 'الرقم بيتسجل عشان المحل ينادي عليك، وعشان تقدر تشوف دورك من أي جهاز. مش بيتبعت لحد.'}
                            </p>
                            {notice ? <p className="nq-q-fine is-err">{notice}</p> : null}
                            <button
                                type="button"
                                className="nq-q-cta"
                                onClick={() => { void (recover ? findMine() : join()); }}
                                disabled={busy}
                            >
                                {busy ? 'بيحجز…' : recover ? 'دوّر على دوري' : 'خد دوري'}
                            </button>
                            <button type="button" className="nq-q-link" onClick={() => { setRecover(!recover); setNotice(''); }}>
                                {recover ? 'مفيش دور ليا — عايز أخد دور' : 'خدت دور قبل كده؟ دوّر عليه'}
                            </button>
                        </>
                    ) : (
                        <>
                            <b>الطابور مقفول دلوقتي.</b>
                            <p>المحل مش بيسجل أدوار حالياً. اسأل في المحل، أو جرّب تاني بعد شوية.</p>
                            <button type="button" className="nq-q-cta" onClick={() => { setStage('loading'); void load(); }}>
                                حدّث
                            </button>
                        </>
                    )}
                </div>
            ) : null}

            {stage === 'ticket' && mine ? (
                <>
                    {mine.status === 'called' ? (
                        <div className="nq-q-card is-now">
                            <p className="nq-q-now">دورك دلوقتي</p>
                            <p className="nq-q-number">{arNum(mine.number)}</p>
                            <p className="nq-q-line">روح للكاشير وقول رقمك.</p>
                        </div>
                    ) : mine.status === 'waiting' ? (
                        <div className="nq-q-card">
                            <p className="nq-q-label">رقمك</p>
                            <p className="nq-q-number">{arNum(mine.number)}</p>
                            <p className="nq-q-line">
                                {mine.ahead > 0 ? `فاضل قبلك ${arNum(mine.ahead)}` : 'إنت الأول في الطابور.'}
                            </p>
                            {mine.eta_minutes === null ? (
                                <p className="nq-q-eta is-plain">
                                    الوقت المتوقع لسه مش معروف — المحل لسه ماسجلش أدوار كفاية عشان نحسبه. الترتيب فوق مظبوط.
                                </p>
                            ) : mine.eta_minutes === 0 && mine.ahead === 0 ? (
                                <p className="nq-q-eta">هما هينادوا عليك على طول.</p>
                            ) : (
                                <p className="nq-q-eta">
                                    الدور بعد حوالي {waitText(mine.eta_minutes)}
                                    {mine.eta_at ? <span> · حوالي {clockText(mine.eta_at)}</span> : null}
                                </p>
                            )}
                        </div>
                    ) : mine.status === 'done' ? (
                        <div className="nq-q-card">
                            <b>دورك خلص.</b>
                            <p>شكراً لانتظارك. لو محتاج حاجة تانية، خد دور جديد.</p>
                        </div>
                    ) : mine.status === 'no_show' ? (
                        <div className="nq-q-card is-err">
                            <b>فات دورك.</b>
                            <p>الرقم اتندى ومحدش رد. تقدر تخد دور جديد لو الطابور مفتوح.</p>
                        </div>
                    ) : (
                        <div className="nq-q-card">
                            <b>الدور ده اتلغى.</b>
                            <p>لو عايز دور جديد، اضغط تحت.</p>
                        </div>
                    )}

                    {mine.status === 'waiting' || mine.status === 'called' ? (
                        <>
                            {asking ? (
                                <div className="nq-q-card">
                                    <p className="nq-q-line">متأكد إنك عايز تلغي دورك؟</p>
                                    <div className="nq-q-row">
                                        <button type="button" className="nq-q-cta is-small" onClick={() => { void cancelMine(); }} disabled={busy}>
                                            أيوه، الغيه
                                        </button>
                                        <button type="button" className="nq-q-link" onClick={() => setAsking(false)}>
                                            لا، سيبني
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <button type="button" className="nq-q-link" onClick={() => setAsking(true)}>
                                    ألغِ دوري
                                </button>
                            )}
                        </>
                    ) : (
                        <button type="button" className="nq-q-cta" onClick={() => { setStage('form'); setNotice(''); setRecover(false); }}>
                            خد دور جديد
                        </button>
                    )}

                    <div className="nq-q-card">
                        <p className="nq-q-label">دورك على جهاز تاني</p>
                        <p className="nq-q-fine">
                            احفظ اللينك ده أو ابعته لنفسك: بيفتح دورك من أي موبايل من غير ما تكتب حاجة. ولو الرقم اللي خدت بيه الدور معاك، تقدر تلاقيه بيه.
                        </p>
                        <div className="nq-q-row">
                            <button type="button" className="nq-q-cta is-small" onClick={() => { void copyLink(); }}>
                                {copied ? 'اتنسخ' : 'انسخ لينك دوري'}
                            </button>
                            <button type="button" className="nq-q-link" onClick={() => { setStage('form'); setRecover(true); setNotice(''); }}>
                                عندي الرقم بس
                            </button>
                        </div>
                    </div>
                </>
            ) : null}

            {notice && stage !== 'form' ? <p className="nq-q-fine is-err">{notice}</p> : null}

            {stage === 'ticket' && updatedAt ? (
                <p className="nq-q-fine">آخر تحديث {clockText(new Date(updatedAt).toISOString())} · بيتحدّث لوحده</p>
            ) : null}
        </div>
    );
}
