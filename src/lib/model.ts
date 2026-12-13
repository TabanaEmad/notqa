// Data model for نقطة: accounts, shop, customers, and an append-only ledger.
// Balances are always computed from the ledger, never stored as a number, so a
// customer's balance can be shown line by line when there is a disagreement.

// developer: the person who builds and runs نقطة. He creates the branches,
// hands each shop its first password, and can enter any branch to support it.
// owner: one shop, sees all of that shop. cashier: the counter only.
import { activeLang } from './i18n';
import type { Lang } from './i18n';
export type Role = 'developer' | 'owner' | 'cashier';

export type Account = {
    id: string;
    shopId: string;
    name: string;
    phone: string;
    role: Role;
    salt: string;
    iter: number;
    hash: string;
    createdAt: number;
    // Set when somebody else chose this password (the developer opening a
    // branch, or an owner adding a cashier). The page will not let the account
    // in until it picks its own.
    mustChange?: boolean;
    passSetAt?: number;
    lastLoginAt?: number;
    createdBy?: string;
};

// A branch is one shop with its own books. The record here is what the
// developer console lists; the shop's own data lives under its id, the same way
// a shop created on the device does.
export type Branch = {
    id: string;
    name: string;
    area: string;
    createdAt: number;
    by: string;
    ownerAccountId?: string;
    cashierAccountId?: string;
    note?: string;
};

export type Session = {
    accountId: string;
    shopId: string;
    at: number;
    create?: { shopName: string; area: string };
    // Set while the developer is inside a branch. Leaving the branch clears it
    // and puts the console back.
    support?: string;
} | null;

export type Shop = {
    id: string;
    name: string;
    area: string;
    branch: string;
    pointsPerEgp: number;
    pointValueEgp: number;
    stampMinEgp: number;
    stampsForFree: number;
    messageCostEgp: number;
    template: string;
    createdAt: number;
    // Optional so a shop saved by an older version keeps opening: every screen
    // reads them through shopInfo(), which fills the blanks.
    phone?: string;
    address?: string;
    hours?: string;
    invoiceFooter?: string;
    cardNote?: string;
    tierSilver?: number;
    tierGold?: number;
    returnNote?: string;
};

export type Customer = {
    id: string;
    name: string;
    phone: string;
    code: string;
    consent: boolean;
    createdAt: number;
    // Filled from the customer file. All optional: older records do not have
    // them, and the card link never carries them.
    birthday?: string;
    notes?: string;
    tags?: string[];
    address?: string;
};

export type Reward = { id: string; name: string; costPoints: number; costStamps: number };

export type Entry = {
    id: string;
    customerId: string;
    kind: 'earn' | 'redeem' | 'undo';
    points: number;
    stamps: number;
    amount?: number;
    reward?: string;
    at: number;
    by: string;
    key: string;
};

export type ShopData = {
    shop: Shop;
    customers: Customer[];
    rewards: Reward[];
    ledger: Entry[];
    // Sum of the oldest entries once the ledger is trimmed to fit the device store.
    carry: Record<string, Balance>;
};

export const DEMO = {
    shopName: 'موبايلات النخلة',
    shopArea: 'شبين الكوم، المنوفية',
    owner: { name: 'عماد', phone: '01000000001', password: 'notqa2026' },
    cashier: { name: 'منى', phone: '01000000002', password: 'cashier2026' },
};

export const DEFAULT_INVOICE_FOOTER = 'شكراً لزيارتك. احتفظ بالفاتورة لو حصل أي استفسار، ومدة الضمان مكتوبة على إيصال الضمان.';

export const DEFAULT_TEMPLATE =
    'أهلاً {{الاسم}}، عندك {{النقاط}} نقطة و{{الأختام}} أختام في {{المحل}}. لو عديت خلال الأسبوع ده هتاخد مكافأتك على أول فاتورة. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.';

export const KEY = {
    accounts: 'notqa.accounts.v1',
    branches: 'notqa.branches.v1',
    session: 'notqa.session.v1',
    shop: (shopId: string) => `notqa.shop.v1.${shopId}`,
    ledger: (shopId: string) => `notqa.ledger.v1.${shopId}`,
};

const DAY = 86400000;
const CAIRO = 'Africa/Cairo';

