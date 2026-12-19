import { linkShop, linkedShop } from './lib/sync';
import { loadProfile } from './lib/supabase';
import type { ServerSession, ServerProfile } from './lib/supabase';

// المحل اللي الشاشة بتقرا وبتكتب عليه.
//
// الجهاز بيفتكر محل واحد، والسيرفر عارف الحساب عضو في إيه. لو الحساب عنده أكتر
// من محل، أو الجهاز شايل محل من حساب قديم، الاتنين مش حاجة واحدة — وساعتها
// الشاشة تكتب في محل والهيدر يقول محل تاني. فالسؤال بيتبعت للسيرفر الأول:
// المحل لازم يكون من محلات الحساب ده، وإلا الجهاز ينسى اللي شايله وياخد واحد
// من محلاته.
//
// لو السيرفر مجاوبش (شبكة، توكن)، بنسيب اللي الجهاز عارفه بدل ما نفضّي الشاشة.
//
// القراءة دي كانت بتتبعت من كل شاشة تفتح، ومن الهيدر كمان، ومن كل مرة الشاشة
// بتترسم تاني — قراءة عضوية + كتابة «آخر ظهور» مع كل واحدة. العضوية مش بتتغير
// غير لما الجلسة تتغير، فالرد بيتحفظ شوية، والطلبات اللي بتوصل في نفس اللحظة
// بتستنى نفس الرد بدل ما كل واحد يبعت طلبه.
export type ShopRow = ServerProfile['shops'][number];

const PROFILE_TTL_MS = 30_000;
let cached: { token: string; at: number; rows: ShopRow[] } | null = null;
let running: { token: string; task: Promise<ShopRow[] | null> } | null = null;

// جلسة اتغيرت (دخول، خروج، حساب تاني): الرد القديم مش بتاع صاحبه.
export function forgetShopProfile(): void {
    cached = null;
    running = null;
}

// صفوف عضوية الحساب، أو null لما السيرفر مايردّش. الفشل مش بيتحفظ: المحاولة
// الجاية بتسأل تاني بدل ما تفضل شايلة «مفيش».
export async function shopProfile(session: ServerSession): Promise<ShopRow[] | null> {
    if (cached && cached.token === session.accessToken && Date.now() - cached.at < PROFILE_TTL_MS) return cached.rows;
    if (running && running.token === session.accessToken) return running.task;
    const task = (async () => {
        try {
            const profile = await loadProfile(session);
            if ('error' in profile) return null;
            cached = { token: session.accessToken, at: Date.now(), rows: profile.shops };
            return profile.shops;
        } catch {
            // الشبكة مقطوعة: loadProfile بترمي «Failed to fetch» من غير ما ترجّع
            // نتيجة، والاستثناء كان بيطلع من زرار الحفظ ويفقد اللي اتكتب.
            return null;
        }
    })();
    running = { token: session.accessToken, task };
    const rows = await task;
    if (running && running.task === task) running = null;
    return rows;
}

// المحل اللي يتفتح من قايمة محلات الحساب: اللي الجهاز فاكره لو لسه معاه، وإلا
// أول محل. واحد بس هو اللي بيتفتح — مش تخمين بين اتنين.
export function pickShopId(rows: ShopRow[] | null): string | null {
    const ids = (rows || []).map((row) => row.id).filter(Boolean);
    if (ids.length === 0) return null;
    const remembered = linkedShop();
    const pick = remembered && ids.includes(remembered) ? remembered : ids[0];
    if (pick !== remembered) linkShop(pick);
    return pick;
}

export async function resolveShopId(session: ServerSession | null): Promise<string | null> {
    if (!session) return null;
    const rows = await shopProfile(session);
    if (!rows) return linkedShop();
    return pickShopId(rows);
}
