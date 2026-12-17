// Delivery: the quote a customer sees before ordering, the order they track on
// their phone, the courier who carries it, and the money that comes back.
//
// Every name and every parameter here was read off the deployed database, not
// invented: quote_order, attach_delivery, order_track, shop_today, day_report,
// day_report_cash, set_order_status, deliver_and_invoice, confirm_order_transfer,
// record_courier_handover, courier_custody, link_product_item and
// products_missing_item all exist with the parameters used below. Where a piece
// had to be written as a plain table read or write (the courier on an order, the
// shop's delivery settings, the zones), the columns are the ones the table really
// has.
//
// Two rules, the same as the rest of the layer:
//   * the customer's side runs on the public key alone — no session, no shop data;
//   * the shop's side carries the signed-in account's token, and the database's
//     own policies decide what it may see and change.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type DeliveryError = { ok: false; error: string; code?: string; retry?: boolean };

type ErrorBody = { message?: string; error?: string; code?: string; details?: string; hint?: string };

function headers(session: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): DeliveryError {
    // The same rule as the rest of the app: a refusal is final, a bad minute on
    // the server is not.
    const retry = status >= 500 || [401, 404, 408, 425, 429].includes(status);
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as ErrorBody;
        message = body.message || body.error || '';
        code = body.code || '';
    } catch {
        message = text.slice(0, 160);
    }
    // The database's own sentences are Arabic and already say what to do.
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined, retry };
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('del.err.deploy', 'الحاجة دي محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404', retry };
    }
    if (code === '42501' || status === 401 || status === 403) {
        return { ok: false, error: say('del.err.denied', 'الحساب اللي داخل بيه مش مسموح له بالحاجة دي.'), code, retry: false };
    }
    return { ok: false, error: message || say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined, retry };
}

