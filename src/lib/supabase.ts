// The server account: email and password against the project's own auth.
//
// Everything here talks to the project over plain REST, the same way the rest of
// the app does, so there is no library to download and nothing to keep in sync.
// The publishable key is safe in the page: it can only do what the policies in
// the database allow, and the key that can do anything (service_role) never
// comes near this file.
//
// What the browser keeps: the access token, the refresh token and the minute the
// access token stops working. On a reload the session is read back from storage
// and, if the token has expired, refreshed before anything else runs. Signing out
// throws it away and revokes it on the server.

import { num, say } from './i18n';
import { clearSignedOut } from './sync';
export const SUPABASE_URL = 'https://tgduunwipsiqzkpgiqba.supabase.co';
export const SUPABASE_KEY = 'sb_publishable__trNksfS7sHHooCOvpdUgw_lfAFOulO';

// Where the confirmation link lands after the user taps it in their email. It has
// to be one of the project's allowed redirects.
export const AUTH_REDIRECT = 'https://tabanaemad.github.io/notqa/';

const SESSION_KEY = 'notqa.supa.session.v1';
// One "last seen" write per app open, not one per read: see touchMemberInBackground.
let visitNoted = false;
// Fired whenever the server session is written or cleared, so the page can react.
export const SESSION_EVENT = 'notqa:server-session';

export type ServerUser = {
    id: string;
    email: string;
    // Set from the start while confirmation is off. When confirmation comes back
    // on, this is what tells us the account is usable: user.confirmed_at stays
    // null even for confirmed accounts.
    confirmedAt: string | null;
};

export type ServerSession = {
    accessToken: string;
    refreshToken: string;
    // ms since epoch
    expiresAt: number;
    user: ServerUser;
};

export type AuthResult = { ok: true; session: ServerSession | null; needsConfirm?: boolean } | { ok: false; text: string };

function readRaw(): ServerSession | null {
    try {
        const raw = window.localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ServerSession>;
        if (!parsed || typeof parsed.accessToken !== 'string' || typeof parsed.refreshToken !== 'string') return null;
        const user = parsed.user as ServerUser | undefined;
        if (!user || typeof user.id !== 'string') return null;
        return {
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
            user,
        };
    } catch {
        return null;
    }
}

export function saveSession(session: ServerSession | null) {
    try {
        if (!session) window.localStorage.removeItem(SESSION_KEY);
        else window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
        // a browser that blocks storage just means the session lasts this visit
    }
    // The rest of the page needs to hear the door open: on a device with no shop
    // of its own, the account's shop is opened from that moment, not on the next
    // reload. A storage write tells nobody in the same tab, so this says it.
    visitNoted = false;
    try {
        window.dispatchEvent(new Event(SESSION_EVENT));
    } catch {
        // nothing to tell anybody
    }
}

export function storedSession(): ServerSession | null {
    return readRaw();
}

function sessionFromBody(body: unknown): ServerSession | null {
    const data = body as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { id?: string; email?: string; email_confirmed_at?: string | null } } | null;
    if (!data || !data.access_token || !data.refresh_token || !data.user || !data.user.id) return null;
    return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000,
        user: {
            id: data.user.id,
            email: data.user.email || '',
            confirmedAt: data.user.email_confirmed_at || null,
        },
    };
}

// The project's own words, translated only where the message is a known one.
function explain(status: number, body: unknown): string {
    const message = String((body as { msg?: string; message?: string; error_description?: string } | null)?.msg || (body as { message?: string } | null)?.message || (body as { error_description?: string } | null)?.error_description || '');
    if (/invalid login credentials/i.test(message)) return say('auth.err.credentials', 'الإيميل أو كلمة السر مش مظبوطين.');
    if (/already registered|already exists/i.test(message)) return say('auth.err.registered', 'الإيميل ده متسجل قبل كده. جرّب تدخل بيه.');
    if (/email not confirmed/i.test(message)) return say('auth.err.confirm_email', 'الحساب محتاج تأكيد الإيميل الأول.');
    if (/rate limit|too many/i.test(message)) return say('auth.err.rate', 'محاولات كتير في وقت قصير. استنى شوية وجرب تاني.');
    if (/password/i.test(message) && status === 422) return say('auth.err.weak_password', 'كلمة السر ضعيفة: ٦ حروف على الأقل.');
    if (/invalid email|email address/i.test(message)) return say('auth.err.email_shape', 'الإيميل مش بالشكل الصح.');
    return message
        ? say('auth.err.refused', 'السيرفر رفض الطلب: {message}', { message })
        : say('auth.err.refused_code', 'السيرفر رفض الطلب (كود {code}).', { code: num(status) });
}

