import React, { useEffect, useState } from 'react';
import { Btn, Panel } from './ui';
import { FAIL_TEXT, gameBoard, gameQuestions, gameSetPhone, gameSubmit, isGameError, isGameFail, isNotOpenYet } from './lib/gameServer';
import { customerMessage } from './lib/customerError';
import type { BoardRow, GameAnswer, GameRound, GameResult } from './lib/gameServer';

// منافسة العملاء على تخمين الأفلام، من كارت العميل.
//
// عربي دايمًا، زي باقي صفحة الكارت: القارئ هو العميل، والمحل مش عارف بيقرا بأي
// لغة. الكود اللي في اللينك هو الهوية، والسيرفر بيتأكد إنه عميل في نفس المحل.
//
// أهم حاجة في الشاشة دي إنها مش بتعرف الإجابة الصح: الأسئلة بتيجي من السيرفر
// بالكلوزات وبأربع أسماء، والعميل بيختار، والسيرفر هو اللي بيحسب النتيجة. عشان
// كده مفيش «صح/غلط» أثناء اللعب — النتيجة بتظهر في الآخر مع ترتيبه في اللوحة.

type Stage = 'loading' | 'closed' | 'error' | 'ready' | 'played' | 'done';

const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);

export function CustomerGame({ shopId, code, customerName }: { shopId: string; code: string; customerName: string }) {
    const [stage, setStage] = useState<Stage>('loading');
    const [round, setRound] = useState<GameRound | null>(null);
    const [message, setMessage] = useState('');
    const [board, setBoard] = useState<BoardRow[]>([]);
    const [index, setIndex] = useState(0);
    const [clue, setClue] = useState(1);
    const [answers, setAnswers] = useState<GameAnswer[]>([]);
    const [picked, setPicked] = useState<string | null>(null);
    const [nickname, setNickname] = useState(() => customerName.split(' ')[0] || '');
    // الرقم مش شرط للعب، بس هو اللي بيخلي المحل يقدر يوصل للكاسب.
    const [phone, setPhone] = useState('');
    const [phoneNote, setPhoneNote] = useState('');
    const [savingPhone, setSavingPhone] = useState(false);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<GameResult | null>(null);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const data = await gameQuestions(shopId, code);
            if (!alive) return;
            if (isGameError(data)) {
                // الدوال لسه مش على المشروع: الباب مقفول، مش المحل فاضي.
                const shut = isNotOpenYet(data);
                setStage(shut ? 'closed' : 'error');
                setMessage(shut ? '' : customerMessage(data.error));
                return;
            }
            if (isGameFail(data)) {
                // السيرفر ردّ نتيجة عادية: مقفولة (الشاشة تختفي)، لعبت خلاص،
                // أو واحد من الحراس (كود غلط، محاولات كتير، قفل، تبطيء).
                if (data.reason === 'closed') {
                    setStage('closed');
                    return;
                }
                if (data.reason === 'played') {
                    setStage('played');
                    return;
                }
                setStage('error');
                setMessage(FAIL_TEXT[data.reason] || 'مش قادر أفتح اللعبة دلوقتي.');
                return;
            }
            setRound(data);
            setStage(data.played ? 'played' : 'ready');
            const rows = await gameBoard(shopId, 'today');
            if (alive && !isGameError(rows)) setBoard(rows);
        })();
        return () => {
            alive = false;
        };
    }, [shopId, code]);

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
        const answer = await gameSubmit(shopId, code, nickname.trim() || customerName, answers, phone);
        setSending(false);
        if (isGameError(answer)) {
            setMessage(customerMessage(answer.error));
            setStage('error');
            return;
        }
        if (isGameFail(answer)) {
            if (answer.reason === 'played') {
                setStage('played');
                return;
            }
            setMessage(FAIL_TEXT[answer.reason] || 'مش قادر أسجّل النتيجة دلوقتي.');
            setStage('error');
            return;
        }
        setResult(answer);
        const rows = await gameBoard(shopId, 'today');
        if (!isGameError(rows)) setBoard(rows);
    }

    async function savePhone() {
        if (savingPhone || !phone.trim()) return;
        setSavingPhone(true);
        const answer = await gameSetPhone(shopId, code, phone.trim());
        setSavingPhone(false);
        if (isGameError(answer)) {
            setPhoneNote(customerMessage(answer.error));
            return;
        }
        if (isGameFail(answer)) {
            setPhoneNote(answer.reason === 'bad_phone' ? 'الرقم مش مظبوط. اكتبه زي 01xxxxxxxxx.' : 'مش قادر أحفظ الرقم دلوقتي.');
            return;
        }
        setPhoneNote('');
        setResult((current) => (current ? { ...current, phone: answer.phone } : current));
    }

    if (stage === 'closed') return null;
    if (stage === 'loading') {
        return (
            <Panel title="العب مع عملاء المحل">
                <p className="nq-sub">بجهّز الجولة…</p>
            </Panel>
        );
    }
    if (stage === 'error') {
        return (
            <Panel title="العب مع عملاء المحل">
                <p className="nq-note is-err">{message || 'حصلت مشكلة في اللعبة.'}</p>
            </Panel>
        );
    }

    return (
        <Panel
            title="العب مع عملاء المحل"
            sub="خمس أفلام، وتلات كلوز لكل فيلم. كل ما تفتح كلو زيادة، النقط بتقل. جولة واحدة في اليوم."
        >
            {stage === 'ready' && current ? (
                <div className="nq-cgame">
                    <p className="nq-cgame-progress">
                        فيلم {index + 1} من {questions.length}
                    </p>
                    <ul className="nq-films-clues">
                        {current.clues.slice(0, clue).map((line, i) => (
                            <li key={i}>
                                <span className="nq-films-num" aria-hidden="true">
                                    {i + 1}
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
                        <div className="nq-films-result">
                            <Btn kind="solid" small onClick={next}>
                                {index + 1 >= questions.length ? 'خلاص، ابعت النتيجة' : 'اللي بعده'}
                            </Btn>
                        </div>
                    ) : clue < 3 ? (
                        <button type="button" className="nq-films-closer" onClick={() => setClue(clue + 1)}>
                            قرّب أكتر
                            <span>كلو زيادة بنقطة أقل</span>
                        </button>
                    ) : null}
                </div>
            ) : null}

            {stage === 'done' ? (
                <div className="nq-cgame">
                    <label className="nq-field">
                        <span>سيب رقمك ونكلمك لو كسبت</span>
                        <input
                            type="tel"
                            inputMode="tel"
                            value={phone}
                            placeholder="01xxxxxxxxx"
                            onChange={(event) => setPhone(event.target.value)}
                        />
                        <i className="nq-hint">مش شرط للعب. بس لو كسبت ومفيش رقم، مش هنعرف نوصلك.</i>
                    </label>
                    <label className="nq-field">
                        <span>الاسم اللي هيبان في اللوحة</span>
                        <input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={20} />
                        <i className="nq-hint">أي اسم فيه شتيمة أو رقم أو لينك بيتحول لـ«لاعب».</i>
                    </label>
                    <Btn kind="teal" onClick={() => void send()} disabled={sending}>
                        {sending ? 'بيبعت…' : 'ابعت نتيجتك'}
                    </Btn>
                </div>
            ) : null}

            {stage === 'played' ? <p className="nq-note is-ok">لعبت جولة النهاردة خلاص. تعال بكرة.</p> : null}

            {result && !result.phone ? (
                <div className="nq-cgame-phone">
                    <label className="nq-field">
                        <span>سيب رقمك ونكلمك لو كسبت</span>
                        <input
                            type="tel"
                            inputMode="tel"
                            value={phone}
                            placeholder="01xxxxxxxxx"
                            onChange={(event) => {
                                setPhone(event.target.value);
                                setPhoneNote('');
                            }}
                        />
                        {phoneNote ? <i className="nq-field-err">{phoneNote}</i> : null}
                    </label>
                    <Btn kind="teal" small onClick={() => void savePhone()} disabled={savingPhone || !phone.trim()}>
                        {savingPhone ? 'بيحفظ…' : 'احفظ الرقم'}
                    </Btn>
                </div>
            ) : null}

            {result ? (
                <div className="nq-cgame-result">
                    <p className="nq-cgame-score">
                        نتيجتك <b>{arNum(result.score)}</b> من ١٥
                    </p>
                    <p className="nq-sub">
                        {result.of > 1 ? `إنت رقم ${result.rank} النهاردة من ${result.of}.` : 'إنت أول واحد يلعب النهاردة.'}
                    </p>
                </div>
            ) : null}

            {board.length > 0 ? (
                <div className="nq-cgame-board">
                    <p className="nq-label">النهاردة</p>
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
        </Panel>
    );
}
