// قراءة المسارات من العنوان.
//
// الملف ده صغير عن قصد: التطبيق بيقراه أول حاجة قبل ما يقرر أي شاشة يفتح، فلو
// القراءة دي كانت جوه صفحة اللعبة أو صفحة التتبع، كان التطبيق هينزّل كودهما
// كله عشان يعرف هو فين.
//
// The route readers live here, tiny and dependency-free, so the shell can decide
// where it is before it downloads any screen. Loading the game's code to find out
// that this is not the game is exactly the cost we are trying to remove.

export type PlayRoute = { shopId: string };
export type TrackRoute = { shopId: string; token: string; code: string };
export type QueueRoute = { shopId: string; token: string };

const decoded = (raw: string): string => {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
};

// #/play?s=<shop> or #/game?s=<shop>
export function readPlayRoute(): PlayRoute | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const text = decoded(`${window.location.hash || ''}${window.location.search || ''}`);
    if (!/[#/](play|game)(?:[?/&]|$)/.test(text)) return null;
    const shop = /[?&]s=([A-Za-z0-9-]{6,})/.exec(text);
    return { shopId: shop ? shop[1] : '' };
}

// #/track?s=<shop>&t=<token>&c=<code>
export function readTrackRoute(): TrackRoute | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const text = decoded(window.location.hash || '');
    if (!/[#/]track(?:[?/&]|$)/.test(text)) return null;
    const shop = /[?&]s=([A-Za-z0-9-]{6,})/.exec(text);
    const token = /[?&]t=([A-Za-z0-9._-]{4,})/.exec(text);
    const code = /[?&]c=([A-Za-z0-9]{4})/.exec(text);
    return { shopId: shop ? shop[1] : '', token: token ? token[1] : '', code: code ? code[1] : '' };
}

// #/q?s=<shop>&t=<token>
//
// صفحة طابور الانتظار. زي اللعبة والتتبع: لينك واحد بيفتح للعميل من غير أي
// تسجيل دخول، والتوكن اللي في اللينك هو اللي بيخليه يشوف دوره من أي جهاز.
export function readQueueRoute(): QueueRoute | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const text = decoded(`${window.location.hash || ''}${window.location.search || ''}`);
    if (!/[#/]q(?:[?/&]|$)/.test(text)) return null;
    const shop = /[?&]s=([0-9a-fA-F-]{36})/.exec(text);
    const token = /[?&]t=([A-Za-z0-9._-]{8,})/.exec(text);
    return { shopId: shop ? shop[1].toLowerCase() : '', token: token ? token[1] : '' };
}
