// اللعبة العامة: النداءات اللي الصفحة بتعملها، من غير أي جلسة ومن غير كارت.
//
// الأسئلة والنتيجة من السيرفر. الصفحة مش بتعرف الإجابة الصح ولا بتحسب نتيجة.
// الدالتين دول لسه بيتكتبوا على السيرفر (migration-20)، فقبل ما ينزلوا بيرجعوا
// رسالة مفهومة بدل ما الصفحة تبان مكسورة.

import { SUPABASE_KEY, SUPABASE_URL } from './lib/supabase';
import type { GameAnswer, GameRound } from './lib/gameServer';

export type GuestResult = { ok: true; score: number; rank: number; of: number; nickname: string };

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

export { gameBoard, gameQuestions, isGameError, isGameFail, isNotOpenYet } from './lib/gameServer';
export type { BoardRow, GameAnswer, GameRound } from './lib/gameServer';
export { gameLeads, gameLeadsCount } from './lib/gameApi';
export type { GameLead } from './lib/gameApi';