async function rpc<T>(name: string, args: Record<string, unknown>, session: ServerSession | null): Promise<{ ok: true; data: T } | DeliveryError> {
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

async function table<T>(
    path: string,
    session: ServerSession | null,
    init?: { method: 'PATCH' | 'POST'; body: unknown },
): Promise<{ ok: true; data: T } | DeliveryError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
            method: init ? init.method : 'GET',
            headers: init ? { ...headers(session), Prefer: 'return=representation' } : headers(session),
            body: init ? JSON.stringify(init.body) : undefined,
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

const q = (value: string) => encodeURIComponent(value);

// ---------- the customer's side, with no session ----------

export type OrderLine = { product_id: string; qty: number };

// What the order costs before it is placed: the lines at the shop's own prices,
// the zone's fee, the points discount, and the customer's points balance. The
// server does the arithmetic; this only asks. The fields are the ones the function
// actually returns, read off a live call on the test shop.
export type Quote = {
    products: number;
    fee: number;
    discount: number;
    total: number;
    points_used: number;
    points_balance: number;
};

type QuoteRow = { products?: number | string; fee?: number | string; discount?: number | string; total?: number | string; points_used?: number; points_balance?: number };

export async function quoteOrder(shopId: string, code: string, lines: OrderLine[], zone?: string | null, points?: number): Promise<{ ok: true; quote: Quote } | DeliveryError> {
    const answer = await rpc<QuoteRow[]>('quote_order', { p_shop: shopId, p_code: code, p_lines: lines, p_zone: zone || null, p_points: points || 0 }, null);
    if ('error' in answer) return answer;
    const row = (Array.isArray(answer.data) ? answer.data[0] : null) || {};
    return {
        ok: true,
        quote: {
            products: Number(row.products) || 0,
            fee: Number(row.fee) || 0,
            discount: Number(row.discount) || 0,
            total: Number(row.total) || 0,
            points_used: Number(row.points_used) || 0,
            points_balance: Number(row.points_balance) || 0,
        },
    };
}

// The address is a jsonb object on the order, not a line of text: the server keeps
// it as fields so the courier's screen can show the building and the floor apart.
export type DeliveryAddress = {
    area?: string;
    street?: string;
    building?: string;
    floor?: string;
    landmark?: string;
};

export type AttachInput = {
    // 'delivery' is the whole point: the server defaults to 'pickup', and a pickup
    // order carries no fee. Sending the address without this is how a delivery
    // order was saved with free delivery.
    fulfillment: 'delivery' | 'pickup';
    address?: DeliveryAddress | null;
    zone?: string | null;
    slotDate?: string | null;
    slotWindow?: string | null;
    // The server's own words: 'cod' is cash on delivery. It refuses 'cash' with
    // «طريقة الدفع مش معروفة», which is how the three were confirmed.
    payMethod?: 'cod' | 'instapay' | 'wallet' | null;
    points?: number;
};

// The customer turns their basket into a delivery order: an address, a slot, and
// how they will pay. The card code is the identity, exactly as it is for a
// reservation. What comes back is the tracking code their phone keeps.
//
// The server needs to be told it is a delivery: attach_delivery's own default is
// 'pickup', and a pickup order is saved with no fee and no zone. The fee, the free
// threshold, the minimum order and the points cap are all worked out on the server
// from that flag — none of them is computed here.
export async function attachDelivery(orderId: string, shopId: string, code: string, input: AttachInput): Promise<{ ok: true; token: string } | DeliveryError> {
    const answer = await rpc<unknown>('attach_delivery', {
        p_order: orderId,
        p_shop: shopId,
        p_code: code,
        p_fulfillment: input.fulfillment,
        p_address: input.fulfillment === 'delivery' ? input.address || null : null,
        p_zone: input.fulfillment === 'delivery' ? input.zone || null : null,
        p_slot_date: input.slotDate || null,
        p_slot_window: input.slotWindow || null,
        p_pay_method: input.payMethod || null,
        p_points: input.points || 0,
    }, null);
    if ('error' in answer) return answer;
    const data = answer.data as { token?: string; public_token?: string } | string | null;
    const token = typeof data === 'string' ? data : data && (data.token || data.public_token) ? String(data.token || data.public_token) : '';
    if (!token) return { ok: false, error: say('del.err.no_token', 'الطلب اتسجل بس مفيش كود تتبع. افتح الطلبات وجرب تاني.') };
    return { ok: true, token };
}

export type TrackEvent = { at?: string; note?: string | null; status?: string };

// What the customer sees when they open their tracking link. The shape is the
// function's own: the order's headline, and the steps it went through.
export type TrackOrder = {
    order_id: string;
    shop_name: string;
    customer_first: string;
    status: string;
    total: number;
    delivery_fee: number;
    cod_amount: number;
    slot_date: string | null;
    slot_window: string | null;
    courier_name: string | null;
    created_at: string;
    events: TrackEvent[];
};

type TrackRow = {
    order_id?: string;
    shop_name?: string;
    customer_first?: string;
    status?: string;
    total?: number | string;
    delivery_fee?: number | string;
    cod_amount?: number | string;
    slot_date?: string | null;
    slot_window?: string | null;
    courier_name?: string | null;
    created_at?: string;
    events?: TrackEvent[];
};

// The customer's own view of one order. The token is the only key: no code, no
// phone, and nothing about the shop's other orders.
export async function orderTrack(shopId: string, token: string): Promise<{ ok: true; order: TrackOrder | null } | DeliveryError> {
    const answer = await rpc<TrackRow[]>('order_track', { p_shop: shopId, p_token: token }, null);
    if ('error' in answer) return answer;
    const row = Array.isArray(answer.data) ? answer.data[0] : null;
    if (!row) return { ok: true, order: null };
    return {
        ok: true,
        order: {
            order_id: row.order_id || '',
            shop_name: row.shop_name || '',
            customer_first: row.customer_first || '',
            status: row.status || '',
            total: Number(row.total) || 0,
            delivery_fee: Number(row.delivery_fee) || 0,
            cod_amount: Number(row.cod_amount) || 0,
            slot_date: row.slot_date || null,
            slot_window: row.slot_window || null,
            courier_name: row.courier_name || null,
            created_at: row.created_at || '',
            events: Array.isArray(row.events) ? row.events : [],
        },
    };
}

// A customer's own order, as their list shows it.
export type MyOrder = {
    id: string;
    status: string;
    total: number;
    createdAt: number;
    lines: { qty: number; title: string; product_id: string; unit_price: number }[];
    deliveryFee: number;
    payStatus: string;
    payMethod: string;
    courierName: string | null;
    slotDate: string | null;
    slotWindow: string | null;
    token: string;
};

type MyOrderRow = {
    id: string;
    status: string;
    total: number | string;
    created_at: string;
    lines?: MyOrder['lines'];
    delivery_fee: number | string | null;
    pay_status: string | null;
    pay_method: string | null;
    courier_name: string | null;
    slot_date: string | null;
    slot_window: string | null;
    public_token: string | null;
};

// The customer's orders by card code and the last four digits of their phone:
// two things they know, and neither of them is a password.
// The database function behind it is in migration-17; until that runs, the answer
// says so in words rather than failing with a code.
export async function myOrders(shopId: string, code: string, phoneLast4: string): Promise<{ ok: true; orders: MyOrder[] } | DeliveryError> {
    const answer = await rpc<MyOrderRow[]>('my_orders', { p_shop: shopId, p_code: code, p_phone4: phoneLast4 }, null);
    if ('error' in answer) return answer;
    return {
        ok: true,
        orders: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({
            id: row.id,
            status: row.status,
            total: Number(row.total) || 0,
            createdAt: new Date(row.created_at).getTime(),
            lines: Array.isArray(row.lines) ? row.lines : [],
            deliveryFee: Number(row.delivery_fee) || 0,
            payStatus: row.pay_status || '',
            payMethod: row.pay_method || '',
            courierName: row.courier_name || null,
            slotDate: row.slot_date || null,
            slotWindow: row.slot_window || null,
            token: row.public_token || '',
        })),
    };
}

// The shop's own today, on the shop's clock, as the database counts it. The
// function is granted to a signed-in member only, so the session is required —
// the customer's page reads its days from the order itself.
// ---------- correcting a sale ----------

// A wrong sale is corrected by the opposite movement, never by deleting or editing
// the row: the money, the invoice, the points and stamps it handed out, and the
// stock it took — one call, one transaction. The owner does it; the cashier is
// refused by the server itself.
export type ReversalResult = { cash: number; loyalty: number; stock: number; status: string };

