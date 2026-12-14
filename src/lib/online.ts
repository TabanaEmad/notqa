// Whether there is a connection, in one place.
//
// The shop decided the server is the only truth, so a write that cannot reach it
// is not a write. This file answers one question — «في نت دلوقتي؟» — and gives
// the one sentence the screens say when the answer is no. Nothing is queued, and
// nothing is written and sent later: a write either happens now or it does not
// happen at all, and the shopkeeper is told which.
//
// Two signals, and the weaker one wins: the browser's own online flag (cheap, but
// it only knows about the network cable, not about the server), and the result of
// the last request. A request that failed with a network error turns this off; a
// request that succeeded turns it back on.

import { useEffect, useState } from 'react';

let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
const listeners = new Set<(value: boolean) => void>();

export function isOnline(): boolean {
    return online;
}

export function setOnline(next: boolean): void {
    if (online === next) return;
    online = next;
    for (const listener of listeners) listener(online);
}

export function subscribeOnline(listener: (value: boolean) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

// The sentence every screen uses. One wording, so a shopkeeper learns it once.
export const OFFLINE_TEXT = 'مفيش نت. العملية ماتمتش.';

export function offlineResult(): { ok: false; text: string } {
    return { ok: false, text: OFFLINE_TEXT };
}

// A React hook for a banner: the value flips as the browser reports changes and
// as requests succeed or fail.
export function useOnline(): boolean {
    const [value, setValue] = useState(isOnline());
    useEffect(() => {
        setValue(isOnline());
        return subscribeOnline(setValue);
    }, []);
    return value;
}

// ---------- what happens when the connection comes back ----------

// The counter writes a sale on the device first, so a sale taken with no signal
// waits in the queue. Until now nothing ever asked the server again: the online
// event only flipped a flag, and the only flush was a button on one screen — so a
// sale taken offline stayed offline even after the connection returned. This is
// the one place that listens: the browser saying it is back, and the first moment
// the app is open and connected.
//
// Both queues are drained here (sales and till movements), and both are safe to
// repeat: a sale carries the id it will have, and a cash movement carries its
// own key, so a second attempt returns the row that is already there.
let draining = false;

export async function drainQueues(): Promise<void> {
    if (draining || !online) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    draining = true;
    try {
        const [{ liveSession }, sync, cash] = await Promise.all([
            import('./supabase'),
            import('./sync'),
            import('./cashApi'),
        ]);
        const session = await liveSession();
        if (!session) return;
        await sync.flushQueue(session);
        await cash.flushCash(session);
    } catch {
        // a queue that cannot drain now stays where it is; the next signal tries again
    } finally {
        draining = false;
    }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
        setOnline(true);
        void drainQueues();
    });
    window.addEventListener('offline', () => setOnline(false));
    // The app may be opened long after the connection came back, so the first
    // moment it is open counts as a signal too.
    window.setTimeout(() => {
        void drainQueues();
    }, 1200);
}
