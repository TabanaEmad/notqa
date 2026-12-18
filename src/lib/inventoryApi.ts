// The shelf, written from the app.
//
// The count lives in one place: inventory_items.qty, and the only thing allowed
// to change it is a row in inventory_moves (the apply_move trigger adds qty_delta
// to the shelf). So nothing here updates qty directly — an item is created at
// zero with its opening move, and a correction is the difference written as an
// 'adjust' move. That is what keeps the count equal to the sum of its history.
//
// Two writes are server functions, not table calls, because they are two rows
// that have to land together:
//   create_item  → the item and its opening move, in one transaction
//   adjust_item  → the difference worked out on the server, so two screens cannot
//                  both read the same "before" and write two corrections
//
// Everything else is a plain read or a single insert, and the database's policies
// decide who may do it: an owner writes any movement, a cashier only a negative
// sale.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { exactRowCount, type ExactCountResult } from './postgrestCount';
import { num, say } from './i18n';
import { duplicateMessage, isDuplicate } from './dup';

export const ITEM_MAP_KEY = 'notqa.supa.items.v1';

// The sources the database accepts (public.move_source).
export type MoveSource = 'opening' | 'purchase' | 'sale' | 'adjust' | 'waste' | 'return';

export type ServerItem = {
    id: string;
    name: string;
    sku: string;
    price: number;
    qty: number;
    minQty: number;
};

export type LocalItem = {
    id: string;
    name: string;
    sku?: string;
    price?: number;
    qty?: number;
    minQty?: number;
};

export type InventoryError = { ok: false; error: string; code?: string; retry?: boolean };

export type NewItem = {
    name: string;
    price: number;
    qty?: number;
    sku?: string;
    minQty?: number;
    // the device's id for the item, sent as the row id so a retry returns the
    // same item instead of a second one
    id?: string;
};

type ServerItemRow = {
    id: string;
    name: string;
    sku: string | null;
    price: number | string | null;
    qty: number | string | null;
    min_qty: number | string | null;
};

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): InventoryError {
    // هل الرفع ده يستاهل محاولة تانية؟ الرفض المقصود (صلاحية، صنف مش موجود،
    // بيانات غلط) مايتحاولش، واللي جاي من السيرفر نفسه أو من الشبكة بيتحاول.
    const retry = status >= 500 || [401, 404, 408, 425, 429].includes(status);
    if (isDuplicate(status, text)) return { ok: false, error: duplicateMessage(text), code: '23505', retry: false };
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        code = body.code || '';
    } catch {
        message = '';
    }
    // The database's own sentences are Arabic and already say what to do.
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined, retry };
    if (code === '42501' || status === 401 || status === 403) {
        return { ok: false, error: say('inv.err.denied', 'الحساب اللي داخل بيه مش مسموح له يعدّل المخزون.'), code: code || '42501', retry: false };
    }
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('inv.err.deploy', 'المخزون محتاج تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404', retry };
    }
    if (code === '22P02') {
        return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.'), code, retry: false };
    }
    return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined, retry };
}

async function rpc<T>(name: string, args: Record<string, unknown>, session: ServerSession): Promise<{ ok: true; data: T } | InventoryError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

// ---------- the local item, and the server's ----------

function itemMap(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(ITEM_MAP_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
        return {};
    }
}

export function mapItem(localId: string, serverId: string) {
    try {
        const map = itemMap();
        map[localId] = serverId;
        window.localStorage.setItem(ITEM_MAP_KEY, JSON.stringify(map));
    } catch {
        // storage blocked: the id is still returned for this visit
    }
}

export function mappedItemId(localId: string): string | null {
    const value = itemMap()[localId];
    return typeof value === 'string' && value.length > 0 ? value : null;
}

// ---------- reading ----------

export async function countItems(session: ServerSession, shopId: string): Promise<ExactCountResult> {
    if (!shopId) return { ok: false, error: 'Missing shop id' };
    return exactRowCount(session, `inventory_items?select=id&shop_id=eq.${shopId}&archived_at=is.null`);
}

