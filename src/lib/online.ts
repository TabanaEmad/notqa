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

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => setOnline(true));
    window.addEventListener('offline', () => setOnline(false));
}
