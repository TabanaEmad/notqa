// The shop's offers: written by the owner, read by everyone else.
//
// Reading goes through the shop_offers function, which returns only offers that
// are active and inside their dates, newest first. It is executable by anyone,
// so the customer's card page can read the shop's offers without signing in.
//
// Images live in the 'offers' bucket. The path is always
// <shop_id>/<uuid>.<ext>, which is also what the bucket's own policy checks: a
// shop can only write inside its own folder. The bucket is public for reading,
// but it does not allow listing its files, so this file never asks for a list:
// it uploads a path and reads that path back.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';

export type Offer = {
    id: string;
    title: string;
    body: string | null;
    image_path: string | null;
    starts_at: string;
    ends_at: string | null;
};

export type OfferError = { error: string };

export const OFFER_LIMITS = {
    maxBytes: 5 * 1024 * 1024,
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    bucket: 'offers',
};

export function isOfferError(value: unknown): value is OfferError {
    return Boolean(value) && typeof value === 'object' && 'error' in (value as Record<string, unknown>);
}

export function offerImageUrl(path: string | null): string | null {
    if (!path) return null;
    return `${SUPABASE_URL}/storage/v1/object/public/${OFFER_LIMITS.bucket}/${path}`;
}

function headers(session?: ServerSession | null): Record<string, string> {
    const base: Record<string, string> = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session) base.Authorization = `Bearer ${session.accessToken}`;
    return base;
}

async function readError(response: Response): Promise<string> {
    const text = await response.text();
    try {
        const body = JSON.parse(text) as { message?: string; error?: string };
        return body.message || body.error || say('lib.err.code', 'كود {code}', { code: num(response.status) });
    } catch {
        return text.slice(0, 160) || say('lib.err.code', 'كود {code}', { code: num(response.status) });
    }
}

// Public read: no session needed, which is the point.
export async function listOffers(shopId: string, session?: ServerSession | null): Promise<Offer[] | OfferError> {
    if (!shopId) return { error: say('offer.err.no_shop', 'مفيش رقم محل.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_offers`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_shop: shopId }),
        });
        if (!response.ok) return { error: await readError(response) };
        const rows = (await response.json()) as Offer[];
        return Array.isArray(rows) ? rows : [];
    } catch {
        return { error: say('lib.err.no_net_plain', 'مش قادر أوصل للسيرفر.') };
    }
}

export type OfferInput = { title: string; body?: string; imagePath?: string | null; startsAt?: string; endsAt?: string | null; active?: boolean };

export async function createOffer(session: ServerSession, shopId: string, input: OfferInput): Promise<Offer | OfferError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/offers`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body: JSON.stringify({
                shop_id: shopId,
                title: input.title,
                body: input.body || null,
                image_path: input.imagePath || null,
                starts_at: input.startsAt || new Date().toISOString(),
                ends_at: input.endsAt || null,
                active: input.active === undefined ? true : input.active,
            }),
        });
        if (!response.ok) return { error: await readError(response) };
        const rows = (await response.json()) as Offer[];
        if (!rows[0]) return { error: say('offer.err.not_returned', 'السيرفر مرجّعش العرض.') };
        return rows[0];
    } catch {
        return { error: say('lib.err.no_net_plain', 'مش قادر أوصل للسيرفر.') };
    }
}

export async function updateOffer(session: ServerSession, offerId: string, patch: Partial<OfferInput> & { active?: boolean }): Promise<{ ok: true } | OfferError> {
    const body: Record<string, unknown> = {};
    if (patch.title !== undefined) body.title = patch.title;
    if (patch.body !== undefined) body.body = patch.body || null;
    if (patch.imagePath !== undefined) body.image_path = patch.imagePath || null;
    if (patch.startsAt !== undefined) body.starts_at = patch.startsAt;
    if (patch.endsAt !== undefined) body.ends_at = patch.endsAt || null;
    if (patch.active !== undefined) body.active = patch.active;
    body.updated_at = new Date().toISOString();
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/offers?id=eq.${offerId}`, {
            method: 'PATCH',
            headers: { ...headers(session), Prefer: 'return=minimal' },
            body: JSON.stringify(body),
        });
        if (!response.ok) return { error: await readError(response) };
        return { ok: true };
    } catch {
        return { error: say('lib.err.no_net_plain', 'مش قادر أوصل للسيرفر.') };
    }
}

export async function deleteOffer(session: ServerSession, offerId: string): Promise<{ ok: true } | OfferError> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/offers?id=eq.${offerId}`, {
            method: 'DELETE',
            headers: { ...headers(session), Prefer: 'return=minimal' },
        });
        if (!response.ok) return { error: await readError(response) };
        return { ok: true };
    } catch {
        return { error: say('lib.err.no_net_plain', 'مش قادر أوصل للسيرفر.') };
    }
}

// Upload one image and hand back the path to store in the row. The file name is
// a fresh uuid, so uploading a replacement never overwrites an old picture.
export async function uploadOfferImage(session: ServerSession, shopId: string, file: File): Promise<{ path: string } | OfferError> {
    if (!OFFER_LIMITS.types.includes(file.type)) return { error: say('offer.err.bad_image', 'الصورة لازم تكون jpeg أو png أو webp أو gif.') };
    if (file.size > OFFER_LIMITS.maxBytes) return { error: say('offer.err.image_big', 'الصورة أكبر من ٥ ميجا.') };
    const extension = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    const path = `${shopId}/${id}.${extension}`;
    try {
        const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${OFFER_LIMITS.bucket}/${path}`, {
            method: 'POST',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                'Content-Type': file.type,
                'x-upsert': 'false',
            },
            body: file,
        });
        if (!response.ok) return { error: await readError(response) };
        return { path };
    } catch {
        return { error: say('offer.err.upload', 'مش قادر أرفع الصورة. اتأكد من النت وجرب تاني.') };
    }
}

export type PublicShop = { name: string; area: string | null; branch: string | null; points_per_egp: number; stamp_min_egp: number; stamps_for_free: number };

// The shop's own header, readable by anyone: the card page opens on a phone that
// has never signed in, and it still has to say which shop the card belongs to.
export async function shopPublic(shopId: string): Promise<PublicShop | OfferError> {
    if (!shopId) return { error: say('offer.err.no_shop', 'مفيش رقم محل.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_public`, {
            method: 'POST',
            headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_shop: shopId }),
        });
        if (!response.ok) return { error: await readError(response) };
        const rows = (await response.json()) as PublicShop[];
        if (!Array.isArray(rows) || rows.length === 0) return { error: say('offer.err.no_shop_row', 'المحل مش موجود.') };
        return rows[0];
    } catch {
        return { error: say('lib.err.no_net_plain', 'مش قادر أوصل للسيرفر.') };
    }
}