export async function listItems(session: ServerSession, shopId: string): Promise<{ ok: true; items: ServerItem[] } | InventoryError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const url = `${SUPABASE_URL}/rest/v1/inventory_items?select=id,name,sku,price,qty,min_qty&shop_id=eq.${shopId}&archived_at=is.null&order=name.asc&limit=500`;
    try {
        const response = await fetch(url, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerItemRow[];
        return {
            ok: true,
            items: (Array.isArray(rows) ? rows : []).map((row) => ({
                id: row.id,
                name: row.name,
                sku: row.sku || '',
                price: Number(row.price) || 0,
                qty: Number(row.qty) || 0,
                minQty: Number(row.min_qty) || 0,
            })),
        };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

export type ItemMove = {
    id: string;
    qtyDelta: number;
    source: string;
    reason: string;
    occurredAt: number;
    invoiceId: string | null;
};

export type ItemDetail = {
    item: ServerItem;
    // the sum over every movement, and null when the shelf's history is not this
    // account's to read (a cashier reads the item, not its movements)
    movesSum: number | null;
    moves: ItemMove[];
    // true when the item has more movements than the sum was taken over
    truncated: boolean;
    movesVisible: boolean;
};

type ServerMoveRow = {
    id: string;
    qty_delta: number | string | null;
    source: string | null;
    reason: string | null;
    occurred_at: string | null;
    invoice_id: string | null;
};

// One item, its count, its history and the sum of that history. A screen can open
// an item file from the server even when the item was never on this device.
//
// The sum is added up from the movements, so a very busy item is capped: past the
// cap the flag says so instead of handing back a number that is quietly short.
// stock_ledger (migration-37) answers the same question on the server once it is
// in, and that one has no cap.
export async function getItemDetail(
    session: ServerSession,
    shopId: string,
    itemId: string,
): Promise<{ ok: true; detail: ItemDetail } | InventoryError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!itemId) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };

    const base = `${SUPABASE_URL}/rest/v1`;
    const head = headers(session);
    const CAP = 5000;

    try {
        const [itemRes, movesRes, sumRes] = await Promise.all([
            fetch(`${base}/inventory_items?select=id,name,sku,price,qty,min_qty&id=eq.${itemId}&shop_id=eq.${shopId}&limit=1`, { headers: head }),
            fetch(`${base}/inventory_moves?select=id,qty_delta,source,reason,occurred_at,invoice_id&item_id=eq.${itemId}&shop_id=eq.${shopId}&order=occurred_at.desc&limit=50`, { headers: head }),
            fetch(`${base}/inventory_moves?select=qty_delta&item_id=eq.${itemId}&shop_id=eq.${shopId}&limit=${CAP + 1}`, { headers: head }),
        ]);

        const itemText = await itemRes.text();
        if (!itemRes.ok) return failure(itemText, itemRes.status);
        const rows = (itemText ? JSON.parse(itemText) : []) as ServerItemRow[];
        const row = rows[0];
        if (!row) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };

        const item: ServerItem = {
            id: row.id,
            name: row.name,
            sku: row.sku || '',
            price: Number(row.price) || 0,
            qty: Number(row.qty) || 0,
            minQty: Number(row.min_qty) || 0,
        };

        // The movements belong to the owner's policy (moves_select_owner). A
        // cashier opening the item file sees the item and is told the history is
        // not theirs to read, rather than an error or an empty list pretending to
        // be the whole story.
        let moves: ItemMove[] = [];
        let movesVisible = true;
        const movesText = await movesRes.text();
        if (movesRes.ok) {
            const list = (movesText ? JSON.parse(movesText) : []) as ServerMoveRow[];
            moves = (Array.isArray(list) ? list : []).map((move) => ({
                id: move.id,
                qtyDelta: Number(move.qty_delta) || 0,
                source: move.source || '',
                reason: move.reason || '',
                occurredAt: new Date(move.occurred_at || 0).getTime(),
                invoiceId: move.invoice_id,
            }));
        } else if (movesRes.status === 401 || movesRes.status === 403) {
            movesVisible = false;
        } else {
            return failure(movesText, movesRes.status);
        }

        let movesSum: number | null = null;
        let truncated = false;
        const sumText = await sumRes.text();
        if (sumRes.ok) {
            const all = (sumText ? JSON.parse(sumText) : []) as { qty_delta: number | string | null }[];
            truncated = Array.isArray(all) && all.length > CAP;
            const counted = (Array.isArray(all) ? all : []).slice(0, CAP);
            movesSum = counted.reduce((total, move) => total + (Number(move.qty_delta) || 0), 0);
        } else if (!(sumRes.status === 401 || sumRes.status === 403)) {
            return failure(sumText, sumRes.status);
        }

        return { ok: true, detail: { item, movesSum, moves, truncated, movesVisible } };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// The count of one item, for the counter's check before a sale. Cheap on purpose:
