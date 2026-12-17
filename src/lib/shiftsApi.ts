// Shifts: the counter opened with a float in the drawer, and closed later with a
// counted amount.
//
// The server owns the arithmetic. open_shift creates the shift and writes its
// opening row in the same transaction, and close_shift reads the book, works out
// what should have been there and writes the gap. Nothing here adds or subtracts
// a shift total on the device, so the paper and the screen cannot disagree.
//
// Two things this layer does not do, because the database does them:
//   * the opening row is written only when the float is above zero;
//   * a second open shift for the same account is refused by the server.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type ShiftRow = {
    id: string;
    shopId: string;
    openedBy: string;
    staffId: string | null;
    // ms since epoch
    openedAt: number;
    openingFloat: number;
    closedAt: number | null;
    closedBy: string | null;
    expected: number | null;
    counted: number | null;
    difference: number | null;
    note: string;
    status: 'open' | 'closed';
};

export type ShiftError = { ok: false; error: string; code?: string; retry?: boolean };

type ServerShift = {
    id: string;
    shop_id: string;
    opened_by: string;
    staff_id: string | null;
    opened_at: string | null;
    opening_float: number | string | null;
    closed_at: string | null;
    closed_by: string | null;
    expected_amount: number | string | null;
    counted_amount: number | string | null;
    difference: number | string | null;
    note: string | null;
    status: string | null;
};

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): ShiftError {
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        code = body.code || '';
    } catch {
        message = '';
    }
    const retry = status >= 500 || status === 401 || status === 429;
    // The database's own sentences are Arabic and already say what to do.
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined, retry };
    if (code === '42501' || status === 403) {
        return { ok: false, error: say('shift.err.denied', 'الحساب اللي داخل بيه مش مسموح له بالوردية دي.'), code: code || '42501', retry: false };
    }
    if (code === '22P02') {
        return { ok: false, error: say('shift.err.not_found', 'الوردية دي مش موجودة.'), code, retry: false };
    }
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('shift.err.deploy', 'الورديات محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404', retry: false };
    }
    return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined, retry };
}

async function rpc<T>(name: string, args: Record<string, unknown>, session: ServerSession): Promise<{ ok: true; data: T } | ShiftError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

function dayStart(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+02:00` : value;
}

function dayEnd(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999+02:00` : value;
}

function mapShift(row: ServerShift): ShiftRow {
    const figure = (value: number | string | null | undefined): number | null =>
        value === null || value === undefined || value === '' ? null : Number(value);
    return {
        id: row.id,
        shopId: row.shop_id,
        openedBy: row.opened_by,
        staffId: row.staff_id,
        openedAt: new Date(row.opened_at || 0).getTime(),
        openingFloat: Number(row.opening_float) || 0,
        closedAt: row.closed_at ? new Date(row.closed_at).getTime() : null,
        closedBy: row.closed_by,
        expected: figure(row.expected_amount),
        counted: figure(row.counted_amount),
        difference: figure(row.difference),
        note: row.note || '',
        status: row.status === 'closed' ? 'closed' : 'open',
    };
}

// The shifts a screen lists: all of them, or one day's, or only the open one.
// حد واحد لكل قوايم الورديات: الشاشة وتاب الملاحظات بيقروا نفس الورديات، فأي
// وردية تتختار في تاب الملاحظات لازم تلاقيها وتفتحها في شاشة الورديات.
export const SHIFT_LIST_LIMIT = 100;

