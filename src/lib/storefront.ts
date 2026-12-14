// The shop's web stock, and the reservations that come in from it.
//
// Two sides in one file, because they are one conversation: what the owner
// publishes (published_products) and what a card holder reserves (orders).
//
// The price rule lives on the server, and this file keeps it that way. The
// products function returns the shop's own price, and place_order recomputes
// every line from the database, so nothing here ever sends a price that a
// screen made up. When a screen and the server disagree, the server is right:
// it is the only one that wrote anything down.
//
// Photos reuse the shop's public image bucket. The path starts with the shop's
// id because that is exactly what the bucket's own policy checks: a shop can
// only write inside its own folder. Products get their own subfolder, so the
// owner can tell an offer's picture from a product's at a glance.
//
// Two things the database is still growing, and this file asks instead of
// assuming: a stock count on a product, and a "collected" state on an order.
// Both are checked before the screen offers them, so a shop never sees a number
// that cannot be saved or a button the server would refuse.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';

export type ShopError = { error: string; code?: string };

// A session that the server refuses is not a session. It happens with a token
// that expired or was revoked while the device still held it: the screen would
// otherwise open on a form that can never publish anything, with no way to sign
// in again. These are the codes PostgREST and GoTrue answer with for that.
export function isAuthError(error: ShopError): boolean {
    const code = String(error.code || '');
    if (code === '42501' || code === 'PGRST301' || code === '401' || code === '403') return true;
    return /jwt|token|permission denied|غير مصرح|منتهي/i.test(error.error || '');
}

export function isShopError(value: unknown): value is ShopError {
    return Boolean(value) && typeof value === 'object' && 'error' in (value as Record<string, unknown>);
}

// ---------- rows, as the database has them ----------

export type Product = {
    id: string;
    title: string;
    description: string | null;
    price: number;
    image_path: string | null;
    available: boolean;
    sort_order?: number;
    created_at?: string;
    // The shelf item this product sells. A product with no item is not in the
    // store at all: shop_products joins the shelf, so an unlinked row is invisible
    // and cannot be ordered.
    itemId?: string | null;
    // The count on the shelf, never a second number kept beside it.
    stock?: number | null;
};

export type ProductInput = {
    title: string;
    description?: string | null;
    price: number;
    imagePath?: string | null;
    available?: boolean;
    // Which shelf item this product sells. Without it the product exists but the
    // store never shows it.
    itemId?: string | null;
    // Accepted so older screens keep compiling, and deliberately ignored: the
    // count lives on the shelf, and a number typed here would be a second ledger.
    stock?: number | null;
};

export type OrderLine = { product_id: string; title: string; qty: number; unit_price: number };

export type OrderStatus = 'pending' | 'confirmed' | 'ready' | 'collected' | 'rejected' | 'cancelled';

export type Order = {
    id: string;
    customer_id: string | null;
    customer_name: string;
    customer_phone: string;
    lines: OrderLine[];
    total: number;
    status: OrderStatus;
    note: string | null;
    created_at: string;
    updated_at?: string;
    // Set when the owner puts a finished reservation away. The row stays, and
    // nothing in the books moves: archiving tidies a list, it does not undo.
    archived_at?: string | null;
    status_history?: { status: string; at: string; by: string | null }[];
};

export const PRODUCT_IMAGE = {
    maxBytes: 5 * 1024 * 1024,
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    // Product photos live in the shop's own bucket. The path is
    // <shop_id>/<uuid>.<ext> and the first folder must be the shop's id, because
    // that is the rule the bucket's own write policy checks. Only the path goes
    // on the row, with no bucket name in it.
    bucket: 'products',
};

