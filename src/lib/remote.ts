// The read layer: what the app asks the server for, named exactly as the
// database names it.
//
// The tables and columns here are copied from the exported schema, not invented:
// invoices and invoice_items for a sale, cash_entries for the till, loyalty_entries
// for points, and the rest of the shop's lists. Reads go through the policies in
// the database, so a shop only ever sees its own rows; this file does not filter
// by shop as a security measure, it filters because it wants one shop's screen.
//
// Two rules it keeps:
// - An error is an error. A failed read returns { error } and the screen says so;
//   it never quietly turns into an empty list or a zero.
// - A sale is written by create_invoice only, with the invoice id chosen by the
//   caller and saved before the request goes out, so a retry after a dropped
//   connection returns the same invoice instead of a second one.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { listInvoices } from './invoicesApi';
import { exactRowCount } from './postgrestCount';

// The statuses that mean the invoice is not a sale any more. The database's
// invoice_status has 'void' today; the rest are the words older rows and the
// reversal paths use.
const VOID_INVOICE = new Set(['void', 'reversed', 'cancelled', 'canceled']);

export type RemoteError = { error: string };

async function get<T>(session: ServerSession, path: string): Promise<T | RemoteError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                Accept: 'application/json',
            },
        });
        const text = await response.text();
        const body = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const message = String((body as { message?: string; hint?: string } | null)?.message || say('lib.err.code', 'كود {code}', { code: num(response.status) }));
            return { error: message };
        }
        return body as T;
    } catch {
        return { error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

async function rpc<T>(session: ServerSession, name: string, args: Record<string, unknown>): Promise<T | RemoteError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify(args),
        });
        const text = await response.text();
        const body = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const message = String((body as { message?: string } | null)?.message || say('lib.err.code', 'كود {code}', { code: num(response.status) }));
            return { error: message };
        }
        return body as T;
    } catch {
        return { error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

export function isError(value: unknown): value is RemoteError {
    return Boolean(value) && typeof value === 'object' && 'error' in (value as Record<string, unknown>);
}

// ---------- rows, as the database has them ----------

export type ShopRow = { id: string; name: string; area: string | null; branch: string | null; points_per_egp: number; point_value_egp: number; stamps_for_free: number; stamp_min_egp: number; timezone: string };
export type MemberRow = { shop_id: string; user_id: string; role: 'owner' | 'cashier' | 'developer'; display_name: string; shops: { id: string; name: string } | null };
export type CustomerRow = { id: string; name: string; phone: string; code: string; consent: boolean; created_at: string; archived_at: string | null };
export type ItemRow = { id: string; name: string; sku: string | null; price: number; qty: number; min_qty: number; archived_at: string | null };
export type SupplierRow = { id: string; name: string; phone: string | null; kind: string; note: string | null; archived_at: string | null };
export type StaffRow = { id: string; name: string; phone: string | null; job: string; salary: number; active: boolean };
export type InvoiceLineRow = { description: string; qty: number; unit_price: number; line_total: number; position: number; item_id: string | null };
export type InvoiceRow = {
    id: string;
    number: string;
    customer_id: string | null;
    issued_at: string;
    subtotal: number;
    discount: number;
    total: number;
    paid: number;
    payment_method: string;
    status: 'paid' | 'partial' | 'unpaid';
    notes: string | null;
    invoice_items: InvoiceLineRow[];
};
export type CashRow = { id: string; kind: string; amount: number; note: string; occurred_at: string; invoice_id: string | null };
export type LoyaltyRow = { id: string; customer_id: string; kind: string; points: number; stamps: number; occurred_at: string };
export type DayReportRow = {
    // The till's takings for the day, straight from day_report: every 'sale' row
    // in the cash book. Gross, not the invoices — a voided invoice keeps its sale
    // row and its reversal lands in cash_out. `sales_gross` is that same number
    // under the name that says so; `sales_net` is the invoices still standing.
    sales: number;
    sales_gross: number;
    sales_net: number;
    other_in: number;
    expenses: number;
    purchases: number;
    supplier_payments: number;
    salaries: number;
    advances: number;
    draws: number;
    cash_in: number;
    cash_out: number;
    net: number;
    sales_count: number;
};

// ---------- reads ----------

// The shops this account belongs to — and only this account's rows.
//
// The table holds one row per member, so a query without the user filter answers
// with every member of every shop the reader may see: one shop came back four
// times, once per member, and the branch list looked like four branches.
export async function readMemberships(session: ServerSession): Promise<MemberRow[] | RemoteError> {
    return get<MemberRow[]>(
        session,
        `shop_members?select=shop_id,user_id,role,display_name,shops(id,name)&user_id=eq.${session.user.id}&order=shop_id.asc`,
    );
}

export type ShopSnapshot = {
    customers: CustomerRow[];
    items: ItemRow[];
    suppliers: SupplierRow[];
    staff: StaffRow[];
    invoices: InvoiceRow[];
    cash: CashRow[];
    loyalty: LoyaltyRow[];
    counts: { customers: number | null; items: number | null; invoices: number | null; liveInvoices: number | null };
};

// One shop's screen, in parallel. Any failed piece comes back as an error and the
// screen shows which part could not be read instead of pretending it is empty.
export async function readShopSnapshot(session: ServerSession, shopId: string): Promise<ShopSnapshot | RemoteError> {
    const q = `shop_id=eq.${shopId}`;
    const [customers, items, suppliers, staff, invoices, cash, loyalty, customerCount, itemCount, invoiceCount, reversedInvoiceCount] = await Promise.all([
        get<CustomerRow[]>(session, `customers?select=id,name,phone,code,consent,created_at,archived_at&${q}&archived_at=is.null&order=created_at.desc&limit=500`),
        get<ItemRow[]>(session, `inventory_items?select=id,name,sku,price,qty,min_qty,archived_at&${q}&archived_at=is.null&order=name.asc&limit=500`),
        get<SupplierRow[]>(session, `suppliers?select=id,name,phone,kind,note,archived_at&${q}&archived_at=is.null&order=name.asc&limit=200`),
        get<StaffRow[]>(session, `staff?select=id,name,phone,job,salary,active&${q}&active=is.true&order=name.asc&limit=200`),
        get<InvoiceRow[]>(
            session,
            `invoices?select=id,number,customer_id,issued_at,subtotal,discount,total,paid,payment_method,status,notes,invoice_items(description,qty,unit_price,line_total,position,item_id)&${q}&order=issued_at.desc&limit=100`,
        ),
        get<CashRow[]>(session, `cash_entries?select=id,kind,amount,note,occurred_at,invoice_id&${q}&order=occurred_at.desc&limit=200`),
        get<LoyaltyRow[]>(session, `loyalty_entries?select=id,customer_id,kind,points,stamps,occurred_at&${q}&order=occurred_at.desc&limit=200`),
        exactRowCount(session, `customers?select=id&${q}&archived_at=is.null`),
        exactRowCount(session, `inventory_items?select=id&${q}&archived_at=is.null`),
        exactRowCount(session, `invoices?select=id&${q}`),
        exactRowCount(session, `invoices?select=id&${q}&status=eq.void`),
    ]);
    const firstError = [customers, items, suppliers, staff, invoices, cash, loyalty].find(isError);
    if (firstError && isError(firstError)) return firstError;
    return {
        customers: customers as CustomerRow[],
        items: items as ItemRow[],
        suppliers: suppliers as SupplierRow[],
        staff: staff as StaffRow[],
        invoices: invoices as InvoiceRow[],
        cash: cash as CashRow[],
        loyalty: loyalty as LoyaltyRow[],
        counts: {
            customers: customerCount.ok ? customerCount.count : null,
            items: itemCount.ok ? itemCount.count : null,
            invoices: invoiceCount.ok ? invoiceCount.count : null,
            liveInvoices: invoiceCount.ok && reversedInvoiceCount.ok ? Math.max(invoiceCount.count - reversedInvoiceCount.count, 0) : null,
        },
    };
}

// The day's totals. The function refuses a shop the caller is not a member of
// with 42501, so that refusal is shown as a refusal, never as zeros.
//
// day_report counts the till, not the invoices: `sales` is every 'sale' row in
// the day's cash book, and a voided invoice keeps its row (the reversal is an
// 'adjust' in cash_out). So `sales` is reported as `sales_gross`, and the
// invoices that still stand are added as `sales_net` — the same read the
// invoices screen makes, so the two screens cannot disagree.
export async function readDayReport(session: ServerSession, shopId: string, day: string): Promise<DayReportRow | RemoteError> {
    const answer = await rpc<DayReportRow[]>(session, 'day_report', { p_shop: shopId, p_day: day });
    if (isError(answer)) return answer;
    if (!Array.isArray(answer) || answer.length === 0) return { error: say('lib.err.day_report', 'السيرفر مرجّعش تقرير اليوم.') };
    const row = answer[0];

    // A day the caller named as YYYY-MM-DD is the shop's own day, the same way
    // the invoices screen reads it. A failed read stays a failed read: it never
    // turns into a zero.
    const invoices = await listInvoices(session, shopId, { from: day, to: day, limit: 500 });
    if ('error' in invoices) return { error: invoices.error };
    const standing = invoices.invoices.filter((invoice) => !VOID_INVOICE.has(String(invoice.status || '').toLowerCase()));
    const salesNet = Math.round(standing.reduce((total, invoice) => total + (Number(invoice.total) || 0), 0) * 100) / 100;

    return { ...row, sales_gross: Number(row.sales) || 0, sales_net: salesNet };
}

// ---------- the one write: a sale ----------

export type SaleLine = { item_id: string | null; description: string; qty: number; unit_price: number; unit_cost?: number | null; position: number };

// p_id is chosen by the caller and saved before this runs. Calling it twice with
// the same id returns the same invoice: create_invoice checks for the id first,
// so a retry on a bad connection cannot make a second sale.
export async function createInvoiceOnServer(
    session: ServerSession,
    input: { id: string; shopId: string; customerId: string | null; number?: string; discount: number; paymentMethod: string; notes?: string; lines: SaleLine[]; paid?: number },
): Promise<{ ok: true; invoiceId: string } | RemoteError> {
    const answer = await rpc<string>(session, 'create_invoice', {
        p_id: input.id,
        p_shop: input.shopId,
        p_customer: input.customerId,
        p_number: input.number || '',
        p_discount: input.discount,
        p_payment_method: input.paymentMethod,
        p_notes: input.notes || null,
        p_lines: input.lines,
        p_paid: input.paid === undefined ? null : input.paid,
    });
    if (isError(answer)) return answer;
    if (typeof answer !== 'string') return { error: say('lib.err.invoice_no', 'السيرفر مرجّعش رقم الفاتورة.') };
    return { ok: true, invoiceId: answer };
}