export function id(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function digits(value: string): string {
    return value.replace(/[^\d]/g, '');
}

export function normalizePhone(value: string): string {
    let d = digits(value);
    if (d.startsWith('0020')) d = d.slice(4);
    if (d.startsWith('20') && d.length === 12) d = `0${d.slice(2)}`;
    if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
    return d;
}

export function validPhone(value: string): boolean {
    return /^01[0125][0-9]{8}$/.test(normalizePhone(value));
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function codeFor(seed: string): string {
    let h = 0;
    for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 1000003;
    let code = '';
    for (let i = 0; i < 4; i += 1) {
        code += CODE_ALPHABET[h % CODE_ALPHABET.length];
        h = Math.floor(h / CODE_ALPHABET.length) + 7;
    }
    return code;
}

export function dayKey(ts: number): string {
    return new Date(ts).toLocaleDateString('en-CA', { timeZone: CAIRO });
}

export function todayKey(): string {
    return dayKey(Date.now());
}

export function daysSince(ts: number): number {
    const a = new Date(dayKey(ts)).getTime();
    const b = new Date(todayKey()).getTime();
    return Math.max(0, Math.round((b - a) / DAY));
}

// A day and a time are written the way the page writes everything else: the
// month in the page's language, the digits in the page's numerals, and always on
// the shop's own clock (Cairo), whatever the device is set to. Arabic gets
// Arabic-Indic digits here like every other number on the screen.
const DATE_LOCALE: Record<Lang, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };

export function formatDay(ts: number): string {
    try {
        return new Intl.DateTimeFormat(DATE_LOCALE[activeLang()], { day: 'numeric', month: 'long', timeZone: CAIRO }).format(new Date(ts));
    } catch {
        return new Date(ts).toDateString();
    }
}

export function formatTime(ts: number): string {
    try {
        return new Intl.DateTimeFormat(DATE_LOCALE[activeLang()], { hour: 'numeric', minute: '2-digit', timeZone: CAIRO }).format(new Date(ts));
    } catch {
        return new Date(ts).toTimeString().slice(0, 5);
    }
}

export function pointsFor(amount: number, shop: Shop): number {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    return Math.floor(amount / shop.pointsPerEgp);
}

export function stampFor(amount: number, shop: Shop): number {
    return Number.isFinite(amount) && amount >= shop.stampMinEgp ? 1 : 0;
}

export type Balance = { points: number; stamps: number };

export function balanceOf(carry: Record<string, Balance>, ledger: Entry[], customerId: string): Balance {
    const base = carry[customerId] || { points: 0, stamps: 0 };
    let points = base.points;
    let stamps = base.stamps;
    for (const e of ledger) {
        if (e.customerId !== customerId) continue;
        points += e.points;
        stamps += e.stamps;
    }
    return { points, stamps };
}

// Both token shapes are accepted, always: the Arabic templates a shop writes
// ({{الاسم}}) and the Latin ones the translated set uses ({{name}}). A template
// that mixes them still fills.
export function renderMessage(template: string, customer: Customer, balance: Balance, shop: Shop): string {
    // The customer reads Arabic, whatever language the staff picked, so the
    // numbers in this message are Arabic-Indic even when the screen is English.
    const arabic = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
    return template
        .replace(/\{\{(الاسم|name)\}\}/gi, customer.name.split(' ')[0])
        .replace(/\{\{(النقاط|points)\}\}/gi, arabic(balance.points))
        .replace(/\{\{(الأختام|stamps)\}\}/gi, arabic(balance.stamps))
        .replace(/\{\{(المحل|shop)\}\}/gi, shop.name);
}

export function newShop(shopId: string, name: string, area: string): Shop {
    return {
        id: shopId,
        name,
        area,
        branch: 'الفرع الوحيد',
        pointsPerEgp: 5,
        pointValueEgp: 0.2,
        stampMinEgp: 50,
        stampsForFree: 6,
        messageCostEgp: 3.45,
        template: DEFAULT_TEMPLATE,
        createdAt: Date.now(),
        phone: '',
        address: area,
        hours: '',
        invoiceFooter: DEFAULT_INVOICE_FOOTER,
        cardNote: '',
        tierSilver: 5000,
        tierGold: 15000,
        returnNote: '',
    };
}

// The shop's own details, with the blanks filled, so no screen prints 'undefined'
// for a shop that was created by an older version.
export type ShopInfo = {
    phone: string;
    address: string;
    hours: string;
    invoiceFooter: string;
    cardNote: string;
    tierSilver: number;
    tierGold: number;
    returnNote: string;
};

export function shopInfo(shop: Shop): ShopInfo {
    return {
        phone: shop.phone || '',
        address: shop.address || shop.area || '',
        hours: shop.hours || '',
        invoiceFooter: shop.invoiceFooter || DEFAULT_INVOICE_FOOTER,
        cardNote: shop.cardNote || '',
        tierSilver: shop.tierSilver && shop.tierSilver > 0 ? shop.tierSilver : 5000,
        tierGold: shop.tierGold && shop.tierGold > 0 ? shop.tierGold : 15000,
        returnNote: shop.returnNote || '',
    };
}

export const DEFAULT_REWARDS: Reward[] = [
    { id: 'r1', name: 'سكرينة حماية مجانية', costPoints: 0, costStamps: 6 },
    { id: 'r2', name: 'كابل شحن مجاني', costPoints: 100, costStamps: 0 },
    { id: 'r3', name: 'خصم ٥٠ ج.م على أي شاشة', costPoints: 250, costStamps: 0 },
    { id: 'r4', name: 'خصم ١٠٠ ج.م على موبايل', costPoints: 500, costStamps: 0 },
];

type SeedVisit = [daysAgo: number, amount: number];
type SeedCustomer = { name: string; phone: string; consent: boolean; visits: SeedVisit[]; birthday?: string; tags?: string[]; notes?: string };

// Birthdays are month-day, so the list works every year. Two of them fall in
// the current month, so the demo shop shows what a birthday list looks like.
const SEED_CUSTOMERS: SeedCustomer[] = [
    { name: 'كريم عبد الله', phone: '01001234567', consent: true, visits: [[0, 145], [3, 90], [9, 210], [16, 65], [24, 180]], birthday: '03-14', tags: ['موبايلات', 'صيانة'], notes: 'بيسأل على شاشات أصلية بس، وبيحب يتفرج قبل ما يدفع.' },
    { name: 'سارة منير', phone: '01118842210', consent: true, visits: [[3, 90], [11, 40], [20, 120]], birthday: '07-02', tags: ['إكسسوارات'], notes: 'بتشتري كفر وسكرينة كل شهر تقريبًا.' },
    { name: 'محمود السيد', phone: '01224419087', consent: true, visits: [[41, 210], [48, 150], [55, 95]], birthday: '12-20', tags: ['موبايلات'], notes: 'غايب من شهر ونص. اتصل عليه بعرض على الأجهزة.' },
    { name: 'نورهان فتحي', phone: '01065527714', consent: true, visits: [[0, 60], [12, 35]], birthday: '09-09', tags: ['إكسسوارات'] },
    { name: 'أحمد جمال', phone: '01283306651', consent: true, visits: [[37, 120], [44, 55]], birthday: '01-27', tags: ['صيانة'], notes: 'بيصلّح موبايلاته عندنا من سنتين.' },
    { name: 'هبة رشاد', phone: '01142073390', consent: true, visits: [[0, 45]], birthday: '12-28', tags: ['إكسسوارات'] },
    { name: 'طارق سامي', phone: '01097714428', consent: false, visits: [[55, 300], [62, 120], [70, 80]], birthday: '05-05', tags: ['موبايلات', 'جملة'], notes: 'تاجر صغير بيشتري بالجملة. مش موافق على رسايل واتساب.' },
    { name: 'مي عبد العزيز', phone: '01159031122', consent: true, visits: [[34, 210], [40, 100]], birthday: '11-11', tags: ['موبايلات'] },
];

export function seedShopData(shopId: string, shopName: string, area: string, by: string): ShopData {
    const shop = newShop(shopId, shopName, area);
    const customers: Customer[] = [];
    const ledger: Entry[] = [];
    const now = Date.now();
    SEED_CUSTOMERS.forEach((seed, index) => {
        const cid = `c${index + 1}`;
        const created = now - (Math.max(...seed.visits.map((v) => v[0])) + 30) * DAY;
        customers.push({
            id: cid,
            name: seed.name,
            phone: seed.phone,
            code: codeFor(cid + seed.phone),
            consent: seed.consent,
            createdAt: created,
            birthday: seed.birthday,
            tags: seed.tags,
            notes: seed.notes,
        });
        seed.visits.forEach(([daysAgo, amount], vi) => {
            const at = now - daysAgo * DAY - vi * 3600000;
            ledger.push({
                id: `e${index}-${vi}`,
                customerId: cid,
                kind: 'earn',
                points: pointsFor(amount, shop),
                stamps: stampFor(amount, shop),
                amount,
                at,
                by: DEMO.cashier.name,
                key: `seed-${index}-${vi}`,
            });
        });
    });
    // Extra visits over the last month, so the demo shop's month looks like a
    // working shop instead of a quiet one. Every extra visit is an ordinary earn
    // entry, so the loyalty book and the cash box stay the same single source.
    const EXTRA_AMOUNTS = [240, 480, 360, 720, 180, 900, 300, 560, 220, 640];
    // Three of the demo customers stay away on purpose, so the lapsed list, the
    // win-back messages and the at-risk report have something real to show.
    const DORMANT = new Set([2, 4, 7]);
    SEED_CUSTOMERS.forEach((seed, index) => {
        const extraCount = DORMANT.has(index) ? 0 : 4 + (index % 3);
        for (let k = 0; k < extraCount; k += 1) {
            const daysAgo = 1 + ((index * 2 + k * 3) % 12);
            const amount = EXTRA_AMOUNTS[(index + k) % EXTRA_AMOUNTS.length];
            const at = now - daysAgo * DAY - (k + 1) * 1800000;
            ledger.push({
                id: `x${index}-${k}`,
                customerId: `c${index + 1}`,
                kind: 'earn',
                points: pointsFor(amount, shop),
                stamps: stampFor(amount, shop),
                amount,
                at,
                by: DEMO.cashier.name,
                key: `seed-x-${index}-${k}`,
            });
        }
    });
    ledger.sort((a, b) => b.at - a.at);
    const data: ShopData = { shop, customers, rewards: DEFAULT_REWARDS.map((r) => ({ ...r })), ledger, carry: {} };
    return data;
}

export const STORE_LIMIT = 14000;
export const CUSTOMER_LIMIT = 60;

// The device store keeps one value per shop, so the ledger is trimmed oldest-first
// when it would not fit. What is dropped moves into the customer's carried balance,
// which keeps every balance correct even after trimming.
export function fit(data: ShopData): ShopData {
    let next = data;
    let size = JSON.stringify(next).length;
    while (size > STORE_LIMIT && next.ledger.length > 0) {
        const drop = next.ledger[next.ledger.length - 1];
        const before = next.carry[drop.customerId] || { points: 0, stamps: 0 };
        next = {
            ...next,
            carry: { ...next.carry, [drop.customerId]: { points: before.points + drop.points, stamps: before.stamps + drop.stamps } },
            ledger: next.ledger.slice(0, -1),
        };
        size = JSON.stringify(next).length;
    }
    return next;
}

export function findCustomers(customers: Customer[], query: string): Customer[] {
    const q = query.trim();
    if (!q) return customers;
    const upper = q.toUpperCase();
    const phoneDigits = digits(q);
    return customers.filter((customer) => {
        if (customer.name.includes(q)) return true;
        if (customer.code === upper) return true;
        if (phoneDigits.length >= 2 && customer.phone.slice(-phoneDigits.length) === phoneDigits) return true;
        return false;
    });
}

// Arabic counts small numbers by name, and every count goes through the same
// numeral formatter as the rest of the screen, so a phone never shows «٢٧٢٨» next
// to «2728».
export function pointsLabel(n: number, fmt: (value: number) => string = (value) => String(value)): string {
    if (n === 0) return 'من غير نقاط';
    if (n === 1) return 'نقطة واحدة';
    if (n === 2) return 'نقطتين';
    if (n <= 10) return `${fmt(n)} نقاط`;
    return `${fmt(n)} نقطة`;
}

export function stampsLabel(n: number, fmt: (value: number) => string = (value) => String(value)): string {
    if (n === 0) return 'من غير أختام';
    if (n === 1) return 'ختم واحد';
    if (n === 2) return 'ختمين';
    if (n <= 10) return `${fmt(n)} أختام`;
    return `${fmt(n)} ختم`;
}

export function customersLabel(n: number, fmt: (value: number) => string = (value) => String(value)): string {
    if (n === 0) return 'من غير عملاء';
    if (n === 1) return 'عميل واحد';
    if (n === 2) return 'عميلين';
    if (n <= 10) return `${fmt(n)} عملاء`;
    return `${fmt(n)} عميل`;
}

export function entryText(entry: Entry, fmt: (value: number) => string = (value) => String(value)): string {
    const parts: string[] = [];
    const sign = (value: number) => (value > 0 ? '+' : '');
    if (entry.points !== 0) parts.push(`${sign(entry.points)}${fmt(entry.points)} نقطة`);
    if (entry.stamps !== 0) parts.push(`${sign(entry.stamps)}${fmt(entry.stamps)} ختم`);
    return parts.join(' · ');
}

export function roleLabel(role: Role): string {
    if (role === 'developer') return 'مبرمج المشروع';
    return role === 'owner' ? 'صاحب المحل' : 'كاشير';
}

// Passwords the developer hands out, and the one a reset puts on an account.
// No 0/O/1/I so nobody misreads it off a screen or a message, and short enough
// to type on a phone keypad once.
const PASS_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function tempPassword(length = 8): string {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i += 1) out += PASS_ALPHABET[bytes[i] % PASS_ALPHABET.length];
    return out;
}

