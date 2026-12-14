// The till's movements, read from the server.
//
// The cash screens and the day report need rows, not totals: day_report_cash
// answers "how much in each place" and never says which movement it was. The rows
// live in public.cash_entries, which the shop's own account can read, and the
// columns below are the ones the table really has (checked against the live
// database): id, shop_id, kind, amount, note, occurred_at, invoice_id, place,
// channel, reverses_id, loyalty_entry_id, stock_move_id, created_by, created_at.
//
// The payment method is not on the movement; it is on the invoice the movement
// points at, so it is read from there. A movement can also belong to an order,
// which points at its invoice — that link is resolved with one extra read.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type CashEntryRow = {
    id: string;
    kind: string;
    amount: number;
    place: string;
    channel: string;
    note: string;
    occurredAt: number;
    invoiceId: string | null;
    invoiceNumber: string;
    paymentMethod: string;
    orderId: string | null;
    reversesId: string | null;
};

export type CashError = { ok: false; error: string };

type ServerCash = {
    id: string;
    kind: string | null;
    amount: number | string | null;
    place: string | null;
    channel: string | null;
    note: string | null;
    occurred_at: string | null;
    invoice_id: string | null;
    reverses_id: string | null;
    invoices: { number: string | null; payment_method: string | null } | null;
};

function failure(text: string, status: number): CashError {
    let message = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        if (body.code === '42501' || status === 401 || status === 403) {
            return { ok: false, error: say('cash.err.denied', 'الحساب اللي داخل بيه مش مسموح له يقرا خزينة المحل.') };
        }
        message = body.message || '';
    } catch {
        message = '';
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message };
    return { ok: false, error: say('cash.err.read', 'حركات الخزينة ماقرتش من السيرفر (كود {code}).', { code: num(status) }) };
}

function dayStart(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+02:00` : value;
}

function dayEnd(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999+02:00` : value;
}

