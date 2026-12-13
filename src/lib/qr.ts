// A small QR encoder, byte mode, error correction level M, versions 1 to 20.
// Written here instead of pulled from a package because the page may only
// import react and @instinct/files. The output is a square boolean matrix,
// true meaning a dark module; the card draws it as an SVG.
//
// The tables and the steps follow ISO/IEC 18004. The result is checked against
// a reference encoder module by module before it ships.

import { say } from './i18n';
const EC_CODEWORDS_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
// Blocks in group 1 always exist; the second group (when present) carries one
// more data codeword per block.
const DATA_CODEWORDS_TOTAL = [0, 16, 28, 44, 64, 86, 108, 124, 154, 182, 216, 254, 290, 334, 365, 415, 453, 507, 563, 627, 669];

const ALIGNMENT: number[][] = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
];

function utf8Bytes(text: string): number[] {
    const out: number[] = [];
    for (let i = 0; i < text.length; i += 1) {
        let code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
            const next = text.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                i += 1;
            }
        }
        if (code < 0x80) out.push(code);
        else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
    return out;
}

function dataCodewordsFor(version: number): number {
    return DATA_CODEWORDS_TOTAL[version];
}

function charCountBits(version: number): number {
    return version <= 9 ? 8 : 16;
}

export function pickVersion(byteLength: number): number {
    for (let version = 1; version <= 20; version += 1) {
        const capacity = dataCodewordsFor(version) * 8;
        if (4 + charCountBits(version) + byteLength * 8 <= capacity) return version;
    }
    throw new Error(say('qr.too_long', 'النص أطول من إنه يتحوّل لكود QR في النسخة دي.'));
}

// ---- Reed-Solomon over GF(256), primitive polynomial 0x11d ----

const EXP: number[] = new Array(512);
const LOG: number[] = new Array(256);
(function buildGalois() {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
        EXP[i] = x;
        LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
}

function generatorPoly(degree: number): number[] {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j += 1) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], EXP[i]);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data: number[], degree: number): number[] {
    const gen = generatorPoly(degree);
    const result = new Array(degree).fill(0);
    for (const byte of data) {
        const factor = byte ^ result[0];
        result.shift();
        result.push(0);
        for (let i = 0; i < degree; i += 1) result[i] ^= gfMul(gen[i + 1], factor);
    }
    return result;
}

// ---- codeword stream ----

function buildCodewords(bytes: number[], version: number): number[] {
    const capacity = dataCodewordsFor(version);
    const bits: number[] = [];
    const push = (value: number, length: number) => {
        for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, charCountBits(version));
    for (const byte of bytes) push(byte, 8);
    const terminator = Math.min(4, capacity * 8 - bits.length);
    push(0, terminator);
    while (bits.length % 8 !== 0) bits.push(0);
    const data: number[] = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
        data.push(byte);
    }
    const pads = [0xec, 0x11];
    let padIndex = 0;
    while (data.length < capacity) {
        data.push(pads[padIndex % 2]);
        padIndex += 1;
    }

    const blocks = NUM_BLOCKS[version];
    const ecPerBlock = EC_CODEWORDS_PER_BLOCK[version];
    const shortLen = Math.floor(capacity / blocks);
    const longBlocks = capacity % blocks;
    const dataBlocks: number[][] = [];
    const ecBlocks: number[][] = [];
    let offset = 0;
    for (let i = 0; i < blocks; i += 1) {
        const len = shortLen + (i >= blocks - longBlocks ? 1 : 0);
        const block = data.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, ecPerBlock));
    }

    const out: number[] = [];
    const maxLen = shortLen + 1;
    for (let i = 0; i < maxLen; i += 1) {
        for (const block of dataBlocks) if (i < block.length) out.push(block[i]);
    }
    for (let i = 0; i < ecPerBlock; i += 1) {
        for (const block of ecBlocks) out.push(block[i]);
    }
    return out;
}

export const _debugCodewords = buildCodewords;

// ---- matrix ----

type Grid = (boolean | null)[][];

function blank(size: number): Grid {
    return Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
}

function setModule(grid: Grid, x: number, y: number, dark: boolean) {
    grid[y][x] = dark;
}

function placeFinder(grid: Grid, cx: number, cy: number) {
    for (let dy = -4; dy <= 4; dy += 1) {
        for (let dx = -4; dx <= 4; dx += 1) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || y < 0 || y >= grid.length || x >= grid.length) continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setModule(grid, x, y, dist !== 2 && dist !== 4);
        }
    }
}