export function passwordIssue(password: string, repeat?: string): string | null {
    if (password.length < 8) return 'كلمة السر ٨ حروف أو أرقام على الأقل.';
    if (!/[0-9]/.test(password) || !/[A-Za-z؀-ۿ]/.test(password)) return 'خلي فيها حرف ورقم، عشان تبقى أسهل في التذكر وأصعب في التخمين.';
    if (repeat !== undefined && password !== repeat) return 'كلمتين السر مش زي بعض.';
    return null;
}

// A shop that exists but has sold nothing yet: the developer's new branch.
export function emptyShopData(shopId: string, name: string, area: string): ShopData {
    // The branch name already says which branch it is, so the extra label stays
    // empty instead of printing "الفرع الوحيد" on a shop that is one of many.
    const shop = { ...newShop(shopId, name, area), branch: '' };
    return { shop, customers: [], rewards: DEFAULT_REWARDS.map((reward) => ({ ...reward })), ledger: [], carry: {} };
}

export function invoiceKey(customerId: string, amount: number): string {
    return `${customerId}:${Math.round(amount)}`;
}

// ---- end of day ----

function previousDayKey(day: string): string {
    const at = new Date(`${day}T12:00:00Z`).getTime() - DAY;
    return new Date(at).toISOString().slice(0, 10);
}

