import { useSyncExternalStore } from 'react';
import { SESSION_EVENT, liveSession, loadProfile, storedSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { myRoleInShop } from './lib/membersApi';
import type { MemberRole } from './lib/membersApi';
import { resolveShopId } from './serverShop';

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
};

const EMPTY = (session: ServerSession | null): ServerSeat => ({
    session,
    role: null,
    name: '',
    email: session ? session.user.email || '' : '',
    answered: false,
    ready: false,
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

async function refresh() {
    const mine = ++run;
    const live = await liveSession();
    const shop = (await resolveShopId(live)) || '';
    const role = live && shop ? await myRoleInShop(live, shop) : null;
    const profile = live ? await loadProfile(live) : null;
    if (mine !== run) return;
    const answered = Boolean(role && 'role' in role);
    // الصف بتاع العضوية اللي داخلة فعلاً، مش أول صف في القايمة: الجدول ممكن
    // يرجّع أكتر من عضو (أو كل أعضاء المحل)، وأول واحد فيهم مش بالضرورة اللي
    // واقف على الشاشة — ده اللي خلّى اسم الكاشير الجديد يبان في هيدر صاحب المحل.
    // صف المحل المفتوح للحساب الداخل. مش أول صف في القايمة، ومش صف محل تاني:
    // الحساب ممكن يكون عضو في أكتر من محل، والاسم بيتبع المحل اللي على الشاشة.
    const rows = profile && !('error' in profile) ? profile.shops : [];
    const member =
        rows.find((row) => row.id === shop && row.userId && live && row.userId === live.user.id) || rows.find((row) => row.id === shop) || null;
    publish({
        session: live,
        role: answered && role && 'role' in role ? role.role : null,
        name: (member && member.member) || '',
        email: live ? live.user.email || '' : '',
        answered,
        ready: true,
    });
}

// الدخول والخروج وتبديل الحساب وتبويب تاني: كلهم بيعلنوا عن نفسهم.
//
// وأول حاجة بتحصل مع الإعلان: الشاشة بتنسى اللي كانت عارفه. الجلسة الجديدة
// معروفة من التخزين في نفس اللحظة، والاسم بيرجع «…» لحد ما السيرفر يرد — أحسن
// من إن اسم اللي كان داخل قبله يفضل معروض.
function sessionChanged() {
    run++;
    publish(EMPTY(storedSession()));
    void refresh();
}

function start() {
    if (started || typeof window === 'undefined') return;
    started = true;
    window.addEventListener(SESSION_EVENT, sessionChanged);
    window.addEventListener('storage', sessionChanged);
    void refresh();
}

const subscribe = (listener: () => void) => {
    start();
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
const getSnapshot = () => current;

export function useServerSeat(): ServerSeat {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