async function call(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${SUPABASE_URL}${path}`, {
        ...init,
        headers: {
            apikey: SUPABASE_KEY,
            'Content-Type': 'application/json',
            ...(init.headers || {}),
        },
    });
    let body: unknown = null;
    const text = await response.text();
    if (text) {
        try {
            body = JSON.parse(text);
        } catch {
            body = { message: text.slice(0, 200) };
        }
    }
    return { status: response.status, body };
}

export async function signUp(email: string, password: string): Promise<AuthResult> {
    const { status, body } = await call('/auth/v1/signup', {
        method: 'POST',
        body: JSON.stringify({ email, password, data: {}, email_redirect_to: AUTH_REDIRECT }),
    });
    if (status >= 400) return { ok: false, text: explain(status, body) };
    const session = sessionFromBody(body);
    if (!session) {
        // Confirmation is on: the account exists, the session does not.
        return { ok: true, session: null, needsConfirm: true };
    }
    saveSession(session);
    return { ok: true, session };
}

export async function signIn(email: string, password: string): Promise<AuthResult> {
    const { status, body } = await call('/auth/v1/token?grant_type=password', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
    });
    if (status >= 400) return { ok: false, text: explain(status, body) };
    const session = sessionFromBody(body);
    if (!session) return { ok: false, text: say('auth.err.no_session', 'السيرفر قبل البيانات بس مرجّعش جلسة. جرّب تاني.') };
    // Signing in on purpose is what reopens the shop a sign-out closed.
    clearSignedOut();
    saveSession(session);
    return { ok: true, session };
}

export async function signOut(session: ServerSession | null): Promise<void> {
    if (session) {
        // Revoke on the server, then forget it here whatever the answer is.
        await call('/auth/v1/logout', { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}` } });
    }
    saveSession(null);
}

// One attempt at a refresh, with the three answers told apart.
//
//   ok        the pair came back
//   transient nothing was decided: no connection, a rate limit, or the auth
//             service having a bad moment. This is not a refusal, so it must not
//             throw a good session away — a deploy, a flaky connection or a 503
//             used to sign the shopkeeper out and make them type the password
//             again for nothing.
//   refused   the server said this refresh token is no good, in its own words.
type RefreshAttempt =
    | { kind: 'ok'; session: ServerSession }
    | { kind: 'transient' }
    | { kind: 'refused'; status: number; body: unknown };

async function tryRefresh(refreshToken: string): Promise<RefreshAttempt> {
    let status = 0;
    let body: unknown = null;
    try {
        const answer = await call('/auth/v1/token?grant_type=refresh_token', {
            method: 'POST',
            body: JSON.stringify({ refresh_token: refreshToken }),
        });
        status = answer.status;
        body = answer.body;
    } catch {
        // the request never got an answer: nothing is known, nothing is cleared
        return { kind: 'transient' };
    }
    if (status === 0 || status === 429 || status >= 500) return { kind: 'transient' };
    if (status >= 400) return { kind: 'refused', status, body };
    const next = sessionFromBody(body);
    if (!next) return { kind: 'transient' };
    return { kind: 'ok', session: next };
}

// Another tab on the same account may have refreshed first, which makes this
// tab's refresh token the old one. That is not a sign-out: the newer pair is
// already in storage, so it is used instead of throwing the person out.
function newerSession(current: ServerSession): ServerSession | null {
    const stored = readRaw();
    if (!stored) return null;
    if (stored.refreshToken === current.refreshToken) return null;
    if (stored.expiresAt <= Date.now()) return null;
    return stored;
}

// Refresh the access token. The refresh token rotates, so the new pair replaces
// the old one in storage.
//
// Only a refusal clears the session, and only after a second look: a transient
// failure is retried once, and a rotated token is checked against storage before
// the door is closed. Signing the shopkeeper out is the last resort, not the
// first reaction to a bad minute on the server.
export async function refreshSession(session: ServerSession): Promise<ServerSession | null> {
    let attempt = await tryRefresh(session.refreshToken);

    if (attempt.kind === 'transient') {
        attempt = await tryRefresh(session.refreshToken);
        if (attempt.kind === 'transient') return null; // undecided: storage is left alone
    }

    if (attempt.kind === 'ok') {
        saveSession(attempt.session);
        return attempt.session;
    }

    const rotated = newerSession(session);
    if (rotated) return rotated;

    saveSession(null);
    return null;
}

// What the app calls before it uses a session: hand back a token that works for
// at least another minute, refreshing first when it is about to expire.
export async function liveSession(): Promise<ServerSession | null> {
    const stored = readRaw();
    if (!stored) return null;
    if (stored.expiresAt - Date.now() > 60000) return stored;
    return refreshSession(stored);
}

