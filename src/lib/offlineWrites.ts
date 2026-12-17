// كل اللي المحل بيكتبه أوفلاين وغير الفاتورة والخزينة والوردية وسجلات المحل:
// ملاحظة، صنف جديد، سعر، حركة مخزون، اسم عميل ورقمه، موظف ومرتبه.
//
// الملف ده فيه نصين لكل واحد منهم: يحط الصف في نفس الطابور الدائم اللي الكاشير
// بيستعمله، ويترفع بيه بالترتيب أول ما النت يرجع. مفيش طابور تاني هنا.
//
// كل رفع آمن إنه يتنفذ مرتين: إما السيرفر بيتسأل الصف ده موجود ولا لأ، أو الطلب
// شايل معرّف السيرفر بيعرفه (زي p_id في الصنف). الصف اللي السيرفر رفضه بيفضل
// معلّم «مرفوض» ومكتوب جنبه السبب بكلام المحل، مش بيتبعت تاني لوحده.

import { SUPABASE_KEY, SUPABASE_URL, liveSession, storedSession } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { enqueueWork } from './workQueue';
import type {
    QueuedCustomerPatch,
    QueuedItemCreate,
    QueuedItemPatch,
    QueuedNote,
    QueuedStaffSave,
    QueuedStockMove,
    QueuedVoid,
    Work,
} from './workQueue';
import { addStockMove, createItem, mapItem, resolveItemId } from './inventoryApi';
import { mapStaff, resolveStaffId } from './staffSync';
import { createNote } from './notesApi';
import { reverseInvoice } from './deliveryApi';
import { markReversed, serverInvoiceId } from '../serverInvoices';
import { flushQueue, linkedShop, newSaleId } from './sync';

type Answer = { ok: true } | { ok: false; error: string; retry?: boolean; code?: string };

const NO_NET = () => say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

function retryable(status: number): boolean {
    return status >= 500 || [401, 404, 408, 425, 429].includes(status);
}

// The server's own Arabic sentence is the one that says what to do; an English
// one is a name for us, so it becomes a short sentence with the code.
function sentence(text: string, status: number): string {
    try {
        const body = JSON.parse(text) as { message?: string };
        if (body.message && /[\u0600-\u06FF]/.test(body.message)) return body.message;
    } catch {
        // مش JSON: مفيش جملة
    }
    return say('lib.err.code', 'كود {code}', { code: num(status) });
}

// ---------- الملاحظات اللي اترفعت ----------
//
// الملاحظة اللي بتتكتب أوفلاين بتتعمل على السيرفر بمعرّف الجهاز (local_id)،
// وسطر السيرفر بياخد معرّف تاني. الخريطة دي بتقول للسكرين إن الملاحظة اللي على
// الجهاز وصلت، فمايحاولش يرفعها تاني ويعمل نسخة مكررة على الشاشة.
const NOTE_MAP_KEY = 'notqa.notes.uploaded.v1';

