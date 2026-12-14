import React, { useEffect, useState } from 'react';
import { Btn, Panel } from './ui';
import { useLang } from './lib/lang';
import { gameBoard, gameSet, hidePlay, isGameError, isNotOpenYet, listPlays, readGameSettings } from './lib/gameServer';
import { gameLeads, gameLeadsCount } from './lib/gameServer';
import type { GameLead } from './lib/gameServer';
import { activeLang } from './lib/i18n';
import { storeWord } from './i18n/store';
import type { BoardRow, PlayRow } from './lib/gameServer';
import { liveSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import type { ServerSession } from './lib/supabase';

// منافسة العملاء: المفتاح واللوحة، لصاحب المحل بس.
//
// المنافسة مقفولة من أول يوم. صاحب المحل هو اللي بيفتحها، وبعد كده بس بيظهر
// للعملاء بلوك اللعبة على كارتهم. والقفل مش في الشاشة: الدالة على السيرفر
// بترفض أي حد بيحاول يلعب والمحل مقفول.
//
// اللوحة بتتقري من غير جلسة (الدالة عامة)، لكن ورق اللعب اللي فيه الأسماء بيتقري
// بجلسة صاحب المحل، عشان السياسة في الداتابيز بتسمح له هو بس.

export function GamePanel({ shopId }: { shopId?: string }) {
    const { t, num } = useLang();
    const [session, setSession] = useState<ServerSession | null>(null);
    const [shop, setShop] = useState(shopId || '');
    const [ready, setReady] = useState(false);
    const [open, setOpen] = useState<boolean | null>(null);
    const [period, setPeriod] = useState<'today' | 'week'>('today');
    const [board, setBoard] = useState<BoardRow[]>([]);
    const [plays, setPlays] = useState<PlayRow[]>([]);
    const [problem, setProblem] = useState('');
    const [busy, setBusy] = useState(false);
    // اللي سابوا أرقامهم من اللعبة العامة.
    const [leads, setLeads] = useState<GameLead[]>([]);
    const [leadsCount, setLeadsCount] = useState<number | null>(null);
    const [leadsProblem, setLeadsProblem] = useState('');
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || shopId || '';
            if (!alive) return;
            setSession(live);
            setShop(linked);
            setReady(true);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    useEffect(() => {
        if (!ready || !shop) return;
        let alive = true;
        void (async () => {
            const rows = await gameBoard(shop, period);
            if (!alive) return;
            if (isGameError(rows)) {
                setProblem(isNotOpenYet(rows) ? 'المنافسة لسه مش مفتوحة على السيرفر.' : rows.error);
                setBoard([]);
                return;
            }
            setProblem('');
            setBoard(rows);
        })();
        return () => {
            alive = false;
        };
    }, [ready, shop, period]);

    // حالة المفتاح: صف مش موجود يعني مقفولة.
    useEffect(() => {
        if (!ready || !shop || !session) return;
        let alive = true;
        void (async () => {
            const state = await readGameSettings(session, shop);
            if (!alive) return;
            if (isGameError(state)) {
                setOpen(null);
                setProblem(isNotOpenYet(state) ? 'المنافسة لسه مش مفتوحة على السيرفر.' : '');
                return;
            }
            setOpen(state.contest);
        })();
        return () => {
            alive = false;
        };
    }, [ready, shop, session]);

    // ورق اللعب نفسه (بجلسة صاحب المحل): منه بتيجي أسماء الناس وزرار الإخفاء.
    useEffect(() => {
        if (!ready || !shop || !session) return;
        let alive = true;
        void (async () => {
            const rows = await listPlays(session, shop);
            if (alive && !isGameError(rows)) setPlays(rows);
        })();
        return () => {
            alive = false;
        };
    }, [ready, shop, session]);

    // الأرقام اللي الضيوف سابوها من لينك الإعلان.
    useEffect(() => {
        if (!ready || !shop || !session) return;
        let alive = true;
        void (async () => {
            const rows = await gameLeads(session, shop);
            const total = await gameLeadsCount(session, shop);
            if (!alive) return;
            if (isGameError(rows)) {
                setLeadsProblem(rows.error);
                setLeads([]);
                setLeadsCount(null);
                return;
            }
            setLeadsProblem('');
            setLeads(rows);
            setLeadsCount(isGameError(total) ? rows.length : total.count);
        })();
        return () => {
            alive = false;
        };
    }, [ready, shop, session]);

    // The link the ad points at: this device's own address, so it is right on the
    // live site and on a test copy alike.
    const playLink = (() => {
        if (typeof window === 'undefined' || !window.location) return '';
        return `${window.location.origin}${window.location.pathname}#/play?s=${shop}`;
    })();

    async function toggle(next: boolean) {
        if (!session || busy || !shop) return;
        setBusy(true);
        const answer = await gameSet(session, shop, false, next);
        setBusy(false);
        if (isGameError(answer)) {
            setProblem(isNotOpenYet(answer) ? 'المنافسة لسه مش مفتوحة على السيرفر.' : answer.error);
            return;
        }
        setOpen(next);
        setProblem('');
    }

    async function hide(row: PlayRow) {
        if (!session) return;
        const answer = await hidePlay(session, row.id, !row.hidden);
        if (isGameError(answer)) {
            setProblem(answer.error);
            return;
        }
        setPlays((list) => list.map((item) => (item.id === row.id ? { ...item, hidden: !item.hidden } : item)));
        const rows = await gameBoard(shop, period);
        if (!isGameError(rows)) setBoard(rows);
    }

    if (!ready) return null;

    if (!shop || !session) {
        return (
            <Panel title={t('contest.title', 'منافسة العملاء')} sub={t('contest.needsServer', 'المنافسة بتشتغل من حساب السيرفر. سجّل دخول السيرفر من تاب السيرفر الأول.')}>
                <p className="nq-fine">{t('contest.needsServerNote', 'مفيش حاجة بتتفتح للعملاء قبل ما تسجّل دخول وتفتحها بنفسك من هنا.')}</p>
            </Panel>
        );
    }

    const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

    return (
        <>
        <Panel title={t('contest.title', 'منافسة العملاء')} sub={t('contest.sub', 'العملاء بيلعبوا من كارتهم: خمس أفلام، وجولة واحدة في اليوم. إنت اللي بتفتحها، واللوحة بتوريك مين كسب.')}>
            <label className="nq-switch-row">
                <input type="checkbox" checked={open === true} onChange={(event) => void toggle(event.target.checked)} disabled={busy || open === null} />
                <span>{t('contest.on', 'المنافسة شغالة للعملاء')}</span>
            </label>
            <p className="nq-fine">
                {open === null
                    ? t('contest.unknown', 'مش قادر أقرا حالة المفتاح دلوقتي. جرّب تحدّث الصفحة.')
                    : open
                      ? t('contest.onNote', 'البلوك ظاهر على كارت كل عميل، وجولة واحدة في اليوم لكل واحد.')
                      : t('contest.offNote', 'مقفولة: العملاء مش شايفين حاجة على كارتهم.')}
            </p>

            {problem ? <p className="nq-note is-err">{problem}</p> : null}

            <div className="nq-switch nq-switch-two" role="tablist" aria-label={t('contest.period', 'الفترة')}>
                <button type="button" role="tab" aria-selected={period === 'today'} className={period === 'today' ? 'is-on' : ''} onClick={() => setPeriod('today')}>
                    {t('contest.today', 'النهاردة')}
                </button>
                <button type="button" role="tab" aria-selected={period === 'week'} className={period === 'week' ? 'is-on' : ''} onClick={() => setPeriod('week')}>
                    {t('contest.week', 'آخر ٧ أيام')}
                </button>
            </div>

            {board.length === 0 ? (
                <p className="nq-fine">{t('contest.empty', 'مفيش نتايج في الفترة دي لسه.')}</p>
            ) : (
                <ol className="nq-cgame-board-list">
                    {board.map((row, i) => (
                        <li key={`${row.nickname}-${i}`}>
                            <span className="nq-cgame-rank">{num(i + 1)}</span>
                            <span className="nq-cgame-nick">{row.nickname}</span>
                            <b>{num(row.score)}</b>
                        </li>
                    ))}
                </ol>
            )}

            {plays.length > 0 ? (
                <details className="nq-cgame-plays">
                    <summary>{t('contest.plays', 'كل الأوراق ({count})', { count: num(plays.length) })}</summary>
                    <ul>
                        {plays.map((row) => (
                            <li key={row.id}>
                                <span>{row.nickname}</span>
                                {row.phone ? (
                                    <a className="nq-cgame-tel" href={`tel:${row.phone}`} dir="ltr">
                                        {row.phone}
                                    </a>
                                ) : (
                                    <span className="nq-fine">مفيش رقم</span>
                                )}
                                <b>{num(row.score)}</b>
                                <Btn kind="ghost" small onClick={() => void hide(row)}>
                                    {row.hidden ? t('contest.show', 'رجّعه') : t('contest.hide', 'اخفيه')}
                                </Btn>
                            </li>
                        ))}
                    </ul>
                </details>
            ) : null}
        </Panel>

        <Panel
            title={sw('play.public.title', 'اللعبة العامة (من إعلان)')}
            sub={sw('play.public.sub', 'اللينك ده بيفتح اللعبة لأي حد من غير كارت ومن غير تسجيل دخول. حطه في البوستات والإعلانات.')}
        >
            <p className="nq-play-link" dir="ltr">{playLink}</p>
            <div className="nq-act nq-act-row">
                <Btn
                    kind="ghost"
                    small
                    onClick={() => {
                        void (async () => {
                            try {
                                await navigator.clipboard.writeText(playLink);
                                setCopied(true);
                                window.setTimeout(() => setCopied(false), 1800);
                            } catch {
                                // a browser that blocks the clipboard just means they copy it by hand
                            }
                        })();
                    }}
                >
                    {copied ? sw('play.public.copied', 'اتنسخ') : sw('play.public.copy', 'انسخ اللينك')}
                </Btn>
            </div>

            <p className="nq-play-label">
                {leadsCount === null
                    ? sw('play.leads.count_unknown', 'اللي سابوا أرقامهم')
                    : sw('play.leads.count', 'اللي سابوا أرقامهم ({count})', { count: num(leadsCount) })}
            </p>
            {leadsProblem ? <p className="nq-note is-err">{leadsProblem}</p> : null}
            {!leadsProblem && leads.length === 0 ? (
                <p className="nq-fine">{sw('play.leads.empty', 'لسه محدش ساب رقمه من اللعبة العامة.')}</p>
            ) : null}
            {leads.length > 0 ? (
                <>
                    <ul className="nq-leads">
                        {leads.map((lead, i) => (
                            <li key={`${lead.phone}-${i}`}>
                                <b dir="ltr">{lead.phone}</b>
                                <span>{lead.nickname || sw('play.leads.no_name', 'من غير اسم')}</span>
                                {lead.score > 0 ? <span>{sw('play.leads.score', 'نتيجة {score}', { score: num(lead.score) })}</span> : null}
                            </li>
                        ))}
                    </ul>
                    <div className="nq-act nq-act-row">
                        <Btn
                            kind="ghost"
                            small
                            onClick={() => {
                                void (async () => {
                                    try {
                                        await navigator.clipboard.writeText(leads.map((lead) => lead.phone).join('\n'));
                                    } catch {
                                        // a browser that blocks the clipboard just means they copy by hand
                                    }
                                })();
                            }}
                        >
                            {sw('play.leads.copy_all', 'انسخ الأرقام كلها')}
                        </Btn>
                    </div>
                </>
            ) : null}
        </Panel>
        </>
    );
}
