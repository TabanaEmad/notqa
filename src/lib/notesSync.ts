// The bridge between the notes screen and the server.
//
// The screens keep reading the notes from the store, exactly as they did. What
// changes is where the store's copy comes from: on a device with a server
// session the list is read from public.shop_notes on open and every minute, and
// written back into the store as the last copy on the device. Without a
// connection the store keeps the last copy it read, and the screen says so
// instead of pretending the list is current.
//
// A shop that never signed in to a server keeps working the old way: the notes
// live on the device, and this file steps out of the way.
//
// The device's own list is not thrown away when the server is empty: notes
// written before this version exist only on this device, so the first read
// uploads them once, with their own id, and the unique index on
// (shop_id, local_id) makes a second attempt a no-op instead of a copy.

import { useEffect, useRef, useState } from 'react';
import { liveSession } from './supabase';
import { resolveShopId } from '../serverShop';
import { createNote, listNotes, removeNote as removeNoteOnServer, setNoteDone as setDoneOnServer, setNoteSnooze } from './notesApi';
import { NOTE_CAP } from './ops';
import type { Note, NoteTarget } from './ops';
import { num, say } from './i18n';
import type { Result } from '../ui';
import type { Store } from '../store';

// idle: nothing read yet. ok: the list is the server's. local: this shop has no
// server, so the device's own notes are all there is. stale: there is a session
// but the read failed, so what is on screen is the last copy from the device.
export type NotesSyncState = { status: 'idle' | 'ok' | 'local' | 'stale'; at?: number; error?: string };

export type SaveNoteInput = {
    text: string;
    target: NoteTarget;
    ref?: string;
    refName?: string;
    due?: number;
    visibility: 'owner' | 'cashier';
};

async function server(): Promise<{ session: Awaited<ReturnType<typeof liveSession>>; shopId: string }> {
    const session = await liveSession();
    if (!session) return { session: null, shopId: '' };
    const shopId = (await resolveShopId(session)) || '';
    return { session, shopId };
}

// Reading the list and putting it where the screens already look.
//
// getStore is called when the answer is written, not when the request goes out:
// a sale can be recorded while the read is in flight, and writing a front from
// before that sale would take the invoice off the device. Anything the person
// wrote during the read is kept on top of what came back.
export async function pullNotes(getStore: () => Store): Promise<NotesSyncState> {
    const start = getStore();
    const startedWith = start.ops.front.notes || [];
    const startedIds = new Set(startedWith.map((note) => note.id));

    const { session, shopId } = await server();
    if (!session || !shopId) return { status: 'local' };

    const listed = await listNotes(session, shopId, NOTE_CAP);
    if ('error' in listed) return { status: 'stale', error: listed.error, at: Date.now() };

    let rows = listed.notes;
    const known = new Set(rows.map((note) => note.id));

    // Notes that only exist on this device: written before the server had a
    // table for them. They go up once. A cashier's device does not upload — the
    // counter does not write, and the database would refuse it anyway.
    const strays = start.role === 'owner' ? startedWith.filter((note) => !known.has(note.id)) : [];
    const pushed: Note[] = [];
    // A note the server refused stays on the screen: it is still the owner's
    // note, and it is the only copy of it. It goes up again on the next read.
    const keptBack: Note[] = [];
    // More than a batch of them: the rest wait for the next read instead of being
    // dropped off the screen in the meantime.
    const batch = strays.slice(0, 25);
    keptBack.push(...strays.slice(25));
    for (const note of batch) {
        const answer = await createNote(session, {
            shopId,
            text: note.text,
            target: note.target,
            ref: note.ref,
            refName: note.refName,
            due: note.due,
            visibility: note.visibility,
            by: note.by || start.me.name,
            localId: note.id,
        });
        if ('error' in answer) {
            keptBack.push(note);
            continue;
        }
        pushed.push(answer.note);
    }
    if (pushed.length > 0) {
        const again = await listNotes(session, shopId, NOTE_CAP);
        rows = 'error' in again ? [...pushed, ...rows] : again.notes;
    }

    const latest = getStore();
    const onServer = new Set(rows.map((note) => note.id));
    // Written during the read: not in the answer, and not one of the notes that
    // were already here when it started. It stays until the next read.
    const wroteMeanwhile = (latest.ops.front.notes || []).filter((note) => !onServer.has(note.id) && !startedIds.has(note.id));

    latest.syncNotes([...wroteMeanwhile, ...keptBack, ...rows]);
    return { status: 'ok', at: Date.now() };
}

