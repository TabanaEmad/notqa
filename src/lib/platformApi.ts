// كونسول إدارة المنصة: كل نداء هنا بيروح لدالة على السيرفر بتبدأ بفحص
// `is_platform_admin()`. الشاشة المخفية مش أمان — الأمان في الدوال.
import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { say } from './i18n';

export type PlatformShop = {
    id: string;
    name: string;
    area: string;
    ownerName: string;
    ownerEmail: string;
    customers: number;
    invoices: number;
    orders: number;
    lastActivity: number;
};

const headers = (session: ServerSession) => ({
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
});

// رسالة واحدة للعميل، والتفاصيل في الكونسول. «مش موجود» هي اللي بتظهر لأي حد
// مش مشرف، زي أي صفحة مش موجودة.
function refused(text: string, status: number): { error: string; denied: boolean } {
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        code = body.code || '';
    } catch {
        message = text.slice(0, 160);
    }
    console.warn('[notqa] platform', status, code, message);
    if (code === '42501' || status === 401 || status === 403 || code === 'PGRST202' || status === 404) {
        return { error: say('platform.not_found', 'الصفحة مش موجودة.'), denied: true };
    }
    if (/[\u0600-\u06FF]/.test(message)) return { error: message, denied: false };
    return { error: say('platform.err', 'مش اتعمل. جرّب تاني.'), denied: false };
}

async function rpc<T>(session: ServerSession, name: string, args: Record<string, unknown>): Promise<{ ok: true; data: T } | { error: string; denied: boolean }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) return refused(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { error: say('platform.err.net', 'مش قادر أوصل للسيرفر.'), denied: false };
    }
}

export async function isPlatformAdmin(session: ServerSession): Promise<boolean> {
    const answer = await rpc<boolean>(session, 'is_platform_admin', {});
    return 'ok' in answer && answer.data === true;
}

type OverviewRow = {
    shop_id?: string;
    shop_name?: string | null;
    area?: string | null;
    owner_name?: string | null;
    owner_email?: string | null;
    customers?: number | string | null;
    invoices?: number | string | null;
    orders?: number | string | null;
    last_activity?: string | null;
};

export async function platformShops(session: ServerSession): Promise<{ ok: true; shops: PlatformShop[] } | { error: string; denied: boolean }> {
    const answer = await rpc<OverviewRow[]>(session, 'platform_shops_overview', {});
    if ('error' in answer) return answer;
    const rows = Array.isArray(answer.data) ? answer.data : [];
    return {
        ok: true,
        shops: rows.map((row) => ({
            id: String(row.shop_id || ''),
            name: String(row.shop_name || ''),
            area: String(row.area || ''),
            ownerName: String(row.owner_name || ''),
            ownerEmail: String(row.owner_email || ''),
            customers: Number(row.customers) || 0,
            invoices: Number(row.invoices) || 0,
            orders: Number(row.orders) || 0,
            lastActivity: row.last_activity ? new Date(row.last_activity).getTime() : 0,
        })),
    };
}

// الحساب بيتعمل في الشاشة الأول بـsignup (زي دعوة الكاشير)، والدوال دي بتاخد
// الـuuid بتاعه: مفيش بحث بالإيميل، ومفيش قراءة لـauth.users من الشاشة.
export async function platformCreateShop(
    session: ServerSession,
    input: { userId: string; shopName: string; area: string; ownerName: string },
): Promise<{ ok: true; shopId: string } | { error: string; denied: boolean }> {
    const answer = await rpc<string>(session, 'platform_create_shop', {
        p_user: input.userId,
        p_shop_name: input.shopName.trim(),
        p_area: input.area.trim(),
        p_owner_name: input.ownerName.trim(),
    });
    if ('error' in answer) return answer;
    return { ok: true, shopId: String(answer.data || '') };
}

export async function platformAddMember(
    session: ServerSession,
    input: { shopId: string; userId: string; role: 'owner' | 'cashier'; displayName: string },
): Promise<{ ok: true } | { error: string; denied: boolean }> {
    const answer = await rpc<string>(session, 'platform_add_member', {
        p_shop: input.shopId,
        p_user: input.userId,
        p_role: input.role,
        p_display_name: input.displayName.trim(),
    });
    if ('error' in answer) return answer;
    return { ok: true };
}
