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
import { exactRowCount, type ExactCountResult } from './postgrestCount';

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
    // الأثر اللي على الفاتورة نفسها (migration 61): مين رجّعها، وامتى، وليه.
    // null في reversedAt معناه إما إن الفاتورة مش مرتجعة، أو إن الأعمدة لسه مش
    // على القاعدة — والحالة (status) هي اللي بتقول الفرق.
    reversedAt: number | null;
    reversedByName: string;
    reversedByRole: string;
    reversalNote: string;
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
    reversed_at: string | null;
    reversed_by: string | null;
    reversal_by_name: string | null;
    reversal_by_role: string | null;
    reversal_note: string | null;
    customers: { name: string | null; code: string | null } | null;
    invoice_items: { description: string | null; qty: number | string | null; unit_price: number | string | null; line_total: number | string | null; position: number | string | null }[] | null;
};

const SELECT = 'id,number,issued_at,created_at,total,paid,status,payment_method,notes,customers(name,code),invoice_items(description,qty,unit_price,line_total,position)';
// الأعمدة اللي migration-61 بضيفها. لو لسه مش على القاعدة، القراءة بترجع للقائمة
// القديمة بدل ما شاشة الفواتير كلها تفشل بسبب عمود مش موجود.
const REVERSAL = 'reversed_at,reversed_by,reversal_by_name,reversal_by_role,reversal_note';

// العمود مش موجود على القاعدة (النسخة القديمة من السيرفر) — مش فشل قراءة.
function columnMissing(status: number, text: string): boolean {
    return status === 400 && /42703|PGRST204|column .* does not exist/i.test(text);
}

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

export async function countInvoices(
    session: ServerSession,
    shopId: string,
    opts?: { from?: string; to?: string; customerId?: string; statuses?: string[] },
): Promise<ExactCountResult> {
    if (!shopId) return { ok: false, error: 'Missing shop id' };
    const filters = [`shop_id=eq.${shopId}`];
    if (opts?.from) filters.push(`issued_at=gte.${encodeURIComponent(dayStart(opts.from))}`);
    if (opts?.to) filters.push(`issued_at=lte.${encodeURIComponent(dayEnd(opts.to))}`);
    if (opts?.customerId) filters.push(`customer_id=eq.${opts.customerId}`);
    if (opts?.statuses?.length === 1) filters.push(`status=eq.${encodeURIComponent(opts.statuses[0])}`);
    else if (opts?.statuses?.length) filters.push(`status=in.${encodeURIComponent(`(${opts.statuses.join(',')})`)}`);
    return exactRowCount(session, `invoices?select=id&${filters.join('&')}`);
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
    const build = (columns: string) =>
        `${SUPABASE_URL}/rest/v1/invoices?select=${columns}&${filters.join('&')}&order=issued_at.desc&limit=${limit}`;

    try {
        const read = async (columns: string) =>
            fetch(build(columns), {
                headers: {
                    apikey: SUPABASE_KEY,
                    Authorization: `Bearer ${session.accessToken}`,
                    Accept: 'application/json',
                },
            });
        let response = await read(`${SELECT},${REVERSAL}`);
        let text = await response.text();
        // السيرفر لسه على النسخة اللي قبل migration-61: بنقرا من غير أعمدة
        // الأثر، والفاتورة المرتجعة بتفضل معروفة من حالتها.
        if (!response.ok && columnMissing(response.status, text)) {
            response = await read(SELECT);
            text = await response.text();
        }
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
                reversedAt: row.reversed_at ? new Date(row.reversed_at).getTime() : null,
                reversedByName: row.reversal_by_name || '',
                reversedByRole: row.reversal_by_role || '',
                reversalNote: row.reversal_note || '',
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

// عدّاد صاحب المحل: فواتير اتجرت النهاردة، بغض النظر عن تاريخ إصدارها. القراءة
// بالفواتير اللي issued_at بتاعها في الفترة مش هتلاقي فاتورة قديمة اترجعت
// النهاردة، فالعدّاد ليه قراءة بتاريخ الإرجاع.
export type ReversalRow = {
    id: string;
    number: string;
    total: number;
    reversedAt: number;
    reversedByName: string;
    reversedByRole: string;
    reversalNote: string;
    customerName: string;
};

export async function countReversals(
    session: ServerSession,
    shopId: string,
    opts: { from: string; to: string },
): Promise<ExactCountResult> {
    if (!shopId) return { ok: false, error: 'Missing shop id' };
    const filters = [
        `shop_id=eq.${shopId}`,
        `reversed_at=gte.${encodeURIComponent(dayStart(opts.from))}`,
        `reversed_at=lte.${encodeURIComponent(dayEnd(opts.to))}`,
    ];
    return exactRowCount(session, `invoices?select=id&${filters.join('&')}`);
}

export async function listReversals(
    session: ServerSession,
    shopId: string,
    opts: { from: string; to: string; limit?: number },
): Promise<{ ok: true; rows: ReversalRow[] } | { ok: false; error: string; missing?: boolean }> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const limit = Math.min(Math.max(Math.round(opts.limit ?? 50), 1), 200);
    const filters = [
        `shop_id=eq.${shopId}`,
        `reversed_at=gte.${encodeURIComponent(dayStart(opts.from))}`,
        `reversed_at=lte.${encodeURIComponent(dayEnd(opts.to))}`,
    ];
    const url = `${SUPABASE_URL}/rest/v1/invoices?select=id,number,total,reversed_at,reversal_by_name,reversal_by_role,reversal_note,customers(name)&${filters.join('&')}&order=reversed_at.desc&limit=${limit}`;
    try {
        const response = await fetch(url, {
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' },
        });
        const text = await response.text();
        if (!response.ok) {
            if (columnMissing(response.status, text)) {
                return { ok: false, missing: true, error: say('inv.rev.missing', 'عدّاد المرتجعات محتاج تحديث صغير على السيرفر.') };
            }
            return { ok: false, error: failure(text, response.status).error };
        }
        const rows = (text ? JSON.parse(text) : []) as {
            id: string; number: string | null; total: number | string | null; reversed_at: string | null;
            reversal_by_name: string | null; reversal_by_role: string | null; reversal_note: string | null; customers: { name: string | null } | null;
        }[];
        return {
            ok: true,
            rows: (Array.isArray(rows) ? rows : []).map((row) => ({
                id: row.id,
                number: row.number || '',
                total: Number(row.total) || 0,
                reversedAt: row.reversed_at ? new Date(row.reversed_at).getTime() : 0,
                reversedByName: row.reversal_by_name || '',
                reversedByRole: row.reversal_by_role || '',
                reversalNote: row.reversal_note || '',
                customerName: row.customers?.name || '',
            })),
        };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}