// a screen that only needs one number should not pull the whole shelf.
export async function itemQty(session: ServerSession, shopId: string, itemId: string): Promise<{ ok: true; qty: number } | InventoryError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!itemId) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/inventory_items?select=qty&id=eq.${itemId}&shop_id=eq.${shopId}&limit=1`,
            { headers: headers(session) },
        );
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as { qty: number | string | null }[];
        if (!rows[0]) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };
        return { ok: true, qty: Number(rows[0].qty) || 0 };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- writing ----------

// The item and its opening move land together: the row is created at zero and the
// move is what puts the count on it, so the shelf equals its history from the
// first moment.
export async function createItem(session: ServerSession, shopId: string, input: NewItem): Promise<{ ok: true; id: string } | InventoryError> {
    const name = (input.name || '').trim();
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (name.length < 2) return { ok: false, error: say('inv.err.name', 'اكتب اسم الصنف.') };
    if (!Number.isFinite(input.price) || input.price < 0) return { ok: false, error: say('inv.err.price', 'سعر الصنف مش بالسالب.') };
    const qty = Math.round(input.qty || 0);
    if (qty < 0) return { ok: false, error: say('inv.err.qty', 'الكمية مش بالسالب.') };

    const answer = await rpc<string>('create_item', {
        p_shop: shopId,
        p_name: name,
        p_price: input.price,
        p_qty: qty,
        p_sku: (input.sku || '').trim() || null,
        p_min_qty: Math.max(0, Math.round(input.minQty || 0)),
        p_id: input.id || null,
    }, session);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('inv.err.new', 'السيرفر مرجّعش الصنف الجديد.') };
    return { ok: true, id };
}

// A correction is the difference, written as a movement. The server reads the
// current count and writes the delta, so the screen never sends "before" — two
// people correcting at once cannot both write the same change twice.
export async function adjustItemQty(
    session: ServerSession,
    shopId: string,
    itemId: string,
    newQty: number,
    reason?: string,
): Promise<{ ok: true; before: number; after: number; delta: number } | InventoryError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!itemId) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };
    if (!Number.isFinite(newQty) || newQty < 0) return { ok: false, error: say('inv.err.qty', 'الكمية مش بالسالب.') };

    const answer = await rpc<{
        item_id?: string;
        before?: number | string | null;
        after?: number | string | null;
        delta?: number | string | null;
    }>('adjust_item', { p_item: itemId, p_new_qty: Math.round(newQty), p_reason: (reason || '').trim() || null }, session);
    if ('error' in answer) return answer;

    const body = answer.data || {};
    return {
        ok: true,
        before: Number(body.before) || 0,
        after: Number(body.after) || 0,
        delta: Number(body.delta) || 0,
    };
}

// One movement, of any source the owner is allowed to write. The trigger on
// inventory_moves is what changes the count.
export async function addStockMove(
    session: ServerSession,
    shopId: string,
    itemId: string,
    qtyDelta: number,
    source: MoveSource,
    reason?: string,
    // When the movement happened, in ms. The counter sends nothing and the server
    // stamps "now"; a row replayed from the queue sends the minute the shop wrote
    // it, so the shelf's history keeps its order and a retry is recognisable.
    occurredAt?: number,
): Promise<{ ok: true; id: string } | InventoryError> {
    if (!shopId) return { ok: false, error: say('inv.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    if (!itemId) return { ok: false, error: say('inv.err.not_found', 'الصنف ده مش موجود.') };
    const delta = Math.round(qtyDelta);
    if (!Number.isFinite(delta) || delta === 0) {
        // qty_delta has a CHECK (qty_delta <> 0) on the table; say it in a sentence.
        return { ok: false, error: say('inv.err.zero', 'الحركة بصفر مالهاش معنى.') };
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/inventory_moves`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify({
                shop_id: shopId,
                item_id: itemId,
                qty_delta: delta,
                source,
                reason: (reason || '').trim() || null,
                occurred_at: new Date(occurredAt || Date.now()).toISOString(),
            }),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as { id: string }[];
        if (!rows[0]) return { ok: false, error: say('inv.err.move', 'حركة المخزون ماتسجلتش. جرب تاني.') };
        return { ok: true, id: rows[0].id };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- the device's item, on the server ----------

