// Password hashing that runs inside the page.
// PBKDF2-HMAC-SHA256 with a random salt per account. WebCrypto is used when the
// browser exposes it; a small JS implementation is the fallback, and the two are
// compared at runtime before the page claims anything about the hashing.

export const PBKDF2_ITERATIONS = 150000;
const DK_LEN = 32;
const encoder = new TextEncoder();

const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
    return (x >>> n) | (x << (32 - n));
}

export function bytesToB64(bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
    return btoa(s);
}

export function b64ToBytes(b64: string): Uint8Array {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
    return out;
}

export function toHex(bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i < bytes.length; i += 1) s += bytes[i].toString(16).padStart(2, '0');
    return s;
}

export function sha256(input: Uint8Array): Uint8Array {
    const len = input.length;
    const blocks = Math.ceil((len + 9) / 64);
    const padded = new Uint8Array(blocks * 64);
    padded.set(input);
    padded[len] = 0x80;
    const view = new DataView(padded.buffer);
    const bitLen = len * 8;
    view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
    view.setUint32(padded.length - 4, bitLen >>> 0);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let b = 0; b < blocks; b += 1) {
        const off = b * 64;
        for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4);
        for (let i = 16; i < 64; i += 1) {
            const x = w[i - 15];
            const y = w[i - 2];
            const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
            const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = h0;
        let bb = h1;
        let c = h2;
        let d = h3;
        let e = h4;
        let f = h5;
        let g = h6;
        let hh = h7;
        for (let i = 0; i < 64; i += 1) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & bb) ^ (a & c) ^ (bb & c);
            const t2 = (S0 + maj) >>> 0;
            hh = g;
            g = f;
            f = e;
            e = (d + t1) >>> 0;
            d = c;
            c = bb;
            bb = a;
            a = (t1 + t2) >>> 0;
        }
        h0 = (h0 + a) >>> 0;
        h1 = (h1 + bb) >>> 0;
        h2 = (h2 + c) >>> 0;
        h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0;
        h5 = (h5 + f) >>> 0;
        h6 = (h6 + g) >>> 0;
        h7 = (h7 + hh) >>> 0;
    }

    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 8; i += 1) ov.setUint32(i * 4, hs[i]);
    return out;
}

export function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
    let k = key;
    if (k.length > 64) k = sha256(k);
    const block = new Uint8Array(64);
    block.set(k);
    const inner = new Uint8Array(64 + msg.length);
    const outer = new Uint8Array(64 + 32);
    for (let i = 0; i < 64; i += 1) {
        inner[i] = block[i] ^ 0x36;
        outer[i] = block[i] ^ 0x5c;
    }
    inner.set(msg, 64);
    outer.set(sha256(inner), 64);
    return sha256(outer);
}

export function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, iterations: number, dkLen: number): Uint8Array {
    const out = new Uint8Array(dkLen);
    const blocks = Math.ceil(dkLen / 32);
    for (let i = 1; i <= blocks; i += 1) {
        const salted = new Uint8Array(salt.length + 4);
        salted.set(salt);
        new DataView(salted.buffer).setUint32(salt.length, i);
        let u = hmacSha256(password, salted);
        const t = new Uint8Array(u);
        for (let j = 1; j < iterations; j += 1) {
            u = hmacSha256(password, u);
            for (let c = 0; c < 32; c += 1) t[c] ^= u[c];
        }
        const take = Math.min(32, dkLen - (i - 1) * 32);
        out.set(t.subarray(0, take), (i - 1) * 32);
    }
    return out;
}

export function hasWebCrypto(): boolean {
    return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.subtle.deriveBits === 'function';
}

export async function derive(password: string, salt: Uint8Array, iterations: number, dkLen: number): Promise<Uint8Array> {
    if (hasWebCrypto()) {
        try {
            const key = await crypto.subtle.importKey('raw', encoder.encode(password) as unknown as BufferSource, 'PBKDF2', false, ['deriveBits']);
            const bits = await crypto.subtle.deriveBits(
                { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
                key,
                dkLen * 8,
            );
            return new Uint8Array(bits);
        } catch {
            // fall through to the JS implementation
        }
    }
    return pbkdf2Sha256(encoder.encode(password), salt, iterations, dkLen);
}

export function randomSaltB64(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return bytesToB64(bytes);
}

export async function hashPassword(password: string, saltB64: string, iterations: number): Promise<string> {
    const salt = b64ToBytes(saltB64);
    return bytesToB64(await derive(password, salt, iterations, DK_LEN));
}

export async function verifyPassword(password: string, account: { salt: string; iter: number; hash: string }): Promise<boolean> {
    const got = await hashPassword(password, account.salt, account.iter);
    if (got.length !== account.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i += 1) diff |= got.charCodeAt(i) ^ account.hash.charCodeAt(i);
    return diff === 0;
}

export type SelfTest = { webCrypto: boolean; js: boolean; match: boolean };

// Runs the two implementations on the same small input so the page can say,
// honestly, which one it is using and whether they agree.
export async function selfTest(): Promise<SelfTest> {
    const password = encoder.encode('notqa-selftest');
    const salt = encoder.encode('salt-2026');
    const jsHex = toHex(pbkdf2Sha256(password, salt, 1000, 32));
    let webCrypto = hasWebCrypto();
    let webHex = '';
    if (webCrypto) {
        try {
            const key = await crypto.subtle.importKey('raw', password as unknown as BufferSource, 'PBKDF2', false, ['deriveBits']);
            const bits = await crypto.subtle.deriveBits(
                { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 1000, hash: 'SHA-256' },
                key,
                256,
            );
            webHex = toHex(new Uint8Array(bits));
        } catch {
            webCrypto = false;
        }
    }
    return { webCrypto, js: jsHex.length === 64, match: webCrypto ? webHex === jsHex : false };
}
