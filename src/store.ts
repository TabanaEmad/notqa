import { bookSettings, queueBook } from './lib/shopBooks';
import { allWork } from './lib/workQueue';
import type { BooksSnapshot } from './lib/shopBooksApi';
import type { SelfTest } from './lib/hash';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64 } from './lib/hash';
import type { Account, Balance, Customer, Entry, Role, Shop, ShopData } from './lib/model';
import { CUSTOMER_LIMIT, balanceOf, codeFor, entryText, formatDay, id, invoiceKey, normalizePhone, pointsFor, pointsLabel, roleLabel, seedShopData, stampFor, stampsLabel, validPhone } from './lib/model';
import type { Action } from './lib/perms';
import { can } from './lib/perms';
import { activeLang, formatMoney, num, say } from './lib/i18n';
import { countWord, entryWord } from './i18n/counts';
import {
    advancesInMonth,
    cashBalance,
    deductionsInMonth,
    egp,
    fitCash,
    fitFront,
    fitPartners,
    fitPeople,
    hasInstallmentCash,
    installmentCashEntry,
    fitStock,
    invoiceLabel,
    invoiceTotals,
    minutesOfDay,
    monthKey,
    netSalary,
    nextInvoiceNumber,
    clock,
    openShift as currentShift,
    parseClock,
    PAY_LABEL,
    punchOf,
    shiftTotals,
    signedAmount,
    supplierOwed,
} from './lib/ops';
import { NOTE_CAP } from './lib/ops';
import { archiveCustomerInBackground, flushQueue, linkedShop, mapCustomer, newSaleId, queueSale, syncCustomerInBackground } from './lib/sync';
import { queueCashRow, queueCustomerPatch, queueInvoiceVoid, queueItemCreate, queueItemPatch, queueStaffSave, queueStockMove } from './lib/offlineWrites';
import { liveSession, storedSession } from './lib/supabase';
import { rememberServerInvoice, serverInvoiceId } from './serverInvoices';
import type { CashEntry, CashKind, Invoice, InvoiceLine, Item, MessageLog, Move, Note, NoteTarget, Ops, PayMethod, Punch, Shift, Staff, StaffDoc, Supplier, SupplierDoc } from './lib/ops';
import { dayKey } from './lib/model';
import type { Result } from './ui';

// The result bar under every button is read by the same person who reads the
// screen, so the store answers in the shop's language. Money comes out with its
// currency, counts with the language's numerals and its counting words.
const moneyText = (value: number) => formatMoney(activeLang(), value);
const payWord = (method: PayMethod) => say(`labels.pay.${method}`, PAY_LABEL[method]);
const pointsWord = (value: number) => countWord('points', value, say, num);
const stampsWord = (value: number) => countWord('stamps', value, say, num);
const roleWord = (role: Role) => say(`labels.role.${role}`, roleLabel(role));

export type Store = {
    me: Account;
    role: Role;
    data: ShopData;
    accounts: Account[];
    selfTest: SelfTest | null;
    storage: { ready: boolean; message?: string };
    ops: Ops;
    books?: { ready: boolean; stale: boolean; mineStaffId: string | null };
    pendingPunch: (staffId: string, day: string) => Punch | undefined;
    can: (action: Action) => boolean;

    balance: (customerId: string) => Balance;
    award: (customerId: string, amount: number) => Result;
    sell: (input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string; paid?: number; rewardId?: string }) => Result;
    voidInvoice: (invoiceId: string, reason: string, opts?: { force?: boolean }) => Result;
    redeem: (customerId: string, rewardId: string) => Result;
    undoEntry: (entryId: string) => Result;
    addNote: (input: { text: string; target: NoteTarget; ref?: string; refName?: string; due?: number; visibility: 'owner' | 'cashier' }) => Result;
    setNoteDone: (noteId: string, done: boolean) => Result;
    snoozeNote: (noteId: string, days: number) => Result;
    deleteNote: (noteId: string) => Result;
    notesFor: (target: NoteTarget, ref?: string) => Note[];
    // الملاحظات بقت على السيرفر: الدالة دي بتكتب آخر قايمة اتقرت على الجهاز، عشان
    // الشاشة تلاقي حاجة تعرضها وهي أوفلاين. مفيش كتابة لو القايمة هي هي.
    syncNotes: (rows: Note[]) => void;
    addCustomer: (name: string, phone: string, consent: boolean, extra?: { birthday?: string; notes?: string; tags?: string[] }) => Result;
    // عميل موجود على السيرفر بينزل على الجهاز نسخة مطابقة بكوده، عشان الكاشير
    // يبيع له من أي جهاز. مفيش دفع للسيرفر هنا: الصف موجود هناك أصلاً.
    importCustomer: (input: { serverId: string; name: string; phone: string; code: string; points?: number; stamps?: number }) => Result;
    setCustomerInfo: (customerId: string, patch: Partial<Customer>) => Result;
    setConsent: (customerId: string, consent: boolean) => void;
    removeCustomer: (customerId: string) => Result;
    addReward: (name: string, costPoints: number, costStamps: number) => Result;
    saveShop: (patch: Partial<Shop>) => Result;
    addAccount: (input: { name: string; phone: string; role: Role; password: string }) => Promise<Result>;
    resetShop: () => Result;
    deleteShop: () => void;
    logout: () => void;

    openShift: (float: number) => Result;
    closeShift: (counted: number, note: string) => Result;
    logMessages: (input: { templateId: string; label: string; customerIds: string[]; text: string }) => Result;

    addCash: (kind: CashKind, amount: number, note: string, category?: string) => Result;
    // An instalment payment taken on the server, written into this device's money
    // box once: the same payment can never produce a second row.
    mirrorInstallmentCash: (payment: {
        id: string;
        amount: number;
        method?: PayMethod;
        cashRef?: string;
        note?: string | null;
        at?: number;
        customerName?: string;
    }) => Result;
    undoCash: (entryId: string) => Result;
    setOpening: (value: number) => Result;

    addSupplier: (input: { name: string; phone: string; kind: string; note: string }) => Result;
    addInvoice: (supplierId: string, amount: number, note: string, dueAt?: number) => Result;
    paySupplier: (supplierId: string, amount: number, note: string) => Result;

    addStaff: (input: { name: string; phone: string; job: string; salary: number; shiftStart: string; shiftEnd: string }) => Result;
    payAdvance: (staffId: string, amount: number, note: string) => Result;
    paySalary: (staffId: string, month: string) => Result;
    addDeduction: (staffId: string, amount: number, note: string, month: string) => Result;
    setSalary: (staffId: string, salary: number) => Result;

    punchIn: (staffId: string) => Result;
    punchOut: (staffId: string) => Result;
    setPunch: (staffId: string, day: string, inText: string, outText: string) => Result;

    addItem: (input: { name: string; sku: string; qty: number; cost: number; price: number; minQty: number; supplierId?: string; barcode?: string; shelf?: string; unit?: string }) => Result;
    buyStock: (itemId: string, qty: number, cost: number, note: string) => Result;
    takeStock: (itemId: string, qty: number, reason: string) => Result;
    setItem: (itemId: string, patch: Partial<Item>) => Result;
};

export type StoreArgs = {
    me: Account;
    data: ShopData;
    accounts: Account[];
    selfTest: SelfTest | null;
    storage: { ready: boolean; message?: string };
    ops: Ops;
    books?: BooksSnapshot | null;
    booksStale?: boolean;
    saveData: (next: ShopData) => void;
    saveOps: (patch: Partial<Ops>) => void;
    addAccountRow: (account: Account) => void;
    onLogout: () => void;
    onDeleteShop: () => void;
};

const money = (value: number): number => Math.round(value * 100) / 100;