// The one call a screen needs before it can put an item on a sale: give me the
// server's uuid for this item. Matched by sku first (that is what a shop types to
// tell two similar items apart), then by name, and uploaded once when it is not
// there yet — the same shape as the customer and staff sync.
export async function resolveItemId(
    session: ServerSession,
    shopId: string,
    local: LocalItem,
): Promise<{ ok: true; id: string } | InventoryError> {
    const name = (local.name || '').trim();
    if (name.length < 2) return { ok: false, error: say('inv.err.name', 'اكتب اسم الصنف.') };
    const head = headers(session);

    try {
        const sku = (local.sku || '').trim();
        if (sku) {
            const bySku = await fetch(
                `${SUPABASE_URL}/rest/v1/inventory_items?select=id,name&shop_id=eq.${shopId}&sku=eq.${encodeURIComponent(sku)}&archived_at=is.null&limit=1`,
                { headers: head },
            );
            if (bySku.ok) {
                const rows = (await bySku.json()) as { id: string }[];
                if (rows[0]) {
                    mapItem(local.id, rows[0].id);
                    return { ok: true, id: rows[0].id };
                }
            }
            // A stopped item keeps its SKU, and the unique index does not care that
            // it is archived: creating a second one would fail on a name the
            // shopkeeper never sees. Say which item is holding it instead.
            const stoppedRes = await fetch(
                `${SUPABASE_URL}/rest/v1/inventory_items?select=id,name&shop_id=eq.${shopId}&sku=eq.${encodeURIComponent(sku)}&archived_at=not.is.null&limit=1`,
                { headers: head },
            );
            if (stoppedRes.ok) {
                const stopped = (await stoppedRes.json()) as { id: string; name: string | null }[];
                if (stopped[0]) {
                    return {
                        ok: false,
                        error: say('inv.err.sku_stopped', 'كود الصنف {sku} على صنف متوقف ({name}). رجّعه من الأرشيف أو استخدم كود تاني.', {
                            sku,
                            name: (stopped[0].name || '').trim() || say('lib.err.someone', 'صنف تاني'),
                        }),
                    };
                }
            }
        }

        const byName = await fetch(
            `${SUPABASE_URL}/rest/v1/inventory_items?select=id&shop_id=eq.${shopId}&name=eq.${encodeURIComponent(name)}&archived_at=is.null&limit=1`,
            { headers: head },
        );
        if (byName.ok) {
            const rows = (await byName.json()) as { id: string }[];
            if (rows[0]) {
                mapItem(local.id, rows[0].id);
                return { ok: true, id: rows[0].id };
            }
        }

        const created = await createItem(session, shopId, {
            name,
            price: Number(local.price) || 0,
            qty: Math.max(0, Math.round(local.qty || 0)),
            sku: local.sku,
            minQty: local.minQty,
        });
        if ('error' in created) return created;
        mapItem(local.id, created.id);
        return { ok: true, id: created.id };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}
