// The customer's card link carries a snapshot of their own status: points,
// stamps, the rewards they can take, and their recent visits. A phone that has
// never opened this page has no shop data on it, so with no server the only way
// the customer can read their card on their own phone is to carry that state in
// the link the QR points at.
//
// The snapshot is a short record, base64url-encoded, with a checksum so a
// truncated or mistyped link says so instead of showing wrong numbers. The
// checksum is not a signature: anyone can build a link for any code, so the page
// never treats it as proof of who is holding the card. On Supabase the link
// carries a signed token that can be revoked and rotated, and the numbers come
// from the server instead of the link.

import { dayKey } from './model';

export type SnapReward = { name: string; points: number; stamps: number };
export type SnapVisit = { daysAgo: number; amount: number };

export type Snapshot = {
    code: string;
    name: string;
    shop: string;
    points: number;
    stamps: number;
    stampsForFree: number;
    pointValue: number;
    day: number;
    // When the numbers in this snapshot were true, in ms. Version 3 links carry
    // it to the minute; older links and the on-device record fall back to the day.
    at?: number;
    rewards: SnapReward[];
    visits: SnapVisit[];
    // The shop's own public details, so the card can say how to reach it. Not
    // the customer's: a card never carries the customer's phone or address.
    shopPhone?: string;
    shopHours?: string;
};

const DAY = 86400000;
const MAX_VISITS = 5;
const MAX_REWARDS = 5;
const MAX_NAME = 30;
const MAX_SHOP = 30;
const MAX_REWARD_NAME = 24;
// The payload has to fit in a QR that still scans from a phone screen. 560
// characters plus the base address lands around version 18 at worst, which is
// dense but readable on a screen and on a card printed at 4 cm.
const LINK_BUDGET = 560;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// A card link is stamped in whole minutes counted from here, which keeps the
// stamp to seven characters inside a payload that has to fit in a QR.
const AT_BASE = Date.UTC(2020, 0, 1);

export function dayNumber(ts: number): number {
    const key = dayKey(ts);
    const at = new Date(`${key}T00:00:00Z`).getTime();
    return Number.isFinite(at) ? Math.floor(at / DAY) : Math.floor(ts / DAY);
}

export function dayStart(day: number): number {
    return day * DAY;
}

function toB64Url(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : -1;
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : -1;
        out += ALPHABET[b0 >> 2];
        out += ALPHABET[((b0 & 3) << 4) | (b1 >= 0 ? b1 >> 4 : 0)];
        if (b1 < 0) break;
        out += ALPHABET[((b1 & 15) << 2) | (b2 >= 0 ? b2 >> 6 : 0)];
        if (b2 < 0) break;
        out += ALPHABET[b2 & 63];
    }
    return out;
}

function fromB64Url(text: string): string | null {
    const clean = text.replace(/[^A-Za-z0-9_-]/g, '');
    if (!clean) return null;
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const char of clean) {
        const value = ALPHABET.indexOf(char);
        if (value < 0) return null;
        buffer = (buffer << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }
    try {
        return new TextDecoder().decode(new Uint8Array(bytes));
    } catch {
        return null;
    }
}

// FNV-1a, printed in base 36. It catches a broken link, nothing else.
function checksum(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36).padStart(6, '0');
}