function headers(session?: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

// كلام السيرفر الخام عمره ما بيوصل لصاحب المحل. الكود والرسالة الأصليين في
// الكونسول للمبرمج، واللي على الشاشة جملة عربية بتقول اللي حصل واللي يتعمل.
async function readError(response: Response): Promise<ShopError> {
    const text = await response.text();
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; error?: string; code?: string };
        message = body.message || body.error || '';
        code = body.code || '';
    } catch {
        message = text.slice(0, 200);
    }
    if (code || message) console.warn('[notqa] server refused', response.status, code, message);
    // الجملة اللي السيرفر كتبها للمحل بالعربي هي الأدق، وبتوصل زي ما هي — حتى لو
    // الكود 42501. نفس الكود معناه حاجة مختلفة حسب الجدول (كارت مش معروف، صنف مش
    // موجود، صلاحية مرفوضة)، فالكود لوحده مايحددش الرسالة.
    if (/[\u0600-\u06FF]/.test(message)) return { error: message, code: code || undefined };
    // مفتاح مكرر: الصف موجود بالفعل (صف واحد لكل صنف في المحل).
    if (code === '23505' || /duplicate key/i.test(message)) return { error: 'الحاجة دي موجودة بالفعل.', code: code || '23505' };
    if (code === '23503') return { error: 'الحاجة دي مربوطة بحاجة تانية، مش ممكن تتمسح دلوقتي.', code };
    if (code === '42501' || response.status === 401 || response.status === 403) return { error: 'الحساب اللي داخل بيه مش مسموح له بالحاجة دي.', code };
    if (response.status === 404) return { error: 'الحاجة دي مش موجودة على السيرفر.', code };
    return { error: `مش اتعمل — السيرفر رفض الطلب (كود ${response.status}). جرّب تاني، ولو فضل كده كلم الدعم.`, code: code || undefined };
}

export function productImageUrl(path: string | null | undefined): string | null {
    if (!path) return null;
    const trimmed = path.replace(/^\/+/, '');
    // A row written while the photos still sat in the offers bucket names that
    // bucket at the front of its path; those keep opening instead of breaking.
    if (trimmed.startsWith('offers/')) return `${SUPABASE_URL}/storage/v1/object/public/${trimmed}`;
    return `${SUPABASE_URL}/storage/v1/object/public/${PRODUCT_IMAGE.bucket}/${trimmed}`;
}

// ---------- what a card holder can see ----------
//
// The public function, with no session at all: it is what the customer's page
// calls, and it returns only what the shop marked available.