// at: وقت الإرجاع اللي اتسجل على الجهاز. الإرجاع اللي بيتعمل والنت مقطوع بيترفع
// بعدين، ولازم يتكتب بوقته هو مش بوقت الرفع (نفس قاعدة migration 59). الدالة
// اللي بتاخد الوقت (reverse_invoice_v2) لسه ممكن ما تكونش على القاعدة، فبنرجع
// للقديمة بدل ما الإرجاع يقف.
export async function reverseInvoice(
    session: ServerSession,
    invoiceId: string,
    note: string,
    at?: number,
): Promise<{ ok: true; reversal: ReversalResult } | DeliveryError> {
    const reason = note.trim();
    if (reason.length < 2) return { ok: false, error: say('del.err.reverse_note', 'اكتب سبب الإرجاع.') };
    type Body = { ok: boolean; cash?: number; loyalty?: number; stock?: number; status?: string };
    let answer = await rpc<Body>(
        'reverse_invoice_v2',
        { p_invoice: invoiceId, p_note: reason, p_occurred_at: at ? new Date(at).toISOString() : null },
        session,
    );
    if ('error' in answer && (answer.code === 'PGRST202' || answer.code === '404')) {
        answer = await rpc<Body>('reverse_invoice', { p_invoice: invoiceId, p_note: reason }, session);
    }
    if ('error' in answer) return answer;
    const body = answer.data;
    return {
        ok: true,
        reversal: {
            cash: Number(body?.cash) || 0,
            loyalty: Number(body?.loyalty) || 0,
            stock: Number(body?.stock) || 0,
            status: body?.status || '',
        },
    };
}

export async function reverseCashEntry(session: ServerSession, entryId: string, note: string): Promise<{ ok: true; id: string } | DeliveryError> {
    const reason = note.trim();
    if (reason.length < 2) return { ok: false, error: say('del.err.reverse_note', 'اكتب سبب الإرجاع.') };
    const answer = await rpc<string>('reverse_cash', { p_entry: entryId, p_note: reason }, session);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('del.err.reverse_failed', 'الإرجاع ماتمّش. جرب تاني.') };
    return { ok: true, id };
}

// ---------- the card in the customer's hand ----------

// The numbers on the card, read from the server every time instead of from the
// link the shop made. The key is the code plus the last four digits of the phone
// the shop registered — the code alone is printed on the card and a photo of it
// would show somebody else's balance.
export type PublicCard = {
    name: string;
    points: number;
    stamps: number;
    stampsForFree: number;
    pointValue: number;
    day: string;
};

export async function cardPublic(shopId: string, code: string, phone4: string): Promise<{ ok: true; card: PublicCard } | DeliveryError> {
    const answer = await rpc<{
        ok: boolean;
        error?: string;
        name?: string;
        points?: number | string;
        stamps?: number | string;
        stamps_for_free?: number | string;
        point_value?: number | string;
        day?: string;
    }>('card_public', { p_shop: shopId, p_code: code, p_phone4: phone4 }, null);
    if ('error' in answer) return answer;
    const body = answer.data;
    if (!body || body.ok !== true) {
        const message = body && body.error ? body.error : say('card.err.key', 'الكود أو آخر أربع أرقام مش مظبوطين');
        return { ok: false, error: message };
    }
    return {
        ok: true,
        card: {
            name: body.name || '',
            points: Number(body.points) || 0,
            stamps: Number(body.stamps) || 0,
            stampsForFree: Number(body.stamps_for_free) || 0,
            pointValue: Number(body.point_value) || 0,
            day: body.day || '',
        },
    };
}

export async function shopToday(session: ServerSession, shopId: string): Promise<{ ok: true; day: string } | DeliveryError> {
    const answer = await rpc<string>('shop_today', { p_shop: shopId }, session);
    if ('error' in answer) return answer;
    return { ok: true, day: typeof answer.data === 'string' ? answer.data : '' };
}

// ---------- the shop's side ----------

export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'out' | 'collected' | 'cancelled';

// p_courier is the staff row's id, not a name: the server copies the courier's
// name and phone onto the order from the staff table.
export async function setOrderStatus(
    session: ServerSession,
    orderId: string,
    status: OrderStatus,
    note?: string | null,
    courierId?: string | null,
): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('set_order_status', { p_order: orderId, p_status: status, p_note: note || null, p_courier: courierId || null }, session);
    if ('error' in answer) return answer;
    return { ok: true };
}

// Who is carrying this order. A plain PATCH on the order is refused by the
// database (the order's columns are the function's to write, not the client's), so
// the courier goes through set_order_status, which takes the staff id and copies
// the name and phone from the staff row.
// The status is required, not defaulted: the server only takes the courier as part
// of a real move (confirmed → ready → out), and refuses a step that is not a step
// with «مينفعش الطلب يروح من … لـ …». The screen knows where the order is going.
export async function assignCourier(session: ServerSession, orderId: string, staffId: string, status: OrderStatus): Promise<{ ok: true } | DeliveryError> {
    return setOrderStatus(session, orderId, status, null, staffId);
}

export async function clearCourier(session: ServerSession, orderId: string, status: OrderStatus): Promise<{ ok: true } | DeliveryError> {
    return setOrderStatus(session, orderId, status, null, null);
}

// Delivered, and the money became a sale: the order points at the invoice, and
// the invoice is what the till and the loyalty book already understand.
export async function deliverAndInvoice(session: ServerSession, orderId: string, invoiceId: string): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('deliver_and_invoice', { p_order: orderId, p_invoice: invoiceId }, session);
    if ('error' in answer) return answer;
    return { ok: true };
}

