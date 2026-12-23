// الوضع الليلي: مصدر واحد للحقيقة — `data-theme` على عنصر <html>.
//
// أول مرة بيمشي على إعداد الجهاز (prefers-color-scheme)، وبعد أول اختيار من
// المستخدم بيفضل محفوظ في `notqa.theme.v1` وبيغلب إعداد الجهاز. الاختيار
// محفوظ على الجهاز ده بس، زي بقية إعدادات الصفحة، ومش بيروح للسيرفر.

export type Theme = 'light' | 'dark';

const KEY = 'notqa.theme.v1';

export function deviceTheme(): Theme {
    try {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
        return 'light';
    }
}

export function storedTheme(): Theme | null {
    try {
        const raw = window.localStorage.getItem(KEY);
        return raw === 'dark' || raw === 'light' ? raw : null;
    } catch {
        return null;
    }
}

export function currentTheme(): Theme {
    return storedTheme() || deviceTheme();
}

export function applyTheme(theme: Theme): void {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    // المتصفح بيلوّن السكرول بار والفورمات بنفسه على الأساس ده.
    root.style.colorScheme = theme;
}

export function setTheme(theme: Theme): void {
    applyTheme(theme);
    try {
        window.localStorage.setItem(KEY, theme);
    } catch {
        // التخزين مقفول: الاختيار بيعيش الصفحة دي بس، والشاشة مش بتقع.
    }
    window.dispatchEvent(new CustomEvent('notqa:theme', { detail: theme }));
}

// أول تحميل: بنحط الوضع قبل أي رسم، عشان الصفحة ما ترمش أبيض ثم تغمق.
export function initTheme(): Theme {
    const theme = currentTheme();
    applyTheme(theme);
    return theme;
}

// لو المستخدم مااختارش بنفسه، الصفحة بتتبع الجهاز وهو مفتوح.
export function watchDeviceTheme(onChange: (theme: Theme) => void): () => void {
    if (!window.matchMedia) return () => undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
        if (storedTheme()) return;
        const theme = deviceTheme();
        applyTheme(theme);
        onChange(theme);
    };
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
}

// الوضع الليلي مقصور على صفحات العميل (المتجر وكارت العميل). التطبيق نفسه —
// شاشات المحل — بيفضل نهاري دايمًا: صاحب المحل مش طالب وضع ليلي، وشاشاته فيها
// رسومات وألوان مظبوطة على الورق الأبيض. الصفحة بتشمّل الوضع وهي مفتوحة،
// وبترجّعه نهاري وهي بتقفل.
export function enterStoreTheme(): () => void {
    const theme = currentTheme();
    applyTheme(theme);
    document.body.classList.toggle('nq-store-dark', theme === 'dark');
    const onTheme = (event: Event) => {
        const detail = (event as CustomEvent<Theme>).detail;
        if (detail === 'dark' || detail === 'light') document.body.classList.toggle('nq-store-dark', detail === 'dark');
    };
    window.addEventListener('notqa:theme', onTheme);
    const stop = watchDeviceTheme((next) => document.body.classList.toggle('nq-store-dark', next === 'dark'));
    return () => {
        window.removeEventListener('notqa:theme', onTheme);
        stop();
        document.body.classList.remove('nq-store-dark');
        applyTheme('light');
    };
}

// الصفحة اللي المستخدم فتحها لينك كارت أو متجر: الوضع بيتحط قبل أول رسم.
export function isStoreLink(): boolean {
    const raw = `${window.location.search || ''}${window.location.hash || ''}`;
    return /[?&#]c=/.test(raw) || /[?&#]s=/.test(raw);
}
