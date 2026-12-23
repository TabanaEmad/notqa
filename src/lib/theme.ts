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