export type DaySummary = {
    day: string;
    revenue: number;
    yesterdayRevenue: number;
    visits: number;
    customers: number;
    newCustomers: number;
    rewards: number;
    pointsIssued: number;
    stampsIssued: number;
    average: number;
    top: { name: string; amount: number } | null;
};

// One day, counted from the ledger. Nothing here is typed in by hand, so the
// summary and the customer balances can never disagree.
export function summaryOf(data: ShopData, day: string): DaySummary {
    const earn = data.ledger.filter((entry) => entry.kind === 'earn' && dayKey(entry.at) === day);
    const revenue = earn.reduce((sum, entry) => sum + (entry.amount || 0), 0);
    const yesterdayRevenue = data.ledger
        .filter((entry) => entry.kind === 'earn' && dayKey(entry.at) === previousDayKey(day))
        .reduce((sum, entry) => sum + (entry.amount || 0), 0);
    const customers = new Set(earn.map((entry) => entry.customerId)).size;
    const newCustomers = data.customers.filter((customer) => dayKey(customer.createdAt) === day).length;
    const rewards = data.ledger.filter((entry) => entry.kind === 'redeem' && dayKey(entry.at) === day).length;
    const pointsIssued = earn.reduce((sum, entry) => sum + Math.max(0, entry.points), 0);
    const stampsIssued = earn.reduce((sum, entry) => sum + Math.max(0, entry.stamps), 0);
    let top: DaySummary['top'] = null;
    for (const entry of earn) {
        const customer = data.customers.find((item) => item.id === entry.customerId);
        const amount = entry.amount || 0;
        if (!top || amount > top.amount) top = { name: customer ? customer.name : 'عميل محذوف', amount };
    }
    return {
        day,
        revenue,
        yesterdayRevenue,
        visits: earn.length,
        customers,
        newCustomers,
        rewards,
        pointsIssued,
        stampsIssued,
        average: earn.length ? Math.round(revenue / earn.length) : 0,
        top,
    };
}

