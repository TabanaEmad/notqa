// The customer's card, read from the shop's own books.
//
// A card link carries a code and nothing else that the page trusts. The numbers
// on the card are read from the shop's record on this device: the same ledger the
// cashier sees. If the record is not here, the page shows no numbers at all,
// because a number that arrived in a link can be typed by anyone.
//
// When the app runs on a server, this lookup is one signed request and the card
// opens on any phone with numbers the shop cannot be tricked into showing wrong.

import { KEY, balanceOf, shopInfo } from './model';
import type { ShopData } from './model';
import { snapshotFor } from './snapshot';
import type { Snapshot } from './snapshot';

const SHOP_PREFIX = KEY.shop('');

export function recordForCode(code: string): Snapshot | null {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const wanted = code.trim().toUpperCase();
    if (!wanted) return null;
    try {
        const keys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
            const key = window.localStorage.key(i);
            if (key && key.startsWith(SHOP_PREFIX)) keys.push(key);
        }
        for (const key of keys) {
            const raw = window.localStorage.getItem(key);
            if (!raw) continue;
            const data = JSON.parse(raw) as ShopData;
            const customer = (data.customers || []).find((row) => (row.code || '').toUpperCase() === wanted);
            if (!customer) continue;
            const balance = balanceOf(data.carry || {}, data.ledger || [], customer.id);
            const visits = (data.ledger || [])
                .filter((entry) => entry.customerId === customer.id && entry.kind === 'earn' && (entry.amount || 0) > 0)
                .slice(0, 5)
                .map((entry) => ({ at: entry.at, amount: entry.amount || 0 }));
            const info = shopInfo(data.shop);
            return snapshotFor({
                shop: { ...data.shop, phone: info.phone, hours: info.hours },
                customer,
                points: balance.points,
                stamps: balance.stamps,
                rewards: data.rewards || [],
                visits,
                now: Date.now(),
            });
        }
    } catch {
        return null;
    }
    return null;
}