export async function listPublicProducts(shopId: string): Promise<Product[] | ShopError> {
    if (!shopId) return { error: 'مفيش رقم محل.' };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_products`, {
            method: 'POST',
            headers: headers(null),
            body: JSON.stringify({ p_shop: shopId }),
        });
        if (!response.ok) return await readError(response);
        const rows = (await response.json()) as Product[];
        return Array.isArray(rows) ? rows : [];
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- the owner's own shelf ----------

// The stock count is being added by whoever owns the database. Until the column
// is really there, no screen may show a number: a count that cannot be saved is
// a lie the shopkeeper would build a decision on. So the column is looked for
// once, and the answer is remembered for the visit.
const STOCK_COLUMNS = ['stock_qty', 'qty', 'available_qty', 'stock'];
let stockColumn: string | null | undefined;

export async function findStockColumn(session: ServerSession, shopId: string): Promise<string | null> {
    if (stockColumn !== undefined) return stockColumn;
    for (const column of STOCK_COLUMNS) {
        try {
            const response = await fetch(`${SUPABASE_URL}/rest/v1/published_products?select=id,${column}&shop_id=eq.${shopId}&limit=1`, {
                headers: headers(session),
            });
            if (response.ok) {
                stockColumn = column;
                return column;
            }
            await response.text();
        } catch {
            return null;
        }
    }
    stockColumn = null;
    return null;
}

const PRODUCT_FIELDS = 'id,title,description,price,image_path,available,sort_order,created_at';

export async function listShopProducts(session: ServerSession, shopId: string): Promise<Product[] | ShopError> {
    try {
        // Two reads, both cheap: the products, and the shelf they point at. The
        // count shown here is the shelf's count — the same number shop_products
        // gives the customer — so the shopkeeper and the store can never disagree
        // about how many are left.
        const [productsRes, itemsRes] = await Promise.all([
            fetch(`${SUPABASE_URL}/rest/v1/published_products?select=${PRODUCT_FIELDS},item_id&shop_id=eq.${shopId}&order=sort_order.asc,title.asc`, {
                headers: headers(session),
            }),
            fetch(`${SUPABASE_URL}/rest/v1/inventory_items?select=id,qty&shop_id=eq.${shopId}&archived_at=is.null`, {
                headers: headers(session),
            }),
        ]);
        if (!productsRes.ok) return await readError(productsRes);
        const rows = (await productsRes.json()) as (Product & { item_id?: string | null })[];
        if (!Array.isArray(rows)) return [];
        const shelf = new Map<string, number>();
        if (itemsRes.ok) {
            const items = (await itemsRes.json()) as { id: string; qty: number | string | null }[];
            for (const item of Array.isArray(items) ? items : []) shelf.set(item.id, Number(item.qty) || 0);
        }
        return rows.map((row) => {
            const itemId = row.item_id || null;
            return {
                ...row,
                itemId,
                // No item, no count: the product is not on sale anywhere yet.
                stock: itemId ? shelf.get(itemId) ?? 0 : null,
            };
        });
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// النشر مش إدخال جديد وبس.
//
// `published_products` فيها فهرس واحد لكل (محل، صنف): صنف واحد في الرف بيبقى
// منتج واحد في المتجر. فالنشر التاني لنفس الصنف مش خطأ — معناه «حدّث بياناته».
// الأول بنقرا: لو الصف موجود بنعدّله، ولو لأ بنضيفه. ولو حصل سباق (حد نشر نفس
// الصنف في نفس اللحظة) والمفتاح المكرر رجع من الإضافة، بنعدّل بدل ما نفشل.
type Published = Product & { updated?: boolean };

async function publishedIdForItem(session: ServerSession, shopId: string, itemId: string): Promise<string | null | ShopError> {
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/published_products?select=id&shop_id=eq.${encodeURIComponent(shopId)}&item_id=eq.${encodeURIComponent(itemId)}&limit=1`,
            { headers: headers(session) },
        );
        if (!response.ok) return await readError(response);
        const rows = (await response.json()) as { id?: string }[];
        return Array.isArray(rows) && rows[0] && rows[0].id ? String(rows[0].id) : null;
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

async function patchPublished(session: ServerSession, id: string, body: Record<string, unknown>): Promise<Published | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/published_products?id=eq.${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify(body),
        });
        if (!response.ok) return await readError(response);
        const rows = (await response.json()) as (Product & { item_id?: string | null })[];
        if (!rows[0]) return { error: 'السيرفر مرجّعش المنتج.' };
        return { ...rows[0], itemId: rows[0].item_id || null, stock: null, updated: true };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

