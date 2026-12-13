// The rules of 2048, ported to React state.
//
// Based on 2048 by Gabriele Cirulli — https://github.com/gabrielecirulli/2048
// Copyright (c) 2014 Gabriele Cirulli, released under the MIT licence.
// The full notice is kept in LICENSES/2048-MIT.txt at the repo root.
//
// The rules are the original ones: a tile slides as far as it can go, two equal
// tiles merge into one worth double and a tile merges only once per move, a new
// 2 (nine times out of ten) or 4 appears after a move that changed something,
// and the game ends when nothing can slide or merge. The score adds up every
// value a merge creates.
//
// Nothing here touches shop data. The board is read and written under its own
// device-store key, and the only thing this file knows about is numbers.

export const SIZE = 4;
export const TARGET = 2048;

export type Dir = 'up' | 'right' | 'down' | 'left';

export type Tile = {
    id: number;
    value: number;
    // Column and row, 0..3, left to right and top to bottom as drawn on screen.
    x: number;
    y: number;
    // Set on a tile a move just spawned, so the screen can let it fade in.
    fresh?: boolean;
    // Set on the tile two others merged into, so the screen can let it settle.
    merged?: boolean;
};

export type Board = {
    tiles: Tile[];
    score: number;
    best: number;
    over: boolean;
    won: boolean;
    // After reaching 2048 the player may stop or keep going.
    keepGoing: boolean;
    nextId: number;
    moves: number;
};

const VECTORS: Record<Dir, { x: number; y: number }> = {
    up: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
};

function inside(x: number, y: number) {
    return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
}

function cell(x: number, y: number) {
    return `${x},${y}`;
}

function freeCells(tiles: Tile[]) {
    const taken = new Set(tiles.map((tile) => cell(tile.x, tile.y)));
    const cells: { x: number; y: number }[] = [];
    for (let y = 0; y < SIZE; y += 1) {
        for (let x = 0; x < SIZE; x += 1) {
            if (!taken.has(cell(x, y))) cells.push({ x, y });
        }
    }
    return cells;
}

// A tile appears on a free cell: 2 nine times out of ten, otherwise a 4.
function spawn(board: Board, random: () => number): Board {
    const cells = freeCells(board.tiles);
    if (!cells.length) return board;
    const spot = cells[Math.min(cells.length - 1, Math.floor(random() * cells.length))];
    const tile: Tile = {
        id: board.nextId,
        value: random() < 0.9 ? 2 : 4,
        x: spot.x,
        y: spot.y,
        fresh: true,
    };
    return { ...board, tiles: [...board.tiles, tile], nextId: board.nextId + 1 };
}

// There is still a move if any cell is free, or two neighbours hold the same
// value (which is all a merge needs).
export function canMove(board: Board): boolean {
    if (board.tiles.length < SIZE * SIZE) return true;
    const at = new Map(board.tiles.map((tile) => [cell(tile.x, tile.y), tile.value]));
    for (const tile of board.tiles) {
        if (at.get(cell(tile.x + 1, tile.y)) === tile.value) return true;
        if (at.get(cell(tile.x, tile.y + 1)) === tile.value) return true;
    }
    return false;
}

export function emptyBoard(best = 0): Board {
    const blank: Board = { tiles: [], score: 0, best, over: false, won: false, keepGoing: false, nextId: 1, moves: 0 };
    return spawn(spawn(blank, Math.random), Math.random);
}