export function summaryText(summary: DaySummary, shop: Shop): string {
    const at = new Date(`${summary.day}T12:00:00Z`).getTime();
    return [
        `${shop.name} — ${formatDay(at)}`,
        `المبيعات: ${summary.revenue} ج.م`,
        `الزيارات: ${summary.visits}`,
        `عملاء جداد: ${summary.newCustomers}`,
        `مكافآت اتستبدلت: ${summary.rewards}`,
        `نقاط اتصرفت: ${summary.pointsIssued} · أختام: ${summary.stampsIssued}`,
    ].join('\n');
}

// ---- the customer file ----

// Everything the shop knows about one customer, counted from the ledger it
// already keeps. The ledger on the device is trimmed when it gets long, so the
// spend here is what is still recorded, and the screen says so.
export type Lifetime = {
    spend: number;
    visits: number;
    rewards: number;
    lastAt: number | null;
    firstAt: number | null;
    average: number;
    pointsEarned: number;
    stampsEarned: number;
    pointsSpent: number;
    stampsSpent: number;
    biggest: number;
};

export function lifetimeOf(carry: Record<string, Balance>, ledger: Entry[], customerId: string): Lifetime {
    let spend = 0;
    let visits = 0;
    let rewards = 0;
    let lastAt: number | null = null;
    let firstAt: number | null = null;
    let pointsEarned = 0;
    let stampsEarned = 0;
    let pointsSpent = 0;
    let stampsSpent = 0;
    let biggest = 0;
    for (const entry of ledger) {
        if (entry.customerId !== customerId) continue;
        if (entry.kind === 'earn') {
            const amount = entry.amount || 0;
            spend += amount;
            visits += 1;
            if (amount > biggest) biggest = amount;
            pointsEarned += Math.max(0, entry.points);
            stampsEarned += Math.max(0, entry.stamps);
            if (lastAt === null || entry.at > lastAt) lastAt = entry.at;
            if (firstAt === null || entry.at < firstAt) firstAt = entry.at;
        } else if (entry.kind === 'redeem') {
            rewards += 1;
            pointsSpent += Math.abs(entry.points);
            stampsSpent += Math.abs(entry.stamps);
        }
    }
    return {
        spend: Math.round(spend * 100) / 100,
        visits,
        rewards,
        lastAt,
        firstAt,
        average: visits ? Math.round(spend / visits) : 0,
        pointsEarned,
        stampsEarned,
        pointsSpent,
        stampsSpent,
        biggest,
    };
}

