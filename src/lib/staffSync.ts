// A staff member on the server, so a courier can be put on an order.
//
// An order's courier is a uuid: set_order_status takes p_courier and the column is
// a uuid. The device's own staff ids are not uuids ('st-…'), and until now nothing
// carried a staff member to the server — so no courier could ever be assigned, and
// the custody screen had nobody to hold money.
//
// This is the same shape as the customer sync in sync.ts: a map on the device from
// the local id to the server's uuid, an upload the first time a staff member is
// needed, and the same row reused after that. Matching is by phone first (that is
// what identifies a person), then by name, so a staff member added twice on two
// devices does not become two people.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { duplicateMessage, isDuplicate } from './dup';

export const STAFF_MAP_KEY = 'notqa.supa.staff.v1';

export type LocalStaff = {
    id: string;
    name: string;
    phone?: string;
    job?: string;
    salary?: number;
    shiftStart?: string;
    shiftEnd?: string;
    active?: boolean;
};

type ServerStaff = { id: string; name: string; phone: string | null; job: string | null; active: boolean };

function staffMap(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(STAFF_MAP_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
        return {};
    }
}

export function mapStaff(localId: string, serverId: string) {
    try {
        const map = staffMap();
        map[localId] = serverId;
        window.localStorage.setItem(STAFF_MAP_KEY, JSON.stringify(map));
    } catch {
        // storage blocked: the id is still returned for this visit
    }
}

export function mappedStaffId(localId: string): string | null {
    const value = staffMap()[localId];
    return typeof value === 'string' && value.length > 0 ? value : null;
}

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

const NO_NET = () => say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر');

function failure(text: string, status: number): { ok: false; error: string; retry?: boolean } {
    const retry = status >= 500 || [401, 404, 408, 425, 429].includes(status);
    if (isDuplicate(status, text)) return { ok: false, error: duplicateMessage(text), retry: false };
    let message = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        if (body.code === '42501' || status === 401 || status === 403) {
            return { ok: false, error: say('staff.err.denied', 'الحساب اللي داخل بيه مش مسموح له يضيف موظفين.'), retry: false };
        }
        // The staff table refuses a salary of zero today (staff_salary_check), and
        // a courier paid per delivery has no monthly salary. Until that check is
        // relaxed, say so in a sentence instead of a constraint name.
        if (/staff_salary_check/.test(body.message || '')) {
            return { ok: false, error: say('staff.err.salary', 'السيرفر مش بيقبل موظف من غير راتب. سجّل راتب الموظف من شاشة الناس، أو كلم الدعم يشيل الشرط ده.'), retry: false };
        }
        message = body.message || '';
    } catch {
        message = '';
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, retry };
    return { ok: false, error: say('staff.err.save', 'الموظف ماتسجلش على السيرفر (كود {code}).', { code: num(status) }), retry };
}

// The server's own staff list, with the uuids the orders need.
export async function serverStaff(session: ServerSession, shopId: string): Promise<{ ok: true; staff: ServerStaff[] } | { ok: false; error: string; retry?: boolean }> {
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/staff?select=id,name,phone,job,active&shop_id=eq.${shopId}&active=is.true&order=name.asc&limit=200`,
            { headers: headers(session) },
        );
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerStaff[];
        return { ok: true, staff: Array.isArray(rows) ? rows : [] };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

// The one call a screen needs: give me the server's uuid for this staff member.
// It asks the server every time (the map is a cache, and a cache goes stale), and
// uploads the staff member once when they are not there yet.
export async function resolveStaffId(
    session: ServerSession,
    shopId: string,
    local: LocalStaff,
): Promise<{ ok: true; id: string } | { ok: false; error: string; retry?: boolean }> {
    const name = (local.name || '').trim();
    if (name.length < 2) return { ok: false, error: say('staff.err.name', 'اسم الموظف ناقص.') };
    const phone = (local.phone || '').trim();
    const head = headers(session);

    try {
        // 1. by phone, when there is one
        if (phone) {
            const byPhone = await fetch(
                `${SUPABASE_URL}/rest/v1/staff?select=id&shop_id=eq.${shopId}&phone=eq.${encodeURIComponent(phone)}&limit=1`,
                { headers: head },
            );
            if (byPhone.ok) {
                const rows = (await byPhone.json()) as { id: string }[];
                if (rows[0]) {
                    mapStaff(local.id, rows[0].id);
                    return { ok: true, id: rows[0].id };
                }
            }
        }

        // 2. by name, which is all a staff member without a phone has
        const byName = await fetch(
            `${SUPABASE_URL}/rest/v1/staff?select=id,name&shop_id=eq.${shopId}&name=eq.${encodeURIComponent(name)}&limit=1`,
            { headers: head },
        );
        if (byName.ok) {
            const rows = (await byName.json()) as { id: string }[];
            if (rows[0]) {
                mapStaff(local.id, rows[0].id);
                return { ok: true, id: rows[0].id };
            }
        }

        // 3. not there yet: upload them, once
        const created = await fetch(`${SUPABASE_URL}/rest/v1/staff`, {
            method: 'POST',
            headers: { ...head, Prefer: 'return=representation' },
            body: JSON.stringify({
                shop_id: shopId,
                name,
                phone: phone || null,
                job: (local.job || '').trim() || null,
                // salary is NOT NULL on the table; a courier's pay is not known
                // here and zero says "not set" rather than inventing a number.
                salary: Math.max(0, Number(local.salary) || 0),
                shift_start: local.shiftStart || null,
                shift_end: local.shiftEnd || null,
                active: local.active !== false,
            }),
        });
        const text = await created.text();
        if (!created.ok) return failure(text, created.status);
        const rows = (text ? JSON.parse(text) : []) as { id: string }[];
        if (!rows[0]) return { ok: false, error: say('staff.err.new', 'السيرفر مرجّعش الموظف الجديد.') };
        mapStaff(local.id, rows[0].id);
        return { ok: true, id: rows[0].id };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}
