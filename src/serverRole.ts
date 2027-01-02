import { useSyncExternalStore } from 'react';
import { SESSION_EVENT, liveSession, mustChangeServerPassword, storedSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import type { MemberRole } from './lib/membersApi';
import { forgetShopProfile, pickShopId, shopProfile } from './serverShop';

// مين داخل على المحل ده على السيرفر، مش مين مسجّل على الجهاز.
//
// الاتنين مش حاجة واحدة: الجهاز بيفضل مفتوح على حساب، والسيرفر ممكن يكون فيه
// حساب تاني خالص. الشاشة اللي بتاخد الدور من الجهاز بتوري واجهة صاحب المحل
// لحساب كاشير، وبعدها كل طلب للسيرفر يترفض — وده اللي بيخلي صاحب المحل يشوف
// «مش من صلاحيتك» وهو صاحب المحل.
//
// الجلسة هنا حاجة واحدة على مستوى التطبيق، مش نسخة في كل شاشة: مصدر واحد،
// حدث واحد بيحدّثه، وكل اللي بيقرا بيسمع منه. والاسم بيتقرا من الكائن ده وقت
// الرندر — مش متخزّن في حالة بتتبني مرة واحدة.
export type ServerSeat = {
    session: ServerSession | null;
    role: MemberRole | null;
    // اسم صاحب الحساب على السيرفر (من صف العضوية)، مش اسم حساب الجهاز.
    name: string;
    // بريد الحساب الداخل: بيبان لو العضوية مش حاطة اسم، عشان الشاشة متضطرش
    // ترجع لاسم حساب الجهاز — اللي هو شخص تاني.
    email: string;
    // The server actually answered the question. A network failure is not an
    // answer: an owner offline must not be demoted to a cashier by a dropped
    // request, so the screen keeps the device's role until the server speaks.
    answered: boolean;
    ready: boolean;
    // الحساب لسه بكلمة سر حد تاني: التطبيق بيوقف على شاشة تغيير الباسورد
    // قبل أي شاشة تانية. null يعني لسه مش معروف (أو مفيش جلسة).
    mustChange: boolean | null;
};

const EMPTY = (session: ServerSession | null): ServerSeat => ({
    session,
    role: null,
    name: '',
    email: session ? session.user.email || '' : '',
    answered: false,
    ready: false,
    mustChange: null,
});

let current: ServerSeat = EMPTY(typeof window === 'undefined' ? null : storedSession());
const listeners = new Set<() => void>();
// رقم كل قراءة: قراءة قديمة بتوصل متأخرة مش مسموح لها تكتب فوق واحدة أحدث.
let run = 0;
let started = false;

function publish(next: ServerSeat) {
    current = next;
    listeners.forEach((listener) => listener());
}

// قراءة واحدة للدور والاسم والمحل: العضوية نفسها بترجّع التلاتة، فمفيش سبب
// تسأل السيرفر تلات مرات على نفس الصف. وقراءة واحدة في المرة: الشاشة اللي
// بتترسم تاني بتبعت طلب، والطلب اللي جاي في نفس اللحظة بيستنى اللي شغال بدل ما
// يبعت واحد تاني وراه.
let refreshing: Promise<void> | null = null;
let refreshedAt = 0;
const MIN_GAP_MS = 4000;

async function readSeat() {
    const mine = ++run;
    const live = await liveSession();
    const [rows, mustChange] = await Promise.all([
        live ? shopProfile(live) : Promise.resolve(null),
        live ? mustChangeServerPassword(live) : Promise.resolve(null),
    ]);
    if (mine !== run) return;
    const shop = live ? pickShopId(rows) : null;
    // الصف بتاع العضوية اللي داخلة فعلاً، مش أول صف في القايمة: الجدول ممكن
    // يرجّع أكتر من عضو (أو كل أعضاء المحل)، وأول واحد فيهم مش بالضرورة اللي
    // واقف على الشاشة — ده اللي خلّى اسم الكاشير الجديد يبان في هيدر صاحب المحل.
    // صف المحل المفتوح للحساب الداخل. مش أول صف في القايمة، ومش صف محل تاني:
    // الحساب ممكن يكون عضو في أكتر من محل، والاسم بيتبع المحل اللي على الشاشة.
    const member =
        (rows || []).find((row) => row.id === shop && row.userId && live && row.userId === live.user.id) || (rows || []).find((row) => row.id === shop) || null;
    publish({
        session: live,
        role: member ? (member.role === 'owner' ? 'owner' : 'cashier') : null,
        name: (member && member.member) || '',
        email: live ? live.user.email || '' : '',
        // السيرفر رد على سؤال العضوية (حتى لو الرد إن مفيش عضوية). الشبكة اللي
        // قطعت مش رد: صاحب المحل أوفلاين مايتنزلش لكاشير بسبب طلب ضاع.
        answered: Boolean(live && rows),
        ready: true,
        mustChange,
    });
}

function refresh(force = false): Promise<void> {
    if (refreshing) return refreshing;
    if (!force && Date.now() - refreshedAt < MIN_GAP_MS) return Promise.resolve();
    const task = readSeat().finally(() => {
        if (refreshing === task) refreshing = null;
        refreshedAt = Date.now();
    });
    refreshing = task;
    return task;
}

// الدخول والخروج وتبديل الحساب وتبويب تاني: كلهم بيعلنوا عن نفسهم.
//
// وأول حاجة بتحصل مع الإعلان: الشاشة بتنسى اللي كانت عارفه. الجلسة الجديدة
// معروفة من التخزين في نفس اللحظة، والاسم بيرجع «…» لحد ما السيرفر يرد — أحسن
// من إن اسم اللي كان داخل قبله يفضل معروض.
function sessionChanged() {
    run++;
    forgetShopProfile();
    publish(EMPTY(storedSession()));
    void refresh(true);
}

function start() {
    if (started || typeof window === 'undefined') return;
    started = true;
    window.addEventListener(SESSION_EVENT, sessionChanged);
    window.addEventListener('storage', sessionChanged);
    void refresh(true);
}

const subscribe = (listener: () => void) => {
    start();
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
const getSnapshot = () => current;

// بعد ما الباسورد يتغيّر، العلم بيرتفع على السيرفر: قراءة جديدة بتشيل بوابة
// الإجبار وبتكمّل عادي.
export function refreshServerSeat(): void {
    void refresh(true);
}

export function useServerSeat(): ServerSeat {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
