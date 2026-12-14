// مكافآت المحل على السيرفر.
//
// الشاشة كانت بتعرض مكافآت من عندها، والسيرفر مالوش فيها صف واحد — فالعميل
// بياخد حاجة اسمها «كابل مجاني» المحل عمره ما عرّفها. القايمة بقت من السيرفر،
// والاستبدال بيتنفّذ هناك بـ`redeem_reward` (هي اللي بتكتب الخصم وبتعمل dedupe).
import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { say } from './i18n';

export type ServerReward = { id: string; name: string; costPoints: number; costStamps: number; active?: boolean };

type RewardRow = {
    id?: string;
    name?: string | null;
    cost_points?: number | string | null;
    cost_stamps?: number | string | null;
    active?: boolean | null;
};

const headers = (session: ServerSession) => ({
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
});

export async function listRewards(
    session: ServerSession,
    shopId: string,
    opts?: { includeInactive?: boolean },
): Promise<{ ok: true; rewards: ServerReward[] } | { error: string }> {
    if (!shopId) return { error: say('reward.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rewards?select=*&shop_id=eq.${shopId}&order=name.asc&limit=200`, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) {
            console.warn('[notqa] rewards', response.status, text.slice(0, 200));
            return { error: say('reward.err.read', 'المكافآت ماقروش من السيرفر.') };
        }
        const rows = (text ? JSON.parse(text) : []) as RewardRow[];
        return {
            ok: true,
            // المعطّلة بتظهر في شاشة صاحب المحل بس (عشان يقدر يرجّعها)، والكاشير
            // بيشوف المفعّلة بس.
            rewards: (Array.isArray(rows) ? rows : [])
                .filter((row) => row && row.id && (opts?.includeInactive || row.active !== false))
                .map((row) => ({
                    id: String(row.id),
                    name: String(row.name || '').trim() || say('reward.no_name', 'مكافأة'),
                    costPoints: Math.max(0, Math.round(Number(row.cost_points ?? 0) || 0)),
                    costStamps: Math.max(0, Math.round(Number(row.cost_stamps ?? 0) || 0)),
                    active: row.active !== false,
                })),
        };
    } catch {
        return { error: say('reward.err.net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// إضافة مكافأة أو تعديلها: الكتابة على السيرفر، والصف المعطّل بيرجع مفعّل
// بتعديل عليه. مفيش `delete` — الاستبدالات القديمة بتشاور على الصف.
export async function saveReward(
    session: ServerSession,
    shopId: string,
    input: { id?: string; name: string; cost: number; unit: 'points' | 'stamps' },
): Promise<{ ok: true; id: string } | { error: string }> {
    const name = input.name.trim();
    if (name.length < 2) return { error: say('reward.err.name', 'اكتب اسم المكافأة.') };
    const cost = Math.round(Number(input.cost));
    if (!Number.isFinite(cost) || cost <= 0) return { error: say('reward.err.cost', 'التكلفة لازم تكون أكبر من صفر.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reward_save`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_shop: shopId, p_id: input.id || null, p_name: name, p_cost: cost, p_unit: input.unit }),
        });
        const text = await response.text();
        if (!response.ok) {
            console.warn('[notqa] reward_save', response.status, text.slice(0, 200));
            return { error: rewardError(text, response.status) };
        }
        const id = text ? (JSON.parse(text) as string) : '';
        return { ok: true, id: String(id || input.id || '') };
    } catch {
        return { error: say('reward.err.net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// التعطيل بدل الحذف: بتختفي من الكاشير في نفس اللحظة، والصف بيفضل في السجل.
export async function disableReward(session: ServerSession, shopId: string, id: string): Promise<{ ok: true } | { error: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reward_disable`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_shop: shopId, p_id: id }),
        });
        const text = await response.text();
        if (!response.ok) {
            console.warn('[notqa] reward_disable', response.status, text.slice(0, 200));
            return { error: rewardError(text, response.status) };
        }
        return { ok: true };
    } catch {
        return { error: say('reward.err.net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}

// رسالة عربية قصيرة بدل نص السيرفر الخام. السيرفر نفسه بيرد عربي في الحالات
// المعروفة، فبنمرّره لو عربي؛ غير كده جملة عامة والتفاصيل في الكونسول.
function rewardError(text: string, status: number): string {
    let message = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
    } catch {
        message = '';
    }
    if (status === 401 || status === 403) return say('reward.err.perm', 'تعديل المكافآت من صلاحية صاحب المحل بس.');
    if (/[\u0600-\u06FF]/.test(message)) return message;
    return say('reward.err.save', 'مش اتعمل. جرّب تاني.');
}

// الخصم بيتكتب على السيرفر. لو الدالة مش موجودة على القاعدة بنقولها بصراحة —
// مش بنخصم على الجهاز ونسيب السيرفر شايف الرصيد زي ما هو.
export async function redeemReward(
    session: ServerSession,
    customerId: string,
    rewardId: string,
): Promise<{ ok: true } | { error: string; missing?: boolean }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/redeem_reward`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_customer: customerId, p_reward: rewardId }),
        });
        const text = await response.text();
        if (response.ok) return { ok: true };
        let message = '';
        let code = '';
        try {
            const body = JSON.parse(text) as { message?: string; code?: string };
            message = body.message || '';
            code = body.code || '';
        } catch {
            message = text.slice(0, 160);
        }
        console.warn('[notqa] redeem_reward', response.status, code, message);
        if (code === 'PGRST202' || response.status === 404) return { error: say('reward.err.missing', 'الاستبدال محتاج تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), missing: true };
        if (message && /[\u0600-\u06FF]/.test(message)) return { error: message };
        return { error: say('reward.err.failed', 'الاستبدال ماتمّش على السيرفر. جرّب تاني.') };
    } catch {
        return { error: say('reward.err.net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
}