// Is the session in storage still one the server accepts? A token that has
// expired or been revoked must not leave a screen looking signed in: the shop
// would fill a form that can never publish. 'offline' is not a refusal, so a
// dropped connection never throws a good session away.
export async function sessionState(session: ServerSession): Promise<'ok' | 'refused' | 'offline'> {
    try {
        const { status } = await call('/auth/v1/user', { method: 'GET', headers: { Authorization: `Bearer ${session.accessToken}` } });
        if (status === 200) return 'ok';
        if (status === 401 || status === 403) return 'refused';
        return 'ok';
    } catch {
        return 'offline';
    }
}

// ---------- a cashier's server account ----------

// A server account for somebody else is made the only way the anon key allows:
// sign up, take the user's id, and throw the session away. The session that comes
// back belongs to the new person — saving it would sign the shopkeeper out of
// their own shop.
//
// Email confirmation is off on this project (GET /auth/v1/settings answers
// mailer_autoconfirm: true), so the sign-up answers with a session and no email is
// sent. If the address already has an account the sign-up is refused, and the
// same password is tried on the sign-in endpoint instead: if it works it is the
// same person and the same password, and that account is the one to link.
export type MemberAccountResult = { ok: true; userId: string; email: string; via: 'signup' | 'signin' } | { ok: false; error: string };

function bodyMessage(body: unknown): string {
    return String((body as { msg?: string; message?: string; error_description?: string } | null)?.msg
        || (body as { message?: string } | null)?.message
        || (body as { error_description?: string } | null)?.error_description
        || '');
}

export async function createMemberAccount(email: string, password: string): Promise<MemberAccountResult> {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { ok: false, error: say('member.err.email', 'اكتب إيميل صح.') };
    if (password.length < 8) return { ok: false, error: say('member.err.password', 'الباسورد ٨ حروف على الأقل.') };

    const created = await call('/auth/v1/signup', {
        method: 'POST',
        // العلم مابيتحطش من هنا: التريجر على السيرفر بيحطه في app_metadata،
        // والمكان ده العميل بيقدر يكتبه — يعني العميل كان يقدر يمسحه.
        body: JSON.stringify({ email: clean, password, email_redirect_to: AUTH_REDIRECT }),
    });
    const madeUser = (created.body as { user?: { id?: string }; id?: string } | null);
    const madeId = madeUser?.user?.id || madeUser?.id;
    if (created.status < 400 && madeId) return { ok: true, userId: madeId, email: clean, via: 'signup' };

    // The address may already belong to somebody. Same password means same person.
    const signed = await call('/auth/v1/token?grant_type=password', {
        method: 'POST',
        body: JSON.stringify({ email: clean, password }),
    });
    const signedUser = (signed.body as { user?: { id?: string } } | null);
    if (signed.status < 400 && signedUser?.user?.id) {
        return { ok: true, userId: signedUser.user.id, email: clean, via: 'signin' };
    }

    const message = bodyMessage(created.body);
    if (/already registered|already exists|user already/i.test(message)) {
        return { ok: false, error: say('member.err.email_taken', 'الإيميل ده مستخدم في حساب تاني — استخدم إيميل تاني.') };
    }
    return { ok: false, error: explain(created.status, created.body) };
}

// A person changing their own password, with their own session. Changing somebody
// else's needs the admin API, which this app never has.
// هل الحساب ده لسه بكلمة سر حد تاني؟ العلم في ميتاداتا حساب السيرفر نفسه،
// فبيتحقق منه أي جهاز بيدخل بيه، ومش محتاج عمود جديد في القاعدة.
export async function mustChangeServerPassword(session: ServerSession): Promise<boolean> {
    try {
        // سؤال واحد صغير: لو الشبكة علّقت، الشاشة ما تقفش على «بيفتح…» للأبد.
        // السؤال اللي ماوصلش مش «أيوه»: بنكمّل عادي، والسيرفر هو اللي بيرفض
        // العمليات الحسّاسة لو العلم لسه مرفوع.
        const { status, body } = await call('/auth/v1/user', {
            method: 'GET',
            headers: { Authorization: `Bearer ${session.accessToken}` },
            signal: AbortSignal.timeout(6000),
        });
        if (status >= 400) return false;
        // app_metadata الأول: ده اللي العميل ما يقدرش يكتبه. user_metadata
        // سايبينها كاحتياطي لحساب قديم اتعمل قبل التريجر.
        const user = body as { app_metadata?: { must_change_password?: boolean }; user_metadata?: { must_change_password?: boolean } } | null;
        if (user?.app_metadata?.must_change_password === true) return true;
        return user?.user_metadata?.must_change_password === true;
    } catch {
        return false;
    }
}

