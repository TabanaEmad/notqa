// منافسة العملاء على الأفلام: النداءات اللي الشاشات بتعملها، بأسماء الدوال زي ما
// هي في games-phase-b.sql.
//
// كل نداء بيرجع { error } لما يفشل، والصفحة بتقول اللي حصل. ومفيش هنا أي رقم
// بيتحسب على الجهاز: الشاشة بتبعت اختيارات، والسيرفر هو اللي بيحسب النتيجة،
// عشان اللي بيتكتب في اللوحة يكون رقم السيرفر مش رقم الموبايل.
//
// الكود هو الهوية: بيتقرا من كارت العميل وبيتبعت مع كل نداء، والسيرفر بيتأكد
// إنه عميل في نفس المحل. الاسم اللي بيتعرض على اللوحة اسم مستعار اختاره اللاعب،
// والسيرفر بيسقط لاسمه الأول لو سابه فاضي.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';

export type GameError = { error: string; code?: string };

export function isGameError(value: unknown): value is GameError {
    return Boolean(value) && typeof value === 'object' && 'error' in (value as Record<string, unknown>);
}

// الدوال لسه مش مطبقة على المشروع؟ ده مش عطل في الصفحة، ده باب لسه مقفول،
// والصفحة لازم تقول كده بدل ما تقول «مفيش نتايج».
// الباب مقفول بقرار صاحب المحل: مش عطل، والشاشة بتخفي اللعبة بدل ما تشتكي.
export function isClosed(error: GameError): boolean {
    return String(error.code || '') === '42502' || /مقفولة/.test(error.error || '');
}

export function isNotOpenYet(error: GameError): boolean {
    const text = `${error.code || ''} ${error.error || ''}`;
    return /PGRST202|PGRST205|42883|404|Could not find the (function|table)|does not exist/i.test(text);
}

async function post<T>(name: string, body: Record<string, unknown>, session?: ServerSession | null): Promise<T | GameError> {
    try {
        const headers: Record<string, string> = {
            apikey: SUPABASE_KEY,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        };
        if (session) headers.Authorization = `Bearer ${session.accessToken}`;
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
        });
        const text = await response.text();
        const parsed = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const body = parsed as { message?: string; code?: string } | null;
            return { error: String(body?.message || `كود ${response.status}`), code: body?.code };
        }
        return parsed as T;
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- العميل ----------

export type GameOption = { id: string; title: string };
export type GameQuestion = { i: number; clues: string[]; options: GameOption[] };
// السيرفر بيرد نتيجة عادية مش استثناء: {ok:false, reason}. الأسباب اللي بتيجي
// من الحراس: bad_code / too_many / locked / slow، ومن الحالة: closed / played.
export type GameFail = { ok: false; reason: string };
export type GameRound = { ok: true; round: string; played: boolean; films: GameQuestion[] };
export type GameAnswer = { i: number; pick: string; clue: number };
export type GameResult = { ok: true; score: number; rank: number; of: number; nickname: string; phone?: string | null };
export type BoardRow = { nickname: string; score: number };

export function gameQuestions(shopId: string, code: string): Promise<GameRound | GameFail | GameError> {
    return post<GameRound | GameFail>('game_questions', { p_shop: shopId, p_code: code });
}

// السبب اللي رجع من السيرفر، بالكلام اللي بيتقال للعميل.
export const FAIL_TEXT: Record<string, string> = {
    bad_code: 'الكود ده مش عميل في المحل.',
    too_many: 'محاولات كتير في وقت قصير. استنى دقيقة وجرب تاني.',
    locked: 'الكود ده مقفول ربع ساعة بعد محاولات غلط.',
    slow: 'استنى شوية بين المحاولات.',
    no_round: 'مفيش جولة النهاردة.',
    bad_answers: 'الإجابات مش مفهومة.',
    bad_device: 'الجهاز مش معرّف. افتح الصفحة تاني وجرب.',
    bad_phone: 'الرقم لازم يكون موبايل مصري، ١١ رقم ويبدأ بـ٠١.',
};

export function isGameFail(value: unknown): value is GameFail {
    return Boolean(value) && typeof value === 'object' && (value as { ok?: unknown }).ok === false;
}

export async function gameSubmit(shopId: string, code: string, nickname: string, answers: GameAnswer[], phone?: string): Promise<GameResult | GameFail | GameError> {
    const base = { p_shop: shopId, p_code: code, p_nickname: nickname, p_answers: answers };
    const answer = await post<GameResult | GameFail>('game_submit', { ...base, p_phone: phone && phone.trim() ? phone.trim() : null });
    // سيرفر لسه على النسخة اللي مفيهاش p_phone: بنبعت من غيره بدل ما اللعب يقع.
    // النتيجة بتتحفظ، والرقم بس هو اللي بيتأجل لحد ما السكيما تتحدث.
    if (isGameError(answer) && isNotOpenYet(answer)) {
        return post<GameResult | GameFail>('game_submit', base);
    }
    return answer;
}

// الرقم بعد الجولة: اللاعب اللي لعب ونسي رقمه يضيفه، لنفسه وفي نفس اليوم بس.
export function gameSetPhone(shopId: string, code: string, phone: string): Promise<{ ok: true; phone: string } | GameFail | GameError> {
    return post<{ ok: true; phone: string } | GameFail>('game_set_phone', { p_shop: shopId, p_code: code, p_phone: phone });
}

export function gameBoard(shopId: string, period: 'today' | 'week' = 'today'): Promise<BoardRow[] | GameError> {
    return post<BoardRow[]>('game_board', { p_shop: shopId, p_period: period });
}

// ---------- صاحب المحل ----------

