import React, { useEffect, useState } from 'react';
import { shopPublic } from './lib/offers';
import { customerMessage } from './lib/customerError';
import { FAIL_TEXT } from './lib/gameServer';

// Reasons the guest functions add on top of the card game's.
const GUEST_FAIL: Record<string, string> = {
    bad_device: 'الصفحة محتاجة تحديث، اعملك refresh.',
    bad_phone: 'الرقم مش مظبوط، اكتبه ١١ رقم يبدأ بـ٠١.',
};
const failText = (reason: string): string => GUEST_FAIL[reason] || FAIL_TEXT[reason] || 'مش قادر أفتح اللعبة دلوقتي.';
import { guestGameBoard, guestGameLead, guestGameQuestions, guestGameSubmit, isGameError, isGameFail, isNotOpenYet } from './lib/gameServer';
import type { BoardRow, GameAnswer, GameRound } from './lib/gameServer';

// الزائر مالوش كارت، فالهوية معرّف على الجهاز: بيتولد مرة ويفضل، والسيرفر بيستخدمه
// مكان الكود عشان «جولة واحدة في اليوم» تبقى لكل جهاز.
const DEVICE_KEY = 'notqa.play.device.v1';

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

// اللعبة العامة: اللي بتفتح من إعلان، من غير أي تسجيل دخول.
//
// العميل بيدوس على لينك، بيلاقي نفسه في جولة النهاردة على طول. مفيش شاشة محل،
// مفيش كارت، مفيش كلمة سر. اللي بيسيبه في الآخر رقم موبايله اختياري، ولو سيبه
// بيتسجل مع نتيجته عشان المحل يقدر يتواصل معاه لو دخل المنافسة.
//
// الأسئلة والنتيجة من السيرفر زي شاشة اللعبة اللي في الكارت: الشاشة دي مش بتعرف
// الإجابة الصح، ولا بتحسب نتيجة.

type Stage = 'loading' | 'closed' | 'error' | 'ready' | 'played' | 'done' | 'sent';

const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);

