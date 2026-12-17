import { useEffect, useState } from 'react';
import { useWorkChanges } from '../WorkQueueNotice';
import type { Store } from '../store';
import type { Result } from '../ui';
import { autoOpenedShop, flushQueue, linkedShop, newSaleId } from './sync';
import { liveSession, storedSession } from './supabase';
import { allWork, enqueueWork } from './workQueue';
import { readShopBooks } from './shopBooksApi';
import type { BooksSnapshot, ShopBookAction, ShopBookSettings } from './shopBooksApi';
import { num, say } from './i18n';
import type { Shop } from './model';

// Only the settings named for this job; never include the rest of a shop row.
export function bookSettings(input: Partial<Shop>, opening = false): Partial<ShopBookSettings> {
    const { pointsPerEgp, pointValueEgp, stampsForFree, stampMinEgp, template, invoiceFooter, messageCostEgp } = input;
    return opening ? { template, invoiceFooter, messageCostEgp } : { pointsPerEgp, pointValueEgp, stampsForFree, stampMinEgp, template, invoiceFooter, messageCostEgp };
}

export function queueBook(action: ShopBookAction, migration = false, batch = false): Result {
    const shop = linkedShop(), user = storedSession()?.user.id;
    if (!shop || !user) return { ok: false, text: say('work.err.sign_in', 'سجّل دخول بحساب السيرفر عشان العملية تتحفظ للمحل ده.') };
    const id = newSaleId();
    const source = migration ? (action.type === 'settings' ? 'settings-opening' : action.row.id) : id;
    if (!enqueueWork({ kind: 'book', book: { source, action, migration } }, id, shop, user)) {
        return { ok: false, text: say('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') };
    }
    if (!batch) void liveSession().then((session) => session && flushQueue(session)).catch(() => { /* still safely queued */ });
    return { ok: true, text: say('work.saved', 'العملية اتحفظت على الجهاز للطابور. مش محسوبة في أرقام السيرفر لحد ما توصل.') };
}

export function importDeviceBooks(store: Store): Result {
    const shop = linkedShop(), user = storedSession()?.user.id;
    if (!shop || !user || store.role !== 'owner') return { ok: false, text: say('work.err.sign_in', 'سجّل دخول بحساب السيرفر عشان العملية تتحفظ للمحل ده.') };
    const copy = autoOpenedShop();
    if (store.data.shop.id !== shop && !(copy?.local === store.data.shop.id && copy.server === shop)) {
        return { ok: false, text: say('books.err.unbound', 'ربط دفتر الجهاز بالمحل ده على السيرفر لسه مش مؤكد. مفيش سجلات قديمة اترفعت.') };
    }
    const rows: ShopBookAction[] = [
        ...store.ops.partners.suppliers.map((row): ShopBookAction => ({ type: 'supplier', row })),
        ...store.ops.partners.docs.slice().reverse().map((row): ShopBookAction => ({ type: 'supplier_doc', row: { ...row, cashRef: undefined } })),
    ];
    let unmatched = 0;
    for (const row of store.ops.people.docs.slice().reverse()) {
        const person = store.ops.people.staff.find((item) => item.id === row.staffId);
        if (person) rows.push({ type: 'staff_doc', row: { ...row, cashRef: undefined }, staff: { id: person.id, phone: person.phone } });
        else unmatched++;
    }
    for (const row of store.ops.people.punches.slice().reverse()) {
        const person = store.ops.people.staff.find((item) => item.id === row.s);
        if (person) rows.push({ type: 'punch', row, staff: { id: person.id, phone: person.phone }, mode: 'import' });
        else unmatched++;
    }
    for (const row of store.ops.front.messages.slice().reverse()) rows.push({ type: 'message', row });
    rows.push({ type: 'settings', patch: bookSettings(store.data.shop, true) });

    let queued = 0;
    for (const row of rows) {
        const src = row.type === 'settings' ? 'settings-opening' : row.row.id;
        const marker = `notqa.books.staged.v1.${shop}.${row.type}.${src}`;
        try {
            if (localStorage.getItem(marker) || allWork().some((work) => work.shopId === shop && work.kind === 'book' && work.book.migration && work.book.source === src && work.book.action.type === row.type)) continue;
            const result = queueBook(row, true, true);
            if (!result.ok) return result;
            queued++;
            localStorage.setItem(marker, '1');
        } catch {
            return { ok: false, text: say('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') };
        }
    }
    void liveSession().then((session) => session && flushQueue(session)).catch(() => { /* still safely queued */ });
    return unmatched
        ? { ok: false, text: say('books.import.unmatched', 'اتحفظ {count} في الطابور. {unmatched} سجل لسه على الجهاز لأن الموظف مش معروف.', { count: num(queued), unmatched: num(unmatched) }) }
        : { ok: true, text: say('books.import.queued', 'اتحفظ {count} سجل في الطابور. تأكيد الرفع من عداد العمليات.', { count: num(queued) }) };
}