export function slide(board: Board, dir: Dir, random: () => number = Math.random): Board {
    // A finished game, or a won game the player has not chosen to continue,
    // does not take moves.
    if (board.over || (board.won && !board.keepGoing)) return board;

    const vector = VECTORS[dir];
    const tiles: Tile[] = board.tiles.map((tile) => ({ ...tile, fresh: false, merged: false }));
    const at = new Map<string, Tile>(tiles.map((tile) => [cell(tile.x, tile.y), tile] as [string, Tile]));
    // A cell that has already taken a merge this move takes no second one.
    const mergedInto = new Set<string>();
    let score = board.score;
    let won = board.won;
    let moved = false;

    // Walk the cells from the edge the tiles are heading to, so the tile
    // nearest that edge settles first and the ones behind it stack up on it.
    const xs = [0, 1, 2, 3];
    const ys = [0, 1, 2, 3];
    if (vector.x === 1) xs.reverse();
    if (vector.y === 1) ys.reverse();

    for (const x of xs) {
        for (const y of ys) {
            const tile = at.get(cell(x, y));
            if (!tile) continue;

            let farthestX = x;
            let farthestY = y;
            let nextX = x + vector.x;
            let nextY = y + vector.y;
            while (inside(nextX, nextY) && !at.has(cell(nextX, nextY))) {
                farthestX = nextX;
                farthestY = nextY;
                nextX += vector.x;
                nextY += vector.y;
            }

            const next = inside(nextX, nextY) ? at.get(cell(nextX, nextY)) : undefined;
            if (next && next.value === tile.value && !mergedInto.has(cell(nextX, nextY))) {
                at.delete(cell(x, y));
                at.delete(cell(nextX, nextY));
                // The tile that travelled keeps its id, so on screen it slides
                // into place and then reads double, instead of one tile
                // vanishing and another appearing.
                const merged: Tile = { id: tile.id, value: tile.value * 2, x: nextX, y: nextY, merged: true };
                at.set(cell(nextX, nextY), merged);
                mergedInto.add(cell(nextX, nextY));
                score += merged.value;
                if (merged.value === TARGET) won = true;
                moved = true;
            } else if (farthestX !== x || farthestY !== y) {
                at.delete(cell(x, y));
                tile.x = farthestX;
                tile.y = farthestY;
                at.set(cell(farthestX, farthestY), tile);
                moved = true;
            }
        }
    }

    if (!moved) return board;

    const movedBoard: Board = {
        ...board,
        tiles: [...at.values()],
        score,
        won,
        moves: board.moves + 1,
        best: Math.max(board.best, score),
    };
    const withNew = spawn(movedBoard, random);
    return { ...withNew, over: !canMove(withNew) };
}

export function continueAfterWin(board: Board): Board {
    return board.won ? { ...board, keepGoing: true } : board;
}

// ---------- the device store ----------
// Two keys of its own, so the game never sits in the same value as the shop's
// books and clearing one never clears the other.

const BOARD_KEY = 'notqa.break.2048.v1';
const BEST_KEY = 'notqa.break.2048.best.v1';

function readBest(): number {
    try {
        const raw = window.localStorage.getItem(BEST_KEY);
        const value = raw ? Number(raw) : 0;
        return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    } catch {
        return 0;
    }
}

function isTile(value: unknown): value is Tile {
    if (!value || typeof value !== 'object') return false;
    const tile = value as Tile;
    return (
        Number.isInteger(tile.id) &&
        tile.id > 0 &&
        Number.isInteger(tile.value) &&
        tile.value >= 2 &&
        tile.value <= 1 << 20 &&
        (tile.value & (tile.value - 1)) === 0 &&
        Number.isInteger(tile.x) &&
        Number.isInteger(tile.y) &&
        inside(tile.x, tile.y)
    );
}

// Whatever is on the device is treated as untrusted input: a half-written value
// or an older shape falls back to a fresh board instead of a broken screen.
export function loadBoard(): Board {
    const best = readBest();
    try {
        const raw = window.localStorage.getItem(BOARD_KEY);
        if (!raw) return emptyBoard(best);
        const saved = JSON.parse(raw) as Partial<Board>;
        const list = Array.isArray(saved.tiles) ? saved.tiles.filter(isTile) : [];
        const seenIds = new Set<number>();
        const seenCells = new Set<string>();
        const tiles: Tile[] = [];
        for (const tile of list) {
            if (seenIds.has(tile.id) || seenCells.has(cell(tile.x, tile.y))) continue;
            seenIds.add(tile.id);
            seenCells.add(cell(tile.x, tile.y));
            tiles.push({ id: tile.id, value: tile.value, x: tile.x, y: tile.y });
        }
        if (!tiles.length) return emptyBoard(best);
        const score = Number.isFinite(saved.score) && Number(saved.score) > 0 ? Math.floor(Number(saved.score)) : 0;
        const board: Board = {
            tiles,
            score,
            best: Math.max(best, score),
            over: Boolean(saved.over),
            won: Boolean(saved.won),
            keepGoing: Boolean(saved.keepGoing),
            nextId: Math.max(...tiles.map((tile) => tile.id)) + 1,
            moves: Number.isFinite(saved.moves) && Number(saved.moves) > 0 ? Math.floor(Number(saved.moves)) : 0,
        };
        return { ...board, over: board.over || !canMove(board) };
    } catch {
        return emptyBoard(best);
    }
}

export function saveBoard(board: Board): void {
    try {
        window.localStorage.setItem(
            BOARD_KEY,
            JSON.stringify({ tiles: board.tiles, score: board.score, over: board.over, won: board.won, keepGoing: board.keepGoing, moves: board.moves }),
        );
        window.localStorage.setItem(BEST_KEY, String(board.best));
    } catch {
        // A browser that refuses to store still plays; the board just does not
        // survive a reload.
    }
}
