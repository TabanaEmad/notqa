// طابور الانتظار: النداءات اللي شاشة العميل وشاشة المحل بيعملوها.
//
// زي باقي نداءات السيرفر في البرنامج: REST على دوال المشروع، ومفيش مكتبة.
// وزي اللعبة بالحرف: كل رقم بيوصل للعميل بيتحسب في السيرفر — الترتيب، وفاضل
// قبله كام، والوقت المتوقع. الصفحة بتعرض اللي وصلها؛ مش بتحسب دور ولا وقت
// من عندها، عشان رقمين مختلفين لنفس الدور على جهازين مش يبقوا حقيقتين.
//
// السيرفر بيرد على الفشل بحالة عادية {ok:false, reason} مش استثناء، والسبب
// بيتحوّل لكلام عربي في الشاشة. النداء نفسه لما يفشل بيرجع {error}.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';

export type QueueError = { error: string; code?: string };

export function isQueueError(value: unknown): value is QueueError {
    return Boolean(value) && typeof value === 'object' && 'error' in value && !('ok' in value);
}

// الدوال لسه مش منزّلة على المشروع؟ ده باب لسه مقفول، مش عطل في الصفحة.
export function isQueueNotInstalled(value: unknown): boolean {
    if (!isQueueError(value)) return false;
    const text = `${value.code || ''} ${value.error || ''}`;
    return /PGRST202|PGRST205|42883|404|Could not find the (function|table)|does not exist/i.test(text);
}

export type QueuePace = { minutes: number; samples: number };

export type QueueMine = {
    number: number;
    name: string;
    status: 'waiting' | 'called' | 'done' | 'cancelled' | 'no_show';
    ahead: number;
    joined_at: string;
    // null يعني المحل لسه مالوش إيقاع مقاس — الحالة الصريحة، مش صفر ولا تخمين.
    eta_minutes: number | null;
    eta_at: string | null;
    token: string;
};

export type QueueView = {
    ok: true;
    shop: string;
    open: boolean;
    day: string;
    now: string;
    waiting: number;
    serving: number | null;
    pace: QueuePace | null;
    mine: QueueMine | null;
    existing?: boolean;
};

export type QueueFail = { ok: false; reason: string };

export type QueueTicket = {
    id: string;
    number: number;
    name: string;
    phone: string | null;
    joined_at?: string;
    waited_minutes?: number;
    called_at?: string;
    called_minutes?: number;
    status?: string;
    closed_at?: string;
};

export type QueueBoard = {
    ok: true;
    day: string;
    open: boolean;
    now: string;
    waiting: QueueTicket[];
    serving: QueueTicket[];
    finished: QueueTicket[];
    counts: { waiting: number; done: number; no_show: number; cancelled: number };
    pace: QueuePace | null;
};

export type QueueCall = { ok: true; number: number; name: string } | QueueFail;
export type QueueSimple = { ok: true } & Record<string, unknown>;

async function post<T>(name: string, body: Record<string, unknown>, session?: ServerSession | null): Promise<T | QueueError> {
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
            const fault = parsed as { message?: string; code?: string } | null;
            return { error: String(fault?.message || `كود ${response.status}`), code: fault?.code };
        }
        return parsed as T;
    } catch {
        return { error: 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.' };
    }
}

// ---------- العميل ----------

export function queuePublic(shopId: string, token?: string | null): Promise<QueueView | QueueFail | QueueError> {
    return post<QueueView | QueueFail>('queue_public', { p_shop: shopId, p_token: token || null });
}

export function queueJoin(shopId: string, name: string, phone: string, device: string): Promise<QueueView | QueueFail | QueueError> {
    return post<QueueView | QueueFail>('queue_join', { p_shop: shopId, p_name: name, p_phone: phone, p_device: device });
}

export function queueMine(shopId: string, phone: string, device: string): Promise<QueueView | QueueFail | QueueError> {
    return post<QueueView | QueueFail>('queue_mine', { p_shop: shopId, p_phone: phone, p_device: device });
}

export function queueCancel(shopId: string, token: string): Promise<QueueView | QueueFail | QueueError> {
    return post<QueueView | QueueFail>('queue_cancel', { p_shop: shopId, p_token: token });
}

// ---------- المحل ----------

export function queueBoard(session: ServerSession, shopId: string): Promise<QueueBoard | QueueError> {
    return post<QueueBoard>('queue_staff_board', { p_shop: shopId }, session);
}

export function queueSetOpen(session: ServerSession, shopId: string, open: boolean): Promise<QueueSimple | QueueError> {
    return post<QueueSimple>('queue_set_open', { p_shop: shopId, p_open: open }, session);
}

export function queueCallNext(session: ServerSession, shopId: string): Promise<QueueCall | QueueError> {
    return post<QueueCall>('queue_call_next', { p_shop: shopId }, session);
}

export function queueCall(session: ServerSession, shopId: string, ticket: string): Promise<QueueCall | QueueError> {
    return post<QueueCall>('queue_call', { p_shop: shopId, p_ticket: ticket }, session);
}

export function queueClose(session: ServerSession, shopId: string, ticket: string, how: 'done' | 'no_show' | 'cancelled'): Promise<QueueSimple | QueueError> {
    return post<QueueSimple>('queue_close', { p_shop: shopId, p_ticket: ticket, p_how: how }, session);
}

export function queueAdd(session: ServerSession, shopId: string, name: string, phone: string): Promise<QueueCall | QueueError> {
    return post<QueueCall>('queue_add', { p_shop: shopId, p_name: name, p_phone: phone || null }, session);
}

// الأسباب اللي بترجع من السيرفر، بالكلام اللي بيتقال.
export const QUEUE_REASON: Record<string, string> = {
    closed: 'الطابور مقفول دلوقتي. المحل مش بيسجل أدوار حالياً.',
    bad_phone: 'الرقم لازم يكون موبايل مصري: ١١ رقم ويبدأ بـ٠١.',
    bad_name: 'اكتب اسمك (حرفين على الأقل) عشان ينادوا عليك بيه.',
    bad_device: 'الصفحة محتاجة تحديث، اعملك refresh.',
    no_shop: 'اللينك ناقص رقم المحل.',
    too_many: 'محاولات كتير في وقت قصير. استنى شوية وجرب تاني.',
    none: 'مفيش دور شغال بالرقم ده النهاردة.',
    empty: 'مفيش حد مستني في الطابور.',
    not_waiting: 'الدور ده مش في الانتظار — يمكن اتندى أو اتقفل.',
    not_open_ticket: 'الدور ده مقفول خلاص.',
};
