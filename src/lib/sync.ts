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

import { SUPABASE_KEY, SUPABASE_URL, liveSession, loadProfile, storedSession } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import { duplicateMessage, isDuplicate } from './dup';
import { rememberInvoiceNumber } from './invoiceNumbers';

import { affectsDrawer, allWork, belongsToWork, enqueueWork, removeWork, updateWork } from './workQueue';
import { pushCashEntry } from './cashApi';
import { replayBookOperation } from './shopBooksApi';
import { replayOfflineWork } from './offlineWrites';
import { replayShift } from './shiftsApi';
const LINK_KEY = 'notqa.supa.shop.v1';
const CUSTOMER_MAP_KEY = 'notqa.supa.customers.v1';
const ARCHIVE_KEY = 'notqa.supa.archive.v1';
const CUSTOMER_QUEUE_KEY = 'notqa.supa.customers.queue.v1';

export type QueuedSale = {
    // The id sent as p_id. Chosen once, kept until the server accepts it.
    id: string;
    localInvoiceId: string;
    shopId: string;
    customerId: string | null;
    // The device's own customer, when the sale has one. The server needs its own
    // row and its own uuid, so the sale waits until that customer exists there
    // rather than going through without them (a sale with no customer earns no
    // points and belongs to nobody).
    localCustomer?: { id: string; name: string; phone: string; code: string } | null;
    discount: number;
    paymentMethod: string;
    notes?: string;
    lines: { item_id: string | null; description: string; qty: number; unit_price: number; unit_cost?: number | null; position: number }[];
    paid: number;
    // مكافأة العميل اللي بتتخصم مع الفاتورة على السيرفر (`create_invoice_redeem`).
    reward?: string;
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

// The shop this device belongs to, discovered instead of assumed.
//
// A device that signed in with a server account has the shop on the account, but
// nothing on the device said which one: the server tab was the only place that
// wrote the link, so a fresh browser opened the offers tab, found no shop id, and
// said the account had no branch yet. Here the memberships are read from the
// server and one shop on the account is linked. With more than one shop nothing
// is guessed: the cashier's own pick on the server tab stays the answer.
export async function ensureLinkedShop(session: ServerSession): Promise<string | null> {
    const already = linkedShop();
    if (already) return already;
    const profile = await loadProfile(session);
    if ('error' in profile) return null;
    const shops = profile.shops.filter((shop) => shop.id);
    if (shops.length !== 1) return null;
    linkShop(shops[0].id);
    return shops[0].id;
}

// The shop this device opened by itself, once, for a server account. Without it
// the same account would open a second empty shop every time somebody signs out
// and back in: the device remembers that it already did this for that shop.
const OPENED_KEY = 'notqa.autoopen.v1';

// Both ids, because the two are different things: the server's shop and the
// book this device made for it. The pair is what lets a sign-out and a new
// sign-in land back in the same book instead of opening a second empty one.
export type AutoOpened = { server: string; local: string };

// A sign-out the person meant. The auto-open below exists so a fresh device does
// not stop on the sign-in screen; without this mark it would also undo a real
// sign-out, because the server session is still valid and the shop is still
// remembered. Cleared only by signing in to the server again on purpose.
const SIGNED_OUT_KEY = 'notqa.signedout.v1';

export function signedOutShop(): string | null {
    const value = read<string | null>(SIGNED_OUT_KEY, null);
    return typeof value === 'string' && value.length > 0 ? value : null;
}

export function markSignedOut(serverShopId: string) {
    write(SIGNED_OUT_KEY, serverShopId);
}

export function clearSignedOut() {
    try {
        window.localStorage.removeItem(SIGNED_OUT_KEY);
    } catch {
        // storage blocked: nothing to clear
    }
}

export function autoOpenedShop(): AutoOpened | null {
    const value = read<AutoOpened | null>(OPENED_KEY, null);
    if (!value || typeof value !== 'object') return null;
    return value.server && value.local ? value : null;
}

export function markAutoOpened(serverShopId: string, localShopId: string) {
    write(OPENED_KEY, { server: serverShopId, local: localShopId });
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
    const shop = linkedShop();
    const user = storedSession()?.user.id;
    return allWork().flatMap((row) => row.kind === 'sale' && row.state === 'pending' && shop && belongsToWork(row, shop, user) ? [{ ...row.sale, lastError: row.error }] : []);
}

export function saleUploadProblem(localInvoiceId: string): string | undefined {
    const shop = linkedShop();
    const user = storedSession()?.user.id;
    return shop ? allWork().find((row) => row.kind === 'sale' && row.sale.localInvoiceId === localInvoiceId && row.state === 'refused' && belongsToWork(row, shop, user))?.error : undefined;
}

// local customer id -> server customer uuid, kept on the device so the lookup
// happens once per customer, not once per sale.
export function customerMap(): Record<string, string> {
    return read<Record<string, string>>(CUSTOMER_MAP_KEY, {});
}

export function mapCustomer(localId: string, serverId: string) {
    const map = customerMap();
    map[localId] = serverId;
    write(CUSTOMER_MAP_KEY, map);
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

export function queueSale(sale: Omit<QueuedSale, 'id' | 'queuedAt'> & { id?: string }): QueuedSale | null {
    const row: QueuedSale = { ...sale, id: sale.id || newSaleId(), queuedAt: Date.now() };
    return enqueueWork({ kind: 'sale', sale: row }, row.id, row.shopId, storedSession()?.user.id, row.queuedAt) ? row : null;
}

// Put this phone's code on an existing server row. A code already taken by
// another customer is not ours to steal, so that comes back as a plain sentence.
async function moveCode(
    session: ServerSession,
    serverId: string,
    code: string,
    headers: Record<string, string>,
): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/customers?id=eq.${serverId}`, {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({ code: code.trim().toUpperCase() }),
        });
        if (response.ok) return { ok: true };
        const text = await response.text();
        let message = say('lib.err.code', 'كود {code}', { code: num(response.status) });
        try {
            const body = JSON.parse(text) as { message?: string; code?: string };
            if (body.code === '23505') return { ok: false, error: duplicateMessage(text) };
            if (body.message) message = body.message;
        } catch {
            // keep the code
        }
        return { ok: false, error: message };
    } catch {
        return { ok: false, error: say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر') };
    }
}

// Two rows are the same person when the phone matches. A name alone is weaker, so
// it only decides when one of the two has no phone to compare.
function samePerson(server: { name: string | null; phone: string | null }, local: { name: string; phone: string }): boolean {
    const digits = (value: string | null) => (value || '').replace(/\D/g, '');
    const serverPhone = digits(server.phone);
    const localPhone = digits(local.phone);
    if (serverPhone && localPhone) return serverPhone === localPhone;
    const a = (server.name || '').trim().replace(/\s+/g, ' ');
    const b = (local.name || '').trim().replace(/\s+/g, ' ');
    return a.length > 0 && a === b;
}

// Find the customer on the server, or create them there, and remember the id.
// Matching is by card code first (that is what the counter uses), then by phone.
export async function resolveCustomer(
    session: ServerSession,
    shopId: string,
    local: { id: string; name: string; phone: string; code: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string; retry?: boolean }> {
    // The card code is the answer, asked fresh every time. The device's own map of
    // "local id -> server uuid" is a cache, and a cache goes stale the moment a
    // customer is deleted: the old uuid still looks real, and a write sent to it
    // lands on the archived row. So the map is never read here. It is still
    // written, because the shop's own screens use it to match plans to a
    // customer, and a fresh answer makes it heal.
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
    try {
        // Two questions, in this order, and each one on its own: the code is the
        // identity, the phone is only a way to recognise somebody who is already
        // there. One combined query would answer with whichever row it liked.
        //
        // Only a live customer counts either way. A row the shop deleted keeps its
        // history, not its place in line.
        const wanted = local.code.trim().toUpperCase();
        const codeUrl = `${SUPABASE_URL}/rest/v1/customers?select=id,code,name,phone&shop_id=eq.${shopId}&archived_at=is.null&code=eq.${encodeURIComponent(wanted)}&limit=1`;
        const byCodeRes = await fetch(codeUrl, { headers });
        if (byCodeRes.ok) {
            const byCode = (await byCodeRes.json()) as { id: string; name: string | null; phone: string | null }[];
            if (byCode[0]) {
                // A live card with this code belongs to somebody. Linking blindly
                // would put this person's sales on the other person's card, so the
                // phone decides: same phone is the same person, anything else stops.
                if (!samePerson(byCode[0], local)) {
                    return {
                        ok: false,
                        retry: false,
                        error: say('lib.err.code_other', 'الكود {code} مستخدم لعميل تاني في المحل ({name}). اطبع كارت بكود تاني.', {
                            code: wanted,
                            name: (byCode[0].name || '').trim() || say('lib.err.someone', 'عميل تاني'),
                        }),
                    };
                }
                mapCustomer(local.id, byCode[0].id);
                return { ok: true, id: byCode[0].id };
            }
        }

        // The code can also be sitting on a card the shop stopped. The unique index
        // on the code does not care that the row is archived, so the insert would
        // fail with an English constraint name — and choosing between "bring the
        // old card back" and "print a new code" is the shopkeeper's call, not this
        // function's. It stops and says which of the two it is looking at.
        const stoppedUrl = `${SUPABASE_URL}/rest/v1/customers?select=id,name&shop_id=eq.${shopId}&archived_at=not.is.null&code=eq.${encodeURIComponent(wanted)}&limit=1`;
        const stoppedRes = await fetch(stoppedUrl, { headers });
        if (stoppedRes.ok) {
            const stopped = (await stoppedRes.json()) as { id: string; name: string | null }[];
            if (stopped[0]) {
                return {
                    ok: false,
                    retry: false,
                    error: say('lib.err.code_stopped', 'الكود {code} على كارت متوقف ({name}). رجّع الكارت من الأرشيف، أو اطبع كارت بكود جديد.', {
                        code: wanted,
                        name: (stopped[0].name || '').trim() || say('lib.err.someone', 'عميل تاني'),
                    }),
                };
            }
        }
        const phoneUrl = `${SUPABASE_URL}/rest/v1/customers?select=id&shop_id=eq.${shopId}&archived_at=is.null&phone=eq.${encodeURIComponent(local.phone)}&limit=1`;
        const byPhoneRes = await fetch(phoneUrl, { headers });
        if (byPhoneRes.ok) {
            const byPhone = (await byPhoneRes.json()) as { id: string }[];
            if (byPhone[0]) {
                // Same person, different code: the row on the server carries an
                // older code, and the card in the customer's hand carries the one
                // this phone made. The card is what the counter and the customer's
                // own page use, so the server's code is brought in line with it —
                // otherwise the customer holds a card the server never heard of.
                const moved = await moveCode(session, byPhone[0].id, local.code, headers);
                if ('error' in moved) return { ok: false, error: moved.error };
                mapCustomer(local.id, byPhone[0].id);
                return { ok: true, id: byPhone[0].id };
            }
        }
        const created = await fetch(`${SUPABASE_URL}/rest/v1/customers`, {
            method: 'POST',
            headers: { ...headers, Prefer: 'return=representation' },
            body: JSON.stringify({ shop_id: shopId, name: local.name, phone: local.phone, code: local.code }),
        });
        if (!created.ok) {
            const text = await created.text();
            if (isDuplicate(created.status, text)) return { ok: false, error: duplicateMessage(text), retry: false };
            let message = say('lib.err.code', 'كود {code}', { code: num(created.status) });
            try {
                const body = JSON.parse(text) as { message?: string };
                // The database's own sentences are Arabic and already say what to do;
                // an English one is a name for us, not for the shopkeeper.
                if (body.message && /[\u0600-\u06FF]/.test(body.message)) message = body.message;
            } catch {
                // keep the code
            }
            return { ok: false, error: message, retry: retryStatus(created.status) };
        }
        const rows = (await created.json()) as { id: string }[];
        if (!rows[0]) return { ok: false, error: say('lib.err.new_customer', 'السيرفر مرجّعش العميل الجديد.') };
        mapCustomer(local.id, rows[0].id);
        return { ok: true, id: rows[0].id };
    } catch {
        return { ok: false, error: say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر') };
    }
}


// ---------- the invoice number belongs to the server ----------
//
// One counter per shop on the server, not one per device: two devices making
// `INV-0001` in the same shop is how the returns and the books stop matching.
// The device still writes the sale first (the cashier never waits on the
// network); the number arrives with the upload and is shown as «معلّق» until it
// does. `create_invoice_v2` is the one that answers with the number; while it is
// not on the database yet, the old function is used and the number stays pending.
function invoiceNumberIn(text: string): string {
    try {
        const body = JSON.parse(text) as unknown;
        const row = Array.isArray(body) ? body[0] : body;
        if (typeof row === 'string') return row.trim();
        if (typeof row === 'number') return String(row);
        if (row && typeof row === 'object') {
            const record = row as { number?: unknown; invoice_number?: unknown };
            const value = record.number ?? record.invoice_number ?? '';
            const text = String(value === null || value === undefined ? '' : value).trim();
            return text === '0' ? '' : text;
        }
    } catch {
        // مش JSON — مفيش رقم
    }
    return '';
}

async function pushInvoice(
    session: ServerSession,
    row: QueuedSale,
    customerId: string | null,
): Promise<{ ok: true } | { ok: false; error: string; retry: boolean }> {
    const headers = {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
    };
    const args: Record<string, unknown> = {
        p_id: row.id,
        p_shop: row.shopId,
        p_customer: customerId,
        p_number: '',
        p_discount: row.discount,
        p_payment_method: row.paymentMethod,
        p_notes: row.notes || null,
        p_lines: row.lines,
        p_paid: row.paid,
    };
    const call = (fn: string, extra?: Record<string, unknown>) =>
        fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(extra ? { ...args, ...extra } : args),
        });
    // وقت البيع هو وقت ما اتسجل على الجهاز، مش وقت ما الطابور وصله للسيرفر.
    const callAt = (fn: string, extra?: Record<string, unknown>) =>
        call(fn, { p_occurred_at: new Date(row.queuedAt).toISOString(), ...extra });
    // الدالة مش موجودة على القاعدة (نسخة قديمة من السيرفر): مش فشل بيع.
    const absent = (response: Response, text: string) => response.status === 404 || /PGRST202|does not exist/i.test(text);
    const reward = row.reward ? { p_reward: row.reward } : undefined;
    // الأول: الدالة اللي بتاخد وقت البيع من الجهاز. لو لسه ما نزلتش، بنكمل
    // باللي موجودة والفاتورة بتترفع بوقت الرفع زي الأول — أحسن من إن البيع يقف.
    let response = row.reward ? await callAt('create_invoice_redeem_v2', reward) : await callAt('create_invoice_v3');
    let text = await response.text();
    if (!response.ok && absent(response, text)) {
        response = await call(row.reward ? 'create_invoice_redeem' : 'create_invoice_v2', reward);
        text = await response.text();
    }
    // مكافأة؟ الخصم بيتكتب مع الفاتورة في نفس المعاملة على السيرفر. غير كده
    // الفاتورة العادية.
    if (!response.ok && absent(response, text)) {
        if (row.reward) {
            // فاتورة بمكافأة من غير دالة الخصم: مابنحفظهاش من غير الخصم. الصف
            // بيفضل في الطابور وبيترفع لوحده أول ما الدالة تنزل.
            return { ok: false, retry: true, error: say('lib.err.redeem_missing', 'الاستبدال محتاج تحديث صغير على السيرفر. الفاتورة محفوظة على الجهاز وهتترفع لوحدها أول ما ينزل.') };
        }
        response = await call('create_invoice');
        text = await response.text();
    }
    if (!response.ok) {
        let message = say('lib.err.code', 'كود {code}', { code: num(response.status) });
        if (isDuplicate(response.status, text)) {
            message = duplicateMessage(text);
        } else {
            try {
                const parsed = JSON.parse(text) as { message?: string };
                if (parsed && parsed.message && /[\u0600-\u06FF]/.test(parsed.message)) message = parsed.message;
            } catch {
                // keep the status code
            }
        }
        return { ok: false, error: message, retry: retryStatus(response.status) };
    }
    const number = invoiceNumberIn(text);
    if (number) rememberInvoiceNumber(row.localInvoiceId, number);
    return { ok: true };
}

export type FlushResult = { sent: number; failed: number; lastError?: string };

function retryStatus(status: number) {
    return status >= 500 || [401, 404, 408, 425, 429].includes(status);
}

let draining: Promise<FlushResult> | null = null;

async function drainWork(session: ServerSession, shop: string): Promise<FlushResult> {
    const report: FlushResult = { sent: 0, failed: 0 };
    if (linkedShop() !== shop || storedSession()?.user.id !== session.user.id) return report;
    await flushPendingCustomers(session, shop);
    await flushCustomerArchives(session, shop);
    while (linkedShop() === shop && storedSession()?.user.id === session.user.id) {
        const scoped = allWork().filter((row) => row.shopId === shop);
        const row = scoped.find((item) => item.state === 'pending');
        if (!row) break;
        if (!belongsToWork(row, shop, session.user.id)) {
            report.lastError = say('work.other_account', 'في عملية أقدم مستنية الحساب اللي سجلها على الجهاز ده. ادخل بالحساب ده الأول.');
            report.failed++;
            break;
        }
        let answer: { ok: true } | { ok: false; error: string; retry?: boolean; code?: string };
        try {
            if (row.kind === 'sale') {
                const sale = row.sale;
                const customer = sale.localCustomer ? await resolveCustomer(session, shop, sale.localCustomer) : { ok: true as const, id: sale.customerId };
                answer = 'error' in customer
                    ? { ok: false, retry: customer.retry !== false, error: say('lib.err.customer_not_synced', 'العميل لسه مااتعملش على السيرفر: {error}', { error: customer.error }) }
                    : await pushInvoice(session, sale, customer.id);
            } else if (row.kind === 'cash') {
                answer = await pushCashEntry(session, { ...row.cash, localId: row.id });
            } else if (row.kind === 'book') {
                answer = await replayBookOperation(session, shop, row.id, row.book);
            } else if (row.kind === 'close' && scoped.some((item) => item.state === 'refused' && affectsDrawer(item) && (item.id === row.shiftId || row.dependencies?.includes(item.id)))) {
                answer = { ok: false, retry: false, error: say('work.err.close_dependency', 'القفل ماترفعش لأن فيه حركة قبله اترفضت. راجع سجل العمليات المرفوضة قبل قفل الوردية.') };
            } else if (row.kind === 'open' || row.kind === 'close') {
                answer = await replayShift(session, row);
            } else {
                // الملاحظة والصنف وحركة المخزون وتعديل العميل والموظف وإلغاء
                // الفاتورة: كلهم في نفس الطابور ونفس الترتيب، ورفعهم في ملف
                // واحد عشان الـdrain هنا يفضل قايمة واحدة مرتبة.
                answer = (await replayOfflineWork(session, shop, row)) || {
                    ok: false,
                    retry: false,
                    error: say('work.err.unknown_row', 'العملية دي مش معروفة للجهاز ده. راجع عداد العمليات.'),
                };
            }
        } catch {
            answer = { ok: false, retry: true, error: say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر') };
        }
        if (!('error' in answer)) {
            removeWork(row);
            report.sent++;
            continue;
        }
        report.failed++;
        report.lastError = answer.error;
        const retry = answer.retry || ['404', 'PGRST202', '408', '425'].includes(answer.code || '');
        if (!retry || row.error !== answer.error) updateWork({ ...row, state: retry ? 'pending' : 'refused', error: answer.error });
        if (retry) break;
    }
    return report;
}

// Every caller shares this drain. Web Locks also serializes browser tabs.
export function flushQueue(session: ServerSession): Promise<FlushResult> {
    const shop = linkedShop();
    if (draining) return draining;
    if (!shop || (typeof navigator !== 'undefined' && navigator.onLine === false)) return Promise.resolve({ sent: 0, failed: 0 });
    const run = () => drainWork(session, shop);
    draining = Promise.resolve(navigator.locks ? navigator.locks.request('notqa:ordered-work', run) : run()).finally(() => { draining = null; });
    return draining;
}

// ---------- a customer who is added on the phone ----------
//
// The card is the customer's identity, and the code on it is what the customer's
// own page sends when they reserve something. If that code never reaches the
// server, the page answers «الكارت مش معرفوش في المحل ده» for a card the shop
// just printed. So a new customer is put on the server as soon as there is a
// connection, before any sale makes it happen by accident.

function queuedCustomers(): CustomerRef[] {
    return read<CustomerRef[]>(CUSTOMER_QUEUE_KEY, []);
}

function queueCustomer(local: CustomerRef) {
    const rows = queuedCustomers().filter((row) => row.id !== local.id);
    write(CUSTOMER_QUEUE_KEY, [...rows, local]);
}

export function pendingCustomers(): CustomerRef[] {
    return queuedCustomers();
}

export async function flushPendingCustomers(session: ServerSession, shopId: string): Promise<{ sent: number; left: number }> {
    const rows = queuedCustomers();
    if (rows.length === 0) return { sent: 0, left: 0 };
    const left: CustomerRef[] = [];
    let sent = 0;
    for (const row of rows) {
        const answer = await resolveCustomer(session, shopId, row);
        if ('error' in answer) {
            left.push(row);
            continue;
        }
        sent += 1;
    }
    write(CUSTOMER_QUEUE_KEY, left);
    return { sent, left: left.length };
}

export function syncCustomerInBackground(local: CustomerRef): void {
    void (async () => {
        try {
            const session = await liveSession();
            const shopId = linkedShop();
            if (!session || !shopId) {
                queueCustomer(local);
                return;
            }
            const answer = await resolveCustomer(session, shopId, local);
            if ('error' in answer) queueCustomer(local);
        } catch {
            queueCustomer(local);
        }
    })();
}

// ---------- a customer who is deleted on the phone ----------
//
// Deleting a customer is a local act: the phone's list is what the counter sees.
// But the customer's row on the server is what the contracts, the invoices and
// the messages point at, so it has to be put away there too — otherwise the next
// sync brings the customer back, and their instalment plan stays open against
// somebody the shop thinks it deleted.
//
// Archived, not deleted: the history stays whole, and the row is out of every
// live list. A customer who never reached the server is not an error; there is
// simply nothing to put away.

export type CustomerRef = { id: string; name: string; phone: string; code: string };

// A code the app can never make: every code it prints comes from an alphabet
// without Z, so a freed code can never be handed to a new customer by accident.
// The two characters after it come from the row's own id, so two archived
// customers in one shop do not fight over the same placeholder.
function freedCode(serverId: string, attempt: number): string {
    const hex = serverId.replace(/-/g, '').toUpperCase();
    const start = (attempt * 2) % Math.max(2, hex.length - 2);
    return `ZZ${hex.slice(start, start + 2).padEnd(2, 'Z')}`;
}

export async function archiveCustomer(
    session: ServerSession,
    shopId: string,
    local: CustomerRef,
): Promise<{ ok: true; archived: boolean } | { ok: false; error: string }> {
    const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
    try {
        // Asked fresh, never from the device's map: a stale uuid here would
        // archive the wrong row, or archive one twice.
        const byCodeUrl = `${SUPABASE_URL}/rest/v1/customers?select=id&shop_id=eq.${shopId}&code=eq.${encodeURIComponent(local.code.trim().toUpperCase())}&limit=1`;
        const byCode = await fetch(byCodeUrl, { headers });
        if (!byCode.ok) return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(byCode.status) }) };
        const coded = (await byCode.json()) as { id: string }[];
        let serverId = coded[0] ? coded[0].id : '';
        if (!serverId) {
            // The code is gone already (archived once, or never reached the
            // server), so the phone is the last chance — among live rows only.
            const byPhoneUrl = `${SUPABASE_URL}/rest/v1/customers?select=id&shop_id=eq.${shopId}&archived_at=is.null&phone=eq.${encodeURIComponent(local.phone)}&limit=1`;
            const byPhone = await fetch(byPhoneUrl, { headers });
            if (!byPhone.ok) return { ok: false, error: say('lib.err.code', 'كود {code}', { code: num(byPhone.status) }) };
            const phoned = (await byPhone.json()) as { id: string }[];
            // Never synced: nothing on the server to archive, and that is fine.
            if (phoned.length === 0) return { ok: true, archived: false };
            serverId = phoned[0].id;
        }
        mapCustomer(local.id, serverId);
        // The filter makes a second attempt a no-op instead of a second stamp.
        // The code is released in the same write: a deleted customer keeps their
        // history, not their place in the code space, so the next customer can be
        // given the code the old card used to carry.
        let lastError = '';
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const patch = await fetch(`${SUPABASE_URL}/rest/v1/customers?id=eq.${serverId}&archived_at=is.null`, {
                method: 'PATCH',
                headers: { ...headers, Prefer: 'return=minimal' },
                body: JSON.stringify({ archived_at: new Date().toISOString(), code: freedCode(serverId, attempt) }),
            });
            if (patch.ok) return { ok: true, archived: true };
            const text = await patch.text();
            let code = '';
            try {
                const body = JSON.parse(text) as { message?: string; code?: string };
                lastError = body.message || lastError;
                code = body.code || '';
            } catch {
                lastError = text.slice(0, 160);
            }
            // That placeholder is taken by another archived row: try the next one.
            if (code !== '23505') break;
        }
        return { ok: false, error: lastError || say('lib.err.code', 'كود {code}', { code: num(500) }) };
    } catch {
        return { ok: false, error: say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر') };
    }
}

function queuedArchives(): CustomerRef[] {
    return read<CustomerRef[]>(ARCHIVE_KEY, []);
}

function queueArchive(local: CustomerRef) {
    const rows = queuedArchives().filter((row) => row.id !== local.id);
    write(ARCHIVE_KEY, [...rows, local]);
}

export function pendingCustomerArchives(): CustomerRef[] {
    return queuedArchives();
}

// Try every waiting deletion once. The phone already forgot the customer, so
// nothing here is visible to the shopkeeper; a failure just stays in the queue.
export async function flushCustomerArchives(session: ServerSession, shopId: string): Promise<{ sent: number; left: number }> {
    const rows = queuedArchives();
    if (rows.length === 0) return { sent: 0, left: 0 };
    const left: CustomerRef[] = [];
    let sent = 0;
    for (const row of rows) {
        const answer = await archiveCustomer(session, shopId, row);
        if ('error' in answer) {
            left.push(row);
            continue;
        }
        sent += 1;
    }
    write(ARCHIVE_KEY, left);
    return { sent, left: left.length };
}

// What the customers screen calls after a deletion. It never throws and never
// makes the shopkeeper wait: the customer is already gone from this phone.
export function archiveCustomerInBackground(local: CustomerRef): void {
    void (async () => {
        try {
            const session = await liveSession();
            const shopId = linkedShop();
            if (!session || !shopId) {
                queueArchive(local);
                return;
            }
            const answer = await archiveCustomer(session, shopId, local);
            if ('error' in answer) queueArchive(local);
        } catch {
            queueArchive(local);
        }
    })();
}

// What the counter calls after a sale is written on the device. It never throws
// and never blocks the receipt: the sale is already saved locally.
export function sendSaleInBackground(session: ServerSession | null, sale: Omit<QueuedSale, 'id' | 'queuedAt'>): void {
    if (!session) return;
    queueSale(sale);
    void flushQueue(session);
}
