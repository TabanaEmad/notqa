// أخطاء السيرفر بالعربي.
//
// رسالة قاعدة البيانات بتوصل إنجليزي وجافّة ("permission denied for table",
// "violates check constraint")، واللي بيقراها صاحب محل مش مبرمج. الدالة دي
// بتترجم المعروف منها لجملة مفهومة بتقول له يعمل إيه، وأي حاجة مش معروفة بتطلع
// جملة عامة — مش النص الإنجليزي.

export type ServerErrorWords = {
    offline: string;
    denied: string;
    constraint: string;
    duplicate: string;
    missing: string;
    generic: string;
};

export const AR_ERRORS: ServerErrorWords = {
    offline: 'مفيش نت أو السيرفر مش بيرد. جرّب تاني بعد شوية.',
    denied: 'الحساب اللي داخل بيه مش مسموح له بالحاجة دي. كلّم صاحب المحل.',
    constraint: 'البيانات مش مظبوطة: فيه رقم أو تاريخ مش مقبول. راجع الخانات وجرّب تاني.',
    duplicate: 'العقد أو الدفعة دي متسجلة قبل كده.',
    missing: 'الحاجة اللي بتحاول تفتحها مش موجودة. اعمل ريفريش وجرّب تاني.',
    generic: 'حصلت مشكلة والحفظ مأتمش. جرّب تاني، ولو كررت نفس المشكلة قوللي.',
};

const has = (text: string, ...words: string[]) => words.some((word) => text.includes(word));

export function arabicError(raw: unknown, words: ServerErrorWords = AR_ERRORS): string {
    const text = typeof raw === 'string' ? raw.toLowerCase() : '';
    if (!text) return words.generic;
    if (has(text, 'failed to fetch', 'networkerror', 'network request failed', 'offline', 'timeout', 'timed out')) return words.offline;
    if (has(text, 'permission denied', 'row-level security', 'rls', 'jwt', 'not authorized', 'unauthorized', 'forbidden', '401', '403')) return words.denied;
    if (has(text, 'violates check constraint', 'violates foreign key', 'invalid input syntax', 'violates not-null', 'check constraint')) return words.constraint;
    if (has(text, 'duplicate key', 'already exists', 'unique constraint')) return words.duplicate;
    if (has(text, 'not found', 'no rows', 'pgrst116')) return words.missing;
    return words.generic;
}
