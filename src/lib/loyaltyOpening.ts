// The balances a shop already had, carried onto the server once.
//
// A shop that has been running on the device for months has customers whose
// points and stamps the server has never seen. After the link, the server's
// number for those customers is zero while the device still shows the real one —
// the card at the counter says one thing and the customer's own page says
// another.
//
// What this does, once per shop:
//   1. reads the server's customers and their balances;
//   2. for every customer with a balance on the device that the server does not
//      have, writes ONE opening entry through shop_loyalty_opening
//      (supabase/migration-53-loyalty-opening.sql), keyed opening:<customer> so
//      a retry cannot make a second one;
//   3. reads the balances back and reports any customer where the server still
//      does not match the device.
//
// It carries the difference, not the device's number: sales made after the link
// already earned their points on the server, and writing the whole device
// balance on top would count those twice.
//
// The device knows the balance, not the history of when each point was earned.
// The opening entry is dated the day it is written and says what it is; no
// historical entries are invented.
//
// A customer whose entry could not be written stays exactly where it was: the
// count on the device is unchanged, and the screen says how many are still only
// on the device.

import { useEffect, useRef, useState } from 'react';
import { SUPABASE_KEY, SUPABASE_URL, liveSession } from './supabase';
import type { ServerSession } from './supabase';
import { resolveShopId } from '../serverShop';
import { resolveCustomer } from './sync';
import { listCustomers } from './customersApi';
import { num, say } from './i18n';
import type { Store } from '../store';

const KEY = (shopId: string) => `notqa.loyalty.opening.v1.${shopId}`;

type Moved = { at: number; points: number; stamps: number; serverId: string };

export type OpeningState = {
    // idle: nothing tried yet. running: carrying them now. done: every balance
    // that was only on the device is on the server. partial: some are, some are
    // not. failed: the read or the write did not go through. local: no server
    // session, so there is nowhere to carry them to.
    status: 'idle' | 'running' | 'done' | 'partial' | 'failed' | 'local';
    moved: number;
    left: number;
    // Customers where the server's number still disagrees with the device's.
    mismatched: { name: string; device: number; server: number }[];
    error?: string;
};

