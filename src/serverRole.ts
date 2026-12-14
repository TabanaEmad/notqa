import { useEffect, useRef, useState } from 'react';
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
export type ServerSeat = {
    session: ServerSession | null;
    role: MemberRole | null;
    // اسم صاحب الحساب على السيرفر (من صف العضوية)، مش اسم حساب الجهاز: الاتنين
    // ممكن يكونوا نفس الجهاز بحسابين مختلفين على السيرفر.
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

export function useServerSeat(): ServerSeat {
    const [seat, setSeat] = useState<ServerSeat>(() => EMPTY(storedSession()));
    // رقم كل قراءة: قراءة قديمة بتوصل متأخرة مش مسموح لها تكتب فوق واحدة أحدث.
    // من غير ده، الخروج والدخول ورا بعض بيسيبوا اسم الحساب اللي قبله على الشاشة.
    const run = useRef(0);

    useEffect(() => {
        let alive = true;
        const read = async () => {
            const mine = ++run.current;
            const live = await liveSession();
            const shop = (await resolveShopId(live)) || '';
            const role = live && shop ? await myRoleInShop(live, shop) : null;
            const profile = live ? await loadProfile(live) : null;
            if (!alive || mine !== run.current) return;
            const answered = Boolean(role && 'role' in role);
            const member = profile && !('error' in profile) ? profile.shops.find((row) => row.id === shop) || profile.shops[0] : null;
            setSeat({
                session: live,
                role: answered && role && 'role' in role ? role.role : null,
                name: (member && member.member) || '',
                email: live ? live.user.email || '' : '',
                answered,
                ready: true,
            });
        };
        void read();
        // الدخول والخروج وتبديل الحساب بيعلنوا عن نفسهم، فالشاشات بتقرا الدور
        // الجديد على طول — من غير ريلود.
        //
        // وأول حاجة بتحصل مع الإعلان: الشاشة بتنسى اللي كانت عارفه. الجلسة
        // الجديدة معروفة من التخزين في نفس اللحظة، والاسم بيرجع «…» لحد ما
        // السيرفر يرد — أحسن من إن اسم اللي كان داخل قبله يفضل شغّال.
        const onChange = () => {
            run.current++;
            setSeat(EMPTY(storedSession()));
            void read();
        };
        window.addEventListener(SESSION_EVENT, onChange);
        // تبويب تاني بيدخل أو بيخرج: نفس الحكاية، والحدث بييجي من المتصفح.
        window.addEventListener('storage', onChange);
        return () => {
            alive = false;
            window.removeEventListener(SESSION_EVENT, onChange);
            window.removeEventListener('storage', onChange);
        };
    }, []);

    return seat;
}
