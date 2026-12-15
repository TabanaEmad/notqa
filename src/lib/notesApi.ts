// The shop's notes, read from and written to the server.
//
// A note used to live in the browser that wrote it, so a note written on the
// owner's phone never reached the counter's screen. The row lives in
// public.shop_notes now (see supabase/migration-50-shop-notes.sql): the owner
// writes it, every member of the shop reads what is marked for the counter, and
// the device keeps the last copy it read so a screen still has something to show
// without a connection.
//
// What this file does not decide: who may read what. The select policy filters
// the rows — a note kept for the owner never comes back on a cashier's request —
// so a screen cannot leak one by forgetting a filter.
//
// The row's own columns: id, shop_id, body, target, ref_id, ref_name, visibility,
// due_at, done_at, snooze_until, created_by, created_by_name, local_id,
// created_at.

import { SUPABASE_KEY, SUPABASE_URL } from './supabase';
import type { ServerSession } from './supabase';
import { num, say } from './i18n';
import type { Note, NoteTarget } from './ops';

export type NotesError = { ok: false; error: string; code?: string; retry?: boolean };

type ServerNote = {
    id: string;
    shop_id: string;
    body: string | null;
    target: string | null;
    ref_id: string | null;
    ref_name: string | null;
    visibility: string | null;
    due_at: string | null;
    done_at: string | null;
    snooze_until: string | null;
    created_by_name: string | null;
    created_at: string | null;
};

const COLUMNS = 'id,shop_id,body,target,ref_id,ref_name,visibility,due_at,done_at,snooze_until,created_by_name,created_at';

const TARGETS: NoteTarget[] = ['shop', 'customer', 'supplier', 'item', 'staff', 'shift', 'invoice', 'campaign'];