export function openingMoved(shopId: string): Record<string, Moved> {
    try {
        const raw = window.localStorage.getItem(KEY(shopId));
        const parsed = raw ? (JSON.parse(raw) as Record<string, Moved>) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function markMoved(shopId: string, localId: string, row: Moved) {
    try {
        const map = openingMoved(shopId);
        map[localId] = row;
        window.localStorage.setItem(KEY(shopId), JSON.stringify(map));
    } catch {
        // storage blocked: it will try again next open
    }
}

// What is still only on the device: a balance here, no entry there.
export function openingPending(store: Store, shopId: string): { id: string; name: string; points: number; stamps: number }[] {
    const done = openingMoved(shopId);
    const rows: { id: string; name: string; points: number; stamps: number }[] = [];
    for (const customer of store.data.customers) {
        if (done[customer.id]) continue;
        const balance = store.balance(customer.id);
        const points = Math.max(0, Math.round(balance.points));
        const stamps = Math.max(0, Math.round(balance.stamps));
        if (points === 0 && stamps === 0) continue;
        rows.push({ id: customer.id, name: customer.name, points, stamps });
    }
    return rows;
}

async function pushOne(session: ServerSession, customerId: string, points: number, stamps: number): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_loyalty_opening`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_customer: customerId, p_points: points, p_stamps: stamps }),
        });
        const text = await response.text();
        if (!response.ok) {
            let message = '';
            try {
                const body = JSON.parse(text) as { message?: string };
                message = body.message || '';
            } catch {
                message = '';
            }
            if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message };
            return { ok: false, error: say('loyalty.opening.err', 'الرصيد الافتتاحي ماتسجلش على السيرفر (كود {code}).', { code: num(response.status) }) };
        }
        return { ok: true };
    } catch {
        return { ok: false, error: say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// One pass: carry what is only on the device, then read the numbers back.
export async function pushOpeningBalances(store: Store): Promise<OpeningState> {
    const session = await liveSession();
    if (!session) return { status: 'local', moved: 0, left: 0, mismatched: [] };
    const shopId = (await resolveShopId(session)) || '';
    if (!shopId) return { status: 'local', moved: 0, left: 0, mismatched: [] };

    const pending = openingPending(store, shopId);
    if (pending.length === 0) return { status: 'done', moved: Object.keys(openingMoved(shopId)).length, left: 0, mismatched: [] };

    const listed = await listCustomers(session, shopId, { limit: 1000 });
    if ('error' in listed) return { status: 'failed', moved: 0, left: pending.length, mismatched: [], error: listed.error };
    const serverBalance = new Map(listed.customers.map((row) => [row.id, row]));

    let failed = '';
    let written = 0;
    // A batch per open: a shop with hundreds of customers does not hold the app
    // on a spinner, and the next open carries the rest.
    for (const row of pending.slice(0, 40)) {
        const local = store.data.customers.find((item) => item.id === row.id);
        if (!local) continue;
        const resolved = await resolveCustomer(session, shopId, { id: local.id, name: local.name, phone: local.phone, code: local.code });
        if ('error' in resolved) {
            failed = resolved.error;
            continue;
        }
        const server = serverBalance.get(resolved.id);
        // The difference, not the whole number: what the server already earned
        // after the link must not be counted a second time.
        const points = Math.max(0, row.points - Math.max(0, Math.round(server ? server.points : 0)));
        const stamps = Math.max(0, row.stamps - Math.max(0, Math.round(server ? server.stamps : 0)));

        if (points > 0 || stamps > 0) {
            const answer = await pushOne(session, resolved.id, points, stamps);
            if ('error' in answer) {
                failed = answer.error;
                continue;
            }
            written += 1;
        }
        markMoved(shopId, row.id, { at: Date.now(), points, stamps, serverId: resolved.id });
    }

    // Read it back: a customer whose opening entry was written must now read the
    // device's number on the server. Only that case is a fault. A customer who
    // earned points on the server after the link reads HIGHER than the device,
    // which is the system working, and a customer whose difference was zero never
    // needed a row at all — neither is a warning.
    const after = await listCustomers(session, shopId, { limit: 1000 });
    const mismatched: { name: string; device: number; server: number }[] = [];
    if (!('error' in after)) {
        const byId = new Map(after.customers.map((row) => [row.id, row]));
        for (const [localId, moved] of Object.entries(openingMoved(shopId))) {
            if (moved.points <= 0 && moved.stamps <= 0) continue;
            const local = store.data.customers.find((item) => item.id === localId);
            if (!local) continue;
            const device = Math.max(0, Math.round(store.balance(localId).points));
            const serverRow = byId.get(moved.serverId);
            const server = Math.max(0, Math.round(serverRow ? serverRow.points : 0));
            // The entry went up and the server still reads less than the device:
            // the carry did not take.
            if (server < device) mismatched.push({ name: local.name, device, server });
        }
    }

    const left = openingPending(store, shopId).length;
    const moved = Object.keys(openingMoved(shopId)).length;
    const status: OpeningState['status'] = left === 0 ? 'done' : failed ? 'failed' : 'partial';
    return { status, moved, left, mismatched, error: failed || undefined };
}

// Runs once when the shop opens, for the owner. The counter does not carry the
// shop's history, and the server decides that anyway.
export function useLoyaltyOpening(store: Store): { state: OpeningState; retry: () => void } {
    const [state, setState] = useState<OpeningState>({ status: 'idle', moved: 0, left: 0, mismatched: [] });
    const latest = useRef(store);
    latest.current = store;
    const started = useRef(false);

    const run = () => {
        setState((current) => ({ ...current, status: 'running' }));
        void pushOpeningBalances(latest.current).then((next) => setState(next));
    };

    useEffect(() => {
        if (started.current) return;
        if (store.role !== 'owner') return;
        started.current = true;
        run();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [store.role]);

    return { state, retry: run };
}
