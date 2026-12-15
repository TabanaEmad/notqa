import { useEffect, useState } from 'react';
import { liveSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import { linkedShop } from './lib/sync';
import { listShifts } from './lib/shiftsApi';

// حالة الوردية من السيرفر، للشاشات اللي بتتكلم عن الوردية من غير ما تكون هي
// شاشة الورديات (اللوحة والفواتير).
//
// قبل كده كانت بتتقرا من دفتر الجهاز (`openShift(store.ops.front)`): أي جهاز ما
// فتحش الوردية بنفسه كان يقول «مفيش وردية مفتوحة» والوردية شغالة على السيرفر.
// ودلوقتي كمان: قراءة فشلت مش «مفيش وردية» — ليها حالة لوحدها.
export type ShiftState =
    | { kind: 'device' } // الجهاز لوحده: مفيش محل مربوط بالسيرفر
    | { kind: 'signedOut' } // المحل مربوط، والجلسة مش موجودة أو انتهت
    | { kind: 'loading' }
    | { kind: 'open'; openedAt: number; openingFloat: number }
    | { kind: 'none' }
    | { kind: 'unavailable' };

export function useServerShift(): ShiftState {
    const [state, setState] = useState<ShiftState>({ kind: 'loading' });

    useEffect(() => {
        let alive = true;
        const read = async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!alive) return;
            if (!shopId) {
                setState({ kind: 'device' });
                return;
            }
            // محل مربوط من غير جلسة: مش وضع جهاز، ده محتاج تسجيل دخول. مايتحولش
            // بصمت لدفتر الجهاز.
            if (!session) {
                setState({ kind: 'signedOut' });
                return;
            }
            const answer = await listShifts(session, shopId, { status: 'open', limit: 1 });
            if (!alive) return;
            if ('error' in answer) {
                setState({ kind: 'unavailable' });
                return;
            }
            const open = answer.shifts[0];
            setState(open ? { kind: 'open', openedAt: open.openedAt, openingFloat: open.openingFloat } : { kind: 'none' });
        };
        void read();
        const tick = () => {
            void read();
        };
        window.addEventListener('online', tick);
        document.addEventListener('visibilitychange', tick);
        return () => {
            alive = false;
            window.removeEventListener('online', tick);
            document.removeEventListener('visibilitychange', tick);
        };
    }, []);

    return state;
}