// The customer says they transferred. The shop checks the wallet and says yes or
// no; a refusal carries its reason back to the customer.
export async function confirmOrderTransfer(session: ServerSession, orderId: string, ok: boolean, reason?: string | null): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('confirm_order_transfer', { p_order: orderId, p_ok: ok, p_reason: reason || null }, session);
    if ('error' in answer) return answer;
    return { ok: true };
}

// Cash the courier took and handed to the shop. The id comes from the device so a
// retry cannot record the same handover twice.
export async function recordCourierHandover(
    session: ServerSession,
    staffId: string,
    amount: number,
    note: string | null | undefined,
    id: string,
): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('record_courier_handover', { p_staff: staffId, p_amount: Math.abs(amount), p_note: note || null, p_id: id }, session);
    if ('error' in answer) return answer;
    return { ok: true };
}

// What each courier is holding of the shop's money right now: what he collected
// from customers, what he handed back, and the difference. A negative «held» means
// the shop owes him, and the server refuses a handover that would make it worse.
export type CustodyRow = { staff_id: string; staff_name: string; collected: number; handed_over: number; held: number };

type CustodyRaw = { staff_id?: string; staff_name?: string; collected?: number | string; handed_over?: number | string; held?: number | string };

export async function courierCustody(session: ServerSession, shopId: string): Promise<{ ok: true; rows: CustodyRow[] } | DeliveryError> {
    const answer = await rpc<CustodyRaw[]>('courier_custody', { p_shop: shopId }, session);
    if ('error' in answer) return answer;
    return {
        ok: true,
        rows: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({
            staff_id: row.staff_id || '',
            staff_name: row.staff_name || '',
            collected: Number(row.collected) || 0,
            handed_over: Number(row.handed_over) || 0,
            held: Number(row.held) || 0,
        })),
    };
}

// ---------- the month, in money ----------

export type MonthDay = { day: string; sales: number; sales_net: number; cash_in: number; cash_out: number; net: number; invoices: number };
export type MonthReport = { days: MonthDay[]; total: MonthDay };

// صافي الشهر من السيرفر: دالة قراءة واحدة (`shop_month_report`) بتجمّع تقرير
// كل يوم في الشهر على القاعدة، وبترجّع صف لكل يوم وصف `total`. المتصفح ما بيجمعش
// حاجة بنفسه، وما بياخدش رقم من دفتر الجهاز ويلبسه لبس السيرفر.
//
// لو الدالة لسه مش موجودة على القاعدة، دي مش «فشل قراءة»: دي «مش متاحة بعد»،
// و`missing` بتقول كده للشاشة عشان تعرض بديلها المعلَّم بوضوح.
export async function shopMonthReport(
    session: ServerSession,
    shopId: string,
    month?: string,
): Promise<{ ok: true; report: MonthReport } | (DeliveryError & { missing?: boolean })> {
    const answer = await rpc<MonthDay[]>('shop_month_report', { p_shop: shopId, p_month: month || null }, session);
    if ('error' in answer) {
        const missing = answer.code === 'PGRST202' || answer.code === '404';
        return { ...answer, missing };
    }
    const rows = Array.isArray(answer.data) ? answer.data : [];
    const map = (row: MonthDay): MonthDay => ({
        day: String(row.day || ''),
        sales: Number(row.sales) || 0,
        sales_net: Number(row.sales_net) || 0,
        cash_in: Number(row.cash_in) || 0,
        cash_out: Number(row.cash_out) || 0,
        net: Number(row.net) || 0,
        invoices: Number(row.invoices) || 0,
    });
    const mapped = rows.map(map);
    const total = mapped.find((row) => row.day === 'total');
    if (!total) return { ok: false, error: say('del.err.no_month', 'السيرفر مرجّعش مجموع الشهر.') };
    return { ok: true, report: { days: mapped.filter((row) => row.day !== 'total'), total } };
}

// ---------- the shop's customers, in three numbers ----------

export type LoyaltyTotals = { customers: number; points: number; stamps: number };

// أرقام العملاء كلهم من السيرفر: عدد العملاء المفتوحين، والنقاط والأختام
// المفتوحة. قبل كده الشاشة كانت بتجمع صفوف العملاء على الجهاز، والقراءة نفسها
// مسقوفة (العملاء 300/500 وسجل الولاء 5000 سطر)، فالمجموع كان بيطلع ناقص من
// غير ما يقول. الدالة بتعدّهم على القاعدة، واحد واحد، من غير سقف.
//
// نفس قاعدة `shop_month_report`: لو الدالة لسه مش موجودة على القاعدة، دي مش
// «فشل قراءة» — دي «مش متاحة بعد» (`missing`)، والشاشة بتقول كده بدل ما تعرض
// رقم ناقص.
export async function shopLoyaltyTotals(
    session: ServerSession,
    shopId: string,
): Promise<{ ok: true; totals: LoyaltyTotals } | (DeliveryError & { missing?: boolean })> {
    const answer = await rpc<{ customers?: number | string | null; points?: number | string | null; stamps?: number | string | null }[]>(
        'shop_loyalty_totals',
        { p_shop: shopId },
        session,
    );
    if ('error' in answer) {
        const missing = answer.code === 'PGRST202' || answer.code === '404';
        return { ...answer, missing };
    }
    const rows = Array.isArray(answer.data) ? answer.data : [];
    const row = rows[0];
    if (!row) return { ok: false, error: say('del.err.no_totals', 'السيرفر مرجّعش أرقام العملاء.') };
    return {
        ok: true,
        totals: {
            customers: Number(row.customers) || 0,
            points: Number(row.points) || 0,
            stamps: Number(row.stamps) || 0,
        },
    };
}

