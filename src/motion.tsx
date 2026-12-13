import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// The small moving parts: the splash, a number that counts up, a saved value
// that flashes, a toast with an undo, and a skeleton while something loads.
//
// Two rules hold everywhere here. Money never waits for an animation: a total is
// already correct on the first frame and the count-up only paints over it. And
// nothing loops — motion marks a change, then stops.

const CURVE = 'cubic-bezier(0.2, 0, 0, 1)';

export function useReducedMotion(): boolean {
    const [reduced, setReduced] = useState(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return false;
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    });
    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const query = window.matchMedia('(prefers-reduced-motion: reduce)');
        const onChange = () => setReduced(query.matches);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, []);
    return reduced;
}

// ---------- the splash ----------

const SPLASH_KEY = 'notqa.splash.v1';
const SPLASH_MS = 2600;
const LETTERS = ['ن', 'ق', 'ط', 'ة'];

// Shown once per session, for 2.6 seconds, and closed by any tap or key. It sits
// over the page, so the shop behind it is already built and the counter never
// waits for it.
export function Splash() {
    const reduced = useReducedMotion();
    const [phase, setPhase] = useState<'idle' | 'on' | 'leaving'>(() => {
        try {
            if (window.sessionStorage.getItem(SPLASH_KEY)) return 'idle';
        } catch {
            return 'idle';
        }
        return 'on';
    });

    const finish = useCallback(() => {
        try {
            window.sessionStorage.setItem(SPLASH_KEY, '1');
        } catch {
            // a browser that blocks session storage just shows it again
        }
        document.body.classList.remove('nq-splashing');
        setPhase('idle');
    }, []);

    useEffect(() => {
        if (phase !== 'on') return;
        document.body.classList.add('nq-splashing');
        const fadeAt = window.setTimeout(() => setPhase('leaving'), SPLASH_MS - 400);
        return () => {
            window.clearTimeout(fadeAt);
            document.body.classList.remove('nq-splashing');
        };
    }, [phase]);

    useEffect(() => {
        if (phase !== 'leaving') return;
        const done = window.setTimeout(finish, 380);
        return () => window.clearTimeout(done);
    }, [phase, finish]);

    useEffect(() => {
        if (phase !== 'on' && phase !== 'leaving') return;
        const skip = () => setPhase('leaving');
        window.addEventListener('pointerdown', skip);
        window.addEventListener('keydown', skip);
        return () => {
            window.removeEventListener('pointerdown', skip);
            window.removeEventListener('keydown', skip);
        };
    }, [phase]);

    if (phase === 'idle' || reduced) return null;

    return (
        <div className={phase === 'leaving' ? 'nq-splash is-leaving' : 'nq-splash'} role="presentation" aria-hidden="true">
            <div className="nq-splash-inner">
                <div className="nq-splash-mark">
                    {LETTERS.map((letter, index) => (
                        <span key={letter} className="nq-splash-letter" style={{ animationDelay: `${600 + index * 70}ms` }}>
                            {letter}
                        </span>
                    ))}
                    <span className="nq-splash-dot" />
                </div>
                <p className="nq-splash-tag">سيستم المحل</p>
            </div>
        </div>
    );
}

// ---------- numbers ----------

// A number that counts up over 500ms. The value it lands on is on screen from
// the first frame in the DOM (as the accessible text), so a screen reader and a
// slow phone both get the real number immediately.
export function CountUp({ value, ms = 500, format }: { value: number; ms?: number; format?: (value: number) => string }) {
    const reduced = useReducedMotion();
    const [shown, setShown] = useState(value);
    const from = useRef(value);
    const frame = useRef<number | null>(null);

    useEffect(() => {
        if (reduced || ms <= 0) {
            setShown(value);
            from.current = value;
            return;
        }
        const start = performance.now();
        const begin = from.current;
        const delta = value - begin;
        if (delta === 0) return;
        const tick = (now: number) => {
            const t = Math.min(1, (now - start) / ms);
            const eased = 1 - Math.pow(1 - t, 3);
            setShown(begin + delta * eased);
            if (t < 1) frame.current = requestAnimationFrame(tick);
            else from.current = value;
        };
        frame.current = requestAnimationFrame(tick);
        return () => {
            if (frame.current) cancelAnimationFrame(frame.current);
            from.current = value;
        };
    }, [value, ms, reduced]);

    const text = format ? format(shown) : String(Math.round(shown));
    return <span className="nq-count">{text}</span>;
}

// A value that flashes green when it changes, so the eye finds it on a screen
// full of numbers. This one stays on under reduced motion, without the colour
// travel: it is the only motion the brief keeps.
export function Flash({ value, children }: { value: number | string; children: React.ReactNode }) {
    const [flash, setFlash] = useState(false);
    const previous = useRef(value);
    useEffect(() => {
        if (previous.current === value) return;
        previous.current = value;
        setFlash(true);
        const timer = window.setTimeout(() => setFlash(false), 600);
        return () => window.clearTimeout(timer);
    }, [value]);
    return <span className={flash ? 'nq-flash' : undefined}>{children}</span>;
}

// ---------- toasts ----------

export type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; tone: 'ok' | 'err'; action?: ToastAction };

let toastId = 0;
const toastListeners = new Set<(toast: Toast) => void>();

export function toast(text: string, options: { tone?: 'ok' | 'err'; action?: ToastAction; ms?: number } = {}) {
    const item: Toast = { id: (toastId += 1), text, tone: options.tone || 'ok', action: options.action };
    for (const listener of toastListeners) listener(item);
    return item.id;
}

// One host at the root. A save that can be taken back gets six seconds of
// "تراجع"; everything else just says what happened.
export function ToastHost() {
    const [items, setItems] = useState<Toast[]>([]);

    useEffect(() => {
        const listener = (item: Toast) => {
            setItems((current) => [...current.slice(-2), item]);
            window.setTimeout(() => setItems((current) => current.filter((toastItem) => toastItem.id !== item.id)), 6000);
        };
        toastListeners.add(listener);
        return () => {
            toastListeners.delete(listener);
        };
    }, []);

    if (!items.length) return null;

    return (
        <div className="nq-toasts" role="status" aria-live="polite">
            {items.map((item) => (
                <div key={item.id} className={item.tone === 'err' ? 'nq-toast is-err' : 'nq-toast'}>
                    <span>{item.text}</span>
                    {item.action ? (
                        <button
                            type="button"
                            onClick={() => {
                                item.action?.run();
                                setItems((current) => current.filter((toastItem) => toastItem.id !== item.id));
                            }}
                        >
                            {item.action.label}
                        </button>
                    ) : null}
                </div>
            ))}
        </div>
    );
}

// ---------- skeletons ----------

// A shape that holds the place of a panel while its numbers are being read, so a
// slow phone shows the page it is about to get instead of a blank screen.
export function Skeleton({ rows = 3 }: { rows?: number }) {
    const widths = useMemo(() => ['86%', '64%', '74%', '52%', '68%', '58%'], []);
    return (
        <div className="nq-skeleton" aria-hidden="true">
            {Array.from({ length: rows }).map((_, index) => (
                <span key={index} style={{ width: widths[index % widths.length], animationDelay: `${index * 90}ms` }} />
            ))}
        </div>
    );
}

export const MOTION_CURVE = CURVE;