function clean(value: string, max: number): string {
    return String(value || '')
        .replace(/[|;~\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

function whole(value: number, fallback = 0): number {
    return Number.isFinite(value) ? Math.round(value) : fallback;
}

function payloadOf(snapshot: Snapshot, visits: SnapVisit[], rewards: SnapReward[]): string {
    const at = Number.isFinite(snapshot.at) ? Math.max(0, Math.round((Number(snapshot.at) - AT_BASE) / 60000)) : 0;
    const body = [
        '3',
        clean(snapshot.code, 8).toUpperCase(),
        clean(snapshot.name, MAX_NAME),
        clean(snapshot.shop, MAX_SHOP),
        String(whole(snapshot.points)),
        String(whole(snapshot.stamps)),
        String(whole(snapshot.stampsForFree)),
        String(snapshot.pointValue),
        String(whole(snapshot.day)),
        rewards.map((reward) => `${clean(reward.name, MAX_REWARD_NAME)}~${whole(reward.points)}~${whole(reward.stamps)}`).join(';'),
        visits.map((visit) => `${whole(visit.daysAgo)}~${whole(visit.amount)}`).join(';'),
        clean(snapshot.shopPhone || '', 16),
        clean(snapshot.shopHours || '', 44),
        String(at),
    ].join('|');
    return `${body}|${checksum(body)}`;
}

// Encode the snapshot for the link. If the record would make the link too long
// for the QR, older visits go first, then the rewards furthest out of reach, so
// the numbers the customer checks first always survive.
export function encodeSnapshot(snapshot: Snapshot, budget = LINK_BUDGET): string {
    let visits = snapshot.visits.slice(0, MAX_VISITS);
    let rewards = snapshot.rewards.slice(0, MAX_REWARDS);
    for (;;) {
        const text = toB64Url(payloadOf(snapshot, visits, rewards));
        if (text.length <= budget) return text;
        if (visits.length > 0) {
            visits = visits.slice(0, -1);
            continue;
        }
        if (rewards.length > 1) {
            rewards = rewards.slice(0, -1);
            continue;
        }
        return text;
    }
}

function parseGroups(raw: string): string[][] {
    if (!raw) return [];
    return raw
        .split(';')
        .map((group) => group.split('~'))
        .filter((group) => group.length >= 2);
}

export function decodeSnapshot(raw: string): Snapshot | null {
    if (!raw) return null;
    const text = fromB64Url(raw);
    if (!text) return null;
    const parts = text.split('|');
    // Version 1 cards are already printed and in customers' hands: they still
    // open, just without the shop's phone and hours.
    const version = parts[0];
    if (version === '1') {
        if (parts.length !== 12) return null;
    } else if (version === '2') {
        if (parts.length !== 14) return null;
    } else if (version === '3') {
        if (parts.length !== 15) return null;
    } else {
        return null;
    }
    if (checksum(parts.slice(0, -1).join('|')) !== parts[parts.length - 1]) return null;
    const points = Number(parts[4]);
    const stamps = Number(parts[5]);
    const stampsForFree = Number(parts[6]);
    const pointValue = Number(parts[7]);
    const day = Number(parts[8]);
    if (![points, stamps, stampsForFree, pointValue, day].every((value) => Number.isFinite(value))) return null;
    if (stampsForFree <= 0 || stampsForFree > 30) return null;
    if (day <= 0) return null;
    const code = parts[1].toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) return null;
    const rewards = parseGroups(parts[9])
        .slice(0, MAX_REWARDS)
        .map((group) => ({ name: clean(group[0], MAX_REWARD_NAME), points: Math.max(0, whole(Number(group[1]))), stamps: Math.max(0, whole(Number(group[2]))) }))
        .filter((reward) => reward.name.length > 0);
    const visits = parseGroups(parts[10])
        .slice(0, MAX_VISITS)
        .map((group) => ({ daysAgo: Math.max(0, Math.min(9999, whole(Number(group[0])))), amount: Math.max(0, whole(Number(group[1]))) }));
    return {
        code,
        name: clean(parts[2], MAX_NAME) || 'عميل',
        shop: clean(parts[3], MAX_SHOP) || 'المحل',
        points: Math.max(0, whole(points)),
        stamps: Math.max(0, whole(stamps)),
        stampsForFree: whole(stampsForFree),
        pointValue: Math.max(0, pointValue),
        day: whole(day),
        rewards,
        visits,
        shopPhone: version !== '1' ? clean(parts[11], 16) || undefined : undefined,
        shopHours: version !== '1' ? clean(parts[12], 44) || undefined : undefined,
        at: version === '3' && Number.isFinite(Number(parts[13])) ? AT_BASE + Number(parts[13]) * 60000 : undefined,
    };
}

// Build the record from what the app already knows. Balances come from the
// ledger, never from a stored number, so the snapshot cannot disagree with the
// card the cashier is looking at.
export function snapshotFor(input: {
    shop: { name: string; stampsForFree: number; pointValueEgp: number; phone?: string; hours?: string };
    customer: { name: string; code: string };
    points: number;
    stamps: number;
    rewards: { name: string; costPoints: number; costStamps: number }[];
    visits: { at: number; amount: number }[];
    now: number;
}): Snapshot {
    const today = dayNumber(input.now);
    const visits = input.visits
        .filter((visit) => visit.amount > 0)
        .slice(0, MAX_VISITS)
        .map((visit) => ({ daysAgo: Math.max(0, Math.min(9999, today - dayNumber(visit.at))), amount: Math.round(visit.amount) }));
    const rewards = input.rewards
        .slice(0, MAX_REWARDS)
        .map((reward) => ({ name: reward.name, points: Math.max(0, reward.costPoints), stamps: Math.max(0, reward.costStamps) }));
    return {
        code: input.customer.code,
        name: input.customer.name,
        shop: input.shop.name,
        points: Math.max(0, Math.round(input.points)),
        stamps: Math.max(0, Math.round(input.stamps)),
        stampsForFree: Math.max(1, Math.round(input.shop.stampsForFree)),
        pointValue: input.shop.pointValueEgp,
        day: today,
        at: input.now,
        rewards,
        visits,
        shopPhone: input.shop.phone || undefined,
        shopHours: input.shop.hours || undefined,
    };
}

export function followLink(base: string, code: string, payload: string | null): string {
    return payload ? `${base}?c=${code}&k=${payload}` : `${base}?c=${code}`;
}
