// The film round: which five films, which four choices, and what an answer is
// worth. No React, no storage, no clock — a round in, a round out, so the rules
// can be tested without a browser.
//
// The clues get easier as they go, so answering later costs points:
// first clue 3, second 2, third 1. A wrong answer scores nothing and the round
// moves on. Five films a round makes a short sitting, and nothing here ends a
// game for you or pushes you to keep going.

import { FILMS } from './films';
import type { Film } from './films';

export const ROUND_SIZE = 5;
export const CHOICES = 4;
export const CLUES = 3;

export type Question = {
    film: Film;
    // Four films to pick from, the answer among them.
    options: Film[];
};

export type Round = {
    questions: Question[];
};

export function pointsFor(clueIndex: number): number {
    // clueIndex is 0-based: the first clue pays 3, the third pays 1.
    return Math.max(1, CLUES - Math.min(CLUES - 1, Math.max(0, clueIndex)));
}

function shuffle<T>(items: T[], random: () => number): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const swap = copy[i];
        copy[i] = copy[j];
        copy[j] = swap;
    }
    return copy;
}

// A new round: `count` different films, each with three wrong titles beside it.
// Distractors never repeat the answer's title, so a round can never show the
// same name twice in one list of choices.
export function newRound(count = ROUND_SIZE, random: () => number = Math.random, pool: Film[] = FILMS): Round {
    const usable = pool.filter((film) => film.clues.length >= CLUES && film.title.trim().length > 0);
    const asked = shuffle(usable, random).slice(0, Math.min(count, usable.length));

    const questions = asked.map((film) => {
        const others = shuffle(
            usable.filter((other) => other.id !== film.id && other.title !== film.title),
            random,
        ).slice(0, CHOICES - 1);
        return { film, options: shuffle([film, ...others], random) };
    });

    return { questions };
}

// The most a round can score, for the "9 out of 15" line.
export function maxScore(count = ROUND_SIZE): number {
    return count * pointsFor(0);
}