export type CustomerSpend = { customerId: string; spend: number; invoices: number; archived: boolean };

// قيمة الشراء المسجلة لكل عميل، من الفواتير اللي المحل أصدرها فعلاً: الملغية
// والمرتجعة مش محسوبة. الشاشة بتجمع اللي مش مؤرشف منهم بس، عشان الكارت بعدّ
// العملاء المفتوحين.
export async function shopCustomerSpend(
    session: ServerSession,
    shopId: string,
): Promise<{ ok: true; rows: CustomerSpend[] } | (DeliveryError & { missing?: boolean })> {
    const answer = await rpc<{ customer_id?: string | null; spend?: number | string | null; invoices?: number | string | null; archived?: boolean | null }[]>(
        'shop_customer_spend',
        { p_shop: shopId },
        session,
    );
    if ('error' in answer) {
        const missing = answer.code === 'PGRST202' || answer.code === '404';
        return { ...answer, missing };
    }
    const rows = Array.isArray(answer.data) ? answer.data : [];
    return {
        ok: true,
        rows: rows
            .filter((row) => Boolean(row.customer_id))
            .map((row) => ({
                customerId: String(row.customer_id || ''),
                spend: Number(row.spend) || 0,
                invoices: Number(row.invoices) || 0,
                archived: row.archived === true,
            })),
    };
}

// ---------- the day, in money ----------

export type CashPlaceRow = { place: string; cash_in: number; cash_out: number; net: number; moved: number };

// Where the day's money is: the drawer, the wallet, the bank. The database groups
// it; this only names the answer.
export async function dayReportCash(session: ServerSession, shopId: string, day?: string): Promise<{ ok: true; rows: CashPlaceRow[] } | DeliveryError> {
    const answer = await rpc<CashPlaceRow[]>('day_report_cash', { p_shop: shopId, p_day: day || null }, session);
    if ('error' in answer) return answer;
    return {
        ok: true,
        rows: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({
            place: row.place || '',
            cash_in: Number(row.cash_in) || 0,
            cash_out: Number(row.cash_out) || 0,
            net: Number(row.net) || 0,
            moved: Number(row.moved) || 0,
        })),
    };
}

export type DayReport = {
    sales: number;
    other_in: number;
    expenses: number;
    purchases: number;
    supplier_payments: number;
    salaries: number;
    advances: number;
    draws: number;
    cash_in: number;
    cash_out: number;
    net: number;
    sales_count: number;
};

export async function dayReport(session: ServerSession, shopId: string, day: string): Promise<{ ok: true; report: DayReport } | DeliveryError> {
    const answer = await rpc<DayReport[]>('day_report', { p_shop: shopId, p_day: day }, session);
    if ('error' in answer) return answer;
    const row = Array.isArray(answer.data) ? answer.data[0] : null;
    if (!row) return { ok: false, error: say('del.err.no_day', 'السيرفر مرجّعش تقرير اليوم.') };
    const number = (value: unknown) => Number(value) || 0;
    return {
        ok: true,
        report: {
            sales: number(row.sales),
            other_in: number(row.other_in),
            expenses: number(row.expenses),
            purchases: number(row.purchases),
            supplier_payments: number(row.supplier_payments),
            salaries: number(row.salaries),
            advances: number(row.advances),
            draws: number(row.draws),
            cash_in: number(row.cash_in),
            cash_out: number(row.cash_out),
            net: number(row.net),
            sales_count: number(row.sales_count),
        },
    };
}

// ---------- the shop's shelf, linked to its stock ----------

// A published product that carries a stock item is the only one whose count can
// follow the shelf. The link is the product's own item_id column.
export async function linkProductItem(session: ServerSession, productId: string, itemId: string): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('link_product_item', { p_product: productId, p_item: itemId }, session);
    if ('error' in answer) return answer;
    return { ok: true };
}

export async function unlinkProductItem(session: ServerSession, productId: string): Promise<{ ok: true } | DeliveryError> {
    const answer = await table<unknown>(`published_products?id=eq.${productId}`, session, { method: 'PATCH', body: { item_id: null } });
    if ('error' in answer) return answer;
    return { ok: true };
}

export type MissingItemProduct = { id: string; title: string; price: number };

// The products that are on sale but not tied to the shelf: their count cannot
// follow anything, so they are the ones that run out without anybody noticing.
export async function productsMissingItem(session: ServerSession, shopId: string): Promise<{ ok: true; products: MissingItemProduct[] } | DeliveryError> {
    const answer = await rpc<MissingItemProduct[]>('products_missing_item', { p_shop: shopId }, session);
    if ('error' in answer) return answer;
    return {
        ok: true,
        products: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({ id: row.id, title: row.title || '', price: Number(row.price) || 0 })),
    };
}

