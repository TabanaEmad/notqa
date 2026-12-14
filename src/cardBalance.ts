// رصيد الكارت الحقيقي، من غير جلسة.
//
// الرابط اللي مع العميل فيه صورة الرصيد وقت ما الكارت اتطبع، واللي بيقراه دلوقتي
// هو الحقيقة. الدالة على السيرفر محتاجة آخر ٤ أرقام من موبايله، فبنسأله مرة
// واحدة، بنحفظهم على جهازه، وبعد كده بنقرا لوحدنا كل ما يفتح صفحته.

import { SUPABASE_KEY, SUPABASE_URL } from './lib/supabase';

const PHONE4_KEY = 'notqa.card.phone4.v1';

export type LiveCard = { points: number; stamps: number; stampsForFree: number; pointValue: number };

function phone4Map(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(PHONE4_KEY);
        return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
        return {};
    }
}

export function savedPhone4(code: string): string {
    return phone4Map()[code] || '';
}

export function savePhone4(code: string, value: string) {
    try {
        const map = phone4Map();
        map[code] = value;
        window.localStorage.setItem(PHONE4_KEY, JSON.stringify(map));
    } catch {
        // التخزين مقفول: هنسأله تاني المرة الجاية
    }
}

export async function readLiveCard(shopId: string, code: string, phone4: string): Promise<LiveCard | { error: string }> {
    if (!shopId || !code) return { error: 'مفيش كارت.' };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/card_public`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ p_shop: shopId, p_code: code, p_phone4: phone4 }),
        });
        const text = await response.text();
        let body: unknown = null;
        try {
            body = JSON.parse(text);
        } catch {
            body = null;
        }
        if (!response.ok) {
            // جملة السيرفر العربي بتتعرض زي ما هي (زي «محاولات كتير»)، وأي كود أو
            // تفاصيل تقنية بتطلع في الكونسول وبس.
            const message = body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string' ? (body as { message: string }).message : '';
            const clean = message.length > 0 && /[\u0600-\u06FF]/.test(message) && !/PGRST|schema|transaction|error/i.test(message);
            if (!clean) console.warn('card_public', response.status, text);
            return { error: clean ? message : 'مش قادر أجيب رصيدك دلوقتي.' };
        }
        const row = (Array.isArray(body) ? body[0] : body) as { points?: number; stamps?: number; stamps_for_free?: number; point_value?: number } | null;
        if (!row) return { error: 'مفيش رصيد على الكارت ده.' };
        return {
            points: Number(row.points) || 0,
            stamps: Number(row.stamps) || 0,
            stampsForFree: Number(row.stamps_for_free) || 0,
            pointValue: Number(row.point_value) || 0,
        };
    } catch (error) {
        console.warn('card_public', error);
        return { error: 'مش قادر أجيب رصيدك دلوقتي.' };
    }
}
