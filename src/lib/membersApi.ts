// The shop's people on the server: who is a member, with which role, and when
// they were last here.
//
// A member row is the whole security story on the server side: every policy in
// the database asks private.is_member(shop_id) or private.has_role(...), so a
// cashier who has a row for one shop can read and write that shop's rows and
// nothing else. That is why this file is careful about which shop a row is
// written to, and why the role is passed explicitly rather than guessed.
//
// The account itself (email + password) is created in supabase.ts
// (createMemberAccount), because it is an auth call and its session must never be
// saved. This file only links that account to a shop.
//
// What the server does not give us: the email of a member. auth.users is not
// readable with the anon key, so the address is kept on the member row itself —
// and when the column is not there yet the row is still written, just without it.

import { SUPABASE_KEY, SUPABASE_URL, createMemberAccount } from './supabase';
import type { ServerSession } from './supabase';
import { duplicateMessage, isDuplicate } from './dup';
import { num, say } from './i18n';

export type MemberRole = 'owner' | 'cashier';

export type ShopMember = {
    id: string;
    userId: string;
    role: MemberRole;
    displayName: string;
    phone: string;
    email: string;
    active: boolean;
    // ms since epoch
    joinedAt: number;
    lastSeenAt: number | null;
};

export type MemberError = { ok: false; error: string; code?: string };

type ServerMember = {
    id: string;
    user_id: string;
    role: string | null;
    display_name: string | null;
    phone: string | null;
    active: boolean | null;
    created_at: string | null;
    last_seen_at?: string | null;
    email?: string | null;
};

export type NewMember = {
    userId: string;
    role: MemberRole;
    displayName: string;
    phone?: string;
    email?: string;
};

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): MemberError {
    if (isDuplicate(status, text)) {
        // The two indexes a member insert can trip have different meanings, and
        // the shopkeeper has to know which one it is.
        if (/shop_members_phone_idx/i.test(text)) {
            return { ok: false, error: say('member.err.phone_taken', 'الموبايل ده متسجل لعضو تاني في المحل.'), code: '23505' };
        }
        if (/shop_members_shop_id_user_id_key/i.test(text)) {
            return { ok: false, error: say('member.err.already_member', 'الحساب ده متسجل في المحل قبل كده.'), code: '23505' };
        }
        return { ok: false, error: duplicateMessage(text), code: '23505' };
    }
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        code = body.code || '';
    } catch {
        message = '';
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined };
    if (code === '42501' || status === 401 || status === 403) {
        return { ok: false, error: say('member.err.denied', 'الحساب اللي داخل بيه مش مسموح له يدير حسابات المحل.'), code: code || '42501' };
    }
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('member.err.deploy', 'حسابات المحل محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404' };
    }
    return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined };
}

function mapMember(row: ServerMember): ShopMember {
    return {
        id: row.id,
        userId: row.user_id,
        role: row.role === 'owner' ? 'owner' : 'cashier',
        displayName: row.display_name || '',
        phone: row.phone || '',
        email: row.email || '',
        active: row.active !== false,
        joinedAt: new Date(row.created_at || 0).getTime(),
        lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).getTime() : null,
    };
}

