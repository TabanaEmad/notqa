
// ---------- اللي سابوا أرقامهم ----------
//
// الضيف بيسيب رقمه مع نتيجته، وصاحب المحل بيشوفهم هنا. الشكل بيتقرا بتحفظ لأن
// أسماء الأعمدة لسه بتتظبط على السيرفر.

export type LeadRow = { phone: string; nickname: string; score: number | null; at: string };

const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
    for (const key of keys) {
        const found = row[key];
        if (found !== undefined && found !== null && found !== '') return found;
    }
    return undefined;
};

export async function gameLeads(session: ServerSession, shopId: string): Promise<{ ok: true; leads: LeadRow[] } | { ok: false; error: string; code?: string }> {
    const answer = await post<Record<string, unknown>[]>('game_leads_list', { p_shop: shopId }, session);
    if (Array.isArray(answer)) {
        return {
            ok: true,
            leads: answer.map((row) => ({
                phone: String(pick(row, ['phone', 'p_phone', 'mobile']) || ''),
                nickname: String(pick(row, ['nickname', 'name', 'p_nickname']) || ''),
                score: Number.isFinite(Number(pick(row, ['score', 'p_score']))) ? Number(pick(row, ['score', 'p_score'])) : null,
                at: String(pick(row, ['created_at', 'at', 'ts']) || ''),
            })),
        };
    }
    return answer;
}

export async function gameLeadsCount(session: ServerSession, shopId: string): Promise<number | null> {
    const answer = await post<unknown>('game_leads_count', { p_shop: shopId }, session);
    if (typeof answer === 'number') return answer;
    if (typeof answer === 'string' && Number.isFinite(Number(answer))) return Number(answer);
    return null;
}
