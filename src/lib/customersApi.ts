// The shop's customers, read from the server, with the balance the card shows.
//
// The balance rules are the ones card_public uses, on purpose: the points are the
// sum of every loyalty row, and the stamps are the ones earned since the last real
// reward. A reversal row (kind 'undo') carries negative stamps but is not a
// reward, so it must not close the stamp window — otherwise a corrected sale would
// wipe the customer's stamps.
//
// Columns read: customers(id, code, name, phone, consent, created_at, archived_at)
// and loyalty_entries(customer_id, kind, points, stamps, occurred_at).

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { exactRowCount, type ExactCountResult } from './postgrestCount';

export type CustomerRow = {
    id: string;
    code: string;
    name: string;
    phone: string;
    points: number;
    stamps: number;
    lastVisit: number;
    createdAt: number;
    archivedAt: number | null;
};

export type CustomerError = { ok: false; error: string };

type ServerCustomer = {
    id: string;
    code: string | null;
    name: string | null;
    phone: string | null;
    consent: boolean | null;
    created_at: string | null;
    archived_at: string | null;
};

type ServerLoyalty = { customer_id: string | null; kind: string | null; points: number | string | null; stamps: number | string | null; occurred_at: string | null };

function failure(text: string, status: number): CustomerError {
    let message = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        // العربية الأول: نفس الكود معناه حاجة مختلفة حسب السياق، وجملة السيرفر
        // نفسها هي اللي بتقول إيه المشكلة بالظبط.
        if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message };
        if (body.code === '42501' || status === 401 || status === 403) {
            return { ok: false, error: say('cust.err.denied', 'الحساب اللي داخل بيه مش مسموح له يقرا عملاء المحل.') };
        }
    } catch {
        message = '';
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message };
    return { ok: false, error: say('cust.err.read', 'العملاء ماقروش من السيرفر (كود {code}).', { code: num(status) }) };
}

export async function countCustomers(
    session: ServerSession,
    shopId: string,
    opts?: { includeArchived?: boolean; createdFrom?: string; createdTo?: string },
): Promise<ExactCountResult> {
    if (!shopId) return { ok: false, error: 'Missing shop id' };
    const filters = [`shop_id=eq.${shopId}`];
    if (!opts?.includeArchived) filters.push('archived_at=is.null');
    if (opts?.createdFrom) filters.push(`created_at=gte.${encodeURIComponent(opts.createdFrom)}`);
    if (opts?.createdTo) filters.push(`created_at=lte.${encodeURIComponent(opts.createdTo)}`);
    return exactRowCount(session, `customers?select=id&${filters.join('&')}`);
}