// كلمة السر بتتغيّر على السيرفر مش من المتصفح: الدالة بتتحقق من كلمة السر
// الحالية، وبتكتب الجديدة، وبترفع علم app_metadata — كله في معاملة واحدة.
// يعني مفيش لحظة يكون الحساب بكلمة سر حد تاني والعلم مرفوع.
export async function changeServerPassword(
    session: ServerSession,
    currentPassword: string,
    newPassword: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
    if (newPassword.length < 8) return { ok: false, error: say('member.err.password', 'الباسورد ٨ حروف على الأقل.') };
    if (!currentPassword) return { ok: false, error: say('passwd.err.current_empty', 'اكتب كلمة السر الحالية الأول.') };
    const { status, body } = await call('/rest/v1/rpc/change_my_password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: JSON.stringify({ p_current: currentPassword, p_new: newPassword }),
    });
    if (status >= 400) {
        const message = bodyMessage(body);
        if (/الحالية غلط|current password/i.test(message)) {
            return { ok: false, error: say('passwd.err.current_wrong', 'كلمة السر الحالية مش صح.') };
        }
        if (/تختلف|different from the old|same password/i.test(message)) {
            return { ok: false, error: say('member.err.same_password', 'الباسورد الجديد لازم يختلف عن القديم.') };
        }
        return { ok: false, error: explain(status, body) };
    }
    // التوكن اللي في إيد الحساب لسه شايل العلم القديم، والحماية بتقرا التوكن
    // مش الجدول — فمن غير توكن جديد كل طلب حسّاس هيفضل مرفوض لحد ما التوكن
    // يتجدد لوحده. التجديد هنا بيخلي الحساب يعدي في نفس اللحظة.
    await refreshSession(session);
    return { ok: true };
}

// "Last seen": one quiet call when the app opens, which the server throttles to
// once every ten minutes per membership.
export async function touchMember(session: ServerSession): Promise<number> {
    const { status, body } = await call('/rest/v1/rpc/touch_member', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: '{}',
    });
    if (status >= 400) return 0;
    return typeof body === 'number' ? body : 0;
}

export function touchMemberInBackground(session: ServerSession | null): void {
    if (!session || visitNoted) return;
    visitNoted = true;
    void touchMember(session).catch(() => 0);
}

export type ServerProfile = { userId: string; shops: { id: string; name: string; area: string; role: string; member: string; phone: string; userId: string }[] };

// The account's own memberships, which the policies already limit to this user.
export async function loadProfile(session: ServerSession): Promise<ServerProfile | { error: string }> {
    // Opening the app is the moment the shop learns somebody came back.
    touchMemberInBackground(session);
    // عضوية الشخص ده بس. من غير الفلتر، أي سياسة قراءة أوسع (زي سياسة المشرف في
    // وضع الدعم) بترجّع عضوية كل المحلات، والحساب بيتفتح على محل مش بتاعه.
    const { status, body } = await call(`/rest/v1/shop_members?select=shop_id,role,display_name,phone,user_id,shops(id,name,area)&user_id=eq.${session.user.id}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    if (status >= 400) return { error: explain(status, body) };
    const rows = Array.isArray(body) ? body : [];
    return {
        userId: session.user.id,
        shops: rows.map((row) => {
            const item = row as { role?: string; display_name?: string | null; phone?: string | null; user_id?: string | null; shops?: { id?: string; name?: string; area?: string } | null };
            // The membership carries the person's own name and phone, which is
            // what the shop bar shows once this device is inside the shop.
            return {
                id: item.shops?.id || '',
                name: item.shops?.name || '',
                area: item.shops?.area || '',
                role: item.role || '',
                member: (item.display_name || '').trim(),
                phone: (item.phone || '').trim(),
                userId: item.user_id || '',
            };
        }),
    };
}

// Create the shop on the server for the signed-in account. The function does the
// two writes that must happen together (the shop and the owner's membership) in
// one transaction, so a half-made shop cannot be left behind.
export async function createShopOnServer(session: ServerSession, input: { name: string; area: string; ownerName: string }): Promise<{ ok: true; shopId: string } | { ok: false; text: string }> {
    const { status, body } = await call('/rest/v1/rpc/create_shop', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: JSON.stringify({ p_name: input.name, p_area: input.area, p_owner_name: input.ownerName }),
    });
    if (status >= 400) return { ok: false, text: explain(status, body) };
    if (typeof body !== 'string') return { ok: false, text: say('auth.err.no_shop_id', 'السيرفر مرجّعش رقم الفرع.') };
    return { ok: true, shopId: body };
}
