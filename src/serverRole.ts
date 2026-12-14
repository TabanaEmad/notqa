import { useEffect, useState } from 'react';
import { SESSION_EVENT, liveSession, loadProfile } from './lib/supabase';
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
    // The server actually answered the question. A network failure is not an
    // answer: an owner offline must not be demoted to a cashier by a dropped
    // request, so the screen keeps the device's role until the server speaks.
    answered: boolean;
    ready: boolean;
};

export function useServerSeat(): ServerSeat {
    const [seat, setSeat] = useState<ServerSeat>({ session: null, role: null, name: '', answered: false, ready: false });

    useEffect(() => {
        let alive = true;
        const read = async () => {
            const live = await liveSession();
            const shop = (await resolveShopId(live)) || '';
            const mine = live && shop ? await myRoleInShop(live, shop) : null;
            const profile = live ? await loadProfile(live) : null;
            if (!alive) return;
            const answered = Boolean(mine && 'role' in mine);
            const role = answered && mine && 'role' in mine ? mine.role : null;
            const member = profile && !('error' in profile) ? (profile.shops.find((row) => row.id === shop) || profile.shops[0]) : null;
            setSeat({ session: live, role, name: (member && member.member) || '', answered, ready: true });
        };
        void read();
        // الدخول والخروج وتبديل الحساب بيعلنوا عن نفسهم، فالشاشات بتقرا الدور
        // الجديد على طول — من غير ريلود.
        const onChange = () => {
            void read();
        };
        window.addEventListener(SESSION_EVENT, onChange);
        return () => {
            alive = false;
            window.removeEventListener(SESSION_EVENT, onChange);
        };
    }, []);

    return seat;
}