export async function createProduct(session: ServerSession, shopId: string, input: ProductInput): Promise<Published | ShopError> {
    const fields: Record<string, unknown> = {
        title: input.title,
        description: input.description || null,
        price: input.price,
        image_path: input.imagePath || null,
        available: input.available === undefined ? true : input.available,
    };
    if (input.itemId !== undefined) fields.item_id = input.itemId || null;
    const itemId = input.itemId || '';
    if (itemId) {
        const existing = await publishedIdForItem(session, shopId, itemId);
        if (existing !== null) {
            // مش نص؟ يبقى السيرفر رفض القراءة نفسها.
            if (typeof existing !== 'string') return existing;
            return await patchPublished(session, existing, fields);
        }
    }
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/published_products`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify({ shop_id: shopId, ...fields }),
        });
        if (!response.ok) {
            const refused = await readError(response);
            // سباق على نفس الصنف: الصف اتكتب بين القراءة والإضافة، فبنعدّله.
            if (itemId && refused.code === '23505') {
                const again = await publishedIdForItem(session, shopId, itemId);
                if (again !== null) {
                    if (typeof again !== 'string') return again;
                    return await patchPublished(session, again, fields);
                }
            }
            return refused;
        }
        const rows = (await response.json()) as (Product & { item_id?: string | null })[];
        if (!rows[0]) return { error: 'السيرفر مرجّعش المنتج.' };
        return { ...rows[0], itemId: rows[0].item_id || null, stock: null };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

export async function updateProduct(session: ServerSession, productId: string, patch: Partial<ProductInput>): Promise<{ ok: true } | ShopError> {
    const body: Record<string, unknown> = {};
    if (patch.title !== undefined) body.title = patch.title;
    if (patch.description !== undefined) body.description = patch.description || null;
    if (patch.price !== undefined) body.price = patch.price;
    if (patch.imagePath !== undefined) body.image_path = patch.imagePath || null;
    if (patch.available !== undefined) body.available = patch.available;
    if (patch.itemId !== undefined) body.item_id = patch.itemId || null;
    // patch.stock is ignored on purpose: the count is the shelf's, and it changes
    // with a stock movement, not with a number typed into the product form.
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/published_products?id=eq.${productId}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify(body),
        });
        if (!response.ok) {
            const refused = await readError(response);
            // ربط صنف رف بمنتج تاني: صف واحد لكل صنف في المحل، والمقصود هنا
            // إن حد تاني واخد الصنف، مش إن فيه عيب.
            if (refused.code === '23505' && patch.itemId) {
                return { error: 'صنف الرف ده مربوط بمنتج تاني في المتجر — افتح التاني وفكّ الربط منه الأول.', code: refused.code };
            }
            return refused;
        }
        return { ok: true };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// Which bucket a stored path lives in. Rows written today hold the bare path in
// the products bucket; a row from before the photos moved names the offers
// bucket at the front of its path, and that one still has to be found.
function imageTarget(path: string): { bucket: string; key: string } {
    const trimmed = path.replace(/^\/+/, '');
    if (trimmed.startsWith('offers/')) return { bucket: 'offers', key: trimmed.slice('offers/'.length) };
    if (trimmed.startsWith('products/')) return { bucket: 'products', key: trimmed.slice('products/'.length) };
    return { bucket: PRODUCT_IMAGE.bucket, key: trimmed };
}

// One file in the shop's bucket, gone. Best effort on purpose: a picture that
// will not delete is a stray file, and a product that will not delete is a
// wrong shelf. The caller says so on screen instead of failing the whole act.
async function deletePhoto(session: ServerSession, path: string): Promise<{ ok: true } | { kept: string }> {
    const { bucket, key } = imageTarget(path);
    try {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${key}`, {
            method: 'DELETE',
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}` },
        });
        if (response.ok) return { ok: true };
        const detail = await response.text();
        // Kept for whoever reads the console: the row is gone, the file is not.
        console.warn('product photo not deleted', bucket, key, response.status, detail.slice(0, 200));
        return { kept: String(response.status) };
    } catch {
        return { kept: 'network' };
    }
}

// A product and its picture leave together. The row goes first: it is the thing
// that must disappear, so a refused or missing file never keeps a product on the
// shelf. What the picture did is reported back and shown, not swallowed.
export async function deleteProduct(session: ServerSession, product: { id: string; image_path?: string | null }): Promise<{ ok: true; photoKept?: string } | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/published_products?id=eq.${product.id}`, {
            method: 'DELETE',
            headers: { ...headers(session), Prefer: 'return=minimal' },
        });
        if (!response.ok) return await readError(response);
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
    if (!product.image_path) return { ok: true };
    const photo = await deletePhoto(session, product.image_path);
    return 'kept' in photo ? { ok: true, photoKept: photo.kept } : { ok: true };
}

// A replaced picture is the same stray file as a deleted one, so the old one
// goes when the new one has been saved on the row.
export async function dropReplacedPhoto(session: ServerSession, previous: string | null | undefined) {
    if (!previous) return;
    const photo = await deletePhoto(session, previous);
    if ('kept' in photo) console.warn('old product photo kept', previous, photo.kept);
}