// The published count, brought in line with the shelf. One read of both lists, and
// only the rows that differ are written — a shop with 300 products does not send
// 300 updates every time somebody opens the screen.
export async function syncPublishedStock(session: ServerSession, shopId: string): Promise<{ ok: true; updated: number } | DeliveryError> {
    const products = await table<{ id: string; item_id: string | null; stock: number | null }[]>(
        `published_products?select=id,item_id,stock&shop_id=eq.${shopId}&item_id=not.is.null`,
        session,
    );
    if ('error' in products) return products;
    const items = await table<{ id: string; qty: number }[]>(`inventory_items?select=id,qty&shop_id=eq.${shopId}&archived_at=is.null`, session);
    if ('error' in items) return items;
    const shelf = new Map(items.data.map((row) => [row.id, Number(row.qty) || 0]));
    let updated = 0;
    for (const product of products.data) {
        if (!product.item_id) continue;
        const want = shelf.get(product.item_id);
        if (want === undefined) continue;
        if (Number(product.stock ?? -1) === want) continue;
        const write = await table<unknown>(`published_products?id=eq.${product.id}`, session, { method: 'PATCH', body: { stock: want } });
        if ('error' in write) return write;
        updated += 1;
    }
    return { ok: true, updated };
}

// ---------- the shop's delivery settings ----------
//
// The columns are the ones the shops table really has. Anything the shop asked for
// that is not here (a separate fee per zone is the zones table, not this) is not
// invented here.

export type DeliverySettings = {
    deliveryEnabled: boolean;
    defaultFee: number;
    freeAbove: number;
    minOrder: number;
    prepMinutes: number;
    maxPointsPercent: number;
    instapayAddress: string;
    walletNumber: string;
    walletName: string;
    payNote: string;
};

type ShopSettingsRow = {
    delivery_enabled: boolean | null;
    delivery_default_fee: number | string | null;
    delivery_free_above: number | string | null;
    delivery_min_order: number | string | null;
    prep_minutes: number | null;
    points_max_pct: number | string | null;
    instapay_address: string | null;
    wallet_number: string | null;
    wallet_name: string | null;
    pay_note: string | null;
};

const SETTINGS_COLUMNS = 'delivery_enabled,delivery_default_fee,delivery_free_above,delivery_min_order,prep_minutes,points_max_pct,instapay_address,wallet_number,wallet_name,pay_note';

function settingsOf(row: ShopSettingsRow | undefined): DeliverySettings {
    return {
        deliveryEnabled: Boolean(row?.delivery_enabled),
        defaultFee: Number(row?.delivery_default_fee) || 0,
        freeAbove: Number(row?.delivery_free_above) || 0,
        minOrder: Number(row?.delivery_min_order) || 0,
        prepMinutes: Number(row?.prep_minutes) || 0,
        maxPointsPercent: Number(row?.points_max_pct) || 0,
        instapayAddress: row?.instapay_address || '',
        walletNumber: row?.wallet_number || '',
        walletName: row?.wallet_name || '',
        payNote: row?.pay_note || '',
    };
}

export async function readDeliverySettings(session: ServerSession, shopId: string): Promise<{ ok: true; settings: DeliverySettings } | DeliveryError> {
    const answer = await table<ShopSettingsRow[]>(`shops?select=${SETTINGS_COLUMNS}&id=eq.${shopId}`, session);
    if ('error' in answer) return answer;
    return { ok: true, settings: settingsOf(answer.data[0]) };
}

// A plain PATCH on the shops row is refused by the database (403) and there is no
// settings function, so migration-19 adds set_shop_settings: the owner's only, and
// a field left out is a field that is not touched.
export async function saveDeliverySettings(session: ServerSession, shopId: string, patch: Partial<DeliverySettings>): Promise<{ ok: true; settings: DeliverySettings } | DeliveryError> {
    const answer = await rpc<unknown>('set_shop_settings', {
        p_shop: shopId,
        p_delivery_enabled: patch.deliveryEnabled === undefined ? null : patch.deliveryEnabled,
        p_default_fee: patch.defaultFee === undefined ? null : Math.max(0, patch.defaultFee),
        p_free_above: patch.freeAbove === undefined ? null : Math.max(0, patch.freeAbove),
        p_min_order: patch.minOrder === undefined ? null : Math.max(0, patch.minOrder),
        p_prep_minutes: patch.prepMinutes === undefined ? null : Math.max(0, Math.round(patch.prepMinutes)),
        p_points_max_pct: patch.maxPointsPercent === undefined ? null : Math.min(100, Math.max(0, patch.maxPointsPercent)),
        p_instapay: patch.instapayAddress === undefined ? null : patch.instapayAddress.trim(),
        p_wallet_number: patch.walletNumber === undefined ? null : patch.walletNumber.trim(),
        p_wallet_name: patch.walletName === undefined ? null : patch.walletName.trim(),
        p_pay_note: patch.payNote === undefined ? null : patch.payNote.trim(),
    }, session);
    if ('error' in answer) return answer;
    return readDeliverySettings(session, shopId);
}

// ---------- the zones ----------

export type Zone = { id: string; name: string; fee: number; active: boolean; sortOrder: number };

type ZoneRow = { id: string; name: string; fee: number | string; active: boolean; sort_order: number | null };

const zoneOf = (row: ZoneRow): Zone => ({
    id: row.id,
    name: row.name || '',
    fee: Number(row.fee) || 0,
    active: Boolean(row.active),
    sortOrder: Number(row.sort_order) || 0,
});