export async function listCashEntries(
    session: ServerSession,
    shopId: string,
    opts?: { from?: string; to?: string; limit?: number },
): Promise<{ ok: true; entries: CashEntryRow[] } | CashError> {
    if (!shopId) return { ok: false, error: say('cash.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const limit = Math.min(Math.max(Math.round(opts?.limit ?? 300), 1), 1000);
    const filters = [`shop_id=eq.${shopId}`];
    if (opts?.from) filters.push(`occurred_at=gte.${encodeURIComponent(dayStart(opts.from))}`);
    if (opts?.to) filters.push(`occurred_at=lte.${encodeURIComponent(dayEnd(opts.to))}`);
    const url = `${SUPABASE_URL}/rest/v1/cash_entries?select=id,kind,amount,place,channel,note,occurred_at,invoice_id,reverses_id,invoices(number,payment_method)&${filters.join('&')}&order=occurred_at.desc&limit=${limit}`;
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' };

    try {
        const response = await fetch(url, { headers });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerCash[];

        const entries: CashEntryRow[] = (Array.isArray(rows) ? rows : []).map((row) => ({
            id: row.id,
            kind: row.kind || '',
            amount: Number(row.amount) || 0,
            place: row.place || '',
            channel: row.channel || 'till',
            note: row.note || '',
            occurredAt: new Date(row.occurred_at || 0).getTime(),
            invoiceId: row.invoice_id,
            invoiceNumber: row.invoices?.number || '',
            paymentMethod: row.invoices?.payment_method || '',
            orderId: null,
            reversesId: row.reverses_id,
        }));

        // Which order does a movement belong to? The order points at the invoice,
        // so one more read answers it for every movement at once.
        const invoiceIds = entries.map((entry) => entry.invoiceId).filter((id): id is string => Boolean(id));
        if (invoiceIds.length > 0) {
            const orderUrl = `${SUPABASE_URL}/rest/v1/orders?select=id,invoice_id&shop_id=eq.${shopId}&invoice_id=in.(${invoiceIds.slice(0, 200).map((id) => `"${id}"`).join(',')})`;
            const orderRes = await fetch(orderUrl, { headers });
            if (orderRes.ok) {
                const orders = (await orderRes.json()) as { id: string; invoice_id: string | null }[];
                const byInvoice = new Map<string, string>();
                for (const order of orders) if (order.invoice_id) byInvoice.set(order.invoice_id, order.id);
                for (const entry of entries) {
                    if (entry.invoiceId) entry.orderId = byInvoice.get(entry.invoiceId) || null;
                }
            }
        }

        return { ok: true, entries };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// ---------- recording a movement ----------

// The kinds the counter records by hand. The rest belong to the operation that
// produces them — sale to create_invoice, installment to its plan, cod to the
// delivery, opening to open_shift, transfer and adjust to a reversal or a
// handover — and the server refuses them here, so one movement never has two
// writers. An expense is negative in the book; the sign is part of the movement,
// not a way of printing it.
export type CashKind = 'income' | 'expense' | 'purchase' | 'supplier' | 'salary' | 'advance' | 'draw';

export type CashPlace = 'drawer' | 'custody' | 'account';

const OUTGOING: CashKind[] = ['expense', 'purchase', 'supplier', 'salary', 'advance', 'draw'];
const PLACES: CashPlace[] = ['drawer', 'custody', 'account'];

export type NewCashEntry = {
    shopId: string;
    kind: CashKind;
    amount: number;
    place?: CashPlace;
    note?: string;
    // when the money moved, in ms; the server stamps "now" when it is missing
    occurredAt?: number;
    // the device's own key for this movement, and the row id it will have
    localId?: string;
    id?: string;
};

export type CashWriteError = { ok: false; error: string; code?: string; retry: boolean };

// Asked before the request goes out, so the counter reads the sentence at once
// instead of after a round trip. The server checks the same things again.
export function checkCashEntry(input: NewCashEntry): string {
    if (!input.shopId) return say('cash.err.no_shop', 'مفيش محل مربوط بالسيرفر.');
    if (!input.kind) return say('cash.err.kind', 'اختار نوع الحركة.');
    if (!Number.isFinite(input.amount) || input.amount === 0) return say('cash.err.amount', 'اكتب مبلغ.');
    if (OUTGOING.indexOf(input.kind) >= 0 && input.amount > 0) {
        return say('cash.err.sign_out', 'الحركة دي خارجة، اكتب المبلغ بالسالب.');
    }
    if (input.kind === 'income' && input.amount < 0) return say('cash.err.sign_in', 'الدخل بيتكتب بالموجب.');
    if (input.place && PLACES.indexOf(input.place) < 0) return say('cash.err.place', 'مكان الحركة مش معروف.');
    return '';
}

async function rpcWrite<T>(name: string, args: Record<string, unknown>, session: ServerSession): Promise<{ ok: true; data: T } | CashWriteError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) {
            let message = '';
            let code = '';
            try {
                const body = JSON.parse(text) as { message?: string; code?: string };
                message = body.message || '';
                code = body.code || '';
            } catch {
                message = '';
            }
            // A 5xx, a timeout or an expired session is worth another try; a 4xx
            // carrying the database's own Arabic sentence is a refusal, and sending
            // the same thing again changes nothing.
            const retry = response.status >= 500 || response.status === 401 || response.status === 429;
            if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined, retry };
            if (code === '22P02') {
                return { ok: false, error: say('cash.err.bad_input', 'البيانات اللي اتبعتت مش مظبوطة.'), code, retry: false };
            }
            if (code === '42501' || response.status === 403) {
                return { ok: false, error: say('cash.err.denied_write', 'الحساب اللي داخل بيه مش مسموح له يسجل حركة خزنة.'), code: code || '42501', retry: false };
            }
            return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(response.status) }), code: code || undefined, retry };
        }
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.'), retry: true };
    }
}

// The movement is written once, however many times it is sent: the server keeps
// local_id, and the same key coming back returns the row it already has.
export async function pushCashEntry(session: ServerSession, input: NewCashEntry): Promise<{ ok: true; id: string } | CashWriteError> {
    const complaint = checkCashEntry(input);
    if (complaint) return { ok: false, error: complaint, retry: false };

    const answer = await rpcWrite<string>('push_cash_entry', {
        p_id: input.id || null,
        p_shop: input.shopId,
        p_kind: input.kind,
        p_amount: input.amount,
        p_place: input.place || 'drawer',
        p_note: (input.note || '').trim() || null,
        p_occurred_at: input.occurredAt ? new Date(input.occurredAt).toISOString() : null,
        p_local_id: input.localId || null,
    }, session);
    if ('error' in answer) return answer;

    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('cash.err.write_failed', 'الحركة ماتسجلتش. جرب تاني.'), retry: true };
    return { ok: true, id };
}

// ---------- the balance each place carries ----------

export type DrawerPlace = {
    place: string;
    cashIn: number;
    cashOut: number;
    net: number;
    moved: number;
    balance: number;
};

