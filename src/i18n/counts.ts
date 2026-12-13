// The counting words, in the shop's language.
//
// Arabic names a count of one or two with a word of its own («نقطة واحدة»,
// «نقطتين»), English and Italian do not. Every screen passes the Arabic it
// already used and the dictionary carries the other two languages, so a count
// reads right in all three without a second set of words living in a screen.

type Tr = (key: string, arabic: string, values?: Record<string, string | number>) => string;
type Fmt = (value: number, options?: Intl.NumberFormatOptions) => string;

export type CountKind = 'points' | 'stamps' | 'customers';

const ZERO: Record<CountKind, string> = { points: 'من غير نقاط', stamps: 'من غير أختام', customers: 'من غير عملاء' };
const ONE: Record<CountKind, string> = { points: 'نقطة واحدة', stamps: 'ختم واحد', customers: 'عميل واحد' };
const TWO: Record<CountKind, string> = { points: 'نقطتين', stamps: 'ختمين', customers: 'عميلين' };
const FEW: Record<CountKind, string> = { points: 'نقاط', stamps: 'أختام', customers: 'عملاء' };
const MANY: Record<CountKind, string> = { points: 'نقطة', stamps: 'ختم', customers: 'عميل' };

export function countWord(kind: CountKind, n: number, t: Tr, num: Fmt): string {
    if (n === 0) return t(`labels.${kind}.zero`, ZERO[kind]);
    if (n === 1) return t(`labels.${kind}.one`, ONE[kind]);
    if (n === 2) return t(`labels.${kind}.two`, TWO[kind]);
    if (n <= 10) return t(`labels.${kind}.few`, `${num(n)} ${FEW[kind]}`, { count: num(n) });
    return t(`labels.${kind}.many`, `${num(n)} ${MANY[kind]}`, { count: num(n) });
}

export function visitWord(days: number | null, t: Tr, num: Fmt): string {
    if (days === null) return t('labels.visit.none', 'مفيش زيارات');
    if (days === 0) return t('labels.visit.today', 'زيارة النهاردة');
    if (days === 1) return t('labels.visit.yesterday', 'زيارة إمبارح');
    return t('labels.visit.ago', `آخر زيارة من ${num(days)} يوم`, { days: num(days) });
}

export function birthdayWord(days: number | null, t: Tr, num: Fmt): string {
    if (days === null) return t('labels.birthday.none', 'مش مسجل');
    if (days === 0) return t('labels.birthday.today', 'عيد ميلاده النهاردة');
    if (days === 1) return t('labels.birthday.tomorrow', 'عيد ميلاده بكرة');
    return t('labels.birthday.in_days', `عيد ميلاده بعد ${num(days)} يوم`, { days: num(days) });
}

// The tier is a word, not a number: «ذهبي» / «فضي» / «عادي».
export function tierWord(tier: 'basic' | 'silver' | 'gold', t: Tr): string {
    return t(`labels.tier.${tier}`, tier === 'gold' ? 'ذهبي' : tier === 'silver' ? 'فضي' : 'عادي');
}

// A recorded birthday reads as a day and a month, with the language's numerals.
export function birthdayDate(label: string, num: Fmt): string {
    return label.replace(/\d+/g, (digits) => num(Number(digits)));
}

// What a movement moved: the sign belongs to the movement, the word to the
// language («+٥ نقاط» / "+5 points").
export function entryWord(entry: { points: number; stamps: number }, t: Tr, num: Fmt): string {
    const parts: string[] = [];
    const signed = (value: number) => `${value > 0 ? '+' : ''}${num(value)}`;
    if (entry.points !== 0) parts.push(t('labels.entry.points', '{points} نقطة', { points: signed(entry.points) }));
    if (entry.stamps !== 0) parts.push(t('labels.entry.stamps', '{stamps} ختم', { stamps: signed(entry.stamps) }));
    return parts.join(' · ');
}
