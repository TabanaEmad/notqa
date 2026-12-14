// The game a visitor plays from an advert, and the number they leave behind.
//
// The visitor has no card, so nothing here asks for one. The two things this file
// can promise are the ones the server enforces: a number is a real Egyptian
// mobile, and the same number on the same day is one lead, not two.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type GameError = { ok: false; error: string; code?: string };

type ErrorBody = { message?: string; error?: string; code?: string };

function headers(session: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): GameError {
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as ErrorBody;
        message = body.message || body.error || '';
        code = body.code || '';
    } catch {
        message = text.slice(0, 160);
    }
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined };
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('game.err.deploy', 'الحاجة دي محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404' };
    }
    if (code === '42501' || status === 401 || status === 403) {
        return { ok: false, error: say('game.err.denied', 'الحساب اللي داخل بيه مش مسموح له بالحاجة دي.'), code };
    }
    return { ok: false, error: message || say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined };
}

async function rpc<T>(name: string, args: Record<string, unknown>, session: ServerSession | null): Promise<{ ok: true; data: T } | GameError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(args),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

export type GameLead = { id: string; phone: string; nickname: string | null; score: number; roundDate: string; createdAt: number };

// The visitor leaves their number after playing. Optional, and never required to
// see a score. The server keeps one row per number per day, so a second leave
// updates the same lead instead of making a second one.
export async function guestGameLead(shopId: string, phone: string, nickname?: string | null, score?: number): Promise<{ ok: true; id: string } | GameError> {
    const answer = await rpc<string>('game_guest_lead', { p_shop: shopId, p_phone: phone, p_nickname: nickname || null, p_score: score || 0 }, null);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('game.err.no_lead', 'الرقم ماتسجلش. جرب تاني.') };
    return { ok: true, id };
}

// The owner's list: who played and left a number, newest first.
export async function gameLeads(session: ServerSession, shopId: string): Promise<{ ok: true; leads: GameLead[] } | GameError> {
    const answer = await rpc<{ id: string; phone: string; nickname: string | null; score: number; round_date: string; created_at: string }[]>(
        'game_leads_list',
        { p_shop: shopId, p_limit: 200 },
        session,
    );
    if ('error' in answer) return answer;
    return {
        ok: true,
        leads: (Array.isArray(answer.data) ? answer.data : []).map((row) => ({
            id: row.id,
            phone: row.phone,
            nickname: row.nickname || null,
            score: Number(row.score) || 0,
            roundDate: row.round_date,
            createdAt: new Date(row.created_at).getTime(),
        })),
    };
}

export async function gameLeadsCount(session: ServerSession, shopId: string): Promise<{ ok: true; count: number } | GameError> {
    const answer = await rpc<number>('game_leads_count', { p_shop: shopId }, session);
    if ('error' in answer) return answer;
    return { ok: true, count: Number(answer.data) || 0 };
}