export function uploadedNotes(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(NOTE_MAP_KEY);
        const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function markNoteUploaded(localId: string, serverId: string) {
    if (!localId || !serverId) return;
    try {
        const map = uploadedNotes();
        map[localId] = serverId;
        window.localStorage.setItem(NOTE_MAP_KEY, JSON.stringify(map));
    } catch {
        // التخزين مقفول: الملاحظة على السيرفر، والسطر المحلي ممكن يتكرر للزيارة دي
    }
}

// ---------- putting a row in the queue ----------

function scope(): { shop: string; user?: string } | null {
    const shop = linkedShop();
    if (!shop) return null;
    return { shop, user: storedSession()?.user.id };
}

function push(data: Parameters<typeof enqueueWork>[0], at: number): boolean {
    const where = scope();
    if (!where) return false;
    const row = enqueueWork(data, newSaleId(), where.shop, where.user, at);
    if (!row) return false;
    // The row is safe on the device now; asking the server straight away means a
    // connected shop never sees it waiting.
    void liveSession().then((session) => session && flushQueue(session)).catch(() => { /* still queued */ });
    return true;
}

export function queueInvoiceVoid(input: QueuedVoid): boolean {
    return push({ kind: 'invoice_void', void: input }, input.at);
}

export function queueNoteUpload(input: QueuedNote): boolean {
    return push({ kind: 'note_create', note: input }, Date.now());
}

export function queueItemCreate(input: QueuedItemCreate): boolean {
    return push({ kind: 'item_create', item: input }, Date.now());
}

export function queueItemPatch(input: QueuedItemPatch): boolean {
    return push({ kind: 'item_patch', item: input }, Date.now());
}

export function queueCustomerPatch(input: QueuedCustomerPatch): boolean {
    return push({ kind: 'customer_patch', customer: input }, Date.now());
}

export function queueStockMove(input: QueuedStockMove): boolean {
    return push({ kind: 'stock_move', move: input }, input.occurredAt);
}

export function queueStaffSave(input: QueuedStaffSave): boolean {
    return push({ kind: 'staff_save', staff: input }, Date.now());
}

// A money movement that came with something else (a stock purchase): the same
// cash row the treasury writes, with the device's own id so a retry cannot
// record it twice.
export function queueCashRow(input: { shopId: string; kind: 'purchase'; amount: number; note: string; localId: string; at: number }): boolean {
    const where = scope();
    if (!where) return false;
    const row = enqueueWork(
        { kind: 'cash', cash: { shopId: where.shop, kind: input.kind, amount: input.amount, note: input.note, localId: input.localId, occurredAt: input.at } },
        input.localId,
        where.shop,
        where.user,
        input.at,
    );
    if (!row) return false;
    void liveSession().then((session) => session && flushQueue(session)).catch(() => { /* still queued */ });
    return true;
}

// ---------- replaying one row ----------
//
// Returns null for a row that is not this file's business (a sale, a cash entry,
// a shift, a book row), so the drain in sync.ts keeps owning those.

export async function replayOfflineWork(session: ServerSession, shop: string, row: Work): Promise<Answer | null> {
    if (row.kind === 'invoice_void') return replayVoid(session, shop, row.void);
    if (row.kind === 'note_create') return replayNote(session, shop, row.note);
    if (row.kind === 'item_create') return replayItemCreate(session, shop, row.item);
    if (row.kind === 'item_patch') return replayItemPatch(session, shop, row.item);
    if (row.kind === 'customer_patch') return replayCustomer(session, shop, row.customer);
    if (row.kind === 'stock_move') return replayStockMove(session, shop, row.move);
    if (row.kind === 'staff_save') return replayStaff(session, shop, row.staff);
    return null;
}

// ---------- a receipt the counter voided ----------
//
// The device already reversed the points, the drawer and the shelf. This is the
// same reversal on the server, through the one function that does it there
// (reverse_invoice), so the shop's server books stop carrying a sale it thinks
// it cancelled.
//
// The invoice on the server is the id the sale was uploaded with (p_id), kept on
// the device when the sale was queued. A receipt that never reached the server
// has nothing to reverse: the row is refused with a sentence that says so.
async function replayVoid(session: ServerSession, shop: string, row: QueuedVoid): Promise<Answer> {
    const serverId = row.serverInvoiceId || serverInvoiceId(row.localInvoiceId);
    if (!serverId) {
        return { ok: false, retry: false, error: say('work.err.void_unlinked', 'الفاتورة دي مالهاش فاتورة على السيرفر، فالإلغاء مش هيوصل هناك. راجع عداد العمليات.') };
    }
    const head = headers(session);
    try {
        // Asked first: a second attempt after a dropped answer must not reverse
        // the same receipt twice, and the function itself refuses a repeat.
        const read = await fetch(`${SUPABASE_URL}/rest/v1/invoices?id=eq.${serverId}&select=status`, { headers: head });
        if (!read.ok) {
            return { ok: false, retry: retryable(read.status), error: sentence(await read.text(), read.status) };
        }
        const rows = (await read.json()) as { status?: string | null }[];
        if (!rows[0]) {
            return { ok: false, retry: false, error: say('work.err.void_missing', 'الفاتورة دي مش موجودة على السيرفر. راجع عداد العمليات.') };
        }
        const status = String(rows[0].status || '').toLowerCase();
        if (['void', 'reversed', 'cancelled', 'canceled'].includes(status)) {
            markReversed(row.localInvoiceId);
            return { ok: true };
        }
        const answer = await reverseInvoice(session, serverId, row.reason, row.at);
        if ('error' in answer) {
            // Already reversed on the server: the shop's books are where they
            // should be, so the row has done its job.
            if (/مرتجع/.test(answer.error)) {
                markReversed(row.localInvoiceId);
                return { ok: true };
            }
            return { ok: false, retry: answer.retry !== false, error: answer.error };
        }
        markReversed(row.localInvoiceId);
        return { ok: true };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}

// ---------- a note written with no signal ----------
async function replayNote(session: ServerSession, shop: string, note: QueuedNote): Promise<Answer> {
    const head = headers(session);
    try {
        const seen = await fetch(
            `${SUPABASE_URL}/rest/v1/shop_notes?select=id&shop_id=eq.${shop}&local_id=eq.${encodeURIComponent(note.localId)}&limit=1`,
            { headers: head },
        );
        if (!seen.ok) {
            return { ok: false, retry: retryable(seen.status), error: sentence(await seen.text(), seen.status) };
        }
        const rows = (await seen.json()) as { id: string }[];
        if (rows[0]) {
            markNoteUploaded(note.localId, rows[0].id);
            return { ok: true };
        }
        const created = await createNote(session, {
            shopId: shop,
            text: note.text,
            target: note.target,
            ref: note.ref,
            refName: note.refName,
            due: note.due,
            visibility: note.visibility,
            by: note.by,
            localId: note.localId,
        });
        if ('error' in created) {
            if (created.code === '23505') return { ok: true };
            return { ok: false, retry: created.retry !== false, error: created.error };
        }
        markNoteUploaded(note.localId, created.note.id);
        return { ok: true };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}

// ---------- a new item ----------
async function replayItemCreate(session: ServerSession, shop: string, item: QueuedItemCreate): Promise<Answer> {
    // The row id is the device's own uuid, and create_item answers with the same
    // item when it is asked twice, so a retry cannot make a second product.
    const created = await createItem(session, shop, {
        id: item.serverId,
        name: item.name,
        price: item.price,
        qty: item.qty,
        sku: item.sku,
        minQty: item.minQty,
    });
    if ('error' in created) return { ok: false, retry: created.retry !== false, error: created.error };
    mapItem(item.localId, created.id);
    return { ok: true };
}

async function patchItem(session: ServerSession, shop: string, itemId: string, patch: QueuedItemPatch['patch']): Promise<Answer> {
    const body: Record<string, unknown> = {};
    if (patch.name !== undefined) body.name = patch.name;
    if (patch.price !== undefined) body.price = patch.price;
    if (patch.minQty !== undefined) body.min_qty = patch.minQty;
    if (Object.keys(body).length === 0) return { ok: true };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/inventory_items?id=eq.${itemId}&shop_id=eq.${shop}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify(body),
        });
        if (response.ok) return { ok: true };
        return { ok: false, retry: retryable(response.status), error: sentence(await response.text(), response.status) };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}

async function replayItemPatch(session: ServerSession, shop: string, item: QueuedItemPatch): Promise<Answer> {
    // The item on the server is found the way the counter finds it: the code
    // first, then the name. One that never reached the server is made there with
    // the values on the device, then corrected.
    const found = await resolveItemId(session, shop, item.local);
    if ('error' in found) return { ok: false, retry: found.retry !== false, error: found.error };
    return patchItem(session, shop, found.id, item.patch);
}

// ---------- a customer's name and phone ----------
//
// The card code is the identity. The row is looked up by that code only: the
// phone is what changed, so it cannot be part of the question. A row that
// belongs to somebody else (a different phone and a different name from the one
// this device had before the edit) is not ours to overwrite.
async function replayCustomer(session: ServerSession, shop: string, row: QueuedCustomerPatch): Promise<Answer> {
    const head = headers(session);
    const code = row.local.code.trim().toUpperCase();
    try {
        const found = await fetch(
            `${SUPABASE_URL}/rest/v1/customers?select=id,name,phone&shop_id=eq.${shop}&archived_at=is.null&code=eq.${encodeURIComponent(code)}&limit=1`,
            { headers: head },
        );
        if (!found.ok) return { ok: false, retry: retryable(found.status), error: sentence(await found.text(), found.status) };
        const rows = (await found.json()) as { id: string; name: string | null; phone: string | null }[];
        const digits = (value: string | null) => (value || '').replace(/\D/g, '');
        let serverId = '';
        if (rows[0]) {
            const samePhone = digits(rows[0].phone) === digits(row.previous.phone);
            const sameName = (rows[0].name || '').trim() === (row.previous.name || '').trim();
            if (!samePhone && !sameName) {
                return {
                    ok: false,
                    retry: false,
                    error: say('lib.err.code_other', 'الكود {code} مستخدم لعميل تاني في المحل ({name}). اطبع كارت بكود تاني.', {
                        code,
                        name: (rows[0].name || '').trim() || say('lib.err.someone', 'عميل تاني'),
                    }),
                };
            }
            serverId = rows[0].id;
        } else {
            // Never reached the server: the card is made there with the values the
            // shop has now, which is the same person with the corrected details.
            const created = await fetch(`${SUPABASE_URL}/rest/v1/customers`, {
                method: 'POST',
                headers: { ...head, Prefer: 'return=representation' },
                body: JSON.stringify({ shop_id: shop, name: row.local.name, phone: row.local.phone, code }),
            });
            const text = await created.text();
            if (!created.ok) return { ok: false, retry: retryable(created.status), error: sentence(text, created.status) };
            const made = (text ? JSON.parse(text) : []) as { id: string }[];
            if (!made[0]) return { ok: false, retry: true, error: say('lib.err.new_customer', 'السيرفر مرجّعش العميل الجديد.') };
            serverId = made[0].id;
        }

        const body: Record<string, unknown> = {};
        if (row.patch.name !== undefined) body.name = row.patch.name;
        if (row.patch.phone !== undefined) body.phone = row.patch.phone;
        if (Object.keys(body).length === 0) return { ok: true };
        const patched = await fetch(`${SUPABASE_URL}/rest/v1/customers?id=eq.${serverId}&shop_id=eq.${shop}`, {
            method: 'PATCH',
            headers: { ...head, Prefer: 'return=minimal' },
            body: JSON.stringify(body),
        });
        if (!patched.ok) return { ok: false, retry: retryable(patched.status), error: sentence(await patched.text(), patched.status) };
        return { ok: true };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}

// ---------- stock bought or taken out ----------
//
// The movement on the server is the same movement the device wrote, at the same
// minute, so the shelf on the server equals its history. The item is found by
// code then name; one that never reached the server is made there at the count
// it had *before* this movement, so the movement is not counted twice.
async function replayStockMove(session: ServerSession, shop: string, move: QueuedStockMove): Promise<Answer> {
    const head = headers(session);
    try {
        let itemId = '';
        const sku = (move.local.sku || '').trim();
        const ask = async (filter: string) => {
            const response = await fetch(`${SUPABASE_URL}/rest/v1/inventory_items?select=id&shop_id=eq.${shop}&archived_at=is.null&${filter}&limit=1`, { headers: head });
            if (!response.ok) throw new Error(`${response.status}`);
            const rows = (await response.json()) as { id: string }[];
            return rows[0]?.id || '';
        };
        if (sku) itemId = await ask(`sku=eq.${encodeURIComponent(sku)}`);
        if (!itemId) itemId = await ask(`name=eq.${encodeURIComponent(move.local.name.trim())}`);
        if (!itemId) {
            const created = await createItem(session, shop, {
                id: move.itemId,
                name: move.local.name,
                price: move.local.price,
                qty: Math.max(0, move.beforeQty),
                sku: move.local.sku,
                minQty: move.local.minQty,
            });
            if ('error' in created) return { ok: false, retry: created.retry !== false, error: created.error };
            itemId = created.id;
        }
        mapItem(move.local.id, itemId);

        // The same movement, at the same moment, already there: a dropped answer
        // is not a reason to move the shelf twice.
        const occurred = new Date(move.occurredAt).toISOString();
        const seen = await fetch(
            `${SUPABASE_URL}/rest/v1/inventory_moves?select=id&shop_id=eq.${shop}&item_id=eq.${itemId}&qty_delta=eq.${move.delta}&occurred_at=eq.${encodeURIComponent(occurred)}&limit=1`,
            { headers: head },
        );
        if (!seen.ok) return { ok: false, retry: retryable(seen.status), error: sentence(await seen.text(), seen.status) };
        const rows = (await seen.json()) as { id: string }[];
        if (rows[0]) return { ok: true };

        const added = await addStockMove(session, shop, itemId, move.delta, move.source, move.reason, move.occurredAt);
        if ('error' in added) return { ok: false, retry: added.retry !== false, error: added.error };
        return { ok: true };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}

// ---------- a staff member, and their salary ----------
//
// A staff member the shop added with no signal has no row on the server yet.
// resolveStaffId makes it once (matching by phone, then name, so two devices do
// not make two people) and the salary, the shift and the job are written on that
// same row. Every field is a value, not a delta, so replaying it changes nothing
// the second time.
async function replayStaff(session: ServerSession, shop: string, save: QueuedStaffSave): Promise<Answer> {
    let staffId = UUID.test(save.staff.id) ? save.staff.id : '';
    if (!staffId) {
        const resolved = await resolveStaffId(session, shop, save.staff);
        if ('error' in resolved) return { ok: false, retry: resolved.retry !== false, error: resolved.error };
        staffId = resolved.id;
        mapStaff(save.staff.id, staffId);
    }
    const body: Record<string, unknown> = {};
    if (save.patch.salary !== undefined) body.salary = save.patch.salary;
    if (save.patch.job !== undefined) body.job = save.patch.job;
    if (save.patch.shiftStart !== undefined) body.shift_start = save.patch.shiftStart || null;
    if (save.patch.shiftEnd !== undefined) body.shift_end = save.patch.shiftEnd || null;
    if (save.patch.active !== undefined) body.active = save.patch.active;
    if (Object.keys(body).length === 0) return { ok: true };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/staff?id=eq.${staffId}&shop_id=eq.${shop}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify(body),
        });
        if (response.ok) return { ok: true };
        return { ok: false, retry: retryable(response.status), error: sentence(await response.text(), response.status) };
    } catch {
        return { ok: false, retry: true, error: NO_NET() };
    }
}