// Read on open and every minute after that. A note the owner writes on his
// phone reaches the counter's screen without the counter doing anything.
export function useNotesSync(store: Store): NotesSyncState {
    const [state, setState] = useState<NotesSyncState>({ status: 'idle' });
    // The freshest store, so a read that comes back late writes on top of the
    // work done while it was in flight instead of over it.
    const latest = useRef(store);
    latest.current = store;

    useEffect(() => {
        let alive = true;
        // One read at a time: a slow request and the minute's tick must not write
        // two answers on top of each other.
        let running = false;
        const run = async () => {
            if (running) return;
            running = true;
            try {
                const next = await pullNotes(() => latest.current);
                if (alive) setState(next);
            } finally {
                running = false;
            }
        };
        void run();
        const timer = window.setInterval(() => {
            void run();
        }, 60000);
        return () => {
            alive = false;
            window.clearInterval(timer);
        };
    }, []);

    return state;
}

// ---------- writing ----------

function failed(text: string): Result {
    return { ok: false, text };
}

// Saving a note. With a server the row is written there first and the device's
// copy follows, so the counter's screen has it on its next read; without one the
// note stays on the device exactly as it did before.
export async function saveNote(store: Store, input: SaveNoteInput): Promise<Result> {
    const text = input.text.trim();
    if (text.length < 2) return failed(say('store.err.note_empty', 'اكتب الملاحظة الأول.'));

    const { session, shopId } = await server();
    if (!session || !shopId) return store.addNote({ ...input, text });

    const pushed = await createNote(session, {
        shopId,
        text,
        target: input.target,
        ref: input.ref,
        refName: input.refName,
        due: input.due,
        visibility: input.visibility,
        by: store.me.name,
    });
    if ('error' in pushed) return failed(pushed.error);

    const notes = (store.ops.front.notes || []).filter((note) => note.id !== pushed.note.id);
    store.syncNotes([pushed.note, ...notes]);
    return { ok: true, text: say('store.note.saved', 'الملاحظة اتحفظت.') };
}

export async function markNoteDone(store: Store, noteId: string, done: boolean): Promise<Result> {
    const { session, shopId } = await server();
    if (!session || !shopId) return store.setNoteDone(noteId, done);

    const answer = await setDoneOnServer(session, noteId, done);
    if ('error' in answer) return failed(answer.error);
    store.syncNotes(
        (store.ops.front.notes || []).map((note) =>
            note.id === noteId ? { ...note, done: done ? Date.now() : undefined, snoozeUntil: undefined } : note,
        ),
    );
    return { ok: true, text: done ? say('store.note.closed', 'اتقفلت.') : say('store.note.reopened', 'رجعت مفتوحة.') };
}

export async function snoozeNote(store: Store, noteId: string, days: number): Promise<Result> {
    const { session, shopId } = await server();
    if (!session || !shopId) return store.snoozeNote(noteId, days);

    const until = Date.now() + days * 86400000;
    const answer = await setNoteSnooze(session, noteId, until);
    if ('error' in answer) return failed(answer.error);
    store.syncNotes((store.ops.front.notes || []).map((note) => (note.id === noteId ? { ...note, snoozeUntil: until } : note)));
    return { ok: true, text: say('store.note.snoozed', 'هترجع بعد {days} يوم.', { days: num(days) }) };
}

export async function deleteNote(store: Store, noteId: string): Promise<Result> {
    const { session, shopId } = await server();
    if (!session || !shopId) return store.deleteNote(noteId);

    const answer = await removeNoteOnServer(session, noteId);
    if ('error' in answer) return failed(answer.error);
    store.syncNotes((store.ops.front.notes || []).filter((note) => note.id !== noteId));
    return { ok: true, text: say('store.note.deleted', 'الملاحظة اتشالت.') };
}