// One photo per product, in the shop's own folder. The file name is a fresh
// uuid, so a replacement never overwrites the picture a customer may still be
// looking at.
export async function uploadProductImage(session: ServerSession, shopId: string, file: File): Promise<{ path: string } | ShopError> {
    if (!PRODUCT_IMAGE.types.includes(file.type)) return { error: 'الصورة لازم تكون jpeg أو png أو webp أو gif.' };
    if (file.size > PRODUCT_IMAGE.maxBytes) return { error: 'الصورة أكبر من ٥ ميجا.' };
    const extension = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    const path = `${shopId}/${id}.${extension}`;
    try {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${PRODUCT_IMAGE.bucket}/${path}`, {
            method: 'POST',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                'Content-Type': file.type,
                'x-upsert': 'false',
            },
            body: file,
        });
        if (!response.ok) return await readError(response);
        return { path };
    } catch {
        return { error: 'مش قادر أرفع الصورة. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- a card holder reserves ----------
//
// The card code is the identity: no login, no account. The lines carry only the
// product and how many, never a price, because the price is the shop's.

export async function placeOrder(input: {
    shopId: string;
    code: string;
    name: string;
    phone: string;
    lines: { product_id: string; qty: number }[];
    note?: string;
}): Promise<{ id: string } | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/place_order`, {
            method: 'POST',
            headers: headers(null),
            body: JSON.stringify({
                p_shop: input.shopId,
                p_code: input.code,
                p_name: input.name,
                p_phone: input.phone,
                p_lines: input.lines,
                p_note: input.note || null,
            }),
        });
        if (!response.ok) return await readError(response);
        const id = (await response.json()) as string;
        if (typeof id !== 'string' || !id) return { error: 'السيرفر مرجّعش رقم الحجز.' };
        return { id };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- the owner's reservations ----------

// Two lists, never one page: archived rows must not push live work out of the
// limit. The database hides archived rows from anyone but the owner, so a
// cashier's read comes back without them whatever this asks for.
export async function listOrders(session: ServerSession, shopId: string, scope: 'active' | 'archived' = 'active'): Promise<Order[] | ShopError> {
    const filter = scope === 'archived' ? 'archived_at=not.is.null' : 'archived_at=is.null';
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/orders?select=id,customer_id,customer_name,customer_phone,lines,total,status,note,created_at,updated_at,archived_at,status_history&shop_id=eq.${shopId}&${filter}&order=created_at.desc&limit=100`,
            { headers: headers(session) },
        );
        if (!response.ok) return await readError(response);
        const rows = (await response.json()) as Order[];
        return Array.isArray(rows) ? rows : [];
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// Putting a finished reservation away, and taking it back out. The database
// decides both: only the owner may archive, and only a finished order can go in.
// Coming back out has no such rule, so nothing here adds one.
export async function setOrderArchived(session: ServerSession, orderId: string, archived: boolean): Promise<{ ok: true } | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${orderId}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify({ archived_at: archived ? new Date().toISOString() : null }),
        });
        if (!response.ok) return await readError(response);
        return { ok: true };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد والنت وجرب تاني.' };
    }
}

// An order keeps the customer's name and phone but not their card code, so the
// shop's list reads the shop's own customers once and puts the code back next to
// the name. Members can read their own shop's customers; nobody else can.
export async function readCustomerCodes(session: ServerSession, shopId: string): Promise<Record<string, string> | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/customers?select=id,code&shop_id=eq.${shopId}&limit=1000`, { headers: headers(session) });
        if (!response.ok) return await readError(response);
        const rows = (await response.json()) as { id: string; code: string }[];
        const map: Record<string, string> = {};
        if (Array.isArray(rows)) rows.forEach((row) => { map[row.id] = row.code; });
        return map;
    } catch {
        return { error: 'مش قادر أوصل للسيرفر.' };
    }
}

// The one write on a reservation. The database decides who may move an order
// where, and it writes the move into the order's own history with who did it and
// when. Only the status goes in the request: the grant allows nothing else.
export async function setOrderStatus(session: ServerSession, orderId: string, status: OrderStatus): Promise<{ ok: true } | ShopError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${orderId}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify({ status }),
        });
        if (!response.ok) return await readError(response);
        return { ok: true };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}
