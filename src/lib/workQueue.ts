import type { ShopBookOperation } from './shopBooksApi';
import type { NewCashEntry, QueuedCash } from './cashApi';
import type { QueuedSale } from './sync';

export const WORK_EVENT = 'notqa:work-queue';
const PREFIX = 'notqa.work.v1.';
const LEGACY_SALES = 'notqa.supa.queue.v1';
const LEGACY_CASH = 'notqa.cash.queue.v1';

type WorkData =
    | { kind: 'sale'; sale: QueuedSale }
    | { kind: 'cash'; cash: NewCashEntry }
    | { kind: 'book'; book: ShopBookOperation }
    | { kind: 'open'; float: number }
    | { kind: 'close'; shiftId: string; localOpen: boolean; dependencies?: string[]; openedAt: number; counted: number; note: string };
export type Work = WorkData & {
    id: string; shopId: string; userId?: string; at: number; state: 'pending' | 'refused'; error?: string;
};

export function signalWork() { window.dispatchEvent(new Event(WORK_EVENT)); }

function read<T>(key: string, fallback: T): T {
    try { return JSON.parse(window.localStorage.getItem(key) || 'null') as T ?? fallback; }
    catch { return fallback; }
}

function array<T>(key: string): T[] {
    const rows = read<T[]>(key, []);
    return Array.isArray(rows) ? rows.filter(Boolean) : [];
}

function key(row: Work) { return PREFIX + row.kind + '.' + row.id; }

export function allWork(): Work[] {
    let storage: Storage;
    try { storage = window.localStorage; } catch { return []; }
    const rows = new Map<string, Work>();
    for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k?.startsWith(PREFIX)) continue;
        const row = read<Work | null>(k, null);
        if (row) rows.set(k, row);
    }
    function legacy(row: Work) { if (!rows.has(key(row))) rows.set(key(row), row); }
    for (const sale of array<QueuedSale>(LEGACY_SALES)) {
        legacy({ kind: 'sale', sale, id: sale.id, shopId: sale.shopId, at: sale.queuedAt, state: 'pending', error: sale.lastError });
    }
    for (const cash of array<QueuedCash>(LEGACY_CASH)) {
        legacy({ kind: 'cash', cash, id: cash.localId, shopId: cash.shopId, at: cash.at, state: cash.state, error: cash.lastError });
    }
    return [...rows.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export function belongsToWork(row: Work, shop: string, user?: string) {
    return row.shopId === shop && (!row.userId || row.userId === user);
}

let lastAt = 0;
export function enqueueWork(data: WorkData, id: string, shopId: string, userId?: string, at = Date.now()): Work | null {
    try {
        lastAt = Math.max(lastAt + 1, at, (allWork().at(-1)?.at || 0) + 1);
        const row: Work = { ...data, id, shopId, userId, at: lastAt, state: 'pending' };
        window.localStorage.setItem(key(row), JSON.stringify(row));
        signalWork();
        return row;
    } catch { return null; }
}

export function updateWork(row: Work) {
    window.localStorage.setItem(key(row), JSON.stringify(row));
    signalWork();
}

export function removeWork(row: Work) {
    // Remove a legacy source before the unified copy. Never rewrite a snapshot
    // of the unified queue: another tab may have added work while we awaited.
    if (row.kind === 'sale') {
        const rows = array<QueuedSale>(LEGACY_SALES);
        if (rows.some((item) => item.id === row.id)) window.localStorage.setItem(LEGACY_SALES, JSON.stringify(rows.filter((item) => item.id !== row.id)));
    }
    if (row.kind === 'cash') {
        const rows = array<QueuedCash>(LEGACY_CASH);
        if (rows.some((item) => item.localId === row.id)) window.localStorage.setItem(LEGACY_CASH, JSON.stringify(rows.filter((item) => item.localId !== row.id)));
    }
    window.localStorage.removeItem(key(row));
    signalWork();
}

// Only operations that can affect the drawer are dependencies of a close.
export function affectsDrawer(row: Work): boolean {
    if (row.kind === 'sale' || row.kind === 'cash' || row.kind === 'open') return true;
    if (row.kind !== 'book' || row.book.migration) return false;
    const action = row.book.action;
    return (action.type === 'supplier_doc' && action.row.kind === 'payment')
        || (action.type === 'staff_doc' && action.row.kind !== 'deduction');
}
