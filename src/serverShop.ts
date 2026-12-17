import { linkShop, linkedShop } from './lib/sync';
import { loadProfile } from './lib/supabase';
import type { ServerSession } from './lib/supabase';

// المحل اللي الشاشة بتقرا وبتكتب عليه.
//
// الجهاز بيفتكر محل واحد، والسيرفر عارف الحساب عضو في إيه. لو الحساب عنده أكتر
// من محل، أو الجهاز شايل محل من حساب قديم، الاتنين مش حاجة واحدة — وساعتها
// الشاشة تكتب في محل والهيدر يقول محل تاني. فالسؤال بيتبعت للسيرفر الأول:
// المحل لازم يكون من محلات الحساب ده، وإلا الجهاز ينسى اللي شايله وياخد واحد
// من محلاته.
//
// لو السيرفر مجاوبش (شبكة، توكن)، بنسيب اللي الجهاز عارفه بدل ما نفضّي الشاشة.
export async function resolveShopId(session: ServerSession | null): Promise<string | null> {
    if (!session) return null;
    let profile: Awaited<ReturnType<typeof loadProfile>>;
    try {
        profile = await loadProfile(session);
    } catch {
        // الشبكة مقطوعة: loadProfile بترمي «Failed to fetch» من غير ما ترجّع
        // نتيجة، والاستثناء كان بيطلع من زرار الحفظ ويفقد اللي اتكتب. الجهاز
        // بيكمل باللي عارفه، والكتابة بعد كده بترجع جملة عادية.
        return linkedShop();
    }
    if ('error' in profile) return linkedShop();
    const ids = profile.shops.map((shop) => shop.id).filter(Boolean);
    if (ids.length === 0) return null;
    const remembered = linkedShop();
    const pick = remembered && ids.includes(remembered) ? remembered : ids[0];
    if (pick !== remembered) linkShop(pick);
    return pick;
}