function placeAlignment(grid: Grid, cx: number, cy: number) {
    for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setModule(grid, cx + dx, cy + dy, dist !== 1);
        }
    }
}

function formatBits(mask: number): number {
    const data = (0b00 << 3) | mask; // level M
    let value = data << 10;
    const gen = 0x537;
    for (let i = 14; i >= 10; i -= 1) {
        if ((value >> i) & 1) value ^= gen << (i - 10);
    }
    return ((data << 10) | value) ^ 0x5412;
}

function versionBits(version: number): number {
    let value = version << 12;
    const gen = 0x1f25;
    for (let i = 17; i >= 12; i -= 1) {
        if ((value >> i) & 1) value ^= gen << (i - 12);
    }
    return (version << 12) | value;
}

function drawFunctionPatterns(grid: Grid, version: number) {
    const size = grid.length;
    placeFinder(grid, 3, 3);
    placeFinder(grid, size - 4, 3);
    placeFinder(grid, 3, size - 4);

    for (let i = 8; i < size - 8; i += 1) {
        const dark = i % 2 === 0;
        setModule(grid, i, 6, dark);
        setModule(grid, 6, i, dark);
    }

    const positions = ALIGNMENT[version];
    for (const cy of positions) {
        for (const cx of positions) {
            const nearFinder =
                (cx <= 8 && cy <= 8) || (cx <= 8 && cy >= size - 9) || (cx >= size - 9 && cy <= 8);
            if (nearFinder) continue;
            placeAlignment(grid, cx, cy);
        }
    }

    // Reserve the format areas and the dark module.
    for (let i = 0; i < 9; i += 1) {
        if (grid[8][i] === null) setModule(grid, i, 8, false);
        if (grid[i][8] === null) setModule(grid, 8, i, false);
    }
    for (let i = 0; i < 8; i += 1) {
        if (grid[8][size - 1 - i] === null) setModule(grid, size - 1 - i, 8, false);
        if (grid[size - 1 - i][8] === null) setModule(grid, 8, size - 1 - i, false);
    }
    setModule(grid, 8, size - 8, true);

    if (version >= 7) {
        const bits = versionBits(version);
        for (let i = 0; i < 18; i += 1) {
            const dark = ((bits >> i) & 1) === 1;
            const a = Math.floor(i / 3);
            const b = i % 3;
            setModule(grid, size - 11 + b, a, dark);
            setModule(grid, a, size - 11 + b, dark);
        }
    }
}

function drawFormat(grid: Grid, mask: number) {
    const size = grid.length;
    const bits = formatBits(mask);
    for (let i = 0; i < 15; i += 1) {
        const dark = ((bits >> i) & 1) === 1;
        if (i < 6) setModule(grid, 8, i, dark);
        else if (i === 6) setModule(grid, 8, 7, dark);
        else if (i === 7) setModule(grid, 8, 8, dark);
        else if (i === 8) setModule(grid, 7, 8, dark);
        else setModule(grid, 14 - i, 8, dark);

        if (i < 8) setModule(grid, size - 1 - i, 8, dark);
        else setModule(grid, 8, size - 15 + i, dark);
    }
    setModule(grid, 8, size - 8, true);
}

function placeData(grid: Grid, codewords: number[]) {
    const size = grid.length;
    const total = codewords.length * 8;
    let index = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step += 1) {
            const y = upward ? size - 1 - step : step;
            for (let col = 0; col < 2; col += 1) {
                const x = right - col;
                if (grid[y][x] !== null) continue;
                let dark = false;
                if (index < total) {
                    const byte = codewords[index >> 3];
                    dark = ((byte >> (7 - (index & 7))) & 1) === 1;
                }
                grid[y][x] = dark;
                index += 1;
            }
        }
        upward = !upward;
    }
}

function maskAt(mask: number, x: number, y: number): boolean {
    switch (mask) {
        case 0:
            return (x + y) % 2 === 0;
        case 1:
            return y % 2 === 0;
        case 2:
            return x % 3 === 0;
        case 3:
            return (x + y) % 3 === 0;
        case 4:
            return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
        case 5:
            return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6:
            return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default:
            return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
}

function applyMask(grid: Grid, mask: number): Grid {
    const size = grid.length;
    const out: Grid = grid.map((row) => row.slice());
    for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
            if (!isFunctionModule(size, x, y) && maskAt(mask, x, y)) {
                out[y][x] = !out[y][x];
            }
        }
    }
    return out;
}

// Function modules are fixed by the spec; the mask only touches the rest.
const functionMaps = new Map<number, boolean[][]>();

