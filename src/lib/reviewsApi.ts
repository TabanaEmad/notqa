// The shop's reviews: the stars a customer leaves, the words under them, and the
// owner's decision about whether they go up.
//
// The customer is not a signed-in user. They are known by the code on the card in
// their hand, exactly as place_order knows them, and every write goes through a
// database function. Nothing here writes a table directly: the tables have no
// write grant at all, so a screen cannot put a review up by itself.
//
// The rule that runs through the server side, and therefore through this file:
// the stars and the words belong to the customer. The shop only decides whether
// they are shown. Moderating never edits what somebody said.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type ReviewState = 'pending' | 'published' | 'removed';

// A review as the public page sees it: the author is already shortened by the
// server («كريم ع»), and no customer id, phone or code ever leaves the database.
export type Review = {
    id: string;
    stars: number;
    body: string | null;
    author: string;
    verifiedPurchase: boolean;
    shownAt: number;
};

export type Rating = {
    // null when nobody has reviewed the shop yet. A zero would read as "everybody
    // gave it zero stars", which is a different thing.
    average: number | null;
    raters: number;
    dist: Record<1 | 2 | 3 | 4 | 5, number>;
};

export type MyReview = {
    id: string;
    stars: number;
    body: string | null;
    state: ReviewState;
    submittedAt: number;
    editedAt: number | null;
};

// The code the screen branches on: 53400 is "waiting for the shop", 23505 is
// "you already rated", 22023 is "something is missing", 42501 is "this card is
// not this shop's". The sentence itself comes from the server, because the
// server's sentences are already Arabic and already say what to do.
export type ReviewError = { ok: false; error: string; code?: string };

type ErrorBody = { message?: string; error?: string; code?: string; hint?: string; details?: string };

function headers(session: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

// What the server said, in the words it used when those words are Arabic, and in
// one plain sentence per known code when they are not.
function failure(text: string, status: number): ReviewError {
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
    if (code === '53400') return { ok: false, error: say('rev.err.waiting', 'تقييمك مستني موافقة المحل.'), code };
    if (code === '23505') return { ok: false, error: say('rev.err.once', 'إنت قيّمت المحل قبل كده. عدّل تقييمك بدل ما تكتب واحد جديد.'), code };
    if (code === '42501') return { ok: false, error: say('rev.err.card', 'الكارت ده مش معروف في المحل ده.'), code };
    if (code === '22023') return { ok: false, error: say('rev.err.input', 'فيه حاجة ناقصة في التقييم. راجع النجوم والكلام وجرب تاني.'), code };
    // A function that is not on the server yet answers in English and says
    // nothing a shopkeeper can act on. Say what it is instead.
    if (code === 'PGRST202' || status === 404) {
        return { ok: false, error: say('rev.err.deploy', 'الحاجة دي محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.'), code: code || '404' };
    }
    return { ok: false, error: message || say('lib.err.code', 'كود {code}', { code: num(status) }), code: code || undefined };
}

async function callRpc(path: string, body: unknown, session: ServerSession | null): Promise<{ ok: true; data: unknown } | ReviewError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${path}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(body),
        });
        if (!response.ok) return failure(await response.text(), response.status);
        const text = await response.text();
        return { ok: true, data: text ? (JSON.parse(text) as unknown) : null };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- reading: the shop's page ----------

type RatingRow = { average: number | string | null; raters: number; dist5: number; dist4: number; dist3: number; dist2: number; dist1: number };

export async function shopRating(shopId: string): Promise<{ ok: true; rating: Rating } | ReviewError> {
    const answer = await callRpc('shop_rating', { p_shop: shopId }, null);
    if ('error' in answer) return answer;
    const rows = (Array.isArray(answer.data) ? answer.data : []) as RatingRow[];
    const row = rows[0];
    if (!row) return { ok: true, rating: { average: null, raters: 0, dist: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } } };
    return {
        ok: true,
        rating: {
            average: row.average === null || row.average === undefined ? null : Number(row.average),
            raters: Number(row.raters) || 0,
            dist: {
                5: Number(row.dist5) || 0,
                4: Number(row.dist4) || 0,
                3: Number(row.dist3) || 0,
                2: Number(row.dist2) || 0,
                1: Number(row.dist1) || 0,
            },
        },
    };
}

