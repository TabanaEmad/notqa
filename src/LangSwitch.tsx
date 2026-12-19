import React, { useEffect, useRef, useState } from 'react';
import { LANGS } from './lib/i18n';
import { useLang } from './lib/lang';

// The language switch lives where the person is, not buried in a settings page:
// in the top bar next to the password and exit buttons, and on the login screen
// before anyone signs in. One tap shows the three names in their own language,
// one tap picks.
//
// Staff interface only. The customer's card and the messages that reach the
// customer stay Arabic whatever is chosen here.
export function LangSwitch({ compact = false }: { compact?: boolean }) {
    const { lang, setLang, t } = useLang();
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const close = (event: MouseEvent) => {
            if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', escape);
        };
    }, [open]);

    const here = LANGS.find((item) => item.id === lang) || LANGS[0];

    return (
        <div className="nq-lang" ref={box}>
            <button
                type="button"
                className={`nq-btn is-ghost is-small nq-lang-btn${open ? ' is-open' : ''}`}
                onClick={() => setOpen((current) => !current)}
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={t('lang.aria', 'اللغة: {name}', { name: here.native })}
                title={t('lang.title', 'اللغة / Language / Lingua')}
            >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" />
                </svg>
                {compact ? null : <span>{here.native}</span>}
            </button>
            {open ? (
                <ul className="nq-langmenu" role="listbox" aria-label={t('lang.menu', 'اللغة')}>
                    {LANGS.map((item) => (
                        <li key={item.id}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={item.id === lang}
                                className={item.id === lang ? 'is-on' : ''}
                                onClick={() => {
                                    setLang(item.id);
                                    setOpen(false);
                                }}
                            >
                                <span>{item.native}</span>
                                {item.id === lang ? <b aria-hidden="true">✓</b> : null}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
