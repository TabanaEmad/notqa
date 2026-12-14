// اللعبة العامة: اللي بتفتح من إعلان، من غير أي تسجيل دخول.
//
// العميل بيدوس على لينك، بيلاقي نفسه في جولة النهاردة على طول. مفيش شاشة محل،
// مفيش كارت، مفيش كلمة سر. اللي بيسيبه في الآخر رقم موبايله اختياري، ولو سيبه
// بيتسجل مع نتيجته عشان المحل يقدر يتواصل معاه لو دخل المنافسة.
//
// الأسئلة والنتيجة من السيرفر زي شاشة اللعبة اللي في الكارت: الشاشة دي مش بتعرف
// الإجابة الصح، ولا بتحسب نتيجة.

import { SUPABASE_KEY, SUPABASE_URL } from './lib/supabase';
import { gameBoard, gameQuestions, isGameError, isGameFail, isNotOpenYet } from './lib/gameServer';
import type { BoardRow, GameAnswer, GameRound } from './lib/gameServer';

export type GuestResult = { ok: true; score: number; rank: number; of: number; nickname: string };

// دالة الضيف. لما تنزل على المشروع، النداء ده بيشتغل زي ما هو؛ وقبل كده بترجع
// رسالة مفهومة بدل ما الصفحة تبان مكسورة.
export async function guestQuestions(shopId: string): Promise<GameRound | { ok: false; reason: string } | { error: string; code?: string }> {
    return post('game_guest_questions', { p_shop: shopId });
}

export async function guestSubmit(
    shopId: string,
    nickname: string,
    answers: GameAnswer[],
    phone?: string,
): Promise<GuestResult | { ok: false; reason: string } | { error: string; code?: string }> {
    return post('game_guest_submit', { p_shop: shopId, p_nickname: nickname, p_answers: answers, p_phone: phone || null });
}

async function post<T>(name: string, body: Record<string, unknown>): Promise<T | { error: string; code?: string }> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(body),
        });
        const text = await response.text();
        const parsed = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const row = parsed as { message?: string; code?: string } | null;
            return { error: String(row?.message || `كود ${response.status}`), code: row?.code };
        }
        return parsed as T;
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

export { gameBoard, gameQuestions, isGameError, isGameFail, isNotOpenYet };
export type { BoardRow, GameAnswer, GameRound };