export type Tier = 'basic' | 'silver' | 'gold';

export function tierOf(spend: number, shop: Shop): Tier {
    const info = shopInfo(shop);
    if (spend >= info.tierGold) return 'gold';
    if (spend >= info.tierSilver) return 'silver';
    return 'basic';
}

export function tierLabel(tier: Tier): string {
    if (tier === 'gold') return 'ذهبي';
    if (tier === 'silver') return 'فضي';
    return 'عادي';
}

export type TierProgress = { tier: Tier; next: Tier | null; left: number; pct: number; nextAt: number | null };

// How far the customer is from the next tier, so the card can show a bar
// instead of a bare word.
export function tierProgress(spend: number, shop: Shop): TierProgress {
    const info = shopInfo(shop);
    const tier = tierOf(spend, shop);
    if (tier === 'gold') return { tier, next: null, left: 0, pct: 100, nextAt: null };
    const nextAt = tier === 'basic' ? info.tierSilver : info.tierGold;
    const floor = tier === 'basic' ? 0 : info.tierSilver;
    const span = Math.max(1, nextAt - floor);
    const pct = Math.min(100, Math.max(0, Math.round(((spend - floor) / span) * 100)));
    return { tier, next: tier === 'basic' ? 'silver' : 'gold', left: Math.max(0, Math.round(nextAt - spend)), pct, nextAt };
}

// A birthday is stored as MM-DD or YYYY-MM-DD. Both are read the same way.
export function birthdayParts(customer: Customer): { month: number; day: number; year: number | null } | null {
    if (!customer.birthday) return null;
    const match = /^(\d{4}-)?(\d{1,2})-(\d{1,2})$/.exec(customer.birthday.trim());
    if (!match) return null;
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return { month, day, year: match[1] ? Number(match[1].slice(0, 4)) : null };
}

