import { useEffect, useState } from 'react';
import { liveSession } from './lib/supabase';
import { listCustomers } from './lib/customersApi';
import { resolveShopId } from './serverShop';

// رصيد النقاط لكل عميل، من السيرفر.
//
// كل شاشة بتعرض رصيد لازم تقرا من هنا: الرصيد بيتغيّر على السيرفر (طلب خصم نقاط،
// استبدال عند الكاشير)، ودفتر الجهاز بيفضل شايل الرقم القديم. ولو السيرفر لسه
// مجاوبش، الشاشة تقول «—» — صفر بيقول للعميل «مفيش عندك نقط» وهو عنده.
export type ServerPoints = {
    ready: boolean;
    // بندوّر بالـid أو الكود أو الموبايل، لأن عميل الجهاز ممكن يكون ليه كود مختلف.
    pointsOf: (keys: { id?: string; code?: string; phone?: string }) => number | null;
    stampsOf: (keys: { id?: string; code?: string; phone?: string }) => number | null;
    totalPoints: number | null;
    totalStamps: number | null;
    customers: number | null;
};

export function useServerPoints(): ServerPoints {
    const [rows, setRows] = useState<{ id: string; code: string; phone: string; points: number; stamps: number }[] | null>(null);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const shop = (live ? await resolveShopId(live) : null) || '';
            if (!live || !shop) {
                if (alive) setReady(true);
                return;
            }
            const answer = await listCustomers(live, shop, { limit: 500 });
            if (!alive) return;
            if ('ok' in answer && answer.ok) {
                setRows(
                    answer.customers
                        .filter((row) => !row.archivedAt)
                        .map((row) => ({ id: row.id, code: row.code, phone: row.phone, points: row.points, stamps: row.stamps })),
                );
            }
            setReady(true);
        })();
        return () => {
            alive = false;
        };
    }, []);

    const find = (keys: { id?: string; code?: string; phone?: string }) => {
        if (!rows) return null;
        const id = (keys.id || '').trim();
        const code = (keys.code || '').trim();
        const phone = (keys.phone || '').trim();
        return (
            rows.find((row) => id && row.id === id) ||
            rows.find((row) => code && row.code === code) ||
            rows.find((row) => phone && row.phone === phone) ||
            null
        );
    };

    return {
        ready,
        pointsOf: (keys) => {
            const row = find(keys);
            return row ? row.points : null;
        },
        stampsOf: (keys) => {
            const row = find(keys);
            return row ? row.stamps : null;
        },
        totalPoints: rows ? rows.reduce((sum, row) => sum + row.points, 0) : null,
        totalStamps: rows ? rows.reduce((sum, row) => sum + row.stamps, 0) : null,
        customers: rows ? rows.length : null,
    };
}
