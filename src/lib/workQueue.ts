import type { ShopBookOperation } from './shopBooksApi';
import type { NewCashEntry, QueuedCash } from './cashApi';
import type { LocalItem, MoveSource } from './inventoryApi';
import type { NoteTarget } from './ops';
import type { LocalStaff } from './staffSync';
import type { QueuedSale } from './sync';

export const WORK_EVENT = 'notqa:work-queue';
const PREFIX = 'notqa.work.v1.';
const LEGACY_SALES = 'notqa.supa.queue.v1';
const LEGACY_CASH = 'notqa.cash.queue.v1';

// ---------- what the other screens write with no connection ----------
//
// The sale, the cash entry, the shift and the book row are the counter's own
// four. These are the rest of the shop's writing, each with the payload the
// replay needs and nothing more.

export type QueuedVoid = { localInvoiceId: string; serverInvoiceId: string | null; reason: string; at: number };

export type QueuedNote = {
    localId: string;
    text: string;
    target: NoteTarget;
    ref?: string;
    refName?: string;
    due?: number;
    visibility: 'owner' | 'cashier';
    by: string;
};

export type QueuedItemCreate = { localId: string; serverId: string; name: string; price: number; qty: number; sku?: string; minQty: number };
export type QueuedItemPatch = { local: LocalItem; patch: { name?: string; price?: number; minQty?: number } };
export type QueuedCustomerPatch = {
    local: { id: string; name: string; phone: string; code: string };
    // the name and phone before the edit, so the row on the server can be told
    // apart from somebody else's card
    previous: { name: string; phone: string };
    patch: { name?: string; phone?: string };
};
export type QueuedStockMove = {
    local: LocalItem;
    // the count before this movement, so an item that never reached the server
    // is created at the right number instead of counting the movement twice
    beforeQty: number;
    delta: number;
    source: MoveSource;
    reason?: string;
    occurredAt: number;
    // the uuid to use if the item has to be made on the server
    itemId: string;
};
export type QueuedStaffSave = { staff: LocalStaff; patch: { salary?: number; job?: string; shiftStart?: string; shiftEnd?: string; active?: boolean } };

type WorkData =
    | { kind: 'sale'; sale: QueuedSale }
    | { kind: 'cash'; cash: NewCashEntry }
    | { kind: 'book'; book: ShopBookOperation }
    | { kind: 'open'; float: number }
    | { kind: 'close'; shiftId: string; localOpen: boolean; dependencies?: string[]; openedAt: number; counted: number; note: string }
    | { kind: 'invoice_void'; void: QueuedVoid }
    | { kind: 'note_create'; note: QueuedNote }
    | { kind: 'item_create'; item: QueuedItemCreate }
    | { kind: 'item_patch'; item: QueuedItemPatch }
    | { kind: 'customer_patch'; customer: QueuedCustomerPatch }
    | { kind: 'stock_move'; move: QueuedStockMove }
    | { kind: 'staff_save'; staff: QueuedStaffSave };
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
    // A voided receipt puts money back in the drawer, and stock bought with cash
    // takes money out of it: a shift closed before either of them lands would
    // count a drawer the server has not seen yet.
    // إلغاء بلا فاتورة على السيرفر مالهوش حركة هناك، فمايقفلش وردية ولا
    // يستنى حد يكتب ملاحظة عن سبب مرفوض مش موجود.
    if (row.kind === 'invoice_void') return Boolean(row.void.serverInvoiceId);
    if (row.kind === 'stock_move') return row.move.source === 'purchase';
    if (row.kind !== 'book' || row.book.migration) return false;
    const action = row.book.action;
    return (action.type === 'supplier_doc' && action.row.kind === 'payment')
        || (action.type === 'staff_doc' && action.row.kind !== 'deduction');
}