export async function listShifts(
    session: ServerSession,
    shopId: string,
    opts?: { from?: string; to?: string; status?: 'open' | 'closed'; limit?: number },
): Promise<{ ok: true; shifts: ShiftRow[] } | ShiftError> {
    if (!shopId) return { ok: false, error: say('shift.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const limit = Math.min(Math.max(Math.round(opts?.limit ?? 200), 1), 1000);
    const filters = [`shop_id=eq.${shopId}`];
    if (opts?.from) filters.push(`opened_at=gte.${encodeURIComponent(dayStart(opts.from))}`);
    if (opts?.to) filters.push(`opened_at=lte.${encodeURIComponent(dayEnd(opts.to))}`);
    if (opts?.status) filters.push(`status=eq.${opts.status}`);
    const url = `${SUPABASE_URL}/rest/v1/shifts?select=id,shop_id,opened_by,staff_id,opened_at,opening_float,closed_at,closed_by,expected_amount,counted_amount,difference,note,status&${filters.join('&')}&order=opened_at.desc&limit=${limit}`;

    try {
        const response = await fetch(url, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerShift[];
        return { ok: true, shifts: (Array.isArray(rows) ? rows : []).map(mapShift) };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

// Opens a shift for the signed-in account. The staff row is optional: a cashier
// has an account and not necessarily a staff row.
export async function openShift(
    session: ServerSession,
    shopId: string,
    float = 0,
    staffId?: string | null,
): Promise<{ ok: true; id: string } | ShiftError> {
    if (!shopId) return { ok: false, error: say('shift.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!Number.isFinite(float) || float < 0) return { ok: false, error: say('shift.err.float', 'الفكة الافتتاحية مش بالسالب.'), retry: false };

    const answer = await rpc<string>('open_shift', { p_shop: shopId, p_float: float, p_staff: staffId || null }, session);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('shift.err.open_failed', 'الوردية ماتفتحتش. جرب تاني.'), retry: true };
    return { ok: true, id };
}

export type ClosedShift = {
    shiftId: string;
    openingFloat: number;
    expected: number;
    counted: number;
    difference: number;
    closedAt: number;
};

// Closing sends the counted amount only. What should have been there, and the gap,
// are the server's answer — not a sum the screen made up.

// «المتوقع» في الوردية المفتوحة: من السيرفر، بنفس الحساب اللي `close_shift`
// بيستخدمه (فكة الفتح + حركات الوردية). `drawer_balance` مجموع تاريخ المحل
// كله، فمش هو الرقم اللي الوردية هتقفل عليه.
export async function shiftExpected(
    session: ServerSession,
    shiftId: string,
): Promise<{ ok: true; expected: number } | { ok: false; missing?: boolean }> {
    if (!shiftId) return { ok: false };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shift_expected`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_shift: shiftId }),
        });
        const text = await response.text();
        if (!response.ok) {
            console.warn('[notqa] shift_expected', response.status, text.slice(0, 160));
            return { ok: false, missing: response.status === 404 || /PGRST202/i.test(text) };
        }
        const body = text ? (JSON.parse(text) as unknown) : 0;
        const raw = Array.isArray(body) ? body[0] : body;
        const value = typeof raw === 'object' && raw ? Number((raw as { expected?: unknown }).expected ?? 0) : Number(raw);
        return { ok: true, expected: Number.isFinite(value) ? Math.round(value * 100) / 100 : 0 };
    } catch {
        return { ok: false };
    }
}

export async function closeShift(
    session: ServerSession,
    shiftId: string,
    counted: number,
    note?: string,
): Promise<{ ok: true; closed: ClosedShift } | ShiftError> {
    if (!shiftId) return { ok: false, error: say('shift.err.no_shift', 'اختار الوردية.') };
    if (!Number.isFinite(counted) || counted < 0) return { ok: false, error: say('shift.err.counted', 'اكتب المبلغ اللي عدّيته.'), retry: false };

    const answer = await rpc<{
        shift_id?: string;
        opening_float?: number | string | null;
        expected?: number | string | null;
        counted?: number | string | null;
        difference?: number | string | null;
        closed_at?: string | null;
    }>('close_shift', { p_shift: shiftId, p_counted: counted, p_note: (note || '').trim() || null }, session);
    if ('error' in answer) return answer;

    const body = answer.data || {};
    return {
        ok: true,
        closed: {
            shiftId: body.shift_id || shiftId,
            openingFloat: Number(body.opening_float) || 0,
            expected: Number(body.expected) || 0,
            counted: Number(body.counted) || 0,
            difference: Number(body.difference) || 0,
            closedAt: body.closed_at ? new Date(body.closed_at).getTime() : Date.now(),
        },
    };
}

// The shift operation is written once: `p_id` is the device's own key, and the
// server keeps a receipt for it. The time is the device's too — an operation
// queued while the connection was down keeps the moment it was written, not the
// moment it was uploaded. The server guards that timestamp (no future, nothing
// older than the window it accepts); a shift whose time is refused comes back as
// a sentence, not a silent retry.
export async function replayShift(session: ServerSession, row: Extract<import('./workQueue').Work, { kind: 'open' | 'close' }>) {
    const args: Record<string, unknown> = {
        p_id: row.id,
        p_shop: row.shopId,
        p_action: row.kind,
        p_value: row.kind === 'open' ? row.float : row.counted,
        p_shift: row.kind === 'close' ? row.shiftId : null,
        p_local_open: row.kind === 'close' && row.localOpen,
        p_note: row.kind === 'close' ? row.note : null,
    };
    const answer = await rpc<string>('replay_shift_operation_v2', { ...args, p_occurred_at: new Date(row.at).toISOString() }, session);
    if (!('error' in answer)) return answer;
    // الدالة اللي بتاخد وقت العملية لسه مش على القاعدة: الوردية بتترفع بالقديمة
    // بدل ما تقف، ووقتها بيبقى وقت الرفع زي الأول.
    if (answer.code === '404' || answer.code === 'PGRST202') return rpc<string>('replay_shift_operation', args, session);
    return answer;
}
