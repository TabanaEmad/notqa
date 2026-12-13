import { useLang } from './lib/lang';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import './kit.css';
import { Logo } from './Logo';

/**
 * The small set of layout pieces the shop app uses. They are plain React and
 * plain CSS so the app builds anywhere with npm, with nothing private in it.
 */

type Tone = 'note' | 'warning' | 'danger';

export function FileCard({ children }: { children: React.ReactNode; lang?: string; dir?: 'rtl' | 'ltr' }) {
    return <div className="kit-card">{children}</div>;
}

// The page head. On the login screen it is the shop's front door: big name, one
// line of what it is. Once somebody is signed in the shop bar already says who
// and where, so the head shrinks to the brand and one line — the page gets that
// height back for the work.
export function Header({ title, fact, factKnown, intro, compact }: { title: string; fact?: string; factKnown?: boolean; intro?: string; compact?: boolean }) {
    const mark = title === 'نقطة';
    if (compact) {
        return (
            <header className="kit-header is-compact">
                <h1 className="kit-title is-compact">{mark ? <Logo size={62} /> : title}</h1>
                {fact ? <p className={factKnown ? 'kit-fact is-known' : 'kit-fact'}>{fact}</p> : null}
            </header>
        );
    }
    return <header className="kit-header">
        <h1 className="kit-title">{mark ? <Logo size={104} /> : title}</h1>
        {fact ? <p className={factKnown ? 'kit-fact is-known' : 'kit-fact'}>{fact}</p> : null}
        {intro ? <p className="kit-intro">{intro}</p> : null}
    </header>;
}

export function Group({ label, heading, children }: { label: string; heading?: boolean | string; children: React.ReactNode }) {
    return <section className="kit-group">
        {typeof heading === 'string'
            ? <><p className="kit-label">{label}</p><h2 className="kit-heading">{heading}</h2></>
            : heading
                ? <h2 className="kit-heading">{label}</h2>
                : <p className="kit-label">{label}</p>}
        {children}
    </section>;
}

export function Text({ children }: { children: React.ReactNode }) {
    return <div className="kit-text">{children}</div>;
}

export function Paragraph({ children }: { children: React.ReactNode }) {
    return <p className="kit-p">{children}</p>;
}

export function Bullets({ items }: { items: React.ReactNode[] }) {
    return <ul className="kit-bullets">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
}

export function NumberedList({ items }: { items: React.ReactNode[] }) {
    return <ol className="kit-numbered">{items.map((item, index) => <li key={index}>{item}</li>)}</ol>;
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
    return <a className="kit-link" href={href} target="_blank" rel="noreferrer">{children}</a>;
}

export function Callout({ title, tone = 'note', children }: { title?: string; tone?: Tone; children: React.ReactNode }) {
    return <div className={`kit-callout is-${tone}`}>
        {title ? <p className="kit-callout-title">{title}</p> : null}
        <div className="kit-callout-body">{children}</div>
    </div>;
}

// The bottom of the page carries one line only: the copyright. Everything a
// page wants to explain lives inside the page, above it.
export function Closing({ children }: { children?: React.ReactNode }) {
    void children;
    // The footer is part of the page's words, not a fixed stamp: it follows the
    // chosen language, year included.
    const { t, num, brand } = useLang();
    // A year is not a quantity: it gets the language's digits but never a
    // thousands separator («٢٬٠٢٦» reads as a wrong number).
    const year = num(2026, { useGrouping: false });
    return <footer className="kit-closing">{t('app.copyright', `${brand} © ${year}`, { brand, year })}</footer>;
}

async function copyText(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // fall through to the old path
    }
    try {
        const box = document.createElement('textarea');
        box.value = text;
        box.setAttribute('readonly', 'true');
        box.style.position = 'fixed';
        box.style.opacity = '0';
        document.body.appendChild(box);
        box.select();
        const done = document.execCommand('copy');
        document.body.removeChild(box);
        return done;
    } catch {
        return false;
    }
}

export function CopyButton({ text, label }: { text: string; label: string }) {
    const { t } = useLang();
    const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
    const timer = useRef<number | null>(null);

    useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

    const onClick = useCallback(() => {
        void copyText(text).then((ok) => {
            setState(ok ? 'done' : 'failed');
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setState('idle'), 2000);
        });
    }, [text]);

    return <span className="kit-copy">
        <button type="button" className="kit-button" onClick={onClick}>{state === 'done' ? t('kit.copied', 'اتنسخ') : state === 'failed' ? t('kit.copy_manual', 'انسخ بإيدك') : label}</button>
        {state === 'failed' ? <span className="kit-copy-note">{t('kit.copy_failed', 'المتصفح رفض النسخ التلقائي، اختار النص وانسخه.')}</span> : null}
    </span>;
}

type StoreState = { ready: boolean; status: 'saved' | 'failed'; message?: string };

function readStored<T>(key: string, initial: T): T {
    try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
        return initial;
    }
}

/**
 * Value kept in this browser's local storage. The third item reports how it went.
 *
 * The key is part of the state, so when it changes (the developer moving from
 * one branch to another) the value is read again from the new key instead of
 * showing the shop that was open a moment ago.
 */
export function useLocalState<T>(key: string, initial: T): [T, (value: T) => void, StoreState] {
    const { t } = useLang();
    const [slot, setSlot] = useState<{ key: string; value: T }>(() => ({ key, value: readStored<T>(key, initial) }));
    const [state, setState] = useState<StoreState>({ ready: true, status: 'saved' });

    let value = slot.value;
    if (slot.key !== key) {
        value = readStored<T>(key, initial);
        setSlot({ key, value });
    }

    const set = useCallback((next: T) => {
        setSlot({ key, value: next });
        try {
            window.localStorage.setItem(key, JSON.stringify(next));
            setState({ ready: true, status: 'saved' });
        } catch {
            setState({ ready: true, status: 'failed', message: t('kit.store_blocked', 'المتصفح مش بيسمح بالحفظ على الجهاز في الفتحة دي.') });
        }
    }, [key, t]);

    return [value, set, state];
}

/** The app is one page with tabs, so routing is only a pass-through here. */
export function FileRouter({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
}
