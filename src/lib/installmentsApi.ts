// Talking to the server about instalments: reading the plans, opening one, taking
// a payment, moving a due date, and the shop's posts.
//
// The shapes are the ones in lib/installments.ts, and the server side is the SQL
// in supabase/installments-2-tables.sql. Two rules run through the whole file:
// every call carries the signed-in account's token, and every write sends an id
// chosen once on the device, so a dropped connection can be retried without
// making a second plan or a second payment.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import { resolveCustomer } from './sync';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { dayText, standingOf } from './installments';
import type { InstallmentPart, InstallmentPayment, InstallmentPlan, ShopPost } from './installments';

type ErrorBody = { message?: string; error?: string; hint?: string; details?: string };

function headers(session: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

function errorFromText(text: string, status: number): string {
    try {
        const body = JSON.parse(text) as ErrorBody;
        const message = body.message || body.error;
        // The database's own sentences about our own rules are already Arabic and
        // already mean something to a shopkeeper; a transport error is not.
        if (message && /[\u0600-\u06FF]/.test(message)) return message;
        return message || say('lib.err.code', 'كود {code}', { code: num(status) });
    } catch {
        return text.slice(0, 160) || say('lib.err.code', 'كود {code}', { code: num(status) });
    }
}

async function readError(response: Response): Promise<string> {
    return errorFromText(await response.text(), response.status);
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

// ---------- reading ----------

export type ServerPlan = InstallmentPlan & { serverId: string };

type PlanRow = {
    id: string;
    shop_id: string;
    customer_id: string;
    invoice_id: string | null;
    total: number | string;
    down_payment: number | string;
    parts: number;
    starts_on: string;
    every_months: number;
    note: string | null;
    status: 'open' | 'done' | 'cancelled';
    created_at: string;
    created_by: string;
    // The customer row the plan points at. Null when the row is gone, or when the
    // caller may not see it (an archived customer is hidden from everyone but the
    // owner), and either way the customer is not one to collect from.
    customers?: { name?: string; archived_at?: string | null } | null;
};

export type PlansRead = { plans: ServerPlan[]; parts: InstallmentPart[]; payments: InstallmentPayment[] };

export async function listInstallments(session: ServerSession, shopId: string): Promise<PlansRead | { error: string }> {
    try {
        // The name and the archived flag come from the customer row on the server,
        // not from the device's list: a phone that has not synced lately would
        // otherwise call a live customer deleted, or a deleted one live.
        const planRes = await fetch(`${SUPABASE_URL}/rest/v1/installment_plans?select=*,customers(name,archived_at)&shop_id=eq.${shopId}&order=created_at.desc`, { headers: headers(session) });
        if (!planRes.ok) return { error: await readError(planRes) };
        const rows = (await planRes.json()) as PlanRow[];
        const ids = rows.map((row) => row.id);
        if (ids.length === 0) return { plans: [], parts: [], payments: [] };
        const inList = `(${ids.map((id) => `"${id}"`).join(',')})`;

        const partsRes = await fetch(`${SUPABASE_URL}/rest/v1/installment_parts?select=id,plan_id,seq,due_on,amount&plan_id=in.${inList}&order=seq.asc`, { headers: headers(session) });
        if (!partsRes.ok) return { error: await readError(partsRes) };
        const parts = (await partsRes.json()) as { id: string; plan_id: string; seq: number; due_on: string; amount: number | string }[];

        const payRes = await fetch(`${SUPABASE_URL}/rest/v1/installment_payments?select=id,plan_id,part_id,amount,method,cash_ref,note,created_at,created_by&plan_id=in.${inList}&order=created_at.asc`, { headers: headers(session) });
        if (!payRes.ok) return { error: await readError(payRes) };
        const payments = (await payRes.json()) as { id: string; plan_id: string; part_id: string; amount: number | string; method: string; cash_ref: string | null; note: string | null; created_at: string; created_by: string }[];

        return {
            plans: rows.map((row) => ({
                id: row.id,
                serverId: row.id,
                shopId: row.shop_id,
                customerId: row.customer_id,
                customerName: row.customers?.name || '',
                customerArchived: !row.customers || Boolean(row.customers.archived_at),
                invoiceId: row.invoice_id || undefined,
                total: Number(row.total),
                downPayment: Number(row.down_payment),
                parts: row.parts,
                startsOn: row.starts_on,
                everyMonths: row.every_months,
                note: row.note || undefined,
                status: row.status,
                createdAt: new Date(row.created_at).getTime(),
                createdBy: row.created_by,
            })),
            parts: parts.map((row) => ({ id: row.id, planId: row.plan_id, seq: row.seq, dueOn: row.due_on, amount: Number(row.amount) })),
            payments: payments.map((row) => ({
                id: row.id,
                planId: row.plan_id,
                partId: row.part_id,
                at: new Date(row.created_at).getTime(),
                amount: Number(row.amount),
                method: row.method as InstallmentPayment['method'],
                cashRef: row.cash_ref || undefined,
                by: row.created_by,
                note: row.note || undefined,
            })),
        };
    } catch {
        return { error: NO_NET() };
    }
}

export type DueRow = {
    planId: string;
    partId: string;
    customerId: string;
    customerName: string;
    customerPhone: string | null;
    dueOn: string;
    amount: number;
    paid: number;
    late: boolean;
    // The customer was deleted from the shop. Their contract still stands and the
    // money is still owed — the archive is not a cancellation — but the screen
    // shows them apart from a live customer who is simply late.
    customerArchived: boolean;
};

export async function dueInstallments(session: ServerSession, shopId: string, from: string, to: string): Promise<DueRow[] | { error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/installments_due`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_shop: shopId, p_from: from, p_to: to }),
        });
        if (!response.ok) return { error: await readError(response) };
        const rows = (await response.json()) as {
            plan_id: string; part_id: string; customer_id: string; customer_name: string; customer_phone: string | null;
            due_on: string; amount: number | string; paid: number | string; late: boolean;
            customer_archived: boolean | null;
        }[];
        return rows.map((row) => ({
            planId: row.plan_id,
            partId: row.part_id,
            customerId: row.customer_id,
            customerName: row.customer_name,
            customerPhone: row.customer_phone,
            dueOn: row.due_on,
            amount: Number(row.amount),
            paid: Number(row.paid),
            late: row.late,
            customerArchived: row.customer_archived === true,
        }));
    } catch {
        return { error: NO_NET() };
    }
}

// ---------- writing ----------

// The customer as the device knows them. The counter has this in hand when it
// opens a plan, and it is what makes the server row when the customer is not
// there yet: the device's own id ('c-…') means nothing to the server.
export type LocalCustomerRef = { id: string; name: string; phone: string; code: string };

// Either the whole customer, or just an id. With the whole customer a plan can be
// opened for somebody the server has never seen: the customer row is made on the
// way. With only an id it works when that id is the server's own (a uuid), or when
// the device's id is already paired with a server row from an earlier sale, and it
// says so plainly when neither holds.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A customer the shop deleted is not somebody to open a contract for, even when
// a screen still holds their old id. The server keeps the row for the history,
// so the id looks real; only the archived flag says otherwise.
async function customerIsLive(session: ServerSession, shopId: string, serverId: string): Promise<boolean> {
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/customers?select=id&id=eq.${serverId}&shop_id=eq.${shopId}&archived_at=is.null&limit=1`,
            { headers: headers(session) },
        );
        if (!response.ok) return false;
        const rows = (await response.json()) as { id: string }[];
        return rows.length > 0;
    } catch {
        return false;
    }
}
export type NewPlan = {
    id: string;
    shopId: string;
    customer?: LocalCustomerRef;
    customerId?: string;
    total: number;
    downPayment: number;
    parts: number;
    startsOn: string;
    everyMonths: number;
    invoiceId?: string | null;
    note?: string | null;
    localId?: string | null;
};