export type DrawerBalance = {
    places: DrawerPlace[];
    drawer: number;
    custody: number;
    account: number;
    total: number;
};

type ServerPlace = { place?: string | null; cash_in?: number | string | null; cash_out?: number | string | null; net?: number | string | null; moved?: number | string | null; balance?: number | string | null };

// The running balance of each place, from the first day: net (everything that is
// not an adjustment) plus moved (the two legs of a transfer). The server adds it;
// a screen never sums rows by hand, so the drawer can never disagree with itself.
export async function drawerBalance(session: ServerSession, shopId: string): Promise<{ ok: true; balance: DrawerBalance } | CashError> {
    if (!shopId) return { ok: false, error: say('cash.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const answer = await rpcWrite<{
        places?: ServerPlace[];
        drawer?: number | string | null;
        custody?: number | string | null;
        account?: number | string | null;
        total?: number | string | null;
    }>('drawer_balance', { p_shop: shopId }, session);
    if ('error' in answer) return { ok: false, error: answer.error };

    const body = answer.data || {};
    const places: DrawerPlace[] = (Array.isArray(body.places) ? body.places : []).map((row) => ({
        place: row.place || '',
        cashIn: Number(row.cash_in) || 0,
        cashOut: Number(row.cash_out) || 0,
        net: Number(row.net) || 0,
        moved: Number(row.moved) || 0,
        balance: Number(row.balance) || 0,
    }));

    return {
        ok: true,
        balance: {
            places,
            drawer: Number(body.drawer) || 0,
            custody: Number(body.custody) || 0,
            account: Number(body.account) || 0,
            total: Number(body.total) || 0,
        },
    };
}

// ---------- the queue, for a movement recorded without a connection ----------

const CASH_QUEUE_KEY = 'notqa.cash.queue.v1';

export type QueuedCash = NewCashEntry & {
    localId: string;
    at: number;
    tries: number;
    state: 'pending' | 'refused';
    lastError: string;
};

function newKey(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `cash-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
}

function readQueue(): QueuedCash[] {
    try {
        const raw = window.localStorage.getItem(CASH_QUEUE_KEY);
        const parsed = raw ? (JSON.parse(raw) as QueuedCash[]) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeQueue(rows: QueuedCash[]) {
    try {
        window.localStorage.setItem(CASH_QUEUE_KEY, JSON.stringify(rows));
    } catch {
        // storage blocked: the queue lives for this visit only
    }
}

export function queuedCash(): QueuedCash[] {
    return readQueue();
}

// Written here first, with its own key, before anything is sent. The key never
// changes on a retry — that is the whole reason a second attempt cannot become a
// second movement.
export function queueCashEntry(input: NewCashEntry): QueuedCash {
    const localId = input.localId || newKey();
    const row: QueuedCash = { ...input, localId, at: Date.now(), tries: 0, state: 'pending', lastError: '' };
    writeQueue([...readQueue().filter((item) => item.localId !== localId), row]);
    return row;
}

// A row the server refused stays on the screen until the person fixes or drops
// it: money does not disappear because a request was rejected.
export function forgetQueuedCash(localId: string): void {
    writeQueue(readQueue().filter((item) => item.localId !== localId));
}

export type CashFlushResult = { sent: number; left: number; refused: number; lastError: string };

export async function flushCash(session: ServerSession): Promise<CashFlushResult> {
    const queue = readQueue();
    if (queue.length === 0) return { sent: 0, left: 0, refused: 0, lastError: '' };

    const left: QueuedCash[] = [];
    let sent = 0;
    let refused = 0;
    let lastError = '';

    for (const row of queue) {
        // A refusal was already explained to the person; it waits for them, not for
        // the next connection.
        if (row.state === 'refused') {
            left.push(row);
            refused += 1;
            continue;
        }
        const answer = await pushCashEntry(session, row);
        if ('error' in answer) {
            lastError = answer.error;
            if (answer.retry) {
                left.push({ ...row, tries: row.tries + 1, state: 'pending', lastError: answer.error });
            } else {
                refused += 1;
                left.push({ ...row, tries: row.tries + 1, state: 'refused', lastError: answer.error });
            }
            continue;
        }
        sent += 1;
    }

    // One write at the end, the same as flushQueue: a crash mid-flush leaves the
    // rows in place, and they go again with the same keys.
    writeQueue(left);
    return { sent, left: left.length, refused, lastError };
}
