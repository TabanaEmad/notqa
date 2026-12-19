import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { setActiveLang, dirOf, dictionaryReady, formatDay as fmtDay, formatMoney as fmtMoney, formatNumber as fmtNumber, formatTime as fmtTime, loadDictionary, plural as pluralOf, translate } from './i18n';
import type { Lang } from './i18n';

// The language of the whole app: one provider, one hook, one stored choice.
//
// The choice is stored per shop, because the shop is the thing that is in one
// language: a cashier opening the same shop on another device should find it the
// way the owner set it. Arabic is the default and needs nothing loaded.

const LANG_KEY = (shopId: string) => `notqa.lang.v1.${shopId}`;
// The choice is kept in two places on purpose. With the shop, so the next phone
// that opens the same shop arrives in the same language. On the device too, so
// someone who opens a different shop, or the login screen before any shop is
// loaded, still gets the language they picked instead of being thrown back to
// Arabic and having to find the setting again.
const LANG_DEVICE_KEY = 'notqa.lang.device.v1';

export type LangApi = {
    lang: Lang;
    setLang: (next: Lang) => void;
    dir: 'rtl' | 'ltr';
    ready: boolean;
    t: (key: string, arabic: string, values?: Record<string, string | number>) => string;
    money: (value: number) => string;
    num: (value: unknown, options?: Intl.NumberFormatOptions) => string;
    day: (at: number) => string;
    time: (at: number) => string;
    plural: (count: number, forms: { ar: [string, string, string]; en: [string, string]; it: [string, string] }) => string;
    brand: string;
};

const LangContext = createContext<LangApi | null>(null);

function asLang(raw: string | null): Lang | null {
    return raw === 'en' || raw === 'it' || raw === 'ar' ? raw : null;
}

function readLang(shopId: string): Lang {
    try {
        const perShop = asLang(window.localStorage.getItem(LANG_KEY(shopId)));
        if (perShop) return perShop;
        const perDevice = asLang(window.localStorage.getItem(LANG_DEVICE_KEY));
        if (perDevice) return perDevice;
    } catch {
        // storage blocked: Arabic
    }
    return 'ar';
}

// العلامة اللي بتتكتب على الصفحة لحظة ما حد يختار لغة، وبتتشال أول ما الواجهة
// ترسم باللغة الجديدة. لو فضلت مكانها بعد لحظة، معناها إن التغيير مالمسش الشجرة
// (حالة React ماحصلتش، أو قاموس اللغة ماجاش) — وساعتها بنعمل reload، والاختيار
// محفوظ في التخزين أصلاً فيقوم باللغة الصح.
const PENDING = 'data-nq-lang-pending';
const SWITCH_CHECK_MS = 900;

export function LangProvider({ shopId, children }: { shopId: string; children: React.ReactNode }) {
    const [lang, setLangState] = useState<Lang>(() => readLang(shopId));
    const [ready, setReady] = useState(() => dictionaryReady(lang));
    // بيتغيّر مع كل اختيار لغة، فبيخلي الشجرة تعيد الرسم من جديد حتى لو شاشة
    // كانت شايلة نصوصها في useMemo من غير اللغة في اعتمادياتها.
    const [round, setRound] = useState(0);

    useEffect(() => {
        let alive = true;
        if (dictionaryReady(lang)) {
            setReady(true);
            return () => {
                alive = false;
            };
        }
        setReady(false);
        void loadDictionary(lang).then(() => {
            if (alive) setReady(true);
        });
        return () => {
            alive = false;
        };
    }, [lang]);

    // The page itself follows the language: direction, and the document title so
    // the browser tab and a phone's task switcher read the right language.
    useEffect(() => {
        setActiveLang(lang);
        const root = document.documentElement;
        root.setAttribute('lang', lang);
        root.setAttribute('dir', dirOf(lang));
        root.removeAttribute(PENDING);
        document.title = lang === 'ar' ? 'نقطة · سيستم محل كامل' : lang === 'en' ? 'Noqta · a whole shop system' : 'Noqta · un sistema completo per il negozio';
    }, [lang]);

    const api = useMemo<LangApi>(
        () => ({
            lang,
            setLang: (next: Lang) => {
                // الاختيار بيتكتب الأول، فالـreload — لو احتجناه — بيقوم باللغة
                // الصح. وبعدها الحالة، والشجرة بتعيد الرسم من جديد.
                try {
                    window.localStorage.setItem(LANG_KEY(shopId), next);
                    window.localStorage.setItem(LANG_DEVICE_KEY, next);
                } catch {
                    // storage blocked: the choice lasts this visit
                }
                setLangState(next);
                setRound((value) => value + 1);
                try {
                    document.documentElement.setAttribute(PENDING, next);
                    window.setTimeout(() => {
                        if (document.documentElement.getAttribute(PENDING) === next) {
                            // الواجهة ماعادتش رسم باللغة الجديدة: reload مضمون.
                            window.location.reload();
                        }
                    }, SWITCH_CHECK_MS);
                } catch {
                    // A page without a document (a test) just keeps the state.
                }
            },
            dir: dirOf(lang),
            ready,
            t: (key, arabic, values) => translate(lang, key, arabic, values),
            money: (value) => fmtMoney(lang, value),
            num: (value, options) => (typeof value === 'number' ? fmtNumber(lang, value, options) : String(value ?? '')),
            day: (at) => fmtDay(lang, at),
            time: (at) => fmtTime(lang, at),
            plural: (count, forms) => pluralOf(lang, count, forms),
            // The brand is never translated into a different word: Arabic keeps
            // نقطة, and the other two write it the official way, with a Q.
            brand: lang === 'ar' ? 'نقطة' : 'Noqta',
        }),
        [lang, ready, shopId, round],
    );

    // المفتاح بيتغيّر مع اللغة: الشجرة كلها بتترسم من جديد بنصوص اللغة الجديدة،
    // مش بس اللي بيقرا t وقت الرسم.
    return (
        <LangContext.Provider value={api}>
            <React.Fragment key={`${lang}-${round}`}>{children}</React.Fragment>
        </LangContext.Provider>
    );
}

export function useLang(): LangApi {
    const api = useContext(LangContext);
    if (api) return api;
    // A screen rendered outside the provider (a print sheet, a standalone card
    // page) still works: it reads as Arabic, which is the default.
    return {
        lang: 'ar',
        setLang: () => undefined,
        dir: 'rtl',
        ready: true,
        t: (_key, arabic, values) => translate('ar', _key, arabic, values),
        money: (value) => fmtMoney('ar', value),
        num: (value, options) => (typeof value === 'number' ? fmtNumber('ar', value, options) : String(value ?? '')),
        day: (at) => fmtDay('ar', at),
        time: (at) => fmtTime('ar', at),
        plural: (count, forms) => pluralOf('ar', count, forms),
        brand: 'نقطة',
    };
}