export async function createInstallment(session: ServerSession, input: NewPlan): Promise<{ ok: true; planId: string } | { ok: false; error: string }> {
    // The plan needs the customer's server row, not the device's id. This is the
    // same resolve the sale uses: it finds the customer on the server, or makes
    // them there, and remembers the pair.
    let serverCustomer = '';
    if (input.customer) {
        const resolved = await resolveCustomer(session, input.shopId, input.customer);
        if ('error' in resolved) {
            return { ok: false, error: say('inst.err.customer_not_synced', 'العميل ده لسه ماتزامنش مع السيرفر، جرّب بعد شوية.') };
        }
        serverCustomer = resolved.id;
    } else if (input.customerId && UUID.test(input.customerId)) {
        // Already the server's own id, as a plan read back from the server carries.
        // It still has to be a customer of this shop who is still there: an id
        // from a deleted customer would put a contract on somebody the shop has
        // already closed the book on.
        if (!(await customerIsLive(session, input.shopId, input.customerId))) {
            return { ok: false, error: say('inst.err.customer_gone', 'العميل ده مش موجود في المحل أو اتمسح. اختار العميل من جديد.') };
        }
        serverCustomer = input.customerId;
    } else if (input.customerId) {
        // The device's own id, with no customer to go with it. Nothing on this
        // phone can turn that into a server row safely — the old map that used to
        // do it is exactly what sent a contract to a deleted customer — so the
        // screen is asked for the customer, not the id.
        return { ok: false, error: say('inst.err.need_customer', 'اختار العميل من القائمة تاني، وافتح العقد من ملفه.') };
    } else {
        return { ok: false, error: say('inst.err.no_customer', 'اختار العميل الأول.') };
    }
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/create_installment`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({
                p_id: input.id,
                p_shop: input.shopId,
                p_customer: serverCustomer,
                p_total: input.total,
                p_down: input.downPayment,
                p_parts: input.parts,
                p_starts_on: input.startsOn,
                p_every_months: input.everyMonths,
                p_invoice: input.invoiceId || null,
                p_note: input.note || null,
                p_local_id: input.localId || null,
            }),
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        const planId = (await response.json()) as string;
        if (typeof planId !== 'string' || !planId) return { ok: false, error: say('inst.err.no_plan', 'السيرفر مرجّعش رقم العقد.') };
        return { ok: true, planId };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

type PaymentRow = { id: string; plan_id: string; part_id: string; amount: number | string; method: string; cash_ref: string | null; note: string | null; created_at: string; created_by: string };

// The payment as the server stores it. The counter needs it back after a
// collection: its own id is what the money box row is named from, and cash_ref is
// the movement the server wrote, so the two books point at each other.
async function readPayment(session: ServerSession, paymentId: string): Promise<InstallmentPayment | null> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/installment_payments?select=id,plan_id,part_id,amount,method,cash_ref,note,created_at,created_by&id=eq.${paymentId}`, { headers: headers(session) });
        if (!response.ok) return null;
        const rows = (await response.json()) as PaymentRow[];
        const row = rows[0];
        if (!row) return null;
        return {
            id: row.id,
            planId: row.plan_id,
            partId: row.part_id,
            at: new Date(row.created_at).getTime(),
            amount: Number(row.amount),
            method: row.method as InstallmentPayment['method'],
            cashRef: row.cash_ref || undefined,
            by: row.created_by,
            note: row.note || undefined,
        };
    } catch {
        return null;
    }
}