type ReviewRow = { id: string; stars: number; body: string | null; author: string; verified_purchase: boolean; shown_at: string };

export async function shopReviews(shopId: string, limit = 20): Promise<{ ok: true; reviews: Review[] } | ReviewError> {
    const answer = await callRpc('shop_reviews_public', { p_shop: shopId, p_limit: limit }, null);
    if ('error' in answer) return answer;
    const rows = (Array.isArray(answer.data) ? answer.data : []) as ReviewRow[];
    return {
        ok: true,
        reviews: rows.map((row) => ({
            id: row.id,
            stars: Number(row.stars),
            body: row.body || null,
            author: row.author || '',
            verifiedPurchase: Boolean(row.verified_purchase),
            shownAt: new Date(row.shown_at).getTime(),
        })),
    };
}

// ---------- writing: the customer's side ----------

// The card is the identity, so the code goes with every write. A review arrives
// pending: the shop decides whether it is shown, and an edit goes back to pending,
// because agreeing to one sentence is not agreeing to the next one.
export async function submitReview(
    shopId: string,
    code: string,
    stars: number,
    body?: string | null,
): Promise<{ ok: true; id: string; pending: true } | ReviewError> {
    const answer = await callRpc('review_submit', { p_shop: shopId, p_code: code, p_stars: stars, p_body: body || null }, null);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('rev.err.no_id', 'التقييم ماتسجلش. جرب تاني.') };
    return { ok: true, id, pending: true };
}

export async function editReview(
    shopId: string,
    code: string,
    stars: number,
    body?: string | null,
): Promise<{ ok: true; id: string; pending: true } | ReviewError> {
    const answer = await callRpc('review_edit', { p_shop: shopId, p_code: code, p_stars: stars, p_body: body || null }, null);
    if ('error' in answer) return answer;
    const id = typeof answer.data === 'string' ? answer.data : '';
    if (!id) return { ok: false, error: say('rev.err.no_id', 'التقييم ماتسجلش. جرب تاني.') };
    return { ok: true, id, pending: true };
}

// ---------- the owner's decision ----------

// 'approve' puts it up, 'remove' takes it down, 'restore' puts a removed one back.
// None of the three touches the stars or the words: the server refuses to change
// them, and so does this. Restore answers with the state the review is in after
// it, which is 'published'.
export async function moderateReview(
    session: ServerSession,
    reviewId: string,
    action: 'approve' | 'remove' | 'restore',
    reason?: string | null,
): Promise<{ ok: true; state: ReviewState } | ReviewError> {
    const answer = await callRpc('review_moderate', { p_review: reviewId, p_action: action, p_reason: reason || null }, session);
    if ('error' in answer) return answer;
    const state = typeof answer.data === 'string' ? (answer.data as ReviewState) : action === 'remove' ? 'removed' : 'published';
    return { ok: true, state };
}

// ---------- the shop's own list ----------

// A review as the shop sees it: the customer's whole name, the dates, and the
// reason the owner wrote when they took it down. This never goes to a public
// page — it is read with a session, and the database's own policies decide what
// comes back: the owner sees pending, published and removed, and a cashier sees
// only what is published.
export type ModerationReview = {
    id: string;
    stars: number;
    body: string | null;
    // The full name, not the shortened one the public page shows: this list is
    // for the shop that already knows its customers.
    author: string;
    customerId: string | null;
    state: ReviewState;
    verifiedPurchase: boolean;
    submittedAt: number;
    editedAt: number | null;
    moderatedAt: number | null;
    removedReason: string | null;
};

type ModerationRow = {
    id: string;
    stars: number;
    body: string | null;
    state: ReviewState;
    verified_purchase: boolean;
    submitted_at: string;
    edited_at: string | null;
    moderated_at: string | null;
    removed_reason: string | null;
    customer_id: string | null;
    customers?: { name?: string } | null;
};

