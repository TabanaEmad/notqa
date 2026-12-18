import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';

export type ExactCountResult = { ok: true; count: number } | { ok: false; error: string };

// PostgREST returns the exact total in Content-Range for HEAD + count=exact.
// A missing or malformed header is a failed count, never an implicit zero.
export async function exactRowCount(session: ServerSession, resource: string): Promise<ExactCountResult> {
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/${resource}`, {
            method: 'HEAD',
            headers: {
                apikey: SUPABASE_KEY,
                Authorization: `Bearer ${session.accessToken}`,
                Accept: 'application/json',
                Prefer: 'count=exact',
                Range: '0-0',
            },
        });
        if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
        const range = response.headers.get('content-range') || '';
        const match = /\/(\d+)$/.exec(range);
        if (!match) return { ok: false, error: 'Missing exact Content-Range' };
        const count = Number(match[1]);
        return Number.isSafeInteger(count) ? { ok: true, count } : { ok: false, error: 'Invalid exact Content-Range' };
    } catch {
        return { ok: false, error: 'Network error' };
    }
}