export type NewPayment = {
    id: string;
    partId: string;
    amount: number;
    method: InstallmentPayment['method'];
    note?: string | null;
    localId?: string | null;
};

export async function payInstallment(
    session: ServerSession,
    input: NewPayment,
): Promise<{ ok: true; paymentId: string; payment: InstallmentPayment } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/pay_installment`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({
                p_part: input.partId,
                // The money box reads an instalment as money coming in, so the
                // amount is always positive here, whatever the form handed over.
                p_amount: Math.abs(input.amount),
                p_method: input.method,
                p_note: input.note || null,
                p_id: input.id,
                p_local_id: input.localId || null,
            }),
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        const paymentId = (await response.json()) as string;
        if (typeof paymentId !== 'string' || !paymentId) return { ok: false, error: say('inst.err.no_payment', 'السيرفر مرجّعش رقم الدفعة.') };
        // The row is read back so the counter has the payment's own amount, method
        // and cash_ref in hand, and not what the form hoped it sent.
        const payment = await readPayment(session, paymentId);
        return {
            ok: true,
            paymentId,
            payment:
                payment ||
                {
                    id: paymentId,
                    planId: '',
                    partId: input.partId,
                    at: Date.now(),
                    amount: Math.abs(input.amount),
                    method: input.method,
                    by: '',
                    note: input.note || undefined,
                },
        };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

export async function deferPart(session: ServerSession, partId: string, dueOn: string, note?: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/defer_installment_part`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_part: partId, p_due_on: dueOn, p_note: note || null }),
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- stopping a contract ----------
//
// Cancelling stops what is left; it never erases what was paid. The plan turns
// 'cancelled', its parts stop being due (installments_due reads only 'open'), and
// the payments and their cash rows stay exactly where they are. The refusal for a
// contract that is already cancelled, or already settled, is the database's own
// Arabic sentence and comes back through readError.
export async function cancelInstallment(session: ServerSession, planId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cancel_installment`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_plan: planId }),
        });
        if (!response.ok) {
            const text = await response.text();
            // This one function is the only piece that has to be deployed before
            // the button works. Say that in words rather than a bare 404.
            if (response.status === 404 || /PGRST202|could not find the function/i.test(text)) {
                return {
                    ok: false,
                    // No file name in the sentence: the shopkeeper is not the one
                    // who runs it, and a Latin name in an Arabic line is noise.
                    error: say('inst.err.cancel_deploy', 'الإلغاء محتاج تحديث صغير على السيرفر. كلم الدعم ينفّذه، وبعدها هيشتغل على طول.'),
                };
            }
            return { ok: false, error: errorFromText(text, response.status) };
        }
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- the queue, for a payment taken without a connection ----------

const QUEUE_KEY = 'notqa.inst.queue.v1';

export type QueuedPayment = NewPayment & { at: number; tries: number };

function readQueue(): QueuedPayment[] {
    try {
        const raw = window.localStorage.getItem(QUEUE_KEY);
        const parsed = raw ? (JSON.parse(raw) as QueuedPayment[]) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeQueue(rows: QueuedPayment[]) {
    try {
        window.localStorage.setItem(QUEUE_KEY, JSON.stringify(rows));
    } catch {
        // storage blocked: the queue lives for this visit only
    }
}

export function queuedPayments(): QueuedPayment[] {
    return readQueue();
}

// A payment the counter took is written here first, with its own id. The server
// sees the same id when it finally arrives, so a retry cannot charge twice.
export function queuePayment(input: NewPayment): QueuedPayment {
    const row: QueuedPayment = { ...input, at: Date.now(), tries: 0 };
    const queue = readQueue().filter((item) => item.id !== input.id);
    writeQueue([...queue, row]);
    return row;
}

export async function flushPayments(session: ServerSession): Promise<{ sent: number; left: number; lastError: string }> {
    const queue = readQueue();
    if (queue.length === 0) return { sent: 0, left: 0, lastError: '' };
    const left: QueuedPayment[] = [];
    let sent = 0;
    let lastError = '';
    for (const row of queue) {
        const answer = await payInstallment(session, row);
        if ('error' in answer) {
            lastError = answer.error;
            left.push({ ...row, tries: row.tries + 1 });
            continue;
        }
        sent += 1;
    }
    writeQueue(left);
    return { sent, left: left.length, lastError };
}

// The server's id for a customer the device knows. A screen that shows one
// customer's plans asks this once and matches on the answer, because every plan
// row carries the server's customer id.
export async function serverCustomerId(session: ServerSession, shopId: string, customer: LocalCustomerRef): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const resolved = await resolveCustomer(session, shopId, customer);
    if ('error' in resolved) return { ok: false, error: say('inst.err.customer_not_synced', 'العميل ده لسه ماتزامنش مع السيرفر، جرّب بعد شوية.') };
    return { ok: true, id: resolved.id };
}

// ---------- the whole shop at a glance ----------

export type ShopTotals = {
    openPlans: number;
    customersInArrears: number;
    outstanding: number;
    late: number;
    dueThisMonth: number;
    collectedThisMonth: number;
};

// Everything a header or a KPI row needs, worked out from the three lists the
// screen already holds: no extra request, and no number the server did not send.
export function shopTotals(read: PlansRead, today: string): ShopTotals {
    const month = today.slice(0, 7);
    const totals: ShopTotals = { openPlans: 0, customersInArrears: 0, outstanding: 0, late: 0, dueThisMonth: 0, collectedThisMonth: 0 };
    const lateCustomers = new Set<string>();
    for (const plan of read.plans) {
        const mine = read.parts.filter((part) => part.planId === plan.id);
        const paid = read.payments.filter((payment) => payment.planId === plan.id);
        // A cancelled contract is out of every number here, not just the total:
        // its parts are no longer owed, so they cannot be late or due either.
        // What was already collected on it still counts, because it happened.
        totals.collectedThisMonth += paid.filter((payment) => dayText(payment.at).slice(0, 7) === month).reduce((sum, payment) => sum + payment.amount, 0);
        if (plan.status === 'cancelled') continue;
        const standing = standingOf(plan, mine, paid, today);
        if (standing.remaining > 0) {
            totals.openPlans += 1;
            totals.outstanding += standing.remaining;
        }
        totals.late += standing.late;
        totals.dueThisMonth += standing.dueThisMonth;
        if (standing.lateParts > 0) lateCustomers.add(plan.customerId);
    }
    totals.customersInArrears = lateCustomers.size;
    for (const key of Object.keys(totals) as (keyof ShopTotals)[]) {
        if (key !== 'openPlans' && key !== 'customersInArrears') totals[key] = Math.round(totals[key] * 100) / 100;
    }
    return totals;
}

// ---------- posts ----------

type PostRow = {
    id: string; shop_id: string; title: string; body: string; image_path: string | null;
    state: ShopPost['state']; created_by: string; created_at: string; approved_by: string | null; approved_at: string | null;
};

export async function listPosts(session: ServerSession, shopId: string): Promise<ShopPost[] | { error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_posts?select=*&shop_id=eq.${shopId}&order=created_at.desc`, { headers: headers(session) });
        if (!response.ok) return { error: await readError(response) };
        const rows = (await response.json()) as PostRow[];
        return rows.map((row) => ({
            id: row.id,
            shopId: row.shop_id,
            title: row.title,
            body: row.body,
            imagePath: row.image_path,
            state: row.state,
            createdBy: row.created_by,
            createdAt: new Date(row.created_at).getTime(),
            approvedBy: row.approved_by,
            approvedAt: row.approved_at ? new Date(row.approved_at).getTime() : null,
        }));
    } catch {
        return { error: NO_NET() };
    }
}

