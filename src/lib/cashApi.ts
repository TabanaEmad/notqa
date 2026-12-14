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
