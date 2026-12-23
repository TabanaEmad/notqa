import React, { useEffect, useState } from 'react';
import { currentTheme, setTheme, watchDeviceTheme } from './lib/theme';
import { loadDictionary, translate } from './lib/i18n';
import type { Theme } from './lib/theme';

// سويتش الوضع الليلي في هيدر المتجر: زر واحد بحالتين، مكتوب عليه اللي هيحصل
// مش اللي هو فيه، وبيحفظ اختيار العميل على الجهاز.
export function ThemeSwitch({ className, lang = 'ar' }: { className?: string; lang?: 'ar' | 'en' | 'it' }) {
    const [theme, setThemeState] = useState<Theme>(() => currentTheme());
    // الكلام بيتبع لغة الصفحة اللي الزرار جواها، مش لغة الجهاز: صفحة العميل
    // عربي بالتصميم، فزرارها عربي — وإنجليزي جوّه صفحة عربية بيبان مكسور.
    // لو الصفحة اتترجمت بعدين، اللي بيرسمها بيبعت لغتها هنا وخلاص.
    const pageLang = lang;
    // القاموس بيتحمّل هنا بنفسه: صفحة العميل مش جوّه مزوّد اللغة.
    const [dictReady, setDictReady] = useState(pageLang === 'ar');
    useEffect(() => {
        if (pageLang === 'ar') return;
        let alive = true;
        void loadDictionary(pageLang).then(() => {
            if (alive) setDictReady(true);
        });
        return () => {
            alive = false;
        };
    }, [pageLang]);
    const t = (key: string, arabic: string) => (dictReady ? translate(pageLang, key, arabic) : arabic);

    useEffect(() => {
        const onTheme = (event: Event) => {
            const detail = (event as CustomEvent<Theme>).detail;
            if (detail === 'dark' || detail === 'light') setThemeState(detail);
        };
        window.addEventListener('notqa:theme', onTheme);
        const stop = watchDeviceTheme(setThemeState);
        return () => {
            window.removeEventListener('notqa:theme', onTheme);
            stop();
        };
    }, []);

    const dark = theme === 'dark';
    const next: Theme = dark ? 'light' : 'dark';
    const label = dark ? t('theme.to_light', 'الوضع النهاري') : t('theme.to_dark', 'الوضع الليلي');

    return (
        <button
            type="button"
            className={`nq-sf-theme${className ? ` ${className}` : ''}`}
            role="switch"
            aria-checked={dark}
            aria-label={label}
            title={label}
            onClick={() => setTheme(next)}
        >
            <span className="nq-sf-theme-icon" aria-hidden="true">
                {dark ? (
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                        <circle cx="12" cy="12" r="4.2" />
                        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
                    </svg>
                ) : (
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.4 8.4 0 1 0 10.5 10.5z" />
                    </svg>
                )}
            </span>
            <span className="nq-sf-theme-word">{label}</span>
        </button>
    );
}