// The owner's decision, in one call. 'published' stamps who approved it, 'removed'
// stamps when it came down, and the row itself is never deleted.
export async function setPostState(session: ServerSession, postId: string, state: ShopPost['state']): Promise<{ ok: true } | { ok: false; error: string }> {
    const patch: Record<string, unknown> = { state };
    if (state === 'published') {
        patch.approved_by = session.user.id;
        patch.approved_at = new Date().toISOString();
    }
    if (state === 'removed') patch.removed_at = new Date().toISOString();
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_posts?id=eq.${postId}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify(patch),
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        const rows = (await response.json()) as PostRow[];
        if (rows.length === 0) return { ok: false, error: say('inst.err.post_missing', 'المنشور مش موجود، أو مش من صلاحيتك.') };
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

export async function createPost(session: ServerSession, input: { shopId: string; title: string; body: string; imagePath?: string | null; state: ShopPost['state'] }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_posts`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify({ shop_id: input.shopId, title: input.title, body: input.body, image_path: input.imagePath || null, state: input.state }),
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        const rows = (await response.json()) as PostRow[];
        if (!rows[0]) return { ok: false, error: say('inst.err.post_missing', 'المنشور مش موجود، أو مش من صلاحيتك.') };
        return { ok: true, id: rows[0].id };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// Removing a post the owner does not want at all. The soft state above keeps the
// row and its history; this is for a draft that should never have existed.
export async function deletePost(session: ServerSession, postId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_posts?id=eq.${postId}`, {
            method: 'DELETE',
            headers: { ...headers(session), Prefer: 'return=representation' },
        });
        if (!response.ok) return { ok: false, error: await readError(response) };
        const rows = (await response.json()) as PostRow[];
        if (rows.length === 0) return { ok: false, error: say('inst.err.post_missing', 'المنشور مش موجود، أو مش من صلاحيتك.') };
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}
