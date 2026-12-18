import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Callout } from './kit';
import { Btn, Empty, Field, Panel } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession, saveSession, sessionState } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import { linkedShop } from './lib/sync';
import { ServerSignIn } from './ServerAuth';
import { encodeQr, qrPath } from './lib/qr';
import { QUEUE_REASON, isQueueError, isQueueNotInstalled, queueAdd, queueBoard, queueCallNext, queueClose, queueSetOpen } from './lib/queueApi';
import type { QueueBoard, QueueTicket } from './lib/queueApi';
import type { Store } from './store';
import './queue.css';

// شاشة المحل للطابور: اللي واقف على الباب بياخد رقم من لينك أو QR، والكاشير
// بينادي اللي بعده من هنا.
//
// الأرقام كلها من السيرفر: اللستة، ورقم اللي بعده، وفاضل قبله كام. الشاشة دي
// مش بتحسب دور ولا وقت — بتقرا وبتنادي بس. الوقت المتوقع اللي العميل بيشوفه
// جاي من نفس الدالة، عشان الرقمين ما يختلفوش.
//
// صاحب المحل والكاشير اللي على الباب: الاتنين بيفتحوا الشاشة، والقاعدة نفسها
// بتتحقق في السيرفر (private.has_role)، فالرفض بيبان زي ما جه.

const POLL_MS = 20000;

function minutesWord(lang: 'ar' | 'en' | 'it', minutes: number): string {
    if (lang === 'ar') return new Intl.NumberFormat('ar-EG').format(Math.max(0, Math.round(minutes)));
    return new Intl.NumberFormat(lang === 'it' ? 'it-IT' : 'en-GB').format(Math.max(0, Math.round(minutes)));
}