function headers(session: ServerSession): Record<string, string> {
    return { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
}

const NO_NET = () => say('lib.err.no_net', 'مش قادر أوصل للسيرفر. اتأكد من النت وجرب تاني.');

function failure(text: string, status: number): NotesError {
    let message = '';
    let code = '';
    try {
        const body = JSON.parse(text) as { message?: string; code?: string };
        message = body.message || '';
        code = body.code || '';
    } catch {
        message = '';
    }
    const retry = status >= 500 || status === 401 || status === 429;
    // The database's own sentences are Arabic and already say what to do.
    if (message && /[\u0600-\u06FF]/.test(message)) return { ok: false, error: message, code: code || undefined, retry };
    if (code === '42501' || status === 401 || status === 403) {
        return { ok: false, error: say('notes.err.denied', 'الحساب اللي داخل بيه مش مسموح له يكتب ملاحظة في المحل ده.'), code: code || '42501', retry: false };
    }
    if (code === '23505') {
        // The same device note is already on the server: not a failure, the row
        // is there under another id.
        return { ok: false, error: say('notes.err.duplicate', 'الملاحظة دي مرفوعة بالفعل.'), code, retry: false };
    }
    if (code === 'PGRST202') {
        // The closing function is not there: migration-51 has not been run. This
        // comes before the 404 branch: PostgREST answers a missing function with
        // 404 too, and the table's sentence would send the reader to the wrong
        // migration.
        return { ok: false, error: say('notes.err.no_function', 'دالة إقفال الملاحظات مش متسقطة على السيرفر بعد — محتاج ملف الإضافة ٥١.'), code, retry: false };
    }
    if (code === '42P01' || status === 404) {
        // The table is not there yet: migration-50 has not been run on this
        // database. The sentence says so, because the person who can fix it is
        // the one reading the screen.
        return { ok: false, error: say('notes.err.table', 'جدول الملاحظات مش متسطب على السيرفر بعد — محتاج ملف الإضافة ٥٠.'), code: code || '42P01', retry: false };
    }
    return { ok: false, error: say('notes.err.read', 'ملاحظات المحل ماقرتش من السيرفر (كود {code}).', { code: num(status) }), code: code || undefined, retry };
}

// A timestamp the server sent, as ms. An empty value stays undefined, which is
// what the screen reads as "no day" / "not closed" / "not snoozed".
function at(value: string | null): number | undefined {
    if (!value) return undefined;
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : undefined;
}

function toNote(row: ServerNote): Note {
    const target = (row.target || 'shop') as NoteTarget;
    return {
        id: row.id,
        at: at(row.created_at) || 0,
        by: row.created_by_name || '',
        text: row.body || '',
        target: TARGETS.indexOf(target) >= 0 ? target : 'shop',
        ref: row.ref_id || undefined,
        refName: row.ref_name || undefined,
        due: at(row.due_at),
        done: at(row.done_at),
        snoozeUntil: at(row.snooze_until),
        visibility: row.visibility === 'cashier' ? 'cashier' : 'owner',
    };
}

// ---------- reading ----------

export async function listNotes(
    session: ServerSession,
    shopId: string,
    limit = 400,
): Promise<{ ok: true; notes: Note[] } | NotesError> {
    if (!shopId) return { ok: false, error: say('notes.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const take = Math.min(Math.max(Math.round(limit), 1), 1000);
    const url = `${SUPABASE_URL}/rest/v1/shop_notes?select=${COLUMNS}&shop_id=eq.${shopId}&order=created_at.desc&limit=${take}`;
    try {
        const response = await fetch(url, { headers: headers(session) });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerNote[];
        return { ok: true, notes: (Array.isArray(rows) ? rows : []).map(toNote) };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

// ---------- writing ----------

export type NewNote = {
    shopId: string;
    text: string;
    target: NoteTarget;
    ref?: string;
    refName?: string;
    due?: number;
    visibility: 'owner' | 'cashier';
    // the name the person is known by on this device
    by: string;
    // the device's own id for this note, so a retry cannot make a second one
    localId?: string;
};

export async function createNote(session: ServerSession, input: NewNote): Promise<{ ok: true; note: Note } | NotesError> {
    if (!input.shopId) return { ok: false, error: say('notes.err.no_shop', 'مفيش محل مربوط بالسيرفر.') };
    const body = JSON.stringify({
        shop_id: input.shopId,
        body: input.text.trim(),
        target: input.target,
        ref_id: input.ref || null,
        ref_name: input.refName || null,
        visibility: input.visibility,
        due_at: input.due ? new Date(input.due).toISOString() : null,
        created_by_name: (input.by || '').trim() || null,
        local_id: input.localId || null,
    });
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_notes?select=${COLUMNS}`, {
            method: 'POST',
            headers: { ...headers(session), Prefer: 'return=representation' },
            body,
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const rows = (text ? JSON.parse(text) : []) as ServerNote[];
        const row = Array.isArray(rows) ? rows[0] : null;
        if (!row) return { ok: false, error: say('notes.err.write_failed', 'الملاحظة ماتحفظتش على السيرفر. جرب تاني.'), retry: true };
        return { ok: true, note: toNote(row) };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

// Closing, reopening and snoozing are one column each, and both of them clear
// the other: a note that is closed is not waiting to come back, and a note that
// is snoozed is not closed.
export async function setNoteDone(session: ServerSession, noteId: string, done: boolean): Promise<{ ok: true } | NotesError> {
    return patchNote(session, noteId, { done_at: done ? new Date().toISOString() : null, snooze_until: null });
}

export async function setNoteSnooze(session: ServerSession, noteId: string, until: number): Promise<{ ok: true } | NotesError> {
    return patchNote(session, noteId, { snooze_until: new Date(until).toISOString() });
}

// The counter closing a note it was given. This is a function on the server, not
// a write on the table: the update policy stays the owner's, and the function
// closes a note marked for the counter and changes nothing else (see
// supabase/migration-51-shop-note-done.sql). Closing twice is not an error — the
// server answers with the day it was closed — so a retry is always safe.
export async function markNoteDoneAsMember(session: ServerSession, noteId: string): Promise<{ ok: true; doneAt: number } | NotesError> {
    if (!noteId) return { ok: false, error: say('notes.err.no_id', 'الملاحظة مش معروفة.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/shop_note_mark_done`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ p_note: noteId }),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        const stamp = text ? (JSON.parse(text) as string) : '';
        const doneAt = stamp ? new Date(stamp).getTime() : Date.now();
        return { ok: true, doneAt: Number.isFinite(doneAt) ? doneAt : Date.now() };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

async function patchNote(session: ServerSession, noteId: string, patch: Record<string, unknown>): Promise<{ ok: true } | NotesError> {
    if (!noteId) return { ok: false, error: say('notes.err.no_id', 'الملاحظة مش معروفة.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_notes?id=eq.${encodeURIComponent(noteId)}`, {
            method: 'PATCH',
            headers: headers(session),
            body: JSON.stringify(patch),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}

export async function removeNote(session: ServerSession, noteId: string): Promise<{ ok: true } | NotesError> {
    if (!noteId) return { ok: false, error: say('notes.err.no_id', 'الملاحظة مش معروفة.') };
    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/shop_notes?id=eq.${encodeURIComponent(noteId)}`, {
            method: 'DELETE',
            headers: headers(session),
        });
        const text = await response.text();
        if (!response.ok) return failure(text, response.status);
        return { ok: true };
    } catch {
        return { ok: false, error: NO_NET(), retry: true };
    }
}
