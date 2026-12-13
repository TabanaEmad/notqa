import React, { useCallback, useEffect, useRef, useState } from 'react';
import { num } from './lib/i18n';
import { Btn } from './ui';
import { continueAfterWin, emptyBoard, loadBoard, saveBoard, slide } from './lib/game2048';
import type { Board, Dir } from './lib/game2048';

// A break, not a work tool. One small game, calm on purpose: no clock, no
// sound, nothing to win but the next tile. It sits at the end of the tab list,
// it reads and writes nothing of the shop's, and its board is kept under its
// own device-store key, so closing it never touches the books.
//
// The rules come from 2048 by Gabriele Cirulli (MIT, Copyright (c) 2014
// Gabriele Cirulli). The source and the licence line are in the tab, small, and
// the full notice is in LICENSES/2048-MIT.txt.

const KEY_TO_DIR: Record<string, Dir> = {
    ArrowUp: 'up',
    ArrowRight: 'right',
    ArrowDown: 'down',
    ArrowLeft: 'left',
};

// A swipe has to be longer than a tap that wobbled.
const SWIPE_MIN = 24;

function digitClass(value: number) {
    if (value < 10) return 'is-d1';
    if (value < 100) return 'is-d2';
    if (value < 1000) return 'is-d3';
    return 'is-d4';
}

function valueClass(value: number) {
    return value >= 2048 ? 'is-v-max' : `is-v${value}`;
}

function isTyping(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function Break() {
    const [board, setBoard] = useState<Board>(() => loadBoard());
    const start = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        saveBoard(board);
    }, [board]);

    const play = useCallback((dir: Dir) => {
        setBoard((current) => slide(current, dir));
    }, []);

    const restart = useCallback(() => {
        setBoard((current) => emptyBoard(current.best));
    }, []);

    // Arrow keys, unless the player is typing somewhere else on the page.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const dir = KEY_TO_DIR[event.key];
            if (!dir) return;
            if (isTyping(event.target)) return;
            event.preventDefault();
            play(dir);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [play]);

    function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
        start.current = { x: event.clientX, y: event.clientY };
    }

    function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
        const from = start.current;
        start.current = null;
        if (!from) return;
        const dx = event.clientX - from.x;
        const dy = event.clientY - from.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
        if (Math.abs(dx) >= Math.abs(dy)) play(dx > 0 ? 'right' : 'left');
        else play(dy > 0 ? 'down' : 'up');
    }

    const finished = board.over && !(board.won && !board.keepGoing);
    const justWon = board.won && !board.keepGoing;

    return (
        <section className="nq-panel nq-break-card">
            <h2 className="nq-h2">استراحة</h2>
            <p className="nq-sub">لعبة صغيرة تسلّي نفسك في وقت الفراغ. مفيش وقت ولا صوت، ومش بتقرا ولا بتكتب أي حاجة في المحل.</p>
            <div className="nq-g2048-shell">
                <div className="nq-g2048-top">
                    <div className="nq-g2048-score">
                        <span>النقط</span>
                        <b>{num(board.score)}</b>
                    </div>
                    <div className="nq-g2048-score">
                        <span>أحسن نتيجة</span>
                        <b>{num(board.best)}</b>
                    </div>
                    <Btn kind="ghost" small onClick={restart}>
                        لعبة جديدة
                    </Btn>
                </div>

                <div className="nq-g2048-wrap">
                    <div
                        className="nq-g2048"
                        dir="ltr"
                        role="group"
                        aria-label="لوحة اللعبة، أربعة في أربعة"
                        onPointerDown={onPointerDown}
                        onPointerUp={onPointerUp}
                        onPointerCancel={() => {
                            start.current = null;
                        }}
                    >
                        {Array.from({ length: 16 }, (_, index) => (
                            <div key={index} className="nq-g2048-cell" aria-hidden="true" />
                        ))}
                        {board.tiles.map((tile) => (
                            <div
                                key={tile.id}
                                className={[
                                    'nq-g2048-tile',
                                    valueClass(tile.value),
                                    digitClass(tile.value),
                                    tile.fresh ? 'is-fresh' : '',
                                    tile.merged ? 'is-merged' : '',
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                                style={{ '--x': tile.x, '--y': tile.y } as React.CSSProperties}
                            >
                                {tile.value}
                            </div>
                        ))}
                    </div>

                    {justWon ? (
                        <div className="nq-g2048-over">
                            <p className="nq-g2048-over-title">وصلت ٢٠٤٨</p>
                            <p className="nq-g2048-over-sub">تقدر تكمّل، أو تبدأ من الأول.</p>
                            <div className="nq-g2048-over-act">
                                <Btn kind="teal" small onClick={() => setBoard((current) => continueAfterWin(current))}>
                                    كمّل
                                </Btn>
                                <Btn kind="ghost" small onClick={restart}>
                                    لعبة جديدة
                                </Btn>
                            </div>
                        </div>
                    ) : finished ? (
                        <div className="nq-g2048-over">
                            <p className="nq-g2048-over-title">مفيش حركة تانية</p>
                            <p className="nq-g2048-over-sub">
                                خلصت بـ<b>{num(board.score)}</b> نقطة.
                            </p>
                            <div className="nq-g2048-over-act">
                                <Btn kind="teal" small onClick={restart}>
                                    العب تاني
                                </Btn>
                            </div>
                        </div>
                    ) : null}
                </div>

                <p className="nq-g2048-hint">حرّك المربعات بالأسهم في الكيبورد، أو اسحب بإيدك على اللوحة. المربعين اللي زي بعض بيتجمعوا في واحد.</p>

                <p className="nq-g2048-credit">
                    قواعد اللعبة من{' '}
                    <a href="https://github.com/gabrielecirulli/2048" target="_blank" rel="noreferrer noopener">
                        2048
                    </a>{' '}
                    لـ Gabriele Cirulli، رخصة MIT، © ٢٠١٤.
                </p>
            </div>
        </section>
    );
}

export default Break;