export function Queue({ store }: { store: Store }) {
    const { lang, num, time } = useLang();
    const t = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [board, setBoard] = useState<QueueBoard | null>(null);
    const [problem, setProblem] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState('');
    const [signIn, setSignIn] = useState(false);
    const [addName, setAddName] = useState('');
    const [addPhone, setAddPhone] = useState('');
    const [copied, setCopied] = useState(false);
    const shopRef = useRef('');
    const sessionRef = useRef<ServerSession | null>(null);

    const load = useCallback(async (live: ServerSession | null, shop: string, quiet?: boolean) => {
        if (!live || !shop) return;
        const data = await queueBoard(live, shop);
        if (isQueueError(data)) {
            if (isQueueNotInstalled(data)) {
                setProblem(t('queue.notInstalled', 'الطابور لسه مش منزّل على قاعدة المحل. شغّل ميجريشن ٦٢ وبعدها الشاشة بتشتغل.'));
                setBoard(null);
                return;
            }
            // جلسة مرفوضة: بنسيبها، والشاشة تطلب الدخول تاني بدل ما تفضل شاشة مش بتقرا.
            if (/JWT|401|403|PGRST301/i.test(`${data.code || ''} ${data.error || ''}`)) {
                saveSession(null);
                sessionRef.current = null;
                setSession(null);
                setShopId('');
                shopRef.current = '';
                setSignIn(true);
                setBoard(null);
                return;
            }
            setProblem(data.error);
            return;
        }
        setProblem('');
        setBoard(data);
    }, [t]);

    const boot = useCallback(async () => {
        const live = await liveSession();
        if (live && (await sessionState(live)) === 'refused') {
            saveSession(null);
            setSession(null);
            sessionRef.current = null;
            setShopId('');
            shopRef.current = '';
            setSignIn(true);
            return;
        }
        const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
        setSession(live);
        sessionRef.current = live;
        setShopId(shop);
        shopRef.current = shop;
        if (live && shop) await load(live, shop);
    }, [load]);

    useEffect(() => {
        void boot();
    }, [boot]);

    useEffect(() => {
        if (!session || !shopId) return;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            void load(sessionRef.current, shopRef.current, true);
        }, POLL_MS);
        return () => window.clearInterval(timer);
    }, [session, shopId, load]);

    async function act(kind: string, run: () => Promise<unknown>) {
        if (busy) return;
        setBusy(kind);
        setNotice('');
        const answer = await run();
        setBusy('');
        if (isQueueError(answer)) {
            setNotice(answer.error);
            return;
        }
        const fail = answer as { ok?: boolean; reason?: string };
        if (fail && fail.ok === false) {
            setNotice(QUEUE_REASON[fail.reason || ''] || t('queue.failed', 'العملية ماتمتش. جرّب تاني.'));
        }
        await load(sessionRef.current, shopRef.current, true);
    }

    async function toggle() {
        if (!session || !shopId) return;
        const next = !(board?.open || false);
        await act('open', () => queueSetOpen(session, shopId, next));
        setNotice(next ? t('queue.opened', 'الطابور مفتوح — العميل يقدر ياخد دور.') : t('queue.closed', 'الطابور مقفول — مفيش أدوار جديدة.'));
    }

    async function callNext() {
        if (!session || !shopId) return;
        await act('call', () => queueCallNext(session, shopId));
    }

    async function close(ticket: QueueTicket, how: 'done' | 'no_show' | 'cancelled') {
        if (!session || !shopId) return;
        await act(`close:${ticket.id}`, () => queueClose(session, shopId, ticket.id, how));
    }

    async function add() {
        if (!session || !shopId) return;
        if (addName.trim().length < 2) {
            setNotice(t('queue.addName', 'اكتب اسم اللي واقف قدامك.'));
            return;
        }
        await act('add', () => queueAdd(session, shopId, addName.trim(), addPhone.trim()));
        setAddName('');
        setAddPhone('');
        setNotice(t('queue.added', 'الدور اتضاف في آخر الطابور.'));
    }

    const link = useMemo(() => {
        if (!shopId || typeof window === 'undefined') return '';
        return `${window.location.origin}${window.location.pathname}#/q?s=${shopId}`;
    }, [shopId]);
    const code = useMemo(() => (link ? encodeQr(link) : null), [link]);
    const path = useMemo(() => (code ? qrPath(code) : ''), [code]);

    async function copyLink() {
        if (!link) return;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(link);
            } else {
                const box = document.createElement('textarea');
                box.value = link;
                box.setAttribute('readonly', 'true');
                box.style.position = 'fixed';
                box.style.opacity = '0';
                document.body.appendChild(box);
                box.select();
                document.execCommand('copy');
                document.body.removeChild(box);
            }
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2200);
        } catch {
            setNotice(t('queue.copyFailed', 'المتصفح رفض النسخ — اختار اللينك وانسخه بإيدك.'));
        }
    }

    const waiting = board?.waiting || [];
    const serving = board?.serving || [];
    const next = waiting[0];
    const pace = board?.pace || null;

    return (
        <Panel
            title={t('queue.title', 'الطابور')}
            sub={t('queue.sub', 'العميل بياخد رقم من لينك أو QR على الباب، وبيشوف فاضل قبله كام والوقت المتوقع. إنت بتنادي اللي بعده من هنا.')}
        >
            {!session ? (
                signIn ? (
                    <div className="nq-adsignin">
                        <p className="nq-hint">{t('queue.signInWhy', 'الطابور على السيرفر، مش على الجهاز. دخول بحساب المحل، والنموذج بيفتح هنا.')}</p>
                        <ServerSignIn />
                        <div className="nq-act nq-act-row">
                            <Btn small kind="teal" onClick={() => { void boot(); }}>
                                {t('queue.signInDone', 'دخلت — افتح الطابور')}
                            </Btn>
                        </div>
                    </div>
                ) : (
                    <Callout title={t('queue.noServer', 'الطابور بيشتغل على السيرفر، والجهاز ده مش داخل بحساب سيرفر.')} tone="note">
                        <p className="nq-callout-p">{t('queue.noServerWhy', 'ادخل بحساب المحل هنا نفسه، والشاشة بتفتح جوه التاب.')}</p>
                        <div className="nq-act">
                            <Btn small onClick={() => setSignIn(true)}>
                                {t('queue.signIn', 'سجّل دخول السيرفر')}
                            </Btn>
                        </div>
                    </Callout>
                )
            ) : null}

            {session && !shopId ? (
                <Callout title={t('queue.noShop', 'الحساب ده لسه مالوش فرع على السيرفر.')} tone="note">
                    <p className="nq-callout-p">{t('queue.noShopWhy', 'افتح تاب «السيرفر» واربط المحل، وبعدها ارجع هنا.')}</p>
                </Callout>
            ) : null}

            {problem ? (
                <Callout title={t('queue.problem', 'الطابور مش مقروء')} tone="warning">
                    <p className="nq-callout-p">{problem}</p>
                </Callout>
            ) : null}
            {notice ? <p className="nq-note" role="status">{notice}</p> : null}

            {session && shopId && board ? (
                <>
                    <div className="nq-q-staff-head">
                        <span className={board.open ? 'nq-q-state is-open' : 'nq-q-state'}>
                            {board.open ? t('queue.stateOpen', 'الطابور مفتوح') : t('queue.stateClosed', 'الطابور مقفول')}
                        </span>
                        <Btn small kind={board.open ? 'ghost' : 'teal'} onClick={() => { void toggle(); }} disabled={busy === 'open'}>
                            {board.open ? t('queue.close', 'اقفل الطابور') : t('queue.open', 'افتح الطابور')}
                        </Btn>
                    </div>

                    {board.open ? (
                        <button type="button" className="nq-q-callnext" onClick={() => { void callNext(); }} disabled={busy === 'call' || waiting.length === 0}>
                            <span>
                                <b>{t('queue.callNext', 'نادِ اللي بعده')}</b>
                                <span>
                                    {waiting.length === 0
                                        ? t('queue.noneWaiting', 'مفيش حد مستني دلوقتي')
                                        : t('queue.stillWaiting', 'فاضل {count} في الطابور', { count: num(waiting.length) })}
                                </span>
                            </span>
                            <em>{next ? num(next.number) : '—'}</em>
                        </button>
                    ) : (
                        <p className="nq-fine">{t('queue.closedHint', 'الطابور مقفول: مفيش أدوار جديدة بتتسجل. افتحه لما تبدأ تستقبل.')}</p>
                    )}

                    <p className="nq-fine">
                        {pace
                            ? t('queue.pace', 'إيقاع المحل: حوالي {minutes} دقيقة بين كل دور واللي بعده، من {samples} دور اتندى.', {
                                  minutes: minutesWord(lang, pace.minutes),
                                  samples: num(pace.samples),
                              })
                            : t('queue.noPace', 'لسه مفيش أدوار مسجلة كفاية (٥ على الأقل) عشان نحسب الوقت المتوقع. لحد ساعتها العميل بيشوف ترتيبه بس، من غير وقت.')}
                    </p>

                    {serving.length > 0 ? (
                        <>
                            <h3 className="nq-h2">{t('queue.serving', 'عند الكاشير')}</h3>
                            <ul className="nq-q-list">
                                {serving.map((ticket) => (
                                    <li key={ticket.id} className="nq-q-item">
                                        <span className="nq-q-num">{num(ticket.number)}</span>
                                        <span className="nq-q-who">
                                            <b>{ticket.name}</b>
                                            <span>
                                                {ticket.phone ? <a href={`tel:${ticket.phone}`}>{ticket.phone}</a> : t('queue.noPhone', 'من غير رقم')}
                                                {typeof ticket.called_minutes === 'number'
                                                    ? ` · ${t('queue.sinceCall', 'من {minutes} دقيقة', { minutes: num(ticket.called_minutes) })}`
                                                    : ''}
                                            </span>
                                        </span>
                                        <span className="nq-q-item-act">
                                            <button type="button" className="nq-q-mini is-main" onClick={() => { void close(ticket, 'done'); }} disabled={busy === `close:${ticket.id}`}>
                                                {t('queue.done', 'خلص')}
                                            </button>
                                            <button type="button" className="nq-q-mini" onClick={() => { void close(ticket, 'no_show'); }} disabled={busy === `close:${ticket.id}`}>
                                                {t('queue.noShow', 'مجاش')}
                                            </button>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : null}

                    <h3 className="nq-h2">{t('queue.waiting', 'مستنيين')}</h3>
                    {waiting.length === 0 ? (
                        <Empty
                            title={t('queue.empty', 'مفيش حد مستني')}
                            sub={t('queue.emptySub', 'لما حد ياخد دور من اللينك أو QR، هيبان هنا برقمه واسمه.')}
                        />
                    ) : (
                        <ul className="nq-q-list">
                            {waiting.map((ticket) => (
                                <li key={ticket.id} className="nq-q-item">
                                    <span className="nq-q-num">{num(ticket.number)}</span>
                                    <span className="nq-q-who">
                                        <b>{ticket.name}</b>
                                        <span>
                                            {ticket.phone ? <a href={`tel:${ticket.phone}`}>{ticket.phone}</a> : t('queue.noPhone', 'من غير رقم')}
                                            {typeof ticket.waited_minutes === 'number'
                                                ? ` · ${t('queue.waited', 'مستني من {minutes} دقيقة', { minutes: num(ticket.waited_minutes) })}`
                                                : ''}
                                        </span>
                                    </span>
                                    <span className="nq-q-item-act">
                                        <button type="button" className="nq-q-mini is-quiet" onClick={() => { void close(ticket, 'cancelled'); }} disabled={busy === `close:${ticket.id}`}>
                                            {t('queue.remove', 'شيله')}
                                        </button>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}

                    <h3 className="nq-h2">{t('queue.addTitle', 'ضيف دور من الكاشير')}</h3>
                    <p className="nq-sub">{t('queue.addSub', 'لللي واقف قدامك ومش معاه موبايل أو مش قادر يفتح اللينك.')}</p>
                    <Field label={t('queue.addNameLabel', 'الاسم')} value={addName} onChange={setAddName} placeholder={t('queue.addNamePlaceholder', 'اسم اللي واقف')} />
                    <Field label={t('queue.addPhoneLabel', 'الموبايل (اختياري)')} value={addPhone} onChange={setAddPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                    <div className="nq-act nq-act-row">
                        <Btn small kind="teal" onClick={() => { void add(); }} disabled={busy === 'add'}>
                            {t('queue.add', 'ضيفه في آخر الطابور')}
                        </Btn>
                    </div>

                    <h3 className="nq-h2">{t('queue.today', 'النهاردة')}</h3>
                    <p className="nq-sub">
                        {t('queue.counts', 'اتخدم {done} · مجاش {noShow} · اتلغى {cancelled}', {
                            done: num(board.counts.done),
                            noShow: num(board.counts.no_show),
                            cancelled: num(board.counts.cancelled),
                        })}
                    </p>
                    {board.finished.length > 0 ? (
                        <ul className="nq-q-list">
                            {board.finished.slice(0, 10).map((ticket) => (
                                <li key={ticket.id} className="nq-q-item">
                                    <span className="nq-q-num">{num(ticket.number)}</span>
                                    <span className="nq-q-who">
                                        <b>{ticket.name}</b>
                                        <span>
                                            {ticket.status === 'done'
                                                ? t('queue.doneTag', 'خلص')
                                                : ticket.status === 'no_show'
                                                  ? t('queue.noShowTag', 'مجاش')
                                                  : t('queue.cancelTag', 'اتلغى')}
                                            {ticket.closed_at ? ` · ${time(new Date(ticket.closed_at).getTime())}` : ''}
                                        </span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : null}

                    <h3 className="nq-h2">{t('queue.linkTitle', 'لينك الطابور و QR')}</h3>
                    <p className="nq-sub">{t('queue.linkSub', 'اطبع الكود وحطه على الباب، أو ابعته للعميل على واتساب. اللي يفتحه بياخد دور من غير ما ينزّل حاجة.')}</p>
                    <div className="nq-q-code">
                        {code ? (
                            <svg viewBox={`0 0 ${code.size} ${code.size}`} width={148} height={148} role="img" aria-label={t('queue.qrAlt', 'كود QR بيفتح طابور المحل')} shapeRendering="crispEdges">
                                <rect width={code.size} height={code.size} fill="#ffffff" />
                                <path d={path} fill="#111111" />
                            </svg>
                        ) : null}
                        <div className="nq-q-code-text">
                            <code className="nq-q-url">{link}</code>
                            <div className="nq-act nq-act-row">
                                <Btn small kind="ghost" onClick={() => { void copyLink(); }}>
                                    {copied ? t('queue.copied', 'اتنسخ') : t('queue.copy', 'انسخ اللينك')}
                                </Btn>
                            </div>
                            <p className="nq-fine">{t('queue.linkFine', 'اللينك بيفتح الطابور النهاردة بس. الأدوار بتتصفّر مع بداية يوم جديد.')}</p>
                        </div>
                    </div>
                </>
            ) : null}

            {session && shopId && !board && !problem ? (
                <p className="nq-sub">{t('queue.loading', 'بيقرا الطابور…')}</p>
            ) : null}
        </Panel>
    );
}
