// The shop's invoices, read from the server.
//
// A sale made at the counter is written on the device first and sent up later, so
// the device's own book knows it. A delivery order is different: its invoice is
// made on the server by deliver_and_invoice, and the device never sees it — which
// is how a delivery sale disappears from the invoices tab and from the Excel
// export. This reads the server's book directly, so both kinds are in one list.
//
// The columns are the real ones, read off the live database (pg_get_functiondef of
// create_invoice and deliver_and_invoice, then a live select):
//   invoices:      id, number, issued_at, created_at, total, paid, status,
//                  payment_method, notes, customer_id
//   invoice_items: invoice_id, description, qty, unit_price, line_total, position
//   customers:     name, code
// The shop's own account reads them; the database's policies decide what it sees,
// so no server function is needed.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type InvoiceLine = {
    description: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    position: number;
};

export type InvoiceRow = {
    id: string;
    number: string;
    issuedAt: number;
    createdAt: number;
    total: number;
    paid: number;
    status: string;
    paymentMethod: string;
    customerName: string;
    customerCode: string;
    notes: string;
    lines: InvoiceLine[];
};

export type InvoiceError = { ok: false; error: string };

type ServerInvoice = {
    id: string;
    number: string | null;
    issued_at: string | null;
    created_at: string | null;
    total: number | string | null;
    paid: number | string | null;
    status: string | null;
    payment_method: string | null;
    notes: string | null;
    customers: { name: string | null; code: string | null } | null;
    invoice_items: { description: string | null; qty: number | string | null; unit_price: number | string | null; line_total: number | string | null; position: number | string | null }[] | null;
};

const SELECT = 'id,number,issued_at,created_at,total,paid,status,payment_method,notes,customers(name,code),invoice_items(description,qty,unit_price,line_total,position)';

function failure(text: string, status: number): InvoiceError {
    let message = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        if (body.code === '42501' || status === 401 || status === 403) {
            return { ok: false, error: say('inv.err.denied', 'الحساب اللي داخل بيه مش مسموح له يقرا فواتير المحل.') };
        }
        message = body.message || '';
    } catch {
        message = '';
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message };
    return { ok: false, error: say('inv.err.read', 'الفواتير ماقرتش من السيرفر (كود {code}).', { code: num(status) }) };
}

// A date the caller gave as YYYY-MM-DD covers the whole day, in the shop's own
// timezone; anything with a time in it is taken as it is.
function dayStart(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+02:00` : value;
}

function dayEnd(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999+02:00` : value;
}

export async function listInvoices(
    session: ServerSession,
    shopId: string,
    opts?: { from?: string; to?: string; limit?: number; customerId?: string },
): Promise<{ ok: true; invoices: InvoiceRow[] } | InvoiceError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const limit = Math.min(Math.max(Math.round(opts?.limit ?? 200), 1), 500);
    const filters = [`shop_id=eq.${shopId}`];
    if (opts?.from) filters.push(`issued_at=gte.${encodeURIComponent(dayStart(opts.from))}`);
    if (opts?.to) filters.push(`issued_at=lte.${encodeURIComponent(dayEnd(opts.to))}`);
    if (opts?.customerId) filters.push(`customer_id=eq.${opts.customerId}`);
    const url = `${SUPABASE_URL}/rest/v1/invoices?select=${SELECT}&${filters.join('&')}&order=issued_at.desc&limit=${limit}`;

    try {
        const response = await fetch(url, {
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                Accept: 'application/json',
            },
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerInvoice[];
        return {
            ok: true,
            invoices: (Array.isArray(rows) ? rows : []).map((row) => ({
                id: row.id,
                number: row.number || '',
                issuedAt: new Date(row.issued_at || row.created_at || 0).getTime(),
                createdAt: new Date(row.created_at || row.issued_at || 0).getTime(),
                total: Number(row.total) || 0,
                paid: Number(row.paid) || 0,
                status: row.status || '',
                paymentMethod: row.payment_method || '',
                customerName: row.customers?.name || '',
                customerCode: row.customers?.code || '',
                notes: row.notes || '',
                lines: (row.invoice_items || [])
                    .map((line) => ({
                        description: line.description || '',
                        qty: Number(line.qty) || 0,
                        unitPrice: Number(line.unit_price) || 0,
                        lineTotal: Number(line.line_total) || 0,
                        position: Number(line.position) || 0,
                    }))
                    .sort((a, b) => a.position - b.position),
            })),
        };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}