// Days until the next birthday, counted on the Cairo calendar: 0 means today.
export function birthdayDays(customer: Customer, now = Date.now()): number | null {
    const parts = birthdayParts(customer);
    if (!parts) return null;
    const today = dayKey(now);
    const year = Number(today.slice(0, 4));
    const pad = (value: number) => String(value).padStart(2, '0');
    const stamp = (y: number) => new Date(`${y}-${pad(parts.month)}-${pad(parts.day)}T12:00:00Z`).getTime();
    let at = stamp(year);
    const todayAt = new Date(`${today}T12:00:00Z`).getTime();
    if (at < todayAt) at = stamp(year + 1);
    return Math.round((at - todayAt) / DAY);
}

export function ageOf(customer: Customer, now = Date.now()): number | null {
    const parts = birthdayParts(customer);
    if (!parts || !parts.year) return null;
    const today = dayKey(now);
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const day = Number(today.slice(8, 10));
    const had = month > parts.month || (month === parts.month && day >= parts.day);
    return Math.max(0, year - parts.year - (had ? 0 : 1));
}

export function birthdayText(days: number | null): string {
    if (days === null) return 'مش مسجل';
    if (days === 0) return 'عيد ميلاده النهاردة';
    if (days === 1) return 'عيد ميلاده بكرة';
    return `عيد ميلاده بعد ${days} يوم`;
}

export function birthdayLabel(customer: Customer): string {
    const parts = birthdayParts(customer);
    if (!parts) return 'مش مسجل';
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(parts.day)}/${pad(parts.month)}`;
}

// The number as WhatsApp wants it: country code and no leading zero. Egyptian
// mobiles are 11 digits starting with 0, so the link carries 20 + the last 10.
export function waNumber(phone: string): string {
    const digitsOnly = digits(phone);
    if (!digitsOnly) return '';
    if (digitsOnly.startsWith('20') && digitsOnly.length >= 12) return digitsOnly;
    if (digitsOnly.startsWith('0')) return `20${digitsOnly.slice(1)}`;
    return digitsOnly;
}

// A WhatsApp link with the message already typed in. It opens WhatsApp Web or
// the app; the shop presses send there. Nothing is sent from this page.
export function waLink(phone: string, text: string): string {
    return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
}

export function tagList(customer: Customer): string[] {
    return (customer.tags || []).filter((tag) => tag.trim().length > 0);
}

// The messages the shop can send, as text with the same placeholders the
// template in the settings uses. None of them is sent from the page: they are
// prepared, counted, and copied to the shop's own WhatsApp.
export type MessageTemplate = { id: string; label: string; why: string; text: string };

export const MESSAGE_TEMPLATES: MessageTemplate[] = [
    {
        id: 'balance',
        label: 'رصيدك عندنا',
        why: 'رسالة قصيرة بعد كل زيارة: النقاط والأختام اللي معاه.',
        text: 'أهلاً {{الاسم}}، عندك {{النقاط}} نقطة و{{الأختام}} أختام في {{المحل}}. لو عديت خلال الأسبوع ده هتاخد مكافأتك على أول فاتورة. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
    },
    {
        id: 'lapsed',
        label: 'وحشتنا',
        why: 'للعميل اللي بقاله فترة مجاش. بتتفتح من قايمة الغايبين.',
        text: 'أهلاً {{الاسم}}، بقالك فترة مجتش {{المحل}}. عندك {{النقاط}} نقطة مستنياك، وأي زيارة الأسبوع ده بتضاعف الأختام. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
    },
    {
        id: 'ready',
        label: 'مكافأتك جاهزة',
        why: 'لما يكمّل الأختام أو يوصل نقاط مكافأة، تبلغه إنها مستنياه.',
        text: 'أهلاً {{الاسم}}، مكافأتك في {{المحل}} جاهزة تستلمها. عندك {{النقاط}} نقطة و{{الأختام}} أختام. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
    },
    {
        id: 'birthday',
        label: 'عيد ميلاد',
        why: 'قبل عيد ميلاده. الأعياد بتتفتح من قايمة أعياد الميلاد.',
        text: 'كل سنة وإنت طيب يا {{الاسم}}. عيد ميلادك الأسبوع ده، وخصم صغير مستنيك في {{المحل}} على أي زيارة. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
    },
    {
        id: 'thanks',
        label: 'شكراً للزيارة',
        why: 'رسالة شكر بعد فاتورة كبيرة، من غير أي عرض.',
        text: 'شكراً يا {{الاسم}} على زيارتك {{المحل}} النهاردة. رصيدك بقى {{النقاط}} نقطة و{{الأختام}} أختام. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
    },
];