// آخر قراءة ناجحة من السيرفر بتفضل على الجهاز.
//
// الخمس شاشات اللي بتقرا من سجلات المحل (الموردين، الناس، الحضور، الرسايل،
// إعدادات المحل) كانت بتتقفل بالكامل أول ما القراءة تفشل: bookBlocked =
// books.linked && !books.data، فالنت المقطوع معناه «مش قادر أوصل للسيرفر» ومفيش
// أي شاشة تفتح. القراءة الأخيرة مع لافتة «ممكن تكون قديمة» أنفع من شاشة فاضية،
// وهي نفس اللي بيتعمل في Workspace.tsx لما القراءة تنجح وبتقدم.
function snapshotKey(shop: string, user: string): string {
    return `notqa.books.snapshot.v1.${shop}.${user}`;
}

function cachedBooks(shop: string, user: string): { data: BooksSnapshot; at: number } | null {
    try {
        const raw = window.localStorage.getItem(snapshotKey(shop, user));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { at?: number; data?: Partial<BooksSnapshot> } | null;
        const data = parsed && parsed.data;
        if (!data) return null;
        const at = typeof parsed?.at === 'number' ? parsed.at : 0;
        // قراءة قديمة من نسخة أقدم ممكن يكون ناقصها قايمة: الشاشة بتقرا القوايم
        // على إنها موجودة، والقايمة الناقصة كانت بتوقّع الشاشة كلها. بنكمّلها هنا.
        const rows = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
        return {
            at,
            data: {
            partners: { suppliers: rows(data.partners?.suppliers), docs: rows(data.partners?.docs) },
            docs: rows(data.docs),
            punches: rows(data.punches),
            messages: rows<BooksSnapshot['messages'][number]>(data.messages).map((row) => ({ ...row, names: rows<string>(row.names) })),
            mineStaffId: data.mineStaffId ?? null,
            staff: rows(data.staff),
            settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
            },
        };
    } catch {
        return null;
    }
}

function rememberBooks(shop: string, user: string, data: BooksSnapshot) {
    try {
        // الرسايل أطول قايمة، وآخر ٢٠٠ منها كفاية لشاشة بتقول «دي آخر قراءة».
        const trimmed: BooksSnapshot = { ...data, messages: data.messages.slice(0, 200), docs: data.docs.slice(0, 500), punches: data.punches.slice(0, 1000) };
        window.localStorage.setItem(snapshotKey(shop, user), JSON.stringify({ at: Date.now(), data: trimmed }));
    } catch {
        // التخزين مليان أو مقفول: الشاشة هتقرا من السيرفر في المرة الجاية
    }
}

export function useShopBooks(role: string) {
    const round = useWorkChanges();
    const shop = linkedShop();
    const user = storedSession()?.user.id;
    const scope = `${shop}:${user}:${role}`;
    const [snapshot, setSnapshot] = useState<{ scope: string; data: BooksSnapshot | null; at?: number; error?: string } | null>(null);
    useEffect(() => {
        if (!shop || !user) return;
        let active = true;
        const read = async () => {
            const session = await liveSession();
            let result: Awaited<ReturnType<typeof readShopBooks>> | null = null;
            try {
                result = session ? await readShopBooks(session, shop) : null;
            } catch {
                // الشبكة قطعت في نص القراءة: نفس مسار الفشل تحت
                result = { ok: false, error: say('work.read_unavailable', 'قراءة السيرفر مش متاحة دلوقتي.'), retry: true };
            }
            if (!active) return;
            if (result && !('error' in result)) {
                rememberBooks(shop, user, result.data);
                setSnapshot({ scope, data: result.data, at: Date.now() });
                return;
            }
            // القراءة فشلت: آخر قراءة من السيرفر بتفضل معروضة، واللافتة بتقول إنها
            // قديمة. مفيش قراءة محفوظة خالص (أول مرة تفتح الشاشة أوفلاين) ساعتها
            // الرسالة لوحدها، لأن مفيش حاجة نعرضها.
            setSnapshot((old) => {
                const cached = cachedBooks(shop, user);
                return {
                    scope,
                    data: (old?.scope === scope ? old.data : null) || (cached ? cached.data : null),
                    at: old?.scope === scope && old.at ? old.at : cached ? cached.at : undefined,
                    error: (result && 'error' in result ? result.error : '') || say('work.read_unavailable', 'قراءة السيرفر مش متاحة دلوقتي.'),
                };
            });
        };
        // A batch update can notify several times; one read at the end is enough.
        const timer = window.setTimeout(() => { void read(); }, 240);
        return () => { active = false; window.clearTimeout(timer); };
    }, [shop, user, scope, round]);
    return {
        linked: Boolean(shop),
        ...(snapshot?.scope === scope ? snapshot : { data: null, at: undefined, error: user || !shop ? undefined : say('work.err.sign_in', 'سجّل دخول بحساب السيرفر عشان العملية تتحفظ للمحل ده.') }),
    };
}