// Every member of one shop, with the role, the day they were linked and the last
// time they opened the app. A cashier asking for this gets their own row back —
// the policy decides that, not this function.
export async function listShopMembers(session: ServerSession, shopId: string): Promise<{ ok: true; members: ShopMember[] } | MemberError> {
    if (!shopId) return { ok: false, error: say('member.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    // select=* on purpose: the row carries an email column once it exists, and a
    // column that is not there yet must not break the whole list.
    const url = `${SUPABASE_URL}/rest/v1/shop_members?select=*&shop_id=eq.${shopId}&order=created_at.asc&limit=200`;
    try {
        const response = await fetch(url, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerMember[];
        return { ok: true, members: (Array.isArray(rows) ? rows : []).map(mapMember) };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// What this account is in this shop, asked of the server. One read, no writes:
// it is what makes it possible to refuse before an account is created, instead of
// discovering the refusal after the address has already been taken.
export async function myRoleInShop(session: ServerSession, shopId: string): Promise<{ ok: true; role: MemberRole | null } | MemberError> {
    if (!shopId) return { ok: false, error: say('member.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const url = `${SUPABASE_URL}/rest/v1/shop_members?select=role&shop_id=eq.${shopId}&user_id=eq.${session.user.id}&limit=1`;
    try {
        const response = await fetch(url, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as { role: string | null }[];
        if (!rows[0]) return { ok: true, role: null };
        return { ok: true, role: rows[0].role === 'owner' ? 'owner' : 'cashier' };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// Link an account that already exists to this shop. The row is the only thing
// that gives that account anything at all — until it lands, the new account has
// no shop and can see nothing.
export async function addShopMember(
    session: ServerSession,
    shopId: string,
    input: NewMember,
): Promise<{ ok: true; member: ShopMember } | MemberError> {
    const displayName = (input.displayName || '').trim();
    if (!shopId) return { ok: false, error: say('member.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!input.userId) return { ok: false, error: say('member.err.no_account', 'الحساب مش متعمل. جرّب تاني.') };
    if (displayName.length < 2) return { ok: false, error: say('member.err.name', 'اكتب اسم الكاشير.') };
    if (input.role !== 'owner' && input.role !== 'cashier') return { ok: false, error: say('member.err.role', 'اختار صلاحية.') };

    const row: Record<string, unknown> = {
        shop_id: shopId,
        user_id: input.userId,
        role: input.role,
        display_name: displayName,
        phone: (input.phone || '').trim() || null,
    };
    const email = (input.email || '').trim().toLowerCase();
    if (email) row.email = email;

    const send = async (body: Record<string, unknown>) => {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_members`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify(body),
        });
        return { response, text: await response.text() };
    };

    try {
        let { response, text } = await send(row);
        // The email column is not writable by this role until migration-42 is in,
        // and a body carrying a column it may not write is refused for the whole
        // row — with PostgREST's generic «permission denied for table», which says
        // nothing about which column. So a permission answer gets the same row
        // once more without the address: the link is what matters, and the address
        // is a convenience for the list. Any other refusal is reported as it came.
        if (!response.ok && (response.status === 401 || response.status === 403)) {
            const { email: _dropped, ...withoutEmail } = row;
            const retry = await send(withoutEmail);
            response = retry.response;
            text = retry.text;
        }
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerMember[];
        if (!rows[0]) return { ok: false, error: say('member.err.not_linked', 'الحساب اتعمل بس مش اتقفل على المحل.') };
        return { ok: true, member: mapMember(rows[0]) };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// A password for a new cashier: made here, shown once, never stored. No 0/O or
// 1/l, because somebody is going to read this off a screen and type it.
export function generatePassword(length = 12): string {
    const letters = 'abcdefghijkmnpqrstuvwxyz';
    const caps = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const digits = '23456789';
    const all = letters + caps + digits;
    const pick = (alphabet: string): string => {
        const buffer = new Uint32Array(1);
        const cryptoObj = typeof crypto !== 'undefined' ? crypto : undefined;
        if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
            cryptoObj.getRandomValues(buffer);
            return alphabet[buffer[0] % alphabet.length];
        }
        return alphabet[Math.floor(Math.random() * alphabet.length)];
    };
    const size = Math.max(8, Math.min(40, Math.round(length)));
    // One of each first, so the password always satisfies a "needs a digit" rule.
    const chars = [pick(caps), pick(letters), pick(digits)];
    while (chars.length < size) chars.push(pick(all));
    // Shuffle, so the guaranteed three are not always in the same places.
    for (let i = chars.length - 1; i > 0; i -= 1) {
        const buffer = new Uint32Array(1);
        const cryptoObj = typeof crypto !== 'undefined' ? crypto : undefined;
        const j = cryptoObj && typeof cryptoObj.getRandomValues === 'function'
            ? (cryptoObj.getRandomValues(buffer), buffer[0] % (i + 1))
            : Math.floor(Math.random() * (i + 1));
        const swap = chars[i];
        chars[i] = chars[j];
        chars[j] = swap;
    }
    return chars.join('');
}

// ---------- the one call a screen needs ----------

export type CashierInput = {
    email: string;
    password: string;
    displayName: string;
    role?: MemberRole;
    phone?: string;
};

export type CashierAccount = { userId: string; email: string; password: string; via: 'signup' | 'signin' };

// Make a server account for somebody and put them in this shop.
//
// Order matters, because the two writes cannot be one transaction: the shop is
// asked first whether this account may do it at all, and nothing is created until
// that answer is yes. Then the account, then the row.
//
// If the row fails after the account exists, the answer carries the account and
// the password that was used, so the screen can say exactly what happened and try
// again with the same password — the same address and the same password come back
// as the same account (the sign-in path), never as a second one.
export async function createCashierAccount(
    session: ServerSession,
    shopId: string,
    input: CashierInput,
): Promise<{ ok: true; member: ShopMember; account: CashierAccount } | { ok: false; error: string; account?: CashierAccount }> {
    const role = input.role || 'cashier';
    const displayName = (input.displayName || '').trim();
    if (displayName.length < 2) return { ok: false, error: say('member.err.name', 'اكتب اسم الكاشير.') };
    if (!input.email || !input.password) return { ok: false, error: say('member.err.email', 'اكتب إيميل وباسورد.') };

    // 1. the shop decides first
    const mine = await myRoleInShop(session, shopId);
    if ('error' in mine) return { ok: false, error: mine.error };
    if (mine.role === null) {
        return { ok: false, error: say('member.err.not_member', 'الحساب اللي داخل بيه مش عضو في المحل ده.') };
    }
    if (mine.role !== 'owner') {
        return { ok: false, error: say('member.err.not_owner', 'إضافة حسابات للمحل من صلاحية صاحب المحل — الحساب اللي داخل بيه كاشير.') };
    }

    // 2. the account
    const made = await createMemberAccount(input.email, input.password);
    if ('error' in made) return { ok: false, error: made.error };
    const account: CashierAccount = { userId: made.userId, email: made.email, password: input.password, via: made.via };

    // 3. the row that actually gives the account its shop
    const linked = await addShopMember(session, shopId, {
        userId: made.userId,
        role,
        displayName,
        phone: input.phone,
        email: made.email,
    });
    if ('error' in linked) return { ok: false, error: linked.error, account };
    return { ok: true, member: linked.member, account };
}
