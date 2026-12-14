// مكافآت المحل على السيرفر.
//
// الشاشة كانت بتعرض مكافآت من عندها، والسيرفر مالوش فيها صف واحد — فالعميل
// بياخد حاجة اسمها «كابل مجاني» المحل عمره ما عرّفها. القايمة بقت من السيرفر،
// والاستبدال بيتنفّذ هناك بـ`redeem_reward` (هي اللي بتكتب الخصم وبتعمل dedupe).
import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { say } from './i18n';

export type ServerReward = { id: string; name: string; costPoints: number; costStamps: number };

type RewardRow = {
    id?: string;
    name?: string | null;
    cost_points?: number | string | null;
    cost_stamps?: number | string | null;
    points?: number | string | null;
    stamps?: number | string | null;
};

const headers = (session: ServerSession) => ({
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
});

export async function listRewards(session: ServerSession, shopId: string): Promise<{ ok: true; rewards: ServerReward[] } | { error: string }> {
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
            rewards: (Array.isArray(rows) ? rows : [])
                .filter((row) => row && row.id && !(row as { archived_at?: string | null }).archived_at)
                .map((row) => ({
                    id: String(row.id),
                    name: String(row.name || '').trim() || say('reward.no_name', 'مكافأة'),
                    costPoints: Math.max(0, Math.round(Number(row.cost_points ?? row.points ?? 0) || 0)),
                    costStamps: Math.max(0, Math.round(Number(row.cost_stamps ?? row.stamps ?? 0) || 0)),
                })),
        };
    } catch {
        return { error: say('reward.err.net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.') };
    }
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
