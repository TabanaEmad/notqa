// One customer's whole file, read from the server.
//
// The counter opens a customer and wants the story in one place: who they are and
// what their card says, the invoices they were given, the store orders they made,
// the instalment contracts they signed, and the points and stamps that moved.
//
// Nothing new is invented here: the invoices come from listInvoices, the orders
// from shopOrders, the contracts from listInstallments, and the balance follows the
// same rules card_public uses (points add up; stamps count from the last real
// reward, and a reversal is not a reward). Every read is the shop's own account,
// so the database's policies decide what comes back.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { listInvoices } from './invoicesApi';
import type { InvoiceRow } from './invoicesApi';
import { shopOrders } from './deliveryApi';
import type { ShopOrder } from './deliveryApi';
import { listInstallments } from './installmentsApi';
import type { InstallmentPart, InstallmentPayment, InstallmentPlan } from './installments';

export type CustomerLoyaltyRow = {
    id: string;
    kind: string;
    points: number;
    stamps: number;
    amount: number;
    note: string;
    occurredAt: number;
    reversesId: string | null;
};

export type CustomerHead = {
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

export type CustomerDetail = {
    customer: CustomerHead;
    invoices: InvoiceRow[];
    orders: ShopOrder[];
    installments: { plans: InstallmentPlan[]; parts: InstallmentPart[]; payments: InstallmentPayment[] };
    loyalty: CustomerLoyaltyRow[];
};

export type CustomerDetailError = { ok: false; error: string };

type ServerCustomer = {
    id: string;
    code: string | null;
    name: string | null;
    phone: string | null;
    created_at: string | null;
    archived_at: string | null;
};

type ServerLoyalty = {
    id: string;
    kind: string | null;
    points: number | string | null;
    stamps: number | string | null;
    amount: number | string | null;
    note: string | null;
    occurred_at: string | null;
    reverses_id: string | null;
};

export async function getCustomerDetail(
    session: ServerSession,
    shopId: string,
    customerId: string,
): Promise<{ ok: true; detail: CustomerDetail } | CustomerDetailError> {
    if (!shopId || !customerId) return { ok: false, error: say('cust.err.no_id', 'مفيش عميل محدد.') };
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' };

    try {
        const [personRes, loyaltyRes, invoices, orders, plans] = await Promise.all([
            fetch(`${SUPABASE_URL}/rest/v1/customers?select=id,code,name,phone,created_at,archived_at&id=eq.${customerId}&shop_id=eq.${shopId}&limit=1`, { headers }),
            fetch(`${SUPABASE_URL}/rest/v1/loyalty_entries?select=id,kind,points,stamps,amount,note,occurred_at,reverses_id&customer_id=eq.${customerId}&shop_id=eq.${shopId}&order=occurred_at.desc&limit=500`, { headers }),
            listInvoices(session, shopId, { customerId, limit: 200 }),
            shopOrders(session, shopId, 'all', customerId),
            listInstallments(session, shopId),
        ]);

        const personText = await personRes.text();
        if (!personRes.ok) {
            let message = '';
            try {
                const body = JSON.parse(personText) as { message?: string };
                message = body.message || '';
            } catch {
                message = '';
            }
            return { ok: false, error: message || say('cust.err.read_one', 'العميل ده ماقراش من السيرفر (كود {code}).', { code: num(personRes.status) }) };
        }
        const people = (personText ? JSON.parse(personText) : []) as ServerCustomer[];
        const person = people[0];
        if (!person) return { ok: false, error: say('cust.err.missing', 'العميل ده مش موجود في المحل.') };

        if ('error' in invoices) return { ok: false, error: invoices.error };
        if ('error' in orders) return { ok: false, error: orders.error };
        if ('error' in plans) return { ok: false, error: plans.error };

        const loyaltyText = await loyaltyRes.text();
        const loyaltyRows = loyaltyRes.ok ? ((loyaltyText ? JSON.parse(loyaltyText) : []) as ServerLoyalty[]) : [];

        // The card's numbers, by the same rules card_public uses.
        let points = 0;
        let lastReward = 0;
        for (const row of loyaltyRows) {
            points += Number(row.points) || 0;
            const stampCount = Number(row.stamps) || 0;
            const at = new Date(row.occurred_at || 0).getTime();
            if (stampCount < 0 && (row.kind || '') !== 'undo' && at > lastReward) lastReward = at;
        }
        let stamps = 0;
        for (const row of loyaltyRows) {
            const at = new Date(row.occurred_at || 0).getTime();
            if (lastReward && at <= lastReward) continue;
            stamps += Number(row.stamps) || 0;
        }

        const mine = plans.plans.filter((plan) => plan.customerId === customerId);
        const planIds = new Set(mine.map((plan) => plan.id));

        return {
            ok: true,
            detail: {
                customer: {
                    id: person.id,
                    code: (person.code || '').trim(),
                    name: person.name || '',
                    phone: person.phone || '',
                    points: Math.max(points, 0),
                    stamps: Math.max(stamps, 0),
                    lastVisit: loyaltyRows.length ? new Date(loyaltyRows[0].occurred_at || 0).getTime() : 0,
                    createdAt: new Date(person.created_at || 0).getTime(),
                    archivedAt: person.archived_at ? new Date(person.archived_at).getTime() : null,
                },
                invoices: invoices.invoices,
                orders: orders.orders,
                installments: {
                    plans: mine,
                    parts: plans.parts.filter((part) => planIds.has(part.planId)),
                    payments: plans.payments.filter((payment) => planIds.has(payment.planId)),
                },
                loyalty: loyaltyRows.map((row) => ({
                    id: row.id,
                    kind: row.kind || '',
                    points: Number(row.points) || 0,
                    stamps: Number(row.stamps) || 0,
                    amount: Number(row.amount) || 0,
                    note: row.note || '',
                    occurredAt: new Date(row.occurred_at || 0).getTime(),
                    reversesId: row.reverses_id,
                })),
            },
        };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}