export function gameSet(session: ServerSession, shopId: string, films: boolean, contest: boolean): Promise<null | GameError> {
    return post<null>('game_admin_set', { p_shop: shopId, p_films: films, p_contest: contest }, session);
}

// حالة المفتاح. صف مش موجود = مقفولة، مش خطأ.
export async function readGameSettings(session: ServerSession, shopId: string): Promise<{ contest: boolean; films: boolean } | GameError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/game_settings?select=contest_on,films_on&shop_id=eq.${shopId}&limit=1`, {
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' },
        });
        const text = await response.text();
        const body = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const row = body as { message?: string; code?: string } | null;
            return { error: String(row?.message || `كود ${response.status}`), code: row?.code };
        }
        const row = Array.isArray(body) ? (body[0] as { contest_on?: boolean; films_on?: boolean } | undefined) : undefined;
        return { contest: Boolean(row && row.contest_on), films: Boolean(row && row.films_on) };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// قراءة ورق اللعب لصاحب المحل: من الجدول مباشرة، لأن السياسة في الداتابيز بتسمح
// لصاحب المحل بس. الشاشة محتاجة الصف نفسه عشان تقدر تخفي اسم.
export type PlayRow = { id: string; nickname: string; score: number; created_at: string; hidden: boolean; phone: string | null };

export async function listPlays(session: ServerSession, shopId: string): Promise<PlayRow[] | GameError> {
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/game_plays?select=id,nickname,score,created_at,hidden,phone&shop_id=eq.${shopId}&order=created_at.desc&limit=50`,
            { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, Accept: 'application/json' } },
        );
        const text = await response.text();
        const body = text ? JSON.parse(text) : null;
        if (!response.ok) {
            const row = body as { message?: string; code?: string } | null;
            return { error: String(row?.message || `كود ${response.status}`), code: row?.code };
        }
        return Array.isArray(body) ? (body as PlayRow[]) : [];
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

export async function hidePlay(session: ServerSession, playId: string, hidden: boolean): Promise<{ ok: true } | GameError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/game_plays?id=eq.${playId}`, {
            method: 'PATCH',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal',
            },
            body: JSON.stringify({ hidden }),
        });
        if (!response.ok) {
            const text = await response.text();
            const body = text ? (JSON.parse(text) as { message?: string; code?: string }) : null;
            return { error: String(body?.message || `كود ${response.status}`), code: body?.code };
        }
        return { ok: true };
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- الزائر من غير كارت ----------
//
// الزائر مالوش كود، فالهوية بتبقى الجهاز: معرّف بيتولد على الجهاز ويتخزن عنده،
// والسيرفر بيستخدمه مكان الكود. الجولة والتصحيح واللوحة كلهم نفس حاجة العملاء —
// مفيش نسخة تانية من المنطق، ولا لوحة تانية، عشان الترتيب مايتقسمش.

export type GuestRound = GameRound;
export type GuestResult = GameResult;

export function guestGameQuestions(shopId: string, device: string): Promise<GuestRound | GameFail | GameError> {
    return post<GuestRound | GameFail>('game_guest_questions', { p_shop: shopId, p_device: device });
}

export function guestGameSubmit(shopId: string, device: string, nickname: string, answers: GameAnswer[]): Promise<GuestResult | GameFail | GameError> {
    return post<GuestResult | GameFail>('game_guest_submit', { p_shop: shopId, p_device: device, p_nickname: nickname, p_answers: answers });
}

export function guestGameBoard(shopId: string, period: 'today' | 'week' = 'today'): Promise<BoardRow[] | GameError> {
    return post<BoardRow[]>('game_guest_board', { p_shop: shopId, p_period: period });
}

// ---------- الرقم اللي الزائر بيسيبه ----------

export type GameLead = { id: string; phone: string; nickname: string | null; score: number; roundDate: string; createdAt: number };

// اختياري تمامًا، وبعد الجولة. نفس الرقم في نفس اليوم بيحدّث نفس الصف مش بيعمل
// صف تاني. الرقم بيتحقق على السيرفر (موبايل مصري)، والغلط بيرجع بالرسالة العربية.
// من غير نتيجة: السيرفر بياخد النتيجة من الجولة اللي هو نفسه صحّحها للجهاز ده،
// مش من رقم بيجي من المتصفح.
export async function guestGameLead(shopId: string, device: string, phone: string, nickname?: string | null): Promise<{ ok: true; id: string } | GameError> {
    const answer = await post<string>('game_guest_lead', { p_shop: shopId, p_device: device, p_phone: phone, p_nickname: nickname || null });
    if (isGameError(answer)) return answer;
    const id = typeof answer === 'string' ? answer : '';
    if (!id) return { error: 'الرقم ماتسجلش. جرب تاني.' };
    return { ok: true, id };
}

// قائمة الأرقام لصاحب المحل بس — السيرفر بيرفض غير صاحب المحل.
export async function gameLeads(session: ServerSession, shopId: string): Promise<GameLead[] | GameError> {
    const rows = await post<{ id: string; phone: string; nickname: string | null; score: number; round_date: string; created_at: string }[]>(
        'game_leads_list',
        { p_shop: shopId, p_limit: 200 },
        session,
    );
    if (isGameError(rows)) return rows;
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => ({
        id: row.id,
        phone: row.phone,
        nickname: row.nickname || null,
        score: Number(row.score) || 0,
        roundDate: row.round_date,
        createdAt: new Date(row.created_at).getTime(),
    }));
}

export async function gameLeadsCount(session: ServerSession, shopId: string): Promise<{ ok: true; count: number } | GameError> {
    const answer = await post<number>('game_leads_count', { p_shop: shopId }, session);
    if (isGameError(answer)) return answer;
    return { ok: true, count: Number(answer) || 0 };
}