export async function listZones(session: ServerSession, shopId: string): Promise<{ ok: true; zones: Zone[] } | DeliveryError> {
    const answer = await table<ZoneRow[]>(`delivery_zones?select=id,name,fee,active,sort_order&shop_id=eq.${shopId}&order=sort_order.asc,name.asc`, session);
    if ('error' in answer) return answer;
    return { ok: true, zones: answer.data.map(zoneOf) };
}

// The owner's writes go through the server's own functions (migration 23), not a
// table INSERT: the table grants read only, so a direct write is refused before the
// policy ever runs. Each function checks the owner itself.
export async function addZone(session: ServerSession, shopId: string, input: { name: string; fee: number }): Promise<{ ok: true; zone: Zone } | DeliveryError> {
    const name = input.name.trim();
    if (name.length < 2) return { ok: false, error: say('del.err.zone_name', 'اكتب اسم المنطقة.') };
    if (input.fee < 0) return { ok: false, error: say('del.err.zone_fee', 'الرسوم مش ممكن تكون بالسالب.') };
    const answer = await rpc<string>('add_zone', { p_shop: shopId, p_name: name, p_fee: input.fee }, session);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('del.err.zone_missing', 'المنطقة ماحصلتش. جرب تاني.') };
    return zoneById(session, id);
}

async function zoneById(session: ServerSession, zoneId: string): Promise<{ ok: true; zone: Zone } | DeliveryError> {
    const answer = await table<ZoneRow[]>(`delivery_zones?select=id,name,fee,active,sort_order&id=eq.${zoneId}`, session);
    if ('error' in answer) return answer;
    const row = answer.data[0];
    if (!row) return { ok: false, error: say('del.err.zone_missing', 'المنطقة دي مش موجودة.') };
    return { ok: true, zone: zoneOf(row) };
}

export async function updateZone(session: ServerSession, zoneId: string, patch: { name?: string; fee?: number; active?: boolean; sortOrder?: number }): Promise<{ ok: true; zone: Zone } | DeliveryError> {
    if (patch.sortOrder !== undefined) {
        return { ok: false, error: say('del.err.zone_sort', 'ترتيب المناطق مش متاح من الشاشة دلوقتي.') };
    }
    const current = await table<ZoneRow[]>(`delivery_zones?select=id,name,fee,active,sort_order&id=eq.${zoneId}`, session);
    if ('error' in current) return current;
    const row = current.data[0];
    if (!row) return { ok: false, error: say('del.err.zone_missing', 'المنطقة دي مش موجودة.') };

    const name = patch.name !== undefined ? patch.name.trim() : row.name || '';
    const fee = patch.fee !== undefined ? patch.fee : Number(row.fee) || 0;
    const names = patch.name !== undefined || patch.fee !== undefined;
    if (!names && patch.active === undefined) return { ok: false, error: say('del.err.nothing', 'مفيش حاجة اتغيرت.') };
    if (names) {
        if (name.length < 2) return { ok: false, error: say('del.err.zone_name', 'اكتب اسم المنطقة.') };
        if (fee < 0) return { ok: false, error: say('del.err.zone_fee', 'الرسوم مش ممكن تكون بالسالب.') };
        const answer = await rpc('update_zone', { p_zone: zoneId, p_name: name, p_fee: fee }, session);
        if ('error' in answer) return answer;
    }
    if (patch.active !== undefined) {
        const answer = await rpc('set_zone_active', { p_zone: zoneId, p_active: patch.active }, session);
        if ('error' in answer) return answer;
    }
    return zoneById(session, zoneId);
}

export async function setZoneActive(session: ServerSession, zoneId: string, active: boolean): Promise<{ ok: true; zone: Zone } | DeliveryError> {
    return updateZone(session, zoneId, { active });
}

// ---------- the customer's payment proof ----------

export type PublicZone = { id: string; name: string; fee: number };

// The delivery areas a customer may pick from, with no session: the name and the
// fee, and nothing else about the shop's zones.
export async function listPublicZones(shopId: string): Promise<{ ok: true; zones: PublicZone[] } | DeliveryError> {
    const answer = await rpc<{ id: string; name: string; fee: number | string }[]>('list_public_zones', { p_shop: shopId }, null);
    if ('error' in answer) return answer;
    return {
        ok: true,
        zones: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({ id: row.id, name: row.name || '', fee: Number(row.fee) || 0 })),
    };
}

// The picture of the transfer goes into the shop's own folder in a private bucket:
// {shop}/{order}/{time}-{name}. The bucket's policy reads that path, so a file can
// only land on an order that is still waiting for its money.
export async function uploadPaymentProof(shopId: string, orderId: string, file: File): Promise<{ ok: true; path: string } | DeliveryError> {
    const safe = (file.name || 'proof').replace(/[^A-Za-z0-9._-]/g, '_').slice(-60);
    const path = `${shopId}/${orderId}/${Date.now()}-${safe}`;
    try {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/payment-proofs/${path}`, {
            method: 'POST',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${SUPABASE_KEY}`,
                'Content-Type': file.type || 'image/jpeg',
                'x-upsert': 'false',
            },
            body: file,
        });
        if (!response.ok) return failure(await response.text(), response.status);
        return { ok: true, path };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// The customer says «حوّلت»: the path of the picture and the reference they typed.