export async function listCustomers(
    session: ServerSession,
    shopId: string,
    opts?: { search?: string; limit?: number; includeArchived?: boolean },
): Promise<{ ok: true; customers: CustomerRow[]; loyaltyOk: boolean } | CustomerError> {
    if (!shopId) return { ok: false, error: say('cust.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const limit = Math.min(Math.max(Math.round(opts?.limit ?? 300), 1), 1000);
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' };
    const archiveFilter = opts?.includeArchived ? '' : '&archived_at=is.null';

    try {
        const [peopleRes, loyaltyRes] = await Promise.all([
            fetch(
                `${SUPABASE_URL}/rest/v1/customers?select=id,code,name,phone,consent,created_at,archived_at&shop_id=eq.${shopId}${archiveFilter}&order=name.asc&limit=${limit}`,
                { headers },
            ),
            fetch(
                `${SUPABASE_URL}/rest/v1/loyalty_entries?select=customer_id,kind,points,stamps,occurred_at&shop_id=eq.${shopId}&order=occurred_at.asc&limit=5000`,
                { headers },
            ),
        ]);
        const peopleText = await peopleRes.text();
        if (!peopleRes.ok) return failure(peopleText, peopleRes.status);
        const people = (peopleText ? JSON.parse(peopleText) : []) as ServerCustomer[];

        const loyaltyText = await loyaltyRes.text();
        // القايمة وسجل الولاء قراءتين منفصلتين: فشل واحدة مش معناه إن التانية
        // فشلت. القايمة بترجع زي ما هي، والرصيد بيتعلّم «مش معروف» (`loyaltyOk`)
        // بدل ما يطلع صفر على عميل عنده نقاط.
        const loyalty = loyaltyRes.ok ? ((loyaltyText ? JSON.parse(loyaltyText) : []) as ServerLoyalty[]) : [];

        // One pass over the book: points add up, and the stamp window restarts at a
        // real reward (a negative stamp count that is not an undo).
        const points = new Map<string, number>();
        const stamps = new Map<string, number>();
        const lastVisit = new Map<string, number>();
        const rewardAt = new Map<string, number>();
        for (const row of loyalty) {
            if (!row.customer_id) continue;
            points.set(row.customer_id, (points.get(row.customer_id) || 0) + (Number(row.points) || 0));
            const at = new Date(row.occurred_at || 0).getTime();
            if (at > (lastVisit.get(row.customer_id) || 0)) lastVisit.set(row.customer_id, at);
            const stampCount = Number(row.stamps) || 0;
            if (stampCount < 0 && (row.kind || '') !== 'undo' && at > (rewardAt.get(row.customer_id) || 0)) {
                rewardAt.set(row.customer_id, at);
            }
            stamps.set(row.customer_id, (stamps.get(row.customer_id) || 0) + stampCount);
        }

        const customers: CustomerRow[] = (Array.isArray(people) ? people : []).map((row) => ({
            id: row.id,
            code: (row.code || '').trim(),
            name: row.name || '',
            phone: row.phone || '',
            points: Math.max(points.get(row.id) || 0, 0),
            // The stamp count is what came after the last reward: the running total
            // minus everything earned up to that moment would need a second pass, so
            // the book is walked once more only for the customers who had a reward.
            stamps: 0,
            lastVisit: lastVisit.get(row.id) || 0,
            createdAt: new Date(row.created_at || 0).getTime(),
            archivedAt: row.archived_at ? new Date(row.archived_at).getTime() : null,
        }));

        // Stamps since the last reward, for the customers who have one.
        for (const customer of customers) {
            const cut = rewardAt.get(customer.id) || 0;
            let count = 0;
            for (const row of loyalty) {
                if (row.customer_id !== customer.id) continue;
                const at = new Date(row.occurred_at || 0).getTime();
                if (cut && at <= cut) continue;
                count += Number(row.stamps) || 0;
            }
            customer.stamps = Math.max(count, 0);
        }

        const needle = (opts?.search || '').trim().toLowerCase();
        const filtered = needle
            ? customers.filter((customer) =>
                  customer.name.toLowerCase().includes(needle) ||
                  customer.code.toLowerCase().includes(needle) ||
                  customer.phone.includes(needle))
            : customers;

        return { ok: true, customers: filtered, loyaltyOk: loyaltyRes.ok };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// ---------- a stopped card: the shopkeeper decides, the app does it ----------

export type RevivedCard = { customerId: string; name: string; code: string; points: number; stamps: number; revived: boolean };

async function rpc<T>(name: string, args: Record<string, unknown>, session: ServerSession): Promise<{ ok: true; data: T } | CustomerError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// Bring a stopped card back. The numbers come back the way the customer sees them
// on the card, so the screen can show what was waiting on it.
// عميل بنفس الرقم على السيرفر، لو موجود: التسجيل التاني بيتوقف عليه بدل ما
// يتعمل كود تاني بصمت لنفس الموبايل.
export async function findCustomerByPhone(
    session: ServerSession,
    shopId: string,
    phone: string,
): Promise<{ ok: true; customer: { id: string; code: string; name: string; phone: string } | null } | CustomerError> {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!shopId || !digits) return { ok: true, customer: null };
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' };
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/customers?select=id,code,name,phone&shop_id=eq.${shopId}&archived_at=is.null&phone=eq.${encodeURIComponent(digits)}&limit=1`,
            { headers },
        );
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as { id: string; code: string | null; name: string | null; phone: string | null }[];
        const row = rows[0];
        return { ok: true, customer: row ? { id: row.id, code: row.code || '', name: row.name || '', phone: row.phone || '' } : null };
    } catch {
        return { ok: false, error: say('cust.err.read', 'العملاء ماقروش من السيرفر. اتأكد من النت وجرب تاني.') };
    }
}

export async function reviveCard(session: ServerSession, customerId: string): Promise<{ ok: true; card: RevivedCard } | CustomerError> {
    if (!customerId) return { ok: false, error: say('cust.err.missing', 'العميل ده مش موجود.') };
    const answer = await rpc<{
        customer_id?: string;
        name?: string | null;
        code?: string | null;
        points?: number | string | null;
        stamps?: number | string | null;
        revived?: boolean;
    }>('revive_card', { p_customer: customerId }, session);
    if ('error' in answer) return answer;
    const body = answer.data || {};
    return {
        ok: true,
        card: {
            customerId: body.customer_id || customerId,
            name: body.name || '',
            code: (body.code || '').trim(),
            points: Number(body.points) || 0,
            stamps: Number(body.stamps) || 0,
            revived: body.revived === true,
        },
    };
}

// Put a new code on a card. The server owns the four-character rule and the
// "already used in this shop" check, and the change is recorded in the audit log
// by the customers trigger — nothing here writes that twice.
export async function reissueCode(
    session: ServerSession,
    customerId: string,
    newCode: string,
): Promise<{ ok: true; oldCode: string; newCode: string; changed: boolean } | CustomerError> {
    const code = (newCode || '').trim().toUpperCase();
    if (!customerId) return { ok: false, error: say('cust.err.missing', 'العميل ده مش موجود.') };
    if (!/^[A-Z0-9]{4}$/.test(code)) return { ok: false, error: say('cust.err.code_shape', 'الكود لازم ٤ حروف أو أرقام إنجليزي.') };

    const answer = await rpc<{ old_code?: string | null; new_code?: string | null; changed?: boolean }>(
        'reissue_code',
        { p_customer: customerId, p_new_code: code },
        session,
    );
    if ('error' in answer) return answer;
    const body = answer.data || {};
    return {
        ok: true,
        oldCode: (body.old_code || '').trim(),
        newCode: (body.new_code || code).trim(),
        changed: body.changed === true,
    };
}