export function makeStore(args: StoreArgs): Store {
    const { me, data, accounts, selfTest, storage, ops, saveData, saveOps, onLogout, onDeleteShop } = args;
    const cloudBooks = args.books !== undefined;
    const book = args.books;
    const bookUnavailable = (): Result => ({ ok: false, text: say('work.read_unavailable', 'قراءة السيرفر مش متاحة دلوقتي.') });
    const shop = book ? { ...data.shop, ...book.settings } : data.shop;
    const partners = cloudBooks ? book?.partners || { suppliers: [], docs: [] } : ops.partners;
    function matchingLocalStaff(person: BooksSnapshot['staff'][number]) {
        const exact = ops.people.staff.find((row) => row.id === person.id);
        const phone = normalizePhone(person.phone);
        const matches = phone ? ops.people.staff.filter((row) => normalizePhone(row.phone) === phone) : [];
        return exact || (matches.length === 1 ? matches[0] : undefined);
    }
    const people = cloudBooks ? {
        docs: book?.docs || [],
        punches: book?.punches || [],
        staff: (book?.staff || []).map((person): Staff => {
            const local = matchingLocalStaff(person);
            return { ...person, open: local?.open ?? 0, salary: local?.salary ?? 0, salaryKnown: Boolean(local), createdAt: local?.createdAt ?? 0,
                shiftStart: person.shiftStart || local?.shiftStart || '', shiftEnd: person.shiftEnd || local?.shiftEnd || '' };
        }),
    } : ops.people;
    function pendingPunch(staffId: string, day: string): Punch | undefined {
        if (!cloudBooks) return undefined;
        const user = storedSession()?.user.id;
        return allWork().flatMap((work) => work.shopId === linkedShop() && work.userId === user && work.kind === 'book' && work.state === 'pending' && work.book.action.type === 'punch' && work.book.action.row.s === staffId && work.book.action.row.d === day ? [work.book.action.row] : []).at(-1);
    }
    const staffKey = (staff: Staff) => ({ id: staff.id, phone: staff.phone });
    const backed = (staff: Staff) => book?.staff.some((row) => row.id === staff.id);
    const role = me.role;
    const deny = (action: Action, what: string): Result => ({ ok: false, text: say('store.deny', 'مش من صلاحيتك: {what}. الحساب ده {role}.', { what, role: roleWord(role) }) });

    // الجهاز حفظ العملية، والطابور بياخد نسخة ترفع للسيرفر أول ما النت يرجع.
    // الرسالة لازم تقول إنها على الجهاز بس لحد ما توصل: مفيش «اتحفظ على
    // السيرفر» قبل ما السيرفر يقبلها فعلاً.
    const localOnly = (result: Result, queued: boolean, key: string, text: string): Result => {
        if (!result.ok) return result;
        if (queued) return { ...result, text: `${result.text} ${say(key, text)}` };
        if (linkedShop()) return { ...result, text: `${result.text} ${say('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.')}` };
        return result;
    };

    // إلغاء فاتورة: الحركة العكسية بتتم على الجهاز فورًا، والسيرفر بياخد نفس
    // الإلغاء من الطابور.
    //   queued    فيه فاتورة على السيرفر، والصف اتكتب.
    //   unlinked  مفيش فاتورة على السيرفر (فاتورة قديمة أو من جهاز تاني): الصف
    //             مايدخلش الطابور خالص — كان بيفضل مرفوض للأبد ويقفل قفل الوردية
    //             من غير سبب — والرسالة بتقول إن الإلغاء على الجهاز بس.
    //   failed    الطابور ماقدرش يحفظ (مساحة مثلًا).
    //   none      مفيش سيرفر أصلًا، أو الفاتورة اتلغت هناك خلاص (force).
    const queueVoid = (invoice: Invoice, reason: string, force?: boolean): 'queued' | 'unlinked' | 'failed' | 'none' => {
        if (force || !linkedShop()) return 'none';
        if (!serverInvoiceId(invoice.id)) return 'unlinked';
        return queueInvoiceVoid({ localInvoiceId: invoice.id, serverInvoiceId: serverInvoiceId(invoice.id), reason, at: Date.now() }) ? 'queued' : 'failed';
    };

    // جملة الإلغاء بتقول بالظبط اللي حصل: اتحفظ في الطابور، أو على الجهاز بس.
    const voidMessage = (result: Result, outcome: ReturnType<typeof queueVoid>): Result => {
        if (!result.ok) return result;
        if (outcome === 'queued') return { ...result, text: `${result.text} ${say('store.void.queued', 'والإلغاء اتحفظ على الجهاز، وهيتسجل على السيرفر أول ما النت يرجع.')}` };
        if (outcome === 'unlinked') {
            return {
                ...result,
                text: `${result.text} ${say('store.void.device_only', 'الفاتورة دي مالهاش فاتورة على السيرفر، فالإلغاء على الجهاز بس. اللي على السيرفر لسه شايفها قايمة.')}`,
            };
        }
        if (outcome === 'failed') return { ...result, text: `${result.text} ${say('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.')}` };
        return result;
    };

    const balance = (customerId: string): Balance => balanceOf(data.carry, data.ledger, customerId);

    const pushCash = (entry: CashEntry) => {
        saveOps({ cash: fitCash({ ...ops.cash, entries: [entry, ...ops.cash.entries] }) });
    };

    // One sale, written once: the receipt, the loyalty entry when the customer
    // has a card, the cash row, and the stock it took off the shelf. Every report
    // reads these same rows, so a receipt and the cash box cannot disagree.
    function sellRow(input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string; paid?: number; rewardId?: string }): Result {
        if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.sale', 'تسجيل فاتورة'));
        const lines = input.lines
            .map((line) => ({ ...line, name: line.name.trim(), qty: Math.max(0, Math.round(line.qty)), price: money(line.price) }))
            .filter((line) => line.name.length > 0 && line.qty > 0);
        if (lines.length === 0) return { ok: false, text: say('store.err.no_lines', 'ضيف صنف واحد على الأقل للفاتورة.') };
        // صنف الكاشير اختاره من قايمة السيرفر: التحقق والخصم هناك، ومخزون الجهاز
        // مايتلمسش. التحقق هنا كان بيرفض كل صنف سيرفر لأن الدفتر مش شايفه.
        const uuidShape = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const fromServer = (itemId: string) => Boolean(linkedShop()) && uuidShape.test(itemId) && !ops.stock.items.some((row) => row.id === itemId);
        for (const line of lines) {
            if (!line.itemId) continue;
            if (fromServer(line.itemId)) continue;
            const item = ops.stock.items.find((row) => row.id === line.itemId);
            if (!item) return { ok: false, text: say('store.err.line_missing', 'فيه صنف في الفاتورة مش موجود في المخزون.') };
            const need = lines.filter((row) => row.itemId === line.itemId).reduce((sum, row) => sum + row.qty, 0);
            if (need > item.qty) return { ok: false, text: say('store.err.stock_short', 'المتاح من {item} {qty} بس.', { item: item.name, qty: num(item.qty) }) };
        }
        const totals = invoiceTotals(lines, input.discount || 0);
        // فاتورة استبدال: البضاعة اتاخدت بالنقاط، فإجماليها صفر وده صح. أي
        // فاتورة تانية بصفر مش فاتورة.
        const redeemed = Boolean(input.rewardId);
        if (totals.total < 0) return { ok: false, text: say('store.err.total_negative', 'الخصم أكبر من إجمالي الفاتورة.') };
        if (totals.total <= 0 && !redeemed) return { ok: false, text: say('store.err.total_zero', 'إجمالي الفاتورة لازم يكون أكبر من صفر.') };
        const customer = input.customerId ? data.customers.find((item) => item.id === input.customerId) || null : null;
        if (input.customerId && !customer) return { ok: false, text: say('store.err.customer_missing', 'العميل مش موجود.') };
        const points = pointsFor(totals.total, shop);
        const stamps = stampFor(totals.total, shop);
        if (customer && !redeemed && points <= 0 && stamps <= 0) {
            return { ok: false, text: say('store.err.below_points_min', 'الفاتورة دي أقل من {min} جنيه، فمش هتاخد نقطة ولا ختم. تقدر تسجلها كفاتورة زائر من غير كارت.', { min: num(shop.pointsPerEgp) }) };
        }
        // فاتورة استبدال بإجمالي صفر: العميل ممكن يستبدل مكافأتين ورا بعض بنفس
        // القيمة، ودي مش تكرار بيع.
        if (customer && !redeemed) {
            const duplicate = data.ledger.find(
                (entry) => entry.customerId === customer.id && entry.kind === 'earn' && entry.key === invoiceKey(customer.id, totals.total) && Date.now() - entry.at < 90000,
            );
            if (duplicate) {
                return { ok: false, text: say('store.err.duplicate_sale', 'الفاتورة دي متسجلة قبل كده من أقل من دقيقة ونص، فمش هتتسجل مرتين. لو دي فاتورة تانية بنفس المبلغ، استنى دقيقة ونص.') };
            }
        }
        const now = Date.now();
        const shift = currentShift(ops.front);
        const invoiceId = id('inv');
        const entry: Entry | null = customer
            ? { id: id('e'), customerId: customer.id, kind: 'earn', points, stamps, amount: totals.total, at: now, by: me.name, key: invoiceKey(customer.id, totals.total) }
            : null;
        const cashRow: CashEntry = {
            id: id('cx'),
            at: now,
            kind: 'sale',
            amount: totals.total,
            note: customer ? `فاتورة ${customer.name.split(' ')[0]}` : 'فاتورة زائر',
            by: me.name,
            ref: invoiceId,
            method: input.method,
        };
        const invoice: Invoice = {
            id: invoiceId,
            // محل مربوط بالسيرفر: الرقم بييجي من السيرفر وقت الرفع، والبيع
            // بيستنى عليه («معلّق» لحد ما يوصل). دفتر جهاز لوحده: هو مصدر الرقم.
            number: linkedShop() ? 0 : nextInvoiceNumber(ops.front.invoices),
            at: now,
            customerId: customer ? customer.id : undefined,
            customerName: customer ? customer.name : undefined,
            lines: lines.map((line) => {
                const item = line.itemId ? ops.stock.items.find((row) => row.id === line.itemId) : null;
                return { ...line, cost: item ? item.cost : line.cost };
            }),
            subtotal: totals.subtotal,
            discount: Math.round((totals.subtotal - totals.total) * 100) / 100,
            total: totals.total,
            method: input.method,
            // المدفوع: اللي الكاشير كتبه، أو الإجمالي لو مدفعش رقم.
            paid: Math.max(0, Math.min(totals.total, input.paid === undefined ? totals.total : Number(input.paid) || 0)),
            rewardId: input.rewardId || undefined,
            by: me.name,
            entryId: entry ? entry.id : undefined,
            cashId: cashRow.id,
            shiftId: shift ? shift.id : undefined,
            note: input.note && input.note.trim() ? input.note.trim() : undefined,
        };

        let stock = ops.stock;
        if (lines.some((line) => line.itemId)) {
            const moves: Move[] = [];
            const items = ops.stock.items.map((item) => {
                const sold = lines.filter((line) => line.itemId === item.id).reduce((sum, line) => sum + line.qty, 0);
                if (sold === 0) return item;
                moves.push({ id: id('mv'), it: item.id, at: now, q: -sold, r: 'بيع', by: me.name, ref: invoiceId, price: item.price, invoiceId });
                return { ...item, qty: item.qty - sold };
            });
            stock = fitStock({ ...ops.stock, items, moves: [...moves, ...ops.stock.moves] });
        }

        // Persist the upload before reporting success. The server call is still
        // in the background, so a sale works with no connection.
        const linked = linkedShop();
        if (linked) {
            if (!storedSession()) return { ok: false, text: say('work.err.sign_in', 'سجّل دخول بحساب السيرفر عشان العملية تتحفظ للمحل ده.') };
            // The device's own ids are not the server's ids: a local customer is
            // 'c1', a server customer is a uuid. Until the two are linked, a sale
            // carries the customer's name in the note and goes to the server
            // without a customer id, rather than failing the whole invoice.
            const asUuid = (value?: string) => (value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null);
            // The device's own customer travels with the sale so the queue can make
            // them on the server first. Without this the invoice arrives with no
            // customer and no points, which is worse than arriving late.
            const localCustomer = customer
                ? { id: customer.id, name: customer.name, phone: customer.phone, code: customer.code }
                : null;
            const sale = {
                localInvoiceId: invoice.id,
                shopId: linked,
                customerId: asUuid(invoice.customerId),
                localCustomer,
                discount: invoice.discount,
                paymentMethod: invoice.method,
                notes: invoice.note,
                lines: lines.map((line, index) => ({
                    item_id: asUuid(line.itemId),
                    description: line.name,
                    qty: line.qty,
                    unit_price: line.price,
                    unit_cost: line.cost,
                    position: index,
                })),
                paid: invoice.paid === undefined ? invoice.total : invoice.paid,
                // المكافأة بتروح مع الفاتورة نفسها، فالخصم على السيرفر بيحصل في
                // نفس المعاملة وبيرجع لو الفاتورة اترجعت.
                ...(invoice.rewardId ? { reward: invoice.rewardId } : {}),
            };
            // بنحط الفاتورة في الطابور هنا بدل ما نسيب دالة الإرسال تعمله، عشان
            // نعرف المعرّف اللي بيتبعت للسيرفر ونحفظه مع الفاتورة المحلية.
            const queued = queueSale(sale);
            if (!queued) return { ok: false, text: say('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') };
            rememberServerInvoice(invoice.id, queued.id);
            void (async () => {
                const session = await liveSession();
                if (session) void flushQueue(session);
            })();
        }

        if (entry) saveData({ ...data, ledger: [entry, ...data.ledger] });
        saveOps({
            cash: fitCash({ ...ops.cash, entries: [cashRow, ...ops.cash.entries] }),
            stock,
            front: fitFront({ ...ops.front, invoices: [invoice, ...ops.front.invoices] }),
        });

        const receipt = say('store.sale.receipt', 'فاتورة {invoice} بـ {total} ({method}).', { invoice: invoiceLabel(invoice), total: moneyText(totals.total), method: payWord(input.method) });
        if (!entry || !customer) return { ok: true, ref: invoice.id, text: say('store.sale.guest', '{receipt} زائر من غير كارت، فمفيش نقاط، والفاتورة اتسجلت في الخزينة.', { receipt }) };
        const next = balanceOf(data.carry, [entry, ...data.ledger], customer.id);
        const first = customer.name.split(' ')[0];
        const milestone = next.stamps > 0 && next.stamps % shop.stampsForFree === 0;
        return {
            ok: true,
            ref: invoice.id,
            text: milestone
                ? say('store.sale.points_reward', '{receipt} {name} بقى عنده {points} و{stamps}، وكمّل {need} أختام: {reward} جاهزة.', { receipt, name: first, points: pointsWord(next.points), stamps: stampsWord(next.stamps), need: num(shop.stampsForFree), reward: data.rewards.find((reward) => reward.costStamps > 0)?.name || say('store.reward_word', 'مكافأة') })
                : say('store.sale.points', '{receipt} {name} بقى عنده {points} و{stamps}.', { receipt, name: first, points: pointsWord(next.points), stamps: stampsWord(next.stamps) }),
        };
    }

    // A voided receipt: the points come back, the money is reversed in the cash
    // box, and the goods return to the shelf. Nothing is deleted, so the day's
    // report still shows the receipt and its reversal.
    function voidInvoiceRow(invoice: Invoice, reason: string): Result {
        if (invoice.voidedAt) return { ok: false, text: say('store.err.invoice_voided', 'الفاتورة دي ملغية أصلاً.') };
        const at = Date.now();
        const entry = invoice.entryId ? data.ledger.find((row) => row.id === invoice.entryId) : null;
        let ledger = data.ledger;
        if (entry && !data.ledger.some((row) => row.kind === 'undo' && row.key === `undo:${entry.id}`)) {
            const reversal: Entry = {
                id: id('u'),
                customerId: entry.customerId,
                kind: 'undo',
                points: -entry.points,
                stamps: -entry.stamps,
                amount: entry.amount,
                at,
                by: me.name,
                key: `undo:${entry.id}`,
            };
            ledger = [reversal, ...data.ledger];
        }
        const cashRow = ops.cash.entries.find((row) => row.id === invoice.cashId || row.ref === invoice.id);
        const entries = cashRow
            ? [
                  {
                      id: id('cx'),
                      at,
                      kind: 'adjust' as CashKind,
                      amount: -signedAmount(cashRow),
                      note: `إلغاء ${invoiceLabel(invoice)} — ${reason}`,
                      by: me.name,
                      ref: invoice.id,
                  },
                  ...ops.cash.entries,
              ]
            : ops.cash.entries;
        const moves: Move[] = [];
        const items = ops.stock.items.map((item) => {
            const sold = invoice.lines.filter((line) => line.itemId === item.id).reduce((sum, line) => sum + line.qty, 0);
            if (sold === 0) return item;
            moves.push({ id: id('mv'), it: item.id, at, q: sold, r: 'مرتجع فاتورة', by: me.name, ref: invoice.id });
            return { ...item, qty: item.qty + sold };
        });
        saveData({ ...data, ledger });
        saveOps({
            cash: fitCash({ ...ops.cash, entries }),
            stock: moves.length ? fitStock({ ...ops.stock, items, moves: [...moves, ...ops.stock.moves] }) : ops.stock,
            front: fitFront({
                ...ops.front,
                invoices: ops.front.invoices.map((row) => (row.id === invoice.id ? { ...row, voidedAt: at, voidedBy: me.name, voidedRole: role, voidReason: reason } : row)),
            }),
        });
        return {
            ok: true,
            text: say('store.sale.voided', 'اتلغت {invoice} ({total}). النقاط رجعت، والفلوس اتعملت حركة عكسية في الخزينة، والبضاعة رجعت للمخزون.', { invoice: invoiceLabel(invoice), total: moneyText(invoice.total) }),
        };
    }

    return {
        me,
        role,
        data: book ? { ...data, shop } : data,
        accounts,
        selfTest,
        storage,
        ops: cloudBooks ? { ...ops, partners, people, front: { ...ops.front, messages: book?.messages || [] } } : ops,
        pendingPunch,
        books: cloudBooks ? { ready: Boolean(book), stale: Boolean(args.booksStale), mineStaffId: book?.mineStaffId || null } : undefined,
        can: (action: Action) => can(role, action),

        // ---------- loyalty ----------

        balance,

        // The quick sale: a customer and one amount. It writes the same receipt as
        // the itemised screen, with a single line.
        award(customerId: string, amount: number): Result {
            return sellRow({ customerId, lines: [{ name: 'فاتورة كاشير', qty: 1, price: money(amount) }], discount: 0, method: 'cash' });
        },

        sell(input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string; paid?: number; rewardId?: string }): Result {
            return sellRow(input);
        },

        // force: بيتخطى شرط الـ١٥ دقيقة. ده لمسار الإرجاع من السيرفر بس، لما
        // صاحب المحل يرجّع فاتورة السيرفر (واللي بيرجّع غالبًا بعد يوم أو أكتر).
        // زرار الإلغاء العادي في الكاشير بيفضل على الشرط زي ما هو.
        voidInvoice(invoiceId: string, reason: string, opts?: { force?: boolean }): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.void_sale', 'إلغاء فاتورة'));
            const invoice = ops.front.invoices.find((row) => row.id === invoiceId);
            if (!invoice) return { ok: false, text: say('store.err.invoice_missing', 'الفاتورة دي مش موجودة.') };
            if (invoice.voidedAt) return { ok: false, text: say('store.err.invoice_voided', 'الفاتورة دي ملغية أصلاً.') };
            const young = Date.now() - invoice.at < 900000;
            const sameDay = dayKey(invoice.at) === dayKey(Date.now());
            // الإرجاع صلاحية لوحده (invoice.reverse): صاحب المحل والكاشير. اللي
            // بيتغيّر مش الشاشة بس — الإرجاع بيتكتب باسم اللي عمله وسببه على
            // الفاتورة، وده اللي بيخلي صاحب المحل شايفه.
            if (!(opts && opts.force) && !young && !(sameDay && can(role, 'invoice.reverse'))) {
                return { ok: false, text: say('store.err.void_window', 'فات أكتر من ربع ساعة على الفاتورة، وإرجاع فواتير الأيام اللي فاتت من صلاحية صاحب المحل بس.') };
            }
            if (!reason.trim()) return { ok: false, text: say('store.err.void_reason', 'اكتب سبب الإلغاء، عشان يفضل مكتوب في الفاتورة.') };
            const done = voidInvoiceRow(invoice, reason.trim());
            // نفس الإلغاء على السيرفر، في نفس ترتيب الطابور: الفاتورة على السيرفر
            // كانت هتفضل بيع قائم في دفاتر المحل.
            return voidMessage(done, queueVoid(invoice, reason.trim(), opts?.force));
        },

        redeem(customerId: string, rewardId: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.redeem', 'استبدال مكافأة'));
            const reward = data.rewards.find((item) => item.id === rewardId);
            if (!reward) return { ok: false, text: say('store.err.reward_missing', 'المكافأة دي مش موجودة.') };
            const current = balance(customerId);
            if (reward.costStamps > 0 && current.stamps < reward.costStamps) return { ok: false, text: say('store.err.stamps_short', 'الأختام مش كفاية.') };
            if (reward.costPoints > 0 && current.points < reward.costPoints) return { ok: false, text: say('store.err.points_short', 'النقاط مش كفاية.') };
            const duplicate = data.ledger.find(
                (entry) => entry.customerId === customerId && entry.kind === 'redeem' && entry.reward === reward.id && Date.now() - entry.at < 120000,
            );
            if (duplicate) return { ok: false, text: say('store.err.reward_duplicate', 'المكافأة دي اتخصمت من دقيقتين. لو العميل عايزها تاني، استنى دقيقتين.') };
            const entry: Entry = {
                id: id('r'),
                customerId,
                kind: 'redeem',
                points: -reward.costPoints,
                stamps: -reward.costStamps,
                reward: reward.name,
                at: Date.now(),
                by: me.name,
                key: `redeem:${reward.id}`,
            };
            saveData({ ...data, ledger: [entry, ...data.ledger] });
            const next = balanceOf(data.carry, [entry, ...data.ledger], customerId);
            return { ok: true, ref: entry.id, text: say('store.redeem.done', 'تم استبدال «{reward}». الباقي: {points} و{stamps}.', { reward: reward.name, points: pointsWord(next.points), stamps: stampsWord(next.stamps) }) };
        },

        undoEntry(entryId: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.undo_move', 'تراجع عن حركة'));
            const entry = data.ledger.find((item) => item.id === entryId);
            if (!entry) return { ok: false, text: say('store.err.move_missing', 'الحركة دي مش موجودة في الدفتر.') };
            if (entry.kind === 'undo') return { ok: false, text: say('store.err.move_voided', 'الحركة دي ملغية أصلاً.') };
            if (Date.now() - entry.at > 900000) return { ok: false, text: say('store.err.undo_window', 'فات أكتر من ربع ساعة على الحركة، فمش هتتلغي من هنا.') };
            const already = data.ledger.find((item) => item.kind === 'undo' && item.key === `undo:${entry.id}`);
            if (already) return { ok: false, text: say('store.err.undo_done', 'الحركة دي اتلغت قبل كده.') };
            // A sale now has a receipt behind it, so reversing it goes through the
            // receipt: points, cash and stock come back together.
            const invoice = ops.front.invoices.find((row) => row.entryId === entry.id && !row.voidedAt);
            if (invoice) return voidMessage(voidInvoiceRow(invoice, 'تراجع من الكاشير'), queueVoid(invoice, 'تراجع من الكاشير'));
            const reversal: Entry = {
                id: id('u'),
                customerId: entry.customerId,
                kind: 'undo',
                points: -entry.points,
                stamps: -entry.stamps,
                amount: entry.amount,
                at: Date.now(),
                by: me.name,
                key: `undo:${entry.id}`,
            };
            saveData({ ...data, ledger: [reversal, ...data.ledger] });
            return { ok: true, text: say('store.undo.done', 'اتلغت: {entry}. الحركة العكسية اتكتبت في الدفتر، والأصل باقي مكانه.', { entry: entryWord(entry, say, num) }) };
        },

        // Notes: one list for the whole shop, filtered by what it hangs on. The
        // cap is checked here and refused out loud rather than trimming the
        // oldest note in the background.
        addNote(input): Result {
            const text = input.text.trim();
            if (text.length < 2) return { ok: false, text: say('store.err.note_empty', 'اكتب الملاحظة الأول.') };
            const notes = ops.front.notes || [];
            if (notes.length >= NOTE_CAP) return { ok: false, text: say('store.err.note_cap', 'الجهاز بيشيل {cap} ملاحظة. امسح ملاحظة قديمة الأول، ومفيش حاجة بتتشال لوحدها.', { cap: num(NOTE_CAP) }) };
            const note: Note = {
                id: id('nt'),
                at: Date.now(),
                by: me.name,
                text,
                target: input.target,
                ref: input.ref || undefined,
                refName: input.refName || undefined,
                due: input.due,
                visibility: input.visibility,
            };
            saveOps({ front: fitFront({ ...ops.front, notes: [note, ...notes] }) });
            // المعرّف بيرجع مع النتيجة عشان الملاحظة اللي بتتحفظ على الجهاز
            // تقدر تترفع بنفس المعرّف (local_id) وما تتكررش.
            return { ok: true, ref: note.id, text: say('store.note.saved', 'الملاحظة اتحفظت.') };
        },
        setNoteDone(noteId: string, done: boolean): Result {
            const notes = (ops.front.notes || []).map((note) => (note.id === noteId ? { ...note, done: done ? Date.now() : undefined, snoozeUntil: undefined } : note));
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: done ? say('store.note.closed', 'اتقفلت.') : say('store.note.reopened', 'رجعت مفتوحة.') };
        },
        snoozeNote(noteId: string, days: number): Result {
            const until = Date.now() + days * 86400000;
            const notes = (ops.front.notes || []).map((note) => (note.id === noteId ? { ...note, snoozeUntil: until } : note));
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: say('store.note.snoozed', 'هترجع بعد {days} يوم.', { days: num(days) }) };
        },
        deleteNote(noteId: string): Result {
            const notes = (ops.front.notes || []).filter((note) => note.id !== noteId);
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: say('store.note.deleted', 'الملاحظة اتشالت.') };
        },
        notesFor(target: NoteTarget, ref?: string): Note[] {
            return (ops.front.notes || []).filter((note) => {
                if (note.target !== target) return false;
                if (ref !== undefined && note.ref !== ref) return false;
                if (note.done) return false;
                return true;
            });
        },
        // آخر قايمة اتقرت من السيرفر، بنفس الترتيب اللي جت بيه. المقارنة قبل
        // الكتابة عشان القراءة كل دقيقة ما تكتبش نفس القايمة في المتصفح كل مرة.
        syncNotes(rows: Note[]): void {
            const current = ops.front.notes || [];
            if (JSON.stringify(current) === JSON.stringify(rows)) return;
            saveOps({ front: fitFront({ ...ops.front, notes: rows }) });
        },
        addCustomer(name: string, phone: string, consent: boolean, extra?: { birthday?: string; notes?: string; tags?: string[] }): Result {
            if (!can(role, 'loyalty.customers')) return deny('loyalty.customers', say('act.add_customer', 'إضافة عميل'));
            if (name.trim().length < 2) return { ok: false, text: say('store.err.customer_name', 'اكتب اسم العميل.') };
            if (!validPhone(phone)) return { ok: false, text: say('store.err.phone_example', 'الرقم لازم يكون موبايل مصري صح، زي 01012345678.') };
            if (data.customers.length >= CUSTOMER_LIMIT) return { ok: false, text: say('store.err.customer_cap', 'النسخة دي بتشيل {cap} عميل. امسح عميل قديم أو استخدم النسخة اللي على سيرفر.', { cap: num(CUSTOMER_LIMIT) }) };
            const normalized = normalizePhone(phone);
            if (data.customers.some((item) => item.phone === normalized)) return { ok: false, text: say('store.err.phone_taken', 'الرقم ده متسجل لعميل تاني عندك.') };
            const birthday = extra && extra.birthday ? extra.birthday.trim() : '';
            if (birthday && !/^(\d{4}-)?\d{1,2}-\d{1,2}$/.test(birthday)) return { ok: false, text: say('store.err.birthday_shape', 'تاريخ الميلاد بالشكل 14-03 أو 1997-03-14.') };
            const customerId = id('c');
            const customer: Customer = {
                id: customerId,
                name: name.trim(),
                phone: normalized,
                // العمود على السيرفر character(4) بالظبط، وأي كود أطول بيترفض بـ22001.
                // codeFor بترجّع ٤ دايماً؛ القص هنا حزام أمان لو حد غيّرها بعدين.
                code: codeFor(customerId + normalized).slice(0, 4),
                consent,
                createdAt: Date.now(),
                birthday: birthday || undefined,
                notes: extra && extra.notes ? extra.notes.trim() || undefined : undefined,
                tags: extra && extra.tags ? extra.tags.filter((tag) => tag.trim().length > 0) : undefined,
            };
            saveData({ ...data, customers: [customer, ...data.customers] });
            // The card is printed from this phone, and the customer's own page asks
            // the server about that code. So the customer goes to the server now,
            // in the background, not on the first sale.
            syncCustomerInBackground({ id: customer.id, name: customer.name, phone: customer.phone, code: customer.code });
            return { ok: true, ref: customer.id, text: say('store.customer.added', 'تم. {name} اتضاف بكود {code}.', { name: customer.name, code: customer.code }) };
        },

        importCustomer(input: { serverId: string; name: string; phone: string; code: string; points?: number; stamps?: number }): Result {
            if (!can(role, 'loyalty.customers')) return deny('loyalty.customers', say('act.add_customer', 'إضافة عميل'));
            const wanted = (input.code || '').trim().toUpperCase().slice(0, 4);
            const phone = normalizePhone(input.phone || '');
            // نفس الشخص موجود عند الجهاز بكوده أو بموبايله: بنربطه بالسيرفر بس.
            const already = data.customers.find((row) => (wanted && row.code.toUpperCase() === wanted) || (phone && row.phone === phone));
            if (already) {
                mapCustomer(already.id, input.serverId);
                return { ok: true, ref: already.id, text: say('store.customer.linked', '{name} كان على الجهاز، واتربط بحسابه على السيرفر.', { name: already.name }) };
            }
            if (data.customers.length >= CUSTOMER_LIMIT) return { ok: false, text: say('store.err.customer_cap', 'النسخة دي بتشيل {cap} عميل. امسح عميل قديم أو استخدم النسخة اللي على سيرفر.', { cap: num(CUSTOMER_LIMIT) }) };
            const customerId = id('c');
            const customer: Customer = {
                id: customerId,
                name: (input.name || '').trim() || say('store.customer.no_name', 'عميل'),
                phone,
                code: wanted || codeFor(customerId + phone).slice(0, 4),
                consent: true,
                createdAt: Date.now(),
            };
            mapCustomer(customerId, input.serverId);
            // رصيد العميل على السيرفر بينزل معاه: حركة واحدة بكوده، ومفتاحها ثابت
            // عشان الاستيراد التاني ما يضاعفهاش.
            const points = Math.round(Number(input.points) || 0);
            const stamps = Math.round(Number(input.stamps) || 0);
            const seedKey = `srv-${input.serverId}`;
            const ledger =
                points !== 0 || stamps !== 0
                    ? [
                          {
                              id: id('e'),
                              customerId,
                              kind: 'earn' as const,
                              points,
                              stamps,
                              at: Date.now(),
                              by: me.name,
                              key: seedKey,
                          },
                          ...data.ledger.filter((row) => row.key !== seedKey),
                      ]
                    : data.ledger;
            saveData({ ...data, customers: [customer, ...data.customers], ledger });
            return { ok: true, ref: customerId, text: say('store.customer.imported', '{name} جه من السيرفر بكوده {code}.', { name: customer.name, code: customer.code }) };
        },

        setCustomerInfo(customerId: string, patch: Partial<Customer>): Result {
            if (!can(role, 'loyalty.customers')) return deny('loyalty.customers', say('act.edit_customer', 'تعديل بيانات العميل'));
            const customer = data.customers.find((row) => row.id === customerId);
            if (!customer) return { ok: false, text: say('store.err.customer_missing', 'العميل مش موجود.') };
            const next: Customer = { ...customer, ...patch };
            if (patch.name !== undefined) {
                if (patch.name.trim().length < 2) return { ok: false, text: say('store.err.customer_name', 'اكتب اسم العميل.') };
                next.name = patch.name.trim();
            }
            if (patch.birthday !== undefined) {
                const text = patch.birthday.trim();
                if (text && !/^(\d{4}-)?\d{1,2}-\d{1,2}$/.test(text)) return { ok: false, text: say('store.err.birthday_shape', 'تاريخ الميلاد بالشكل 14-03 أو 1997-03-14.') };
                next.birthday = text || undefined;
            }
            if (patch.phone !== undefined) {
                if (!validPhone(patch.phone)) return { ok: false, text: say('store.err.phone_invalid', 'الرقم لازم يكون موبايل مصري صح.') };
                const normalized = normalizePhone(patch.phone);
                if (data.customers.some((row) => row.id !== customerId && row.phone === normalized)) return { ok: false, text: say('store.err.phone_taken', 'الرقم ده متسجل لعميل تاني عندك.') };
                next.phone = normalized;
            }
            if (patch.notes !== undefined) next.notes = patch.notes.trim() || undefined;
            if (patch.address !== undefined) next.address = patch.address.trim() || undefined;
            if (patch.tags !== undefined) next.tags = patch.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
            saveData({ ...data, customers: data.customers.map((row) => (row.id === customerId ? next : row)) });
            // الاسم والرقم هما اللي على السيرفر (الباقي على الجهاز بس)، فالتعديل
            // عليهم بيتحط في الطابور؛ قايمة العملاء بتقرا صفوف السيرفر، ومن غير
            // كده التعديل بيرجع لأصله قدام عين صاحب المحل.
            const nameChanged = next.name !== customer.name;
            const phoneChanged = next.phone !== customer.phone;
            const queued = nameChanged || phoneChanged
                ? queueCustomerPatch({
                      local: { id: next.id, name: next.name, phone: next.phone, code: next.code },
                      previous: { name: customer.name, phone: customer.phone },
                      patch: { ...(nameChanged ? { name: next.name } : {}), ...(phoneChanged ? { phone: next.phone } : {}) },
                  })
                : false;
            const saved = { ok: true as const, text: say('store.customer.saved', 'اتحفظت بيانات العميل.') };
            return nameChanged || phoneChanged
                ? localOnly(saved, queued, 'store.customer.queued', 'الاسم والرقم اتحفظوا على الجهاز، وهيتحدّثوا على السيرفر أول ما النت يرجع.')
                : saved;
        },

        // ---------- the counter ----------

        openShift(float: number): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.open_shift', 'فتح وردية'));
            if (currentShift(ops.front)) return { ok: false, text: say('store.err.shift_open', 'فيه وردية مفتوحة بالفعل. اقفلها الأول، وبعدها افتح واحدة جديدة.') };
            const value = money(float);
            if (!Number.isFinite(value) || value < 0) return { ok: false, text: say('store.err.drawer_float', 'اكتب الفكة اللي في الدرج الأول.') };
            const shift: Shift = { id: id('sh'), openedAt: Date.now(), openedBy: me.name, openingFloat: value };
            saveOps({ front: fitFront({ ...ops.front, shifts: [shift, ...ops.front.shifts] }) });
            return { ok: true, text: say('store.shift.opened', 'الوردية فتحت بفكة {amount}. كل فاتورة وحركة من دلوقتي بتتحسب عليها.', { amount: moneyText(value) }) };
        },

        closeShift(counted: number, note: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.close_shift', 'تقفيل وردية'));
            const shift = currentShift(ops.front);
            if (!shift) return { ok: false, text: say('store.err.no_shift', 'مفيش وردية مفتوحة تقفلها.') };
            const value = money(counted);
            if (!Number.isFinite(value) || value < 0) return { ok: false, text: say('store.err.counted', 'اكتب المبلغ اللي عدّيته في الدرج.') };
            const totals = shiftTotals(ops.cash, shift);
            const closed: Shift = { ...shift, closedAt: Date.now(), closedBy: me.name, counted: value, expected: totals.expected, note: note.trim() };
            saveOps({ front: fitFront({ ...ops.front, shifts: ops.front.shifts.map((row) => (row.id === shift.id ? closed : row)) }) });
            const diff = Math.round((value - totals.expected) * 100) / 100;
            if (diff === 0) return { ok: true, text: say('store.shift.closed_even', 'الوردية اتقفلت متطابقة: {amount} في الدرج زي المتوقع بالظبط.', { amount: moneyText(value) }) };
            return {
                ok: true,
                text: diff > 0
                    ? say('store.shift.closed_over', 'الوردية اتقفلت بزيادة {diff} عن المتوقع ({expected}).', { diff: moneyText(diff), expected: moneyText(totals.expected) })
                    : say('store.shift.closed_short', 'الوردية اتقفلت بعجز {diff} عن المتوقع ({expected}).', { diff: moneyText(-diff), expected: moneyText(totals.expected) }),
            };
        },

        logMessages(input: { templateId: string; label: string; customerIds: string[]; text: string }): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', say('act.messages', 'تجهيز رسايل'));
            const ids = input.customerIds.filter((customerId) => data.customers.some((row) => row.id === customerId));
            if (ids.length === 0) return { ok: false, text: say('store.err.no_consent', 'مفيش عميل موافق على الرسايل في القايمة دي.') };
            const names = ids.map((customerId) => (data.customers.find((row) => row.id === customerId) as Customer).name).slice(0, 40);
            const cost = Math.round(ids.length * shop.messageCostEgp * 100) / 100;
            const log: MessageLog = {
                id: id('msg'),
                at: Date.now(),
                templateId: input.templateId,
                label: input.label,
                count: ids.length,
                names,
                text: input.text,
                cost,
                by: me.name,
            };
            if (cloudBooks) return book ? queueBook({ type: 'message', row: log }) : bookUnavailable();
            saveOps({ front: fitFront({ ...ops.front, messages: [log, ...ops.front.messages] }) });
            return { ok: true, text: say('store.messages.logged', 'اتسجلت في سجل الرسايل: {count} رسالة بتكلفة تقديرية {cost}. النص جاهز للنسخ.', { count: num(ids.length), cost: moneyText(cost) }) };
        },

        setConsent(customerId: string, consent: boolean) {
            saveData({ ...data, customers: data.customers.map((item) => (item.id === customerId ? { ...item, consent } : item)) });
        },

        removeCustomer(customerId: string): Result {
            if (!can(role, 'shop.delete')) return deny('shop.delete', say('act.delete_customer', 'حذف بيانات عميل'));
            const customer = data.customers.find((item) => item.id === customerId);
            if (!customer) return { ok: false, text: say('store.err.customer_missing', 'العميل مش موجود.') };
            const carry = { ...data.carry };
            delete carry[customerId];
            saveData({
                ...data,
                customers: data.customers.filter((item) => item.id !== customerId),
                ledger: data.ledger.filter((entry) => entry.customerId !== customerId),
                carry,
            });
            // The server's row goes away with them, or the next sync brings the
            // customer back and their contracts stay open against somebody the
            // shop already deleted. In the background: the phone is what the
            // shopkeeper is looking at, and it is already done here.
            archiveCustomerInBackground({ id: customer.id, name: customer.name, phone: customer.phone, code: customer.code });
            return { ok: true, text: say('store.customer.deleted', 'اتمسح: {name} وكل حركاته.', { name: customer.name }) };
        },

        addReward(name: string, costPoints: number, costStamps: number): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', say('act.rewards', 'تعديل المكافآت'));
            if (name.trim().length < 2) return { ok: false, text: say('store.err.reward_name', 'اكتب اسم المكافأة.') };
            if (costPoints <= 0 && costStamps <= 0) return { ok: false, text: say('store.err.cost_zero', 'التكلفة لازم تكون أكبر من صفر.') };
            saveData({
                ...data,
                rewards: [...data.rewards, { id: id('rw'), name: name.trim(), costPoints: Math.max(0, costPoints), costStamps: Math.max(0, costStamps) }],
            });
            return { ok: true, text: say('store.reward.added', 'تم. «{name}» اتضافت.', { name: name.trim() }) };
        },

        saveShop(patch: Partial<Shop>): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', say('act.shop_settings', 'تعديل إعدادات المحل'));
            if (cloudBooks) {
                if (!book) return bookUnavailable();
                const cloudPatch = bookSettings(patch);
                const staged = queueBook({ type: 'settings', patch: cloudPatch });
                if (!staged.ok) return staged;
                saveData({ ...data, shop: { ...data.shop, ...patch, ...bookSettings(data.shop) } });
                return staged;
            }
            saveData({ ...data, shop: { ...shop, ...patch } });
            return { ok: true, text: say('store.settings.saved', 'تم الحفظ. القواعد الجديدة بتتحسب من الحركة الجاية.') };
        },

        async addAccount(input: { name: string; phone: string; role: Role; password: string }): Promise<Result> {
            if (!can(role, 'loyalty.team')) return deny('loyalty.team', say('act.add_account', 'إضافة حساب'));
            if (input.name.trim().length < 2) return { ok: false, text: say('store.err.staff_name', 'اكتب اسم الموظف.') };
            if (!validPhone(input.phone)) return { ok: false, text: say('store.err.phone_invalid', 'الرقم لازم يكون موبايل مصري صح.') };
            if (input.password.length < 8) return { ok: false, text: say('store.err.password_short', 'كلمة السر ٨ حروف أو أرقام على الأقل.') };
            const normalized = normalizePhone(input.phone);
            if (accounts.some((account) => account.phone === normalized)) return { ok: false, text: say('store.err.phone_account', 'الرقم ده متسجل لحساب تاني.') };
            const salt = randomSaltB64();
            const hash = await hashPassword(input.password, salt, PBKDF2_ITERATIONS);
            args.addAccountRow({
                id: id('acc'),
                shopId: shop.id,
                name: input.name.trim(),
                phone: normalized,
                role: input.role,
                salt,
                iter: PBKDF2_ITERATIONS,
                hash,
                createdAt: Date.now(),
                // The owner chose this password, so the cashier picks his own on
                // the first entry and the owner never knows it.
                mustChange: true,
                createdBy: me.id,
            });
            return { ok: true, text: say('store.account.added', 'تم. {name} يدخل برقمه وكلمة السر دي، وأول دخول هيطلب منه يغيّرها.', { name: input.name.trim() }) };
        },

        resetShop(): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', say('act.reset_shop', 'إعادة ضبط المحل'));
            if (shop.id === 'shop-demo') {
                const seed = seedShopData(shop.id, shop.name, shop.area, me.name);
                saveData({ ...seed, shop });
                return { ok: true, text: say('store.reset.demo', 'رجعت بيانات العرض زي الأول.') };
            }
            saveData({ ...data, customers: [], ledger: [], carry: {} });
            return { ok: true, text: say('store.reset.cleared', 'اتمسح كل العملاء والحركات من المحل ده.') };
        },

        deleteShop() {
            onDeleteShop();
        },

        logout() {
            onLogout();
        },

        // ---------- the cash box ----------

        addCash(kind: CashKind, amount: number, note: string, category?: string): Result {
            if (!can(role, 'cash.add')) return deny('cash.add', say('act.cash_add', 'تسجيل حركة في الخزينة'));
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.amount_positive', 'اكتب مبلغ أكبر من صفر.') };
            if (!note.trim()) return { ok: false, text: say('store.err.cash_note', 'اكتب الحركة دي إيه، عشان تفتكرها بعدين.') };
            const cashId = id('cx');
            pushCash({ id: cashId, at: Date.now(), kind, amount: value, note: note.trim(), by: me.name, category: kind === 'expense' ? category || 'أخرى' : undefined });
            return { ok: true, ref: cashId, text: say('store.cash.added', 'تم. {amount} اتسجلوا في الخزينة، والرصيد بقى {balance}.', { amount: moneyText(value), balance: moneyText(cashBalance({ ...ops.cash, entries: [{ id: 'tmp', at: Date.now(), kind, amount: value, note: '', by: '' }, ...ops.cash.entries] })) }) };
        },

        mirrorInstallmentCash(payment: { id: string; amount: number; method?: PayMethod; cashRef?: string; note?: string | null; at?: number; customerName?: string }): Result {
            // No extra permission: the collection itself is what the counter is
            // allowed to do, and this is that collection's money landing in the
            // box. Asking for 'cash.add' here would tell a cashier who just took
            // the money that they may not record it.
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', say('act.instalment_pay', 'تحصيل قسط'));
            if (!payment || !payment.id) return { ok: false, text: say('store.err.inst_no_payment', 'الدفعة دي مش راجعة من السيرفر، فمش هنكتبها في الخزينة.') };
            const existing = hasInstallmentCash(ops.cash, payment.id);
            if (existing) return { ok: true, ref: existing.id, text: say('store.cash.inst_there', 'القسط ده متسجل في الخزينة خلاص، مفيش حركة تانية.') };
            const value = money(payment.amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.amount_positive', 'اكتب مبلغ أكبر من صفر.') };
            const row = installmentCashEntry(payment, me.name);
            pushCash(row);
            return { ok: true, ref: row.id, text: say('store.cash.inst_added', 'تم. {amount} دخلوا الخزينة مع القسط.', { amount: moneyText(value) }) };
        },

        undoCash(entryId: string): Result {
            if (!can(role, 'cash.undo')) return deny('cash.undo', say('act.cash_undo', 'التراجع عن حركة خزينة'));
            const entry = ops.cash.entries.find((row) => row.id === entryId);
            if (!entry) return { ok: false, text: say('store.err.cash_missing', 'الحركة دي مش موجودة في الخزينة.') };
            if (entry.kind === 'adjust') return { ok: false, text: say('store.err.cash_adjust', 'الحركة دي تسوية أصلاً.') };
            if (entry.ref) return { ok: false, text: say('store.err.cash_linked', 'الحركة دي جاية من فاتورة أو مورد أو راتب، فبتتلغي من مكانها الأصلي مش من الخزينة.') };
            if (dayKey(entry.at) !== dayKey(Date.now())) return { ok: false, text: say('store.err.cash_other_day', 'الحركة دي من يوم تاني، فمينفعش تتلغي من هنا. سجّل حركة تسوية بالمبلغ.') };
            pushCash({ id: id('cx'), at: Date.now(), kind: 'adjust', amount: -signedAmount(entry), note: `عكس حركة: ${entry.note}`, by: me.name, ref: entry.id });
            return { ok: true, text: say('store.cash.undone', 'اتكتبت حركة عكسية في الخزينة، والأصل باقي مكانه في السجل.') };
        },

        setOpening(value: number): Result {
            if (!can(role, 'cash.add')) return deny('cash.add', say('act.cash_opening', 'تعديل رصيد أول المدة'));
            if (!Number.isFinite(value)) return { ok: false, text: say('store.err.number', 'اكتب رقم.') };
            saveOps({ cash: { ...ops.cash, opening: money(value) } });
            return { ok: true, text: say('store.cash.opening_set', 'رصيد أول المدة بقى {amount}.', { amount: moneyText(value) }) };
        },

        // ---------- suppliers ----------

        addSupplier(input: { name: string; phone: string; kind: string; note: string }): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', say('act.add_supplier', 'إضافة مورد'));
            if (input.name.trim().length < 2) return { ok: false, text: say('store.err.supplier_name', 'اكتب اسم المورد.') };
            const supplier: Supplier = {
                id: id('sp'),
                name: input.name.trim(),
                phone: normalizePhone(input.phone),
                kind: input.kind,
                note: input.note.trim(),
                open: 0,
                createdAt: Date.now(),
            };
            if (cloudBooks) return book ? queueBook({ type: 'supplier', row: supplier }) : bookUnavailable();
            saveOps({ partners: fitPartners({ ...ops.partners, suppliers: [supplier, ...ops.partners.suppliers] }) });
            return { ok: true, ref: supplier.id, text: say('store.supplier.added', 'تم. {name} اتضاف للموردين.', { name: supplier.name }) };
        },

        addInvoice(supplierId: string, amount: number, note: string, dueAt?: number): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', say('act.supplier_invoice', 'تسجيل فاتورة مورد'));
            const supplier = partners.suppliers.find((item) => item.id === supplierId);
            if (!supplier) return { ok: false, text: say('store.err.supplier_missing', 'المورد مش موجود.') };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.invoice_value', 'اكتب قيمة الفاتورة.') };
            const doc: SupplierDoc = {
                id: id('sd'),
                supplierId,
                kind: 'invoice',
                amount: value,
                at: Date.now(),
                dueAt: dueAt && Number.isFinite(dueAt) ? dueAt : undefined,
                note: note.trim() || 'فاتورة توريد',
                by: me.name,
            };
            if (cloudBooks) return book ? queueBook({ type: 'supplier_doc', row: doc }) : bookUnavailable();
            saveOps({ partners: fitPartners({ ...ops.partners, docs: [doc, ...ops.partners.docs] }) });
            const owed = supplierOwed({ ...ops.partners, docs: [doc, ...ops.partners.docs] }, supplierId);
            return {
                ok: true,
                text: say('store.supplier.invoice', 'تم. فاتورة {value} على {supplier}{due}. المستحق بقى {owed}.', {
                    value: moneyText(value),
                    supplier: supplier.name,
                    due: doc.dueAt ? say('store.supplier.due', '، تستحق {day}', { day: formatDay(doc.dueAt) }) : '',
                    owed: moneyText(owed),
                }),
            };
        },

        paySupplier(supplierId: string, amount: number, note: string): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', say('act.supplier_payment', 'دفعة لمورد'));
            const supplier = partners.suppliers.find((item) => item.id === supplierId);
            if (!supplier) return { ok: false, text: say('store.err.supplier_missing', 'المورد مش موجود.') };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.payment_amount', 'اكتب مبلغ الدفعة.') };
            const owed = supplierOwed(partners, supplierId);
            if (value > owed + 0.01) return { ok: false, text: say('store.err.payment_over', 'المستحق لـ{name} {owed} بس. لو دفعت أكتر، سجّل الفرق كمصروف.', { name: supplier.name, owed: moneyText(owed) }) };
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'supplier', amount: value, note: `دفعة لـ${supplier.name}`, by: me.name };
            const doc: SupplierDoc = { id: id('sd'), supplierId, kind: 'payment', amount: value, at: cash.at, note: note.trim() || 'دفعة', by: me.name, cashRef: cash.id };
            if (cloudBooks) return book ? queueBook({ type: 'supplier_doc', row: { ...doc, cashRef: undefined } }) : bookUnavailable();
            cash.ref = doc.id;
            saveOps({
                partners: fitPartners({ ...ops.partners, docs: [doc, ...ops.partners.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            return { ok: true, text: say('store.supplier.paid', 'تم. {value} اتدفعت لـ{name} واتسجلت في الخزينة. الباقي {left}.', { value: moneyText(value), name: supplier.name, left: moneyText(owed - value) }) };
        },

        // ---------- staff and payroll ----------

        addStaff(input: { name: string; phone: string; job: string; salary: number; shiftStart: string; shiftEnd: string }): Result {
            if (!can(role, 'staff.manage')) return deny('staff.manage', say('act.add_staff', 'إضافة موظف'));
            if (input.name.trim().length < 2) return { ok: false, text: say('store.err.staff_name', 'اكتب اسم الموظف.') };
            const salary = money(input.salary);
            // صفر مسموح: مندوب بالعمولة مالوش راتب شهري، والسيرفر بقى بيقبل >= 0.
            if (!Number.isFinite(salary) || salary < 0) return { ok: false, text: say('store.err.salary', 'الراتب ما ينفعش يكون بالسالب.') };
            if (parseClock(input.shiftStart) === null || parseClock(input.shiftEnd) === null) return { ok: false, text: say('store.err.shift_shape', 'وقت الشيفت لازم يكون بالشكل ١٠:٠٠.') };
            const staff: Staff = {
                id: id('st'),
                name: input.name.trim(),
                phone: normalizePhone(input.phone),
                job: input.job.trim() || 'موظف',
                salary,
                shiftStart: input.shiftStart,
                shiftEnd: input.shiftEnd,
                open: 0,
                createdAt: Date.now(),
                active: true,
            };
            saveOps({ people: fitPeople({ ...ops.people, staff: [...ops.people.staff, staff] }) });
            // الموظف على السيرفر: صف واحد بيتعمل هناك (أو بيتربط بموظف موجود
            // بنفس الرقم)، وبعدها المرتب والوظيفة والشيفت بيتكتبوا عليه كقيم.
            // الـpatch لازم يبقى مليان: موظف موجود على السيرفر بمرتب صفر كان
            // بيرجع «اترفع» والمرتب مايتكتبش عليه خالص.
            const queued = linkedShop()
                ? queueStaffSave({
                      staff: { id: staff.id, name: staff.name, phone: staff.phone, job: staff.job, salary: staff.salary, shiftStart: staff.shiftStart, shiftEnd: staff.shiftEnd, active: staff.active },
                      patch: { job: staff.job, salary: staff.salary, shiftStart: staff.shiftStart, shiftEnd: staff.shiftEnd, active: staff.active },
                  })
                : false;
            return localOnly(
                { ok: true, ref: staff.id, text: say('store.staff.added', 'تم. {name} اتضاف بمرتب {salary} وشيفت {from}–{to}.', { name: staff.name, salary: moneyText(salary), from: staff.shiftStart, to: staff.shiftEnd }) },
                queued,
                'store.staff.queued',
                'الموظف اتحفظ على الجهاز، وهيتسجل على السيرفر أول ما النت يرجع.',
            );
        },

        setSalary(staffId: string, salary: number): Result {
            if (!can(role, 'staff.manage')) return deny('staff.manage', say('act.salary', 'تعديل الراتب'));
            const value = money(salary);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.salary', 'اكتب الراتب.') };
            const person = people.staff.find((item) => item.id === staffId);
            saveOps({ people: { ...ops.people, staff: ops.people.staff.map((item) => (item.id === staffId ? { ...item, salary: value } : item)) } });
            const queued = person && linkedShop()
                ? queueStaffSave({
                      staff: { id: person.id, name: person.name, phone: person.phone, job: person.job, shiftStart: person.shiftStart, shiftEnd: person.shiftEnd, active: person.active },
                      patch: { salary: value },
                  })
                : false;
            return localOnly({ ok: true, text: say('store.staff.salary_set', 'الراتب بقى {value}.', { value: moneyText(value) }) }, queued, 'store.staff.salary_queued', 'المرتب اتحفظ على الجهاز، وهيتكتب على السيرفر أول ما النت يرجع.');
        },

        payAdvance(staffId: string, amount: number, note: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', say('act.advance', 'قبض سلفة'));
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            const value = money(amount);
            if (cloudBooks && staff.salaryKnown === false) return { ok: false, text: say('books.salary_unknown', 'المرتب الأساسي مش متسجل على الجهاز ده، فالحساب ده مش متاح.') };
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.advance_amount', 'اكتب مبلغ السلفة.') };
            if (value > staff.salary) return { ok: false, text: say('store.err.advance_over', 'السلفة أكبر من الراتب ({salary}).', { salary: moneyText(staff.salary) }) };
            const month = monthKey(Date.now());
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'advance', amount: value, note: `سلفة ${staff.name}`, by: me.name };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'advance', amount: value, at: cash.at, month, note: note.trim() || 'سلفة', by: me.name, cashRef: cash.id };
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'staff_doc', row: { ...doc, cashRef: undefined }, staff: staffKey(staff) }) : bookUnavailable();
            cash.ref = doc.id;
            saveOps({
                people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            const nextPeople = { ...ops.people, docs: [doc, ...ops.people.docs] };
            return { ok: true, text: say('store.staff.advance', 'تم. سلفة {value} لـ{name}. الباقي من الشهر ده {left}.', { value: moneyText(value), name: staff.name, left: moneyText(staff.salary - advancesInMonth(nextPeople, staffId, month)) }) };
        },

        paySalary(staffId: string, month: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', say('act.pay_salary', 'قبض راتب'));
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            if (cloudBooks && staff.salaryKnown === false) return { ok: false, text: say('books.salary_unknown', 'المرتب الأساسي مش متسجل على الجهاز ده، فالحساب ده مش متاح.') };
            const net = netSalary(people, staff, month);
            if (net <= 0) return { ok: false, text: say('store.err.nothing_left', 'مفيش متبقي لـ{name} في الشهر ده. الراتب {salary} والسلف والمدفوع اتخصموا.', { name: staff.name, salary: moneyText(staff.salary) }) };
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'salary', amount: net, note: `راتب ${staff.name}`, by: me.name };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'salary', amount: net, at: cash.at, month, note: `راتب ${month}`, by: me.name, cashRef: cash.id };
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'staff_doc', row: { ...doc, cashRef: undefined }, staff: staffKey(staff) }) : bookUnavailable();
            cash.ref = doc.id;
            saveOps({
                people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            return { ok: true, text: say('store.staff.paid', 'تم. {value} اتدفعوا لـ{name} واتسجلوا في الخزينة.', { value: moneyText(net), name: staff.name }) };
        },

        addDeduction(staffId: string, amount: number, note: string, month: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', say('act.deduction', 'خصم على الموظف'));
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            const value = money(amount);
            if (cloudBooks && staff.salaryKnown === false) return { ok: false, text: say('books.salary_unknown', 'المرتب الأساسي مش متسجل على الجهاز ده، فالحساب ده مش متاح.') };
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: say('store.err.deduction_amount', 'اكتب مبلغ الخصم.') };
            if (value > staff.salary) return { ok: false, text: say('store.err.deduction_over', 'الخصم أكبر من الراتب ({salary}).', { salary: moneyText(staff.salary) }) };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'deduction', amount: value, at: Date.now(), month, note: note.trim() || 'خصم', by: me.name };
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'staff_doc', row: doc, staff: staffKey(staff) }) : bookUnavailable();
            saveOps({ people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }) });
            const left = netSalary({ ...ops.people, docs: [doc, ...ops.people.docs] }, staff, month);
            return { ok: true, text: say('store.staff.deduction', 'اتسجل خصم {value} على {name}. المتبقي في الشهر {left}. الخصم مش بيطلع فلوس من الخزينة، بيقلل المتبقي بس.', { value: moneyText(value), name: staff.name, left: moneyText(left) }) };
        },

        // ---------- attendance ----------

        punchIn(staffId: string): Result {
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            if (!can(role, 'attendance.all') && (cloudBooks ? book?.mineStaffId !== staff.id : staff.phone !== me.phone)) return { ok: false, text: say('store.err.own_punch_in', 'إنت بتسجل حضورك إنت بس.') };
            const day = dayKey(Date.now());
            const existing = pendingPunch(staffId, day) || punchOf(people, staffId, day);
            if (existing) return { ok: false, text: say('store.err.punch_exists', '{name} مسجل حضور النهاردة الساعة {time}.', { name: staff.name.split(' ')[0], time: clock(existing.i) }) };
            const now = minutesOfDay(Date.now());
            const punch: Punch = { id: id('pn'), s: staffId, d: day, i: now, o: null, by: me.name };
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'punch', row: punch, staff: staffKey(staff), mode: 'in' }) : bookUnavailable();
            saveOps({ people: fitPeople({ ...ops.people, punches: [punch, ...ops.people.punches] }) });
            const start = parseClock(staff.shiftStart);
            const late = start === null ? 0 : Math.max(0, now - start);
            const clockText = `${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`;
            return {
                ok: true,
                text: late > 0
                    ? say('store.punch.in_late', 'تم تسجيل حضور {name} الساعة {time}، متأخر {late} دقيقة عن الشيفت.', { name: staff.name.split(' ')[0], time: clockText, late: num(late) })
                    : say('store.punch.in', 'تم تسجيل حضور {name} الساعة {time}، في ميعاد الشيفت.', { name: staff.name.split(' ')[0], time: clockText }),
            };
        },

        punchOut(staffId: string): Result {
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            if (!can(role, 'attendance.all') && (cloudBooks ? book?.mineStaffId !== staff.id : staff.phone !== me.phone)) return { ok: false, text: say('store.err.own_punch_out', 'إنت بتسجل انصرافك إنت بس.') };
            const day = dayKey(Date.now());
            const existing = pendingPunch(staffId, day) || punchOf(people, staffId, day);
            if (!existing) return { ok: false, text: say('store.err.no_punch_out', '{name} مسجلش حضور النهاردة، فمفيش انصراف.', { name: staff.name.split(' ')[0] }) };
            if (existing.o !== null) return { ok: false, text: say('store.err.punch_out_exists', 'الانصراف متسجل بالفعل النهاردة.') };
            const now = minutesOfDay(Date.now());
            if (now <= existing.i) return { ok: false, text: say('store.err.punch_order', 'وقت الانصراف لازم يكون بعد الحضور. لو الشيفت بيخلص بعد نص الليل، عدّل الوقت من كشف الحضور.') };
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'punch', row: { ...existing, o: now, by: me.name }, staff: staffKey(staff), mode: 'out' }) : bookUnavailable();
            saveOps({ people: fitPeople({ ...ops.people, punches: ops.people.punches.map((punch) => (punch.id === existing.id ? { ...punch, o: now, by: me.name } : punch)) }) });
            const end = parseClock(staff.shiftEnd);
            const overtime = end === null ? 0 : Math.max(0, now - end);
            return {
                ok: true,
                text: say('store.punch.out', 'تم تسجيل انصراف {name}. اشتغل {hours} ساعة و{minutes} دقيقة{extra}.', {
                    name: staff.name.split(' ')[0],
                    hours: num(Math.floor((now - existing.i) / 60)),
                    minutes: num((now - existing.i) % 60),
                    extra: overtime > 0 ? say('store.punch.overtime', '، منهم {minutes} دقيقة إضافي', { minutes: num(overtime) }) : '',
                }),
            };
        },

        setPunch(staffId: string, day: string, inText: string, outText: string): Result {
            if (!can(role, 'attendance.manage')) return deny('attendance.manage', say('act.attendance_edit', 'تعديل حضور'));
            const staff = people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: say('store.err.staff_missing', 'الموظف مش موجود.') };
            const inMin = parseClock(inText);
            const outMin = outText.trim() ? parseClock(outText) : null;
            if (inMin === null) return { ok: false, text: say('store.err.in_shape', 'وقت الحضور لازم يكون بالشكل ١٠:١٥.') };
            if (outText.trim() && outMin === null) return { ok: false, text: say('store.err.out_shape', 'وقت الانصراف لازم يكون بالشكل ١٩:٣٠.') };
            if (outMin !== null && outMin <= inMin) return { ok: false, text: say('store.err.punch_order_short', 'الانصراف لازم يكون بعد الحضور.') };
            const existing = punchOf(people, staffId, day);
            if (cloudBooks) return book && backed(staff) ? queueBook({ type: 'punch', row: { id: existing?.id || id('pn'), s: staffId, d: day, i: inMin, o: outMin, by: me.name }, staff: staffKey(staff), mode: 'edit' }) : bookUnavailable();
            const punches = existing
                ? ops.people.punches.map((punch) => (punch.id === existing.id ? { ...punch, i: inMin, o: outMin, by: me.name } : punch))
                : [{ id: id('pn'), s: staffId, d: day, i: inMin, o: outMin, by: me.name }, ...ops.people.punches];
            saveOps({ people: fitPeople({ ...ops.people, punches }) });
            return { ok: true, text: say('store.punch.edited', 'تم تعديل حضور {name} يوم {day}.', { name: staff.name.split(' ')[0], day }) };
        },

        // ---------- stock ----------

        addItem(input: { name: string; sku: string; qty: number; cost: number; price: number; minQty: number; supplierId?: string; barcode?: string; shelf?: string; unit?: string }): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', say('act.add_item', 'إضافة صنف'));
            if (input.name.trim().length < 2) return { ok: false, text: say('store.err.item_name', 'اكتب اسم الصنف.') };
            const cost = money(input.cost);
            const price = money(input.price);
            const qty = Math.round(input.qty);
            if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(price) || price <= 0) return { ok: false, text: say('store.err.cost_price', 'اكتب تكلفة وسعر بيع صح.') };
            if (!Number.isFinite(qty) || qty < 0) return { ok: false, text: say('store.err.qty_valid', 'اكتب كمية صح.') };
            const item: Item = {
                id: id('it'),
                name: input.name.trim(),
                sku: input.sku.trim().toUpperCase(),
                qty,
                cost,
                price,
                minQty: Math.max(0, Math.round(input.minQty)),
                createdAt: Date.now(),
                supplierId: input.supplierId || undefined,
                barcode: input.barcode ? input.barcode.trim() : undefined,
                shelf: input.shelf ? input.shelf.trim() : undefined,
                unit: input.unit ? input.unit.trim() : undefined,
            };
            const moves = qty > 0 ? [{ id: id('mv'), it: item.id, at: Date.now(), q: qty, r: 'رصيد افتتاحي', by: me.name } as Move] : [];
            saveOps({ stock: fitStock({ ...ops.stock, items: [item, ...ops.stock.items], moves: [...moves, ...ops.stock.moves] }) });
            // الصنف على السيرفر من نفس الطابور: معرّف الصنف بيتولد هنا وبيتبعت
            // كـp_id، فإعادة الرفع بترجّع نفس الصنف مش صنف تاني.
            const queued = linkedShop()
                ? queueItemCreate({ localId: item.id, serverId: newSaleId(), name: item.name, price, qty, sku: item.sku, minQty: item.minQty })
                : false;
            return localOnly(
                { ok: true, ref: item.id, text: say('store.item.added', 'تم. {name} اتضاف بكمية {qty} وتكلفة {cost}.', { name: item.name, qty: num(qty), cost: moneyText(cost) }) },
                queued,
                'store.item.queued',
                'الصنف اتحفظ على الجهاز، وهيتضاف للسيرفر أول ما النت يرجع.',
            );
        },

        buyStock(itemId: string, qty: number, cost: number, note: string): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', say('act.stock_buy', 'شراء مخزون'));
            const item = ops.stock.items.find((row) => row.id === itemId);
            if (!item) return { ok: false, text: say('store.err.item_missing', 'الصنف مش موجود.') };
            const count = Math.round(qty);
            const unit = money(cost);
            if (!Number.isFinite(count) || count <= 0) return { ok: false, text: say('store.err.qty_positive', 'اكتب كمية أكبر من صفر.') };
            if (!Number.isFinite(unit) || unit <= 0) return { ok: false, text: say('store.err.unit_cost', 'اكتب تكلفة الوحدة.') };
            const total = money(count * unit);
            const move: Move = { id: id('mv'), it: itemId, at: Date.now(), q: count, r: 'شراء', by: me.name };
            const cash: CashEntry = { id: id('cx'), at: move.at, kind: 'purchase', amount: total, note: `شراء ${count} × ${item.name}${note.trim() ? ` — ${note.trim()}` : ''}`, by: me.name, ref: move.id };
            saveOps({
                stock: fitStock({ ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, qty: row.qty + count, cost: unit } : row)), moves: [move, ...ops.stock.moves] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            // الشراء بيدخل الطابور مرتين: حركة المخزون، وفلوس خرجت من الخزينة.
            // الخزينة الأول عشان الفلوس تتسجل حتى لو الحركة اترفضت.
            const queued = linkedShop()
                ? queueCashRow({ shopId: linkedShop() || '', kind: 'purchase', amount: -total, note: cash.note, localId: cash.id, at: cash.at }) &&
                  queueStockMove({
                      local: { id: item.id, name: item.name, sku: item.sku, price: item.price, minQty: item.minQty },
                      beforeQty: item.qty,
                      delta: count,
                      source: 'purchase',
                      reason: note.trim() || undefined,
                      occurredAt: move.at,
                      itemId: newSaleId(),
                  })
                : false;
            return localOnly(
                { ok: true, text: say('store.item.bought', 'تم. {count} × {name} اتضافوا للمخزون، و{total} خرجوا من الخزينة. الكمية بقت {left}.', { count: num(count), name: item.name, total: moneyText(total), left: num(item.qty + count) }) },
                queued,
                'store.item.bought_queued',
                'الحركة والفلوس اتحفظوا على الجهاز، وهيتسجلوا على السيرفر أول ما النت يرجع.',
            );
        },

        takeStock(itemId: string, qty: number, reason: string): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', say('act.stock_take', 'صرف من المخزون'));
            const item = ops.stock.items.find((row) => row.id === itemId);
            if (!item) return { ok: false, text: say('store.err.item_missing', 'الصنف مش موجود.') };
            const count = Math.round(qty);
            if (!Number.isFinite(count) || count <= 0) return { ok: false, text: say('store.err.qty_positive', 'اكتب كمية أكبر من صفر.') };
            if (count > item.qty) return { ok: false, text: say('store.err.qty_short', 'المتاح {qty} بس.', { qty: num(item.qty) }) };
            const move: Move = { id: id('mv'), it: itemId, at: Date.now(), q: -count, r: reason.trim() || 'صرف', by: me.name };
            saveOps({ stock: fitStock({ ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, qty: row.qty - count } : row)), moves: [move, ...ops.stock.moves] }) });
            const queued = linkedShop()
                ? queueStockMove({
                      local: { id: item.id, name: item.name, sku: item.sku, price: item.price, minQty: item.minQty },
                      beforeQty: item.qty,
                      delta: -count,
                      source: 'adjust',
                      reason: move.r,
                      occurredAt: move.at,
                      itemId: newSaleId(),
                  })
                : false;
            return localOnly(
                { ok: true, text: say('store.item.taken', 'تم. {count} من {name} خرجوا من المخزون ({reason}). الباقي {left}.', { count: num(count), name: item.name, reason: move.r, left: num(item.qty - count) }) },
                queued,
                'store.item.taken_queued',
                'الحركة اتحفظت على الجهاز، وهتتسجل على السيرفر أول ما النت يرجع.',
            );
        },

        setItem(itemId: string, patch: Partial<Item>): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', say('act.edit_item', 'تعديل صنف'));
            const before = ops.stock.items.find((row) => row.id === itemId);
            saveOps({ stock: { ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, ...patch } : row)) } });
            // اللي على السيرفر من الصنف: الاسم والسعر وحد التنبيه. الباقي (الرف،
            // المورد، التكلفة) على الجهاز بس.
            const serverPatch: { name?: string; price?: number; minQty?: number } = {};
            if (patch.name !== undefined) serverPatch.name = patch.name;
            if (patch.price !== undefined) serverPatch.price = money(patch.price);
            if (patch.minQty !== undefined) serverPatch.minQty = Math.max(0, Math.round(patch.minQty));
            const queued = before && linkedShop() && Object.keys(serverPatch).length > 0
                ? queueItemPatch({ local: { id: before.id, name: before.name, sku: before.sku, price: before.price, qty: before.qty, minQty: before.minQty }, patch: serverPatch })
                : false;
            return localOnly({ ok: true, text: say('store.item.edited', 'تم تعديل الصنف.') }, queued, 'store.item.edited_queued', 'التعديل اتحفظ على الجهاز، وهيتكتب على السيرفر أول ما النت يرجع.');
        },
    };
}
