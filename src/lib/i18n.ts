// RULE, and it is not negotiable: the shop's language is for the staff, never
// for the customer.
//
// The interface follows the language the shop chose: the dashboard, the counter,
// the invoices, the admin screens. The customer's card page and every message
// that reaches the customer stay in Arabic whatever the shop picked, and their
// words do not go through t() at all: they are written in Arabic where they live.
// The customer is the reader, and the shop cannot know their language.
//
// The printed receipt is Arabic today too. If a shop ever needs an English
// receipt, that is a separate setting of its own («لغة الإيصال»), not a
// consequence of the interface language.
//
// The card link accepts a `lang` parameter in its address and keeps it, but does
// nothing with it yet. That one parameter is the door for a shop that sells to
// visitors later, and it costs a line today to leave it open.
// Three languages, and Arabic costs nothing.
//
// The app is written in Arabic, so Arabic needs no dictionary at all: every
// screen passes its own Arabic words as the fallback, and in Arabic that is what
// shows. English and Italian come from the exported dictionary, which is loaded
// as its own file only when someone picks one of them, so a shopkeeper on Arabic
// never downloads a byte of translation.
//
// A screen writes: t('reports.title', 'التقارير'). The key is the dictionary key;
// the second argument is what Arabic shows and what any missing key falls back to.
//
// Numbers, dates and money follow the chosen language; money is always the
// Egyptian pound, in all three.

export type Lang = 'ar' | 'en' | 'it';

export const LANGS: { id: Lang; label: string; native: string; dir: 'rtl' | 'ltr' }[] = [
    { id: 'ar', label: 'العربية', native: 'العربية', dir: 'rtl' },
    { id: 'en', label: 'English', native: 'English', dir: 'ltr' },
    { id: 'it', label: 'Italiano', native: 'Italiano', dir: 'ltr' },
];

const LOCALE: Record<Lang, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };

// The language the whole app is showing. Screens read it through the provider,
// but the helpers that take no language (egp in the books, for one) read it from
// here, so a number never comes out in the other language's numerals.
let active: Lang = 'ar';
export function setActiveLang(next: Lang): void {
    active = next;
}
export function activeLang(): Lang {
    return active;
}

// The same numerals the screens print, for code that has no hook at hand.
// A string that is not a number (a name, a code) passes through untouched: the
// call site asked for "print this the way the page prints numbers", and the
// answer for a name is the name.
export function num(value: unknown, options?: Intl.NumberFormatOptions): string {
    if (typeof value === 'number') return formatNumber(active, value, options);
    // Only text comes back as text. Anything else is not this function's job, and
    // turning it into a string is how «[object Object]» reached the screen.
    return typeof value === 'string' ? value : '';
}

type Dict = Record<string, string>;

const cache: Partial<Record<Lang, Dict>> = {};

export async function loadDictionary(lang: Lang): Promise<Dict> {
    if (lang === 'ar') return {};
    if (cache[lang]) return cache[lang] as Dict;
    const module = lang === 'en' ? await import('../i18n/en.json') : await import('../i18n/it.json');
    const dict = (module.default || module) as Dict;
    cache[lang] = dict;
    return dict;
}

export function dictionaryReady(lang: Lang): boolean {
    return lang === 'ar' || Boolean(cache[lang]);
}

// {name} style placeholders, filled from the values the screen passes.
export function fill(template: string, values?: Record<string, string | number>): string {
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

export function translate(lang: Lang, key: string, arabic: string, values?: Record<string, string | number>): string {
    if (lang === 'ar') return fill(arabic, values);
    const dict = cache[lang];
    const text = dict && dict[key] ? dict[key] : arabic;
    // A raw key on the screen («app.storage_saved») is worse than the Arabic
    // sentence: it tells the reader nothing. If a caller passed the key as its
    // own fallback, the screen gets the last-resort line instead.
    if (/^[a-zA-Z][\w]*\.[\w.]+$/.test(text)) return fill(arabic === text ? '' : arabic, values);
    return fill(text, values);
}

// The same translation the screens get, for the modules that have no hook at
// hand: the store, the sync, the server calls. They answer in the language the
// page is showing, so a result bar never mixes two languages.
export function say(key: string, arabic: string, values?: Record<string, string | number>): string {
    return translate(activeLang(), key, arabic, values);
}

export function dirOf(lang: Lang): 'rtl' | 'ltr' {
    return lang === 'ar' ? 'rtl' : 'ltr';
}

// ---------- numbers, money, dates ----------

export function formatNumber(lang: Lang, value: number, options?: Intl.NumberFormatOptions): string {
    try {
        return new Intl.NumberFormat(LOCALE[lang], options).format(value);
    } catch {
        return String(value);
    }
}

// Money is the Egyptian pound in all three languages; only the writing changes.
export function formatMoney(lang: Lang, value: number): string {
    const rounded = Math.round(value * 100) / 100;
    const text = formatNumber(lang, rounded, { maximumFractionDigits: 2 });
    if (lang === 'ar') return `${text} ج.م`;
    return `${text} EGP`;
}

export function formatDay(lang: Lang, at: number): string {
    try {
        return new Intl.DateTimeFormat(LOCALE[lang], { day: 'numeric', month: 'long' }).format(new Date(at));
    } catch {
        return new Date(at).toDateString();
    }
}

export function formatTime(lang: Lang, at: number): string {
    try {
        return new Intl.DateTimeFormat(LOCALE[lang], { hour: 'numeric', minute: '2-digit' }).format(new Date(at));
    } catch {
        return new Date(at).toTimeString().slice(0, 5);
    }
}

// Plural words that Arabic splits three ways and the other two split two ways.
// The screens pass the Arabic forms they already use and the count; this keeps
// «فاضلاك محاولة واحدة» from becoming «فاضلاك 1 محاولات» in any language.
export function plural(lang: Lang, count: number, forms: { ar: [string, string, string]; en: [string, string]; it: [string, string] }): string {
    if (lang === 'ar') {
        if (count === 1) return forms.ar[0];
        if (count === 2) return forms.ar[1];
        return forms.ar[2];
    }
    return count === 1 ? forms[lang][0] : forms[lang][1];
}
