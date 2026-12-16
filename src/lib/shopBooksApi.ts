import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import type { MessageLog, Partners, Punch, StaffDoc, Supplier, SupplierDoc } from './ops';
import type { Shop } from './model';
import { num, say } from './i18n';

export type ShopBookSettings = Pick<Shop, 'pointsPerEgp' | 'pointValueEgp' | 'stampsForFree' | 'stampMinEgp' | 'template' | 'invoiceFooter' | 'messageCostEgp'>;
export type StaffKey = { id: string; phone: string };
export type ShopBookAction =
    | { type: 'supplier'; row: Supplier }
    | { type: 'supplier_doc'; row: SupplierDoc }
    | { type: 'staff_doc'; row: StaffDoc; staff: StaffKey }
    | { type: 'punch'; row: Punch; staff: StaffKey; mode: 'in' | 'out' | 'edit' | 'import' }
    | { type: 'message'; row: MessageLog }
    | { type: 'settings'; patch: Partial<ShopBookSettings> };
export type ShopBookOperation = { migration: boolean; source: string; action: ShopBookAction };
export type BooksSnapshot = {
    partners: Partners;
    docs: StaffDoc[];
    punches: Punch[];
    messages: MessageLog[];
    mineStaffId: string | null;
    staff: { id: string; name: string; phone: string; job: string; active: boolean; shiftStart: string | null; shiftEnd: string | null }[];
    settings: Partial<ShopBookSettings>;
};

type BookError = { ok: false; error: string; retry: boolean; code?: string };
async function rpc<T>(session: ServerSession, name: string, args: Record<string, unknown>): Promise<{ ok: true; data: T } | BookError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(args),
        });
        const data = await response.json();
        if (response.ok) return { ok: true, data };
        const retry = response.status >= 500 || [401, 404, 408, 425, 429].includes(response.status);
        const code = data?.code;
        const message = typeof data?.message === 'string' && /[\u0600-\u06ff]/.test(data.message) ? data.message : '';
        return { ok: false, retry, code, error: message || say('books.err.server', 'السيرفر ماقبلش طلب السجل (كود {code}).', { code: num(response.status) }) };
    } catch {
        return { ok: false, retry: true, error: say('lib.err.no_net_short', 'مش قادر أوصل للسيرفر') };
    }
}

export function replayBookOperation(session: ServerSession, shop: string, id: string, book: ShopBookOperation) {
    // Do not forward a whole staff row. In particular, its salary and private
    // profile do not belong in this migration, on the wire or in the queue.
    return rpc<unknown>(session, 'replay_shop_book', { p_shop: shop, p_id: id, p_source: book.source, p_import: book.migration, p_action: book.action });
}

export function readShopBooks(session: ServerSession, shop: string) {
    return rpc<BooksSnapshot>(session, 'read_shop_books', { p_shop: shop });
}
