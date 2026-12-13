// Sending a sale to the server, without losing it when the connection drops.
//
// The order of operations is the whole point:
// 1. The sale is written to the device first, so the cashier never waits on the
//    network and the customer gets a receipt.
// 2. The request is put in a queue on the device BEFORE it is sent, with the
//    invoice id already chosen. That id is what create_invoice uses to recognise a
//    retry, so a dropped connection or a reload cannot make a second sale.
// 3. On success the entry leaves the queue. On failure it stays, and the server
//    screen shows how many are waiting and offers to send them again.
//
// Nothing here deletes the device's own record: the server copy is added next to
// it, and the two are compared on the server screen.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';

const QUEUE_KEY = 'notqa.supa.queue.v1';
const LINK_KEY = 'notqa.supa.shop.v1';

export type QueuedSale = {
    // The id sent as p_id. Chosen once, kept until the server accepts it.
    id: string;
    localInvoiceId: string;
    shopId: string;
    customerId: string | null;
    discount: number;
    paymentMethod: string;
    notes?: string;
    lines: { item_id: string | null; description: string; qty: number; unit_price: number; unit_cost?: number | null; position: number }[];
    paid: number;
    queuedAt: number;
    lastError?: string;
};

function read<T>(key: string, fallback: T): T {
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function write(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // storage blocked: the queue lives for this visit only
    }
}

// The shop on the server that this device's counter belongs to. Set when the
// server screen reads the account's memberships, so the cashier knows where a
// sale goes without asking anything.
export function linkedShop(): string | null {
    const value = read<string | null>(LINK_KEY, null);
    return typeof value === 'string' && value.length > 0 ? value : null;
}

export function linkShop(shopId: string | null) {
    if (shopId) write(LINK_KEY, shopId);
    else {
        try {
            window.localStorage.removeItem(LINK_KEY);
        } catch {
            // ignore
        }
    }
}

export function pendingSales(): QueuedSale[] {
    const rows = read<QueuedSale[]>(QUEUE_KEY, []);
    return Array.isArray(rows) ? rows : [];
}

function saveQueue(rows: QueuedSale[]) {
    write(QUEUE_KEY, rows);
}

export function newSaleId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    // Fallback shape that is still unique enough for one shop's device.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
        const value = (Math.random() * 16) | 0;
        const digit = char === 'x' ? value : (value & 0x3) | 0x8;
        return digit.toString(16);
    });
}

export function queueSale(sale: Omit<QueuedSale, 'id' | 'queuedAt'> & { id?: string }): QueuedSale {
    const row: QueuedSale = { ...sale, id: sale.id || newSaleId(), queuedAt: Date.now() };
    saveQueue([...pendingSales(), row]);
    return row;
}

export type FlushResult = { sent: number; failed: number; lastError?: string };

// Try every waiting sale once. A sale leaves the queue only when the server
// answers with its id.
export async function flushQueue(session: ServerSession): Promise<FlushResult> {
    const rows = pendingSales();
    if (rows.length === 0) return { sent: 0, failed: 0 };
    let sent = 0;
    let failed = 0;
    let lastError: string | undefined;
    const remaining: QueuedSale[] = [];
    for (const row of rows) {
        try {
            const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/create_invoice`, {
                method: 'POST',
                headers: {
                    apikey: SUPABASE_KEY,
                    Authorization: `Bearer ${session.accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    p_id: row.id,
                    p_shop: row.shopId,
                    p_customer: row.customerId,
                    p_number: '',
                    p_discount: row.discount,
                    p_payment_method: row.paymentMethod,
                    p_notes: row.notes || null,
                    p_lines: row.lines,
                    p_paid: row.paid,
                }),
            });
            const text = await response.text();
            if (response.ok) {
                sent += 1;
                continue;
            }
            failed += 1;
            let message = `كود ${response.status}`;
            try {
                const body = JSON.parse(text) as { message?: string };
                if (body && body.message) message = body.message;
            } catch {
                // keep the status code
            }
            lastError = message;
            remaining.push({ ...row, lastError: message });
        } catch {
            failed += 1;
            lastError = 'مش قادر أوصل للسيرفر';
            remaining.push({ ...row, lastError: lastError });
        }
    }
    saveQueue(remaining);
    return { sent, failed, lastError };
}

// What the counter calls after a sale is written on the device. It never throws
// and never blocks the receipt: the sale is already saved locally.
export function sendSaleInBackground(session: ServerSession | null, sale: Omit<QueuedSale, 'id' | 'queuedAt'>): void {
    if (!session) return;
    queueSale(sale);
    void flushQueue(session);
}