function functionMap(size: number): boolean[][] {
    const cached = functionMaps.get(size);
    if (cached) return cached;
    const grid = blank(size);
    const version = (size - 17) / 4;
    drawFunctionPatterns(grid, version);
    drawFormat(grid, 0);
    const map = grid.map((row) => row.map((cell) => cell !== null));
    functionMaps.set(size, map);
    return map;
}

function isFunctionModule(size: number, x: number, y: number): boolean {
    return functionMap(size)[y][x];
}

function penalty(grid: Grid): number {
    const size = grid.length;
    let score = 0;
    const rows = grid as boolean[][];

    const runScore = (line: boolean[]) => {
        let total = 0;
        let run = 1;
        for (let i = 1; i < line.length; i += 1) {
            if (line[i] === line[i - 1]) run += 1;
            else {
                if (run >= 5) total += 3 + (run - 5);
                run = 1;
            }
        }
        if (run >= 5) total += 3 + (run - 5);
        return total;
    };

    for (let y = 0; y < size; y += 1) score += runScore(rows[y]);
    for (let x = 0; x < size; x += 1) score += runScore(rows.map((row) => row[x]));

    for (let y = 0; y < size - 1; y += 1) {
        for (let x = 0; x < size - 1; x += 1) {
            const v = rows[y][x];
            if (v === rows[y][x + 1] && v === rows[y + 1][x] && v === rows[y + 1][x + 1]) score += 3;
        }
    }

    const pattern = [true, false, true, true, true, false, true];
    const matches = (line: boolean[], start: number, patternAt: number): boolean => {
        for (let i = 0; i < 7; i += 1) if (line[start + i] !== pattern[i]) return false;
        // Four light modules on one side.
        if (patternAt === 0) {
            for (let i = 1; i <= 4; i += 1) {
                const idx = start - i;
                if (idx >= 0 && line[idx]) return false;
            }
            return true;
        }
        for (let i = 7; i < 11; i += 1) {
            const idx = start + i;
            if (idx < line.length && line[idx]) return false;
        }
        return true;
    };

    for (let y = 0; y < size; y += 1) {
        for (let x = 0; x + 7 <= size; x += 1) {
            if (matches(rows[y], x, 0) || matches(rows[y], x, 1)) score += 40;
        }
    }
    for (let x = 0; x < size; x += 1) {
        const column = rows.map((row) => row[x]);
        for (let y = 0; y + 7 <= size; y += 1) {
            if (matches(column, y, 0) || matches(column, y, 1)) score += 40;
        }
    }

    let dark = 0;
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (rows[y][x]) dark += 1;
    const percent = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(percent - 50) / 5) * 10;
    return score;
}

export type QrCode = { size: number; modules: boolean[][]; version: number };

export function encodeQr(text: string, forcedMask?: number): QrCode {
    const bytes = utf8Bytes(text);
    const version = pickVersion(bytes.length);
    const size = 17 + 4 * version;
    const codewords = buildCodewords(bytes, version);

    const base = blank(size);
    drawFunctionPatterns(base, version);
    placeData(base, codewords);

    let bestMask = 0;
    let bestGrid: Grid | null = null;
    let bestScore = Infinity;
    const masks = forcedMask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [forcedMask];
    for (const mask of masks) {
        const candidate = applyMask(base, mask);
        drawFormat(candidate, mask);
        const score = penalty(candidate);
        if (score < bestScore) {
            bestScore = score;
            bestMask = mask;
            bestGrid = candidate;
        }
    }

    const grid = bestGrid as Grid;
    return { size, version, modules: grid.map((row) => row.map((cell) => cell === true)) };
}

export function qrPath(code: QrCode): string {
    const parts: string[] = [];
    for (let y = 0; y < code.size; y += 1) {
        for (let x = 0; x < code.size; x += 1) {
            if (code.modules[y][x]) parts.push(`M${x} ${y}h1v1h-1z`);
        }
    }
    return parts.join('');
}

export { bestMaskOf };

function bestMaskOf(text: string): number {
    const bytes = utf8Bytes(text);
    const version = pickVersion(bytes.length);
    const size = 17 + 4 * version;
    const codewords = buildCodewords(bytes, version);
    const base = blank(size);
    drawFunctionPatterns(base, version);
    placeData(base, codewords);
    let best = 0;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask += 1) {
        const candidate = applyMask(base, mask);
        drawFormat(candidate, mask);
        const score = penalty(candidate);
        if (score < bestScore) {
            bestScore = score;
            best = mask;
        }
    }
    return best;
}
