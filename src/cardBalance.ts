// رصيد الكارت الحقيقي، من غير جلسة.
//
// الرابط اللي مع العميل فيه صورة الرصيد وقت ما الكارت اتطبع، واللي بيقراه دلوقتي
// هو الحقيقة. الدالة على السيرفر محتاجة آخر ٤ أرقام من موبايله، فبنسأله مرة
// واحدة، بنحفظهم على جهازه، وبعد كده بنقرا لوحدنا كل ما يفتح صفحته.

import { cardPublic } from './lib/deliveryApi';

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
    const answer = await cardPublic(shopId, code, phone4);
    if ('error' in answer) {
        // جملة السيرفر العربي بتتعرض زي ما هي (زي «محاولات كتير»)، وأي كود أو
        // تفاصيل تقنية بتطلع في الكونسول وبس.
        const message = answer.error || '';
        const clean = message.length > 0 && /[\u0600-\u06FF]/.test(message) && !/PGRST|schema|transaction|error/i.test(message);
        if (!clean) console.warn('card_public', message);
        return { error: clean ? message : 'مش قادر أجيب رصيدك دلوقتي.' };
    }
    const card = answer.card;
    return {
        points: Number(card.points) || 0,
        stamps: Number(card.stamps) || 0,
        stampsForFree: Number(card.stampsForFree) || 0,
        pointValue: Number(card.pointValue) || 0,
    };
}
