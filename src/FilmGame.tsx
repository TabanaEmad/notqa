import React, { useEffect, useState } from 'react';
import { Btn } from './ui';
import { useLang } from './lib/lang';
import { CLUES, pointsFor, newRound } from './lib/filmQuiz';
import type { Round } from './lib/filmQuiz';
import type { Film } from './lib/films';

// تخمين الأفلام: فيلم ورا فيلم، كل ما تفتح كلو إضافي النقط بتقل.
//
// The round is five films, three clues each, four titles to pick from. Nothing
// is timed and nothing is lost by thinking: the only thing that changes with
// time is how many points the answer is worth, and the player decides when to
// open the next clue. Wrong answers cost nothing but the points for that film.
//
// No shop data is read or written. The best round is kept under the game's own
// device key, next to 2048's.

const BEST_KEY = 'notqa.break.films.v1';

function readBest(): number {
    try {
        const raw = window.localStorage.getItem(BEST_KEY);
        const value = raw ? Number(raw) : 0;
        return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    } catch {
        return 0;
    }
}

function writeBest(value: number) {
    try {
        window.localStorage.setItem(BEST_KEY, String(value));
    } catch {
        // a browser that refuses to store still plays; the best just does not survive
    }
}

export function FilmGame() {
    const { t, num } = useLang();
    const [round, setRound] = useState<Round>(() => newRound());
    const [index, setIndex] = useState(0);
    // How many clues are showing for the film in front of the player: 1 to 3.
    const [clue, setClue] = useState(1);
    const [picked, setPicked] = useState<Film | null>(null);
    const [score, setScore] = useState(0);
    const [best, setBest] = useState(() => readBest());
    const [done, setDone] = useState(false);

    const total = round.questions.length;
    const question = round.questions[index];

    useEffect(() => {
        if (!done) return;
        setBest((current) => {
            if (score <= current) return current;
            writeBest(score);
            return score;
        });
    }, [done, score]);

    function pick(film: Film) {
        if (picked || !question) return;
        setPicked(film);
        if (film.id === question.film.id) setScore((current) => current + pointsFor(clue - 1));
    }

    function next() {
        if (index + 1 >= total) {
            setDone(true);
            return;
        }
        setIndex(index + 1);
        setClue(1);
        setPicked(null);
    }

    function restart() {
        setRound(newRound());
        setIndex(0);
        setClue(1);
        setPicked(null);
        setScore(0);
        setDone(false);
    }

    const correct = picked && question ? picked.id === question.film.id : false;

    return (
        <div className="nq-films">
            <div className="nq-films-top">
                <div className="nq-g2048-score">
                    <span>{t('game.score', 'النقط')}</span>
                    <b>{num(score)}</b>
                </div>
                <div className="nq-g2048-score">
                    <span>{t('game.best', 'أحسن نتيجة')}</span>
                    <b>{num(best)}</b>
                </div>
                <Btn kind="ghost" small onClick={restart}>
                    {t('game.new', 'لعبة جديدة')}
                </Btn>
            </div>

            {done ? (
                <div className="nq-films-done">
                    <p className="nq-films-done-title">{t('films.done', 'خلصت الجولة')}</p>
                    <p className="nq-films-done-sub">
                        {t('films.outOf', '{score} من {max} نقطة', { score: num(score), max: num(total * pointsFor(0)) })}
                    </p>
                    <Btn kind="teal" small onClick={restart}>
                        {t('films.again', 'العب تاني')}
                    </Btn>
                </div>
            ) : question ? (
                <>
                    <p className="nq-films-progress">
                        {t('films.progress', 'فيلم {n} من {total}', { n: num(index + 1), total: num(total) })}
                    </p>

                    <ul className="nq-films-clues">
                        {question.film.clues.slice(0, clue).map((line, i) => (
                            <li key={i}>
                                <span className="nq-films-num" aria-hidden="true">
                                    {num(i + 1)}
                                </span>
                                {line}
                            </li>
                        ))}
                    </ul>

                    <div className="nq-films-options">
                        {question.options.map((film) => {
                            const isAnswer = film.id === question.film.id;
                            const isPicked = picked ? picked.id === film.id : false;
                            const state = picked ? (isAnswer ? ' is-right' : isPicked ? ' is-wrong' : ' is-off') : '';
                            return (
                                <button
                                    key={film.id}
                                    type="button"
                                    className={`nq-films-option${state}`}
                                    onClick={() => pick(film)}
                                    disabled={Boolean(picked)}
                                >
                                    {film.title}
                                </button>
                            );
                        })}
                    </div>

                    {picked ? (
                        <div className="nq-films-result" role="status">
                            {correct ? (
                                <p className="nq-films-good">
                                    {t('films.correct', 'صح')} · {t('films.points', '{n} نقطة', { n: num(pointsFor(clue - 1)) })}
                                </p>
                            ) : (
                                <p className="nq-films-bad">
                                    {t('films.was', 'الفيلم كان')} <b>{question.film.title}</b>
                                </p>
                            )}
                            <Btn kind="solid" small onClick={next}>
                                {index + 1 >= total ? t('films.seeScore', 'شوف النتيجة') : t('films.next', 'اللي بعده')}
                            </Btn>
                        </div>
                    ) : clue < CLUES ? (
                        <button type="button" className="nq-films-closer" onClick={() => setClue(clue + 1)}>
                            {t('films.closer', 'قرّب أكتر')}
                            <span>{t('films.closerNote', 'كلو زيادة بنقطة أقل')}</span>
                        </button>
                    ) : null}
                </>
            ) : null}
        </div>
    );
}