export async function ownerReviews(session: ServerSession, shopId: string): Promise<{ ok: true; reviews: ModerationReview[] } | ReviewError> {
    try {
        const response = await fetch(
            `${SUPABASE_URL}/rest/v1/shop_reviews?select=id,stars,body,state,verified_purchase,submitted_at,edited_at,moderated_at,removed_reason,customer_id,customers(name)&shop_id=eq.${shopId}&order=submitted_at.desc&limit=200`,
            { headers: headers(session) },
        );
        if (!response.ok) return failure(await response.text(), response.status);
        const rows = (await response.json()) as ModerationRow[];
        const reviews = rows.map((row) => ({
            id: row.id,
            stars: Number(row.stars),
            body: row.body || null,
            author: row.customers?.name || '',
            customerId: row.customer_id,
            state: row.state,
            verifiedPurchase: Boolean(row.verified_purchase),
            submittedAt: new Date(row.submitted_at).getTime(),
            editedAt: row.edited_at ? new Date(row.edited_at).getTime() : null,
            moderatedAt: row.moderated_at ? new Date(row.moderated_at).getTime() : null,
            removedReason: row.removed_reason || null,
        }));
        // What needs a decision comes first; inside each group the newest is on
        // top, because that is the one the shop has not looked at yet.
        const weight = (state: ReviewState) => (state === 'pending' ? 0 : state === 'published' ? 1 : 2);
        reviews.sort((a, b) => weight(a.state) - weight(b.state) || b.submittedAt - a.submittedAt);
        return { ok: true, reviews };
    } catch {
        return { ok: false, error: NO_NET() };
    }
}

// ---------- what the customer already said ----------

type MineRow = { id: string; stars: number; body: string | null; state: ReviewState; submitted_at: string; edited_at: string | null };

// Two callers, two ways to the same answer:
//   * the shop's own screens have a session, and read the row the policies allow
//     them to see (the owner sees everything, a cashier only what is published);
//   * the customer's page has no session at all, so it asks the card function,
//     which answers for that one card and nothing else.
// A customer who has not rated yet gets null, which is a normal answer, not an
// error: the form is what they should see.
export async function myReview(shopId: string, code: string, session?: ServerSession | null): Promise<{ ok: true; review: MyReview | null } | ReviewError> {
    if (session) {
        try {
            // A card that belongs to a deleted customer is not a card: the row is
            // there for the history, and the review with it, but nobody is asked
            // about it here.
            const found = await fetch(`${SUPABASE_URL}/rest/v1/customers?select=id&shop_id=eq.${shopId}&archived_at=is.null&code=eq.${encodeURIComponent(code.trim().toUpperCase())}&limit=1`, {
                headers: headers(session),
            });
            if (!found.ok) return failure(await found.text(), found.status);
            const people = (await found.json()) as { id: string }[];
            if (people.length === 0) return { ok: true, review: null };
            const read = await fetch(`${SUPABASE_URL}/rest/v1/shop_reviews?select=id,stars,body,state,submitted_at,edited_at&shop_id=eq.${shopId}&customer_id=eq.${people[0].id}&limit=1`, {
                headers: headers(session),
            });
            if (!read.ok) return failure(await read.text(), read.status);
            const rows = (await read.json()) as MineRow[];
            return { ok: true, review: rows[0] ? mine(rows[0]) : null };
        } catch {
            return { ok: false, error: NO_NET() };
        }
    }
    const answer = await callRpc('review_mine', { p_shop: shopId, p_code: code }, null);
    if ('error' in answer) return answer;
    const rows = (Array.isArray(answer.data) ? answer.data : []) as MineRow[];
    return { ok: true, review: rows[0] ? mine(rows[0]) : null };
}

function mine(row: MineRow): MyReview {
    return {
        id: row.id,
        stars: Number(row.stars),
        body: row.body || null,
        state: row.state,
        submittedAt: new Date(row.submitted_at).getTime(),
        editedAt: row.edited_at ? new Date(row.edited_at).getTime() : null,
    };
}