export function PublicGame({ shopId }: { shopId: string }) {
    const [stage, setStage] = useState<Stage>('loading');
    const [shopName, setShopName] = useState('');
    const [round, setRound] = useState<GameRound | null>(null);
    const [message, setMessage] = useState('');
    const [board, setBoard] = useState<BoardRow[]>([]);
    const [index, setIndex] = useState(0);
    const [clue, setClue] = useState(1);
    const [answers, setAnswers] = useState<GameAnswer[]>([]);
    const [picked, setPicked] = useState<string | null>(null);
    const [nickname, setNickname] = useState('');
    const [phone, setPhone] = useState('');
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ score: number; rank: number; of: number } | null>(null);
    const [leadProblem, setLeadProblem] = useState('');

    useEffect(() => {
        if (!shopId) {
            setStage('error');
            setMessage('اللينك ناقص رقم المحل.');
            return;
        }
        let alive = true;
        void (async () => {
            const shop = await shopPublic(shopId);
            if (alive && !('error' in shop)) setShopName(shop.name || '');
            const data = await guestGameQuestions(shopId, deviceId());
            if (!alive) return;
            if (isGameError(data)) {
                const shut = isNotOpenYet(data);
                setStage(shut ? 'closed' : 'error');
                setMessage(shut ? '' : 'مش قادر أفتح اللعبة دلوقتي. جرّب تاني بعد شوية.');
                return;
            }
            if (isGameFail(data)) {
                if (data.reason === 'closed') {
                    setStage('closed');
                    return;
                }
                if (data.reason === 'played') {
                    setStage('played');
                    return;
                }
                setStage('error');
                setMessage(failText(data.reason));
                return;
            }
            setRound(data);
            setStage(data.played ? 'played' : 'ready');
            const rows = await guestGameBoard(shopId, 'today');
            if (alive && !isGameError(rows)) setBoard(rows);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    const questions = round ? round.films : [];
    const current = questions[index];

    function choose(optionId: string) {
        if (!current || picked) return;
        setPicked(optionId);
        setAnswers((list) => [...list, { i: current.i, pick: optionId, clue }]);
    }

    function next() {
        setPicked(null);
        setClue(1);
        if (index + 1 >= questions.length) {
            setStage('done');
            return;
        }
        setIndex(index + 1);
    }

    async function send() {
        if (sending) return;
        setSending(true);
        const answer = await guestGameSubmit(shopId, deviceId(), nickname.trim() || 'لاعب', answers);
        setSending(false);
        if (isGameError(answer)) {
            setMessage('مش قادر أسجّل النتيجة دلوقتي. جرّب تاني.');
            setStage('error');
            return;
        }
        if (isGameFail(answer)) {
            if (answer.reason === 'played') {
                setStage('played');
                return;
            }
            setMessage(failText(answer.reason));
            setStage('error');
            return;
        }
        setResult({ score: answer.score, rank: answer.rank, of: answer.of });
        setStage('sent');
        // الرقم اختياري وبعد النتيجة: لو سيبه بيتسجل مع نتيجته، ولو غلط السيرفر
        // بيرد بجملته العربية، والنتيجة نفسها بتفضل ظاهرة.
        if (phone.trim()) {
            const lead = await guestGameLead(shopId, deviceId(), phone.trim(), nickname.trim() || null);
            // Never the server's own words: a technical string on a customer's
            // screen reads as a broken page. The raw text goes to the console.
            if (isGameError(lead)) setLeadProblem(customerMessage(lead.error, 'الرقم ماتسجلش، جرّب تاني.'));
        }
        const rows = await guestGameBoard(shopId, 'today');
        if (!isGameError(rows)) setBoard(rows);
    }

    return (
        <div className="nq-play">
            <header className="nq-play-head">
                <p className="nq-play-shop">{shopName || 'اللعبة'}</p>
                <h1>خمّن الفيلم</h1>
                <p className="nq-play-sub">خمس أفلام، وتلات كلوز لكل فيلم. كل ما تفتح كلو زيادة، النقط بتقل. جولة واحدة في اليوم.</p>
            </header>

            {stage === 'loading' ? <p className="nq-play-note">بجهّز الجولة…</p> : null}

            {stage === 'closed' ? (
                <div className="nq-play-note">
                    <b>اللعبة مقفولة دلوقتي.</b>
                    <p>بص تاني بعد شوية، أو اسأل المحل.</p>
                </div>
            ) : null}

            {stage === 'error' ? (
                <div className="nq-play-note is-err">
                    <b>حصلت مشكلة.</b>
                    <p>{message || 'جرّب تاني بعد شوية.'}</p>
                    <button type="button" className="nq-play-cta" onClick={() => window.location.reload()}>
                        جرّب تاني
                    </button>
                </div>
            ) : null}

            {stage === 'played' ? (
                <div className="nq-play-note">
                    <b>لعبت جولة النهاردة خلاص.</b>
                    <p>تعال بكرة تلعب تاني.</p>
                </div>
            ) : null}

            {stage === 'ready' && current ? (
                <div className="nq-play-card">
                    <p className="nq-play-progress">
                        فيلم {arNum(index + 1)} من {arNum(questions.length)}
                    </p>
                    <ul className="nq-films-clues">
                        {current.clues.slice(0, clue).map((line, i) => (
                            <li key={i}>
                                <span className="nq-films-num" aria-hidden="true">
                                    {arNum(i + 1)}
                                </span>
                                {line}
                            </li>
                        ))}
                    </ul>
                    <div className="nq-films-options">
                        {current.options.map((option) => (
                            <button
                                key={option.id}
                                type="button"
                                className={`nq-films-option${picked === option.id ? ' is-picked' : ''}`}
                                onClick={() => choose(option.id)}
                                disabled={Boolean(picked)}
                            >
                                {option.title}
                            </button>
                        ))}
                    </div>
                    {picked ? (
                        <button type="button" className="nq-play-cta" onClick={next}>
                            {index + 1 >= questions.length ? 'خلاص، ابعت النتيجة' : 'اللي بعده'}
                        </button>
                    ) : clue < 3 ? (
                        <button type="button" className="nq-play-closer" onClick={() => setClue(clue + 1)}>
                            قرّب أكتر
                            <span>كلو زيادة بنقطة أقل</span>
                        </button>
                    ) : null}
                </div>
            ) : null}

            {stage === 'done' ? (
                <div className="nq-play-card">
                    <p className="nq-play-label">الاسم اللي هيبان في اللوحة</p>
                    <input className="nq-play-input" value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={20} placeholder="اسمك أو لقبك" />
                    <p className="nq-play-label">رقم موبايلك (اختياري)</p>
                    <input
                        className="nq-play-input"
                        value={phone}
                        onChange={(event) => setPhone(event.target.value)}
                        inputMode="tel"
                        placeholder="01xxxxxxxxx"
                        autoComplete="tel"
                    />
                    <p className="nq-play-fine">لو سبت رقمك، المحل يقدر يكلمك لو دخلت المنافسة. اللعب نفسه مش محتاج رقم.</p>
                    <button type="button" className="nq-play-cta" onClick={() => { void send(); }} disabled={sending}>
                        {sending ? 'بيبعت…' : 'ابعت نتيجتك'}
                    </button>
                </div>
            ) : null}

            {stage === 'sent' && result ? (
                <div className="nq-play-card">
                    <p className="nq-play-score">
                        نتيجتك <b>{arNum(result.score)}</b> من ١٥
                    </p>
                    <p className="nq-play-note-line">
                        {result.of > 1 ? `إنت رقم ${arNum(result.rank)} النهاردة من ${arNum(result.of)}.` : 'إنت أول واحد يلعب النهاردة.'}
                    </p>
                    {leadProblem ? <p className="nq-play-fine is-err">{leadProblem}</p> : null}
                    <p className="nq-play-fine">تعال بكرة تلعب جولة جديدة.</p>
                </div>
            ) : null}

            {board.length > 0 && stage !== 'ready' ? (
                <div className="nq-play-board">
                    <p className="nq-play-label">النهاردة</p>
                    <ol>
                        {board.slice(0, 5).map((row, i) => (
                            <li key={`${row.nickname}-${i}`}>
                                <span>{row.nickname}</span>
                                <b>{arNum(row.score)}</b>
                            </li>
                        ))}
                    </ol>
                </div>
            ) : null}
        </div>
    );
}

// The route the ad points at: #/play?s=<shop> (or #/game?s=<shop>).
export function readPlayRoute(): { shopId: string } | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const raw = `${window.location.hash || ''}${window.location.search || ''}`;
    let text = raw;
    try {
        text = decodeURIComponent(raw);
    } catch {
        text = raw;
    }
    if (!/[#/](play|game)(?:[?/&]|$)/.test(text)) return null;
    const shop = /[?&]s=([A-Za-z0-9-]{6,})/.exec(text);
    return { shopId: shop ? shop[1] : '' };
}