// The tracking token is the key, and no amount is written from here.
export async function attachPaymentProof(orderId: string, token: string, proofPath: string, ref?: string | null): Promise<{ ok: true } | DeliveryError> {
    const answer = await rpc<unknown>('attach_payment_proof', { p_order: orderId, p_token: token, p_proof: proofPath, p_ref: ref || null }, null);
    if ('error' in answer) return answer;
    return { ok: true };
}

// ---------- the shop's own order board ----------

// The orders tab needs the whole row, not the summary: the pickup/delivery links,
// the payment badge, the courier's name and number, the slot, the address, and
// the history that says what happened and when. Every column below was read off
// the live `orders` table, and the database's policies decide who may see them —
// this only asks for the shop's own rows.
export type ShopOrderLine = { productId: string; title: string; qty: number; unitPrice: number };
export type ShopOrderEvent = { at?: string; by?: string | null; status?: string; note?: string | null };

export type ShopOrder = {
    id: string;
    customerId: string | null;
    customerName: string;
    customerPhone: string | null;
    lines: ShopOrderLine[];
    total: number;
    deliveryFee: number;
    codAmount: number;
    pointsUsed: number;
    pointsDiscount: number;
    status: OrderStatus;
    fulfillment: 'pickup' | 'delivery';
    payMethod: string | null;
    payStatus: string | null;
    payRef: string | null;
    payProofPath: string | null;
    courierStaffId: string | null;
    courierName: string | null;
    courierPhone: string | null;
    slotDate: string | null;
    slotWindow: string | null;
    address: DeliveryAddress | null;
    zoneId: string | null;
    note: string | null;
    createdAt: number;
    updatedAt: number;
    statusHistory: ShopOrderEvent[];
};

type OrderRow = {
    id: string;
    customer_id: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    lines: { product_id?: string; title?: string; qty?: number | string; unit_price?: number | string }[] | null;
    total: number | string | null;
    delivery_fee: number | string | null;
    cod_amount: number | string | null;
    points_used: number | string | null;
    points_discount: number | string | null;
    status: string;
    fulfillment: string | null;
    pay_method: string | null;
    pay_status: string | null;
    pay_ref: string | null;
    pay_proof_path: string | null;
    courier_staff_id: string | null;
    courier_name: string | null;
    courier_phone: string | null;
    slot_date: string | null;
    slot_window: string | null;
    address: DeliveryAddress | null;
    zone_id: string | null;
    note: string | null;
    created_at: string;
    updated_at: string;
    status_history: ShopOrderEvent[] | null;
};

function shopOrderOf(row: OrderRow): ShopOrder {
    return {
        id: row.id,
        customerId: row.customer_id || null,
        customerName: row.customer_name || '',
        customerPhone: row.customer_phone || null,
        lines: (row.lines || []).map((line) => ({
            productId: line.product_id || '',
            title: line.title || '',
            qty: Number(line.qty) || 0,
            unitPrice: Number(line.unit_price) || 0,
        })),
        total: Number(row.total) || 0,
        deliveryFee: Number(row.delivery_fee) || 0,
        codAmount: Number(row.cod_amount) || 0,
        pointsUsed: Number(row.points_used) || 0,
        pointsDiscount: Number(row.points_discount) || 0,
        status: (row.status || 'pending') as OrderStatus,
        fulfillment: row.fulfillment === 'delivery' ? 'delivery' : 'pickup',
        payMethod: row.pay_method || null,
        payStatus: row.pay_status || null,
        payRef: row.pay_ref || null,
        payProofPath: row.pay_proof_path || null,
        courierStaffId: row.courier_staff_id || null,
        courierName: row.courier_name || null,
        courierPhone: row.courier_phone || null,
        slotDate: row.slot_date || null,
        slotWindow: row.slot_window || null,
        address: row.address || null,
        zoneId: row.zone_id || null,
        note: row.note || null,
        createdAt: new Date(row.created_at).getTime(),
        updatedAt: new Date(row.updated_at).getTime(),
        statusHistory: Array.isArray(row.status_history) ? row.status_history : [],
    };
}

const ORDER_COLUMNS = [
    'id', 'customer_id', 'customer_name', 'customer_phone', 'lines', 'total', 'delivery_fee', 'cod_amount',
    'points_used', 'points_discount', 'status', 'fulfillment', 'pay_method', 'pay_status',
    'pay_ref', 'pay_proof_path', 'courier_staff_id', 'courier_name', 'courier_phone',
    'slot_date', 'slot_window', 'address', 'zone_id', 'note', 'created_at', 'updated_at', 'status_history',
].join(',');

// The shop's orders, newest first. `scope` narrows to the orders picked up at the
// counter or the ones a courier carries; 'all' leaves both. Archived orders are
// not here — they left the board and live in the archive.
export async function shopOrders(
    session: ServerSession,
    shopId: string,
    scope: 'pickup' | 'delivery' | 'all' = 'all',
    customerId?: string,
): Promise<{ ok: true; orders: ShopOrder[] } | DeliveryError> {
    const filter = `${scope === 'all' ? '' : `&fulfillment=eq.${scope}`}${customerId ? `&customer_id=eq.${customerId}` : ''}`;
    const answer = await table<OrderRow[]>(
        `orders?select=${ORDER_COLUMNS}&shop_id=eq.${shopId}&archived_at=is.null${filter}&order=created_at.desc&limit=300`,
        session,
    );
    if ('error' in answer) return answer;
    return { ok: true, orders: answer.data.map(shopOrderOf) };
}
