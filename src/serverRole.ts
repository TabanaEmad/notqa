import { useEffect, useState } from 'react';
import { SESSION_EVENT, liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { myRoleInShop } from './lib/membersApi';
import type { MemberRole } from './lib/membersApi';
import { ensureLinkedShop, linkedShop } from './lib/sync';

// مين داخل على المحل ده على السيرفر، مش مين مسجّل على الجهاز.
//
// الاتنين مش حاجة واحدة: الجهاز بيفضل مفتوح على حساب، والسيرفر ممكن يكون فيه
// حساب تاني خالص. الشاشة اللي بتاخد الدور من الجهاز بتوري واجهة صاحب المحل
// لحساب كاشير، وبعدها كل طلب للسيرفر يترفض — وده اللي بيخلي صاحب المحل يشوف
// «مش من صلاحيتك» وهو صاحب المحل.
export type ServerSeat = {
    session: ServerSession | null;
    role: MemberRole | null;
    ready: boolean;
};

export function useServerSeat(): ServerSeat {
    const [seat, setSeat] = useState<ServerSeat>({ session: null, role: null, ready: false });

    useEffect(() => {
        let alive = true;
        const read = async () => {
            const live = await liveSession();
            const shop = (live ? await ensureLinkedShop(live) : null) || linkedShop() || '';
            const mine = live && shop ? await myRoleInShop(live, shop) : null;
            if (!alive) return;
            const role = mine && 'role' in mine ? mine.role : null;
            setSeat({ session: live, role, ready: true });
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
