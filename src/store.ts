import type { SelfTest } from './lib/hash';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64 } from './lib/hash';
import type { Account, Balance, Customer, Entry, Role, Shop, ShopData } from './lib/model';
import { CUSTOMER_LIMIT, balanceOf, codeFor, entryText, formatDay, id, invoiceKey, normalizePhone, pointsFor, pointsLabel, roleLabel, seedShopData, stampFor, stampsLabel, validPhone } from './lib/model';
import type { Action } from './lib/perms';
import { can } from './lib/perms';
import {
    advancesInMonth,
    cashBalance,
    deductionsInMonth,
    egp,
    fitCash,
    fitFront,
    fitPartners,
    fitPeople,
    fitStock,
    invoiceLabel,
    invoiceTotals,
    minutesOfDay,
    monthKey,
    netSalary,
    nextInvoiceNumber,
    openShift as currentShift,
    parseClock,
    PAY_LABEL,
    punchOf,
    shiftTotals,
    signedAmount,
    supplierOwed,
} from './lib/ops';
import { NOTE_CAP } from './lib/ops';
import { linkedShop, sendSaleInBackground } from './lib/sync';
import { liveSession } from './lib/supabase';
import type { CashEntry, CashKind, Invoice, InvoiceLine, Item, MessageLog, Move, Note, NoteTarget, Ops, PayMethod, Punch, Shift, Staff, StaffDoc, Supplier, SupplierDoc } from './lib/ops';
import { dayKey } from './lib/model';
import type { Result } from './ui';

export type Store = {
    me: Account;
    role: Role;
    data: ShopData;
    accounts: Account[];
    selfTest: SelfTest | null;
    storage: { ready: boolean; message?: string };
    ops: Ops;
    can: (action: Action) => boolean;

    balance: (customerId: string) => Balance;
    award: (customerId: string, amount: number) => Result;
    sell: (input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string }) => Result;
    voidInvoice: (invoiceId: string, reason: string) => Result;
    redeem: (customerId: string, rewardId: string) => Result;
    undoEntry: (entryId: string) => Result;
    addNote: (input: { text: string; target: NoteTarget; ref?: string; refName?: string; due?: number; visibility: 'owner' | 'cashier' }) => Result;
    setNoteDone: (noteId: string, done: boolean) => Result;
    snoozeNote: (noteId: string, days: number) => Result;
    deleteNote: (noteId: string) => Result;
    notesFor: (target: NoteTarget, ref?: string) => Note[];
    addCustomer: (name: string, phone: string, consent: boolean, extra?: { birthday?: string; notes?: string; tags?: string[] }) => Result;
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
    saveData: (next: ShopData) => void;
    saveOps: (patch: Partial<Ops>) => void;
    addAccountRow: (account: Account) => void;
    onLogout: () => void;
    onDeleteShop: () => void;
};

const money = (value: number): number => Math.round(value * 100) / 100;

export function makeStore(args: StoreArgs): Store {
    const { me, data, accounts, selfTest, storage, ops, saveData, saveOps, onLogout, onDeleteShop } = args;
    const shop = data.shop;
    const role = me.role;
    const deny = (action: Action, what: string): Result => ({ ok: false, text: `مش من صلاحيتك: ${what}. الحساب ده ${roleLabel(role)}.` });

    const balance = (customerId: string): Balance => balanceOf(data.carry, data.ledger, customerId);

    const pushCash = (entry: CashEntry) => {
        saveOps({ cash: fitCash({ ...ops.cash, entries: [entry, ...ops.cash.entries] }) });
    };

    // One sale, written once: the receipt, the loyalty entry when the customer
    // has a card, the cash row, and the stock it took off the shelf. Every report
    // reads these same rows, so a receipt and the cash box cannot disagree.
    function sellRow(input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string }): Result {
        if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'تسجيل فاتورة');
        const lines = input.lines
            .map((line) => ({ ...line, name: line.name.trim(), qty: Math.max(0, Math.round(line.qty)), price: money(line.price) }))
            .filter((line) => line.name.length > 0 && line.qty > 0);
        if (lines.length === 0) return { ok: false, text: 'ضيف صنف واحد على الأقل للفاتورة.' };
        for (const line of lines) {
            if (!line.itemId) continue;
            const item = ops.stock.items.find((row) => row.id === line.itemId);
            if (!item) return { ok: false, text: 'فيه صنف في الفاتورة مش موجود في المخزون.' };
            const need = lines.filter((row) => row.itemId === line.itemId).reduce((sum, row) => sum + row.qty, 0);
            if (need > item.qty) return { ok: false, text: `المتاح من ${item.name} ${item.qty} بس.` };
        }
        const totals = invoiceTotals(lines, input.discount || 0);
        if (totals.total <= 0) return { ok: false, text: 'إجمالي الفاتورة لازم يكون أكبر من صفر.' };
        const customer = input.customerId ? data.customers.find((item) => item.id === input.customerId) || null : null;
        if (input.customerId && !customer) return { ok: false, text: 'العميل مش موجود.' };
        const points = pointsFor(totals.total, shop);
        const stamps = stampFor(totals.total, shop);
        if (customer && points <= 0 && stamps <= 0) {
            return { ok: false, text: `الفاتورة دي أقل من ${shop.pointsPerEgp} جنيه، فمش هتاخد نقطة ولا ختم. تقدر تسجلها كفاتورة زائر من غير كارت.` };
        }
        if (customer) {
            const duplicate = data.ledger.find(
                (entry) => entry.customerId === customer.id && entry.kind === 'earn' && entry.key === invoiceKey(customer.id, totals.total) && Date.now() - entry.at < 90000,
            );
            if (duplicate) {
                return { ok: false, text: 'الفاتورة دي متسجلة قبل كده من أقل من دقيقة ونص، فمش هتتسجل مرتين. لو دي فاتورة تانية بنفس المبلغ، استنى دقيقة ونص.' };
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
            number: nextInvoiceNumber(ops.front.invoices),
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

        if (entry) saveData({ ...data, ledger: [entry, ...data.ledger] });
        saveOps({
            cash: fitCash({ ...ops.cash, entries: [cashRow, ...ops.cash.entries] }),
            stock,
            front: fitFront({ ...ops.front, invoices: [invoice, ...ops.front.invoices] }),
        });

        // The server's copy of this sale, when this device is linked to a shop on
        // the server. The receipt is already written here, so nothing waits on the
        // network: the request goes into a queue first (with its own id, so a retry
        // cannot make a second sale) and is sent in the background. A failure
        // leaves it waiting, visible on the server screen, never lost.
        const linked = linkedShop();
        if (linked) {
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
                paid: invoice.total,
            };
            void (async () => {
                const session = await liveSession();
                if (session) sendSaleInBackground(session, sale);
            })();
        }

        const receipt = `فاتورة ${invoiceLabel(invoice)} بـ ${egp(totals.total)} ج.م (${PAY_LABEL[input.method]}).`;
        if (!entry || !customer) return { ok: true, ref: invoice.id, text: `${receipt} زائر من غير كارت، فمفيش نقاط، والفاتورة اتسجلت في الخزينة.` };
        const next = balanceOf(data.carry, [entry, ...data.ledger], customer.id);
        const first = customer.name.split(' ')[0];
        const milestone = next.stamps > 0 && next.stamps % shop.stampsForFree === 0;
        return {
            ok: true,
            ref: invoice.id,
            text: milestone
                ? `${receipt} ${first} بقى عنده ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}، وكمّل ${shop.stampsForFree} أختام: ${data.rewards.find((reward) => reward.costStamps > 0)?.name || 'مكافأة'} جاهزة.`
                : `${receipt} ${first} بقى عنده ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}.`,
        };
    }

    // A voided receipt: the points come back, the money is reversed in the cash
    // box, and the goods return to the shelf. Nothing is deleted, so the day's
    // report still shows the receipt and its reversal.
    function voidInvoiceRow(invoice: Invoice, reason: string): Result {
        if (invoice.voidedAt) return { ok: false, text: 'الفاتورة دي ملغية أصلاً.' };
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
                invoices: ops.front.invoices.map((row) => (row.id === invoice.id ? { ...row, voidedAt: at, voidedBy: me.name, voidReason: reason } : row)),
            }),
        });
        return {
            ok: true,
            text: `اتلغت ${invoiceLabel(invoice)} (${egp(invoice.total)} ج.م). النقاط رجعت، والفلوس اتعملت حركة عكسية في الخزينة، والبضاعة رجعت للمخزون.`,
        };
    }

    return {
        me,
        role,
        data,
        accounts,
        selfTest,
        storage,
        ops,
        can: (action: Action) => can(role, action),

        // ---------- loyalty ----------

        balance,

        // The quick sale: a customer and one amount. It writes the same receipt as
        // the itemised screen, with a single line.
        award(customerId: string, amount: number): Result {
            return sellRow({ customerId, lines: [{ name: 'فاتورة كاشير', qty: 1, price: money(amount) }], discount: 0, method: 'cash' });
        },

        sell(input: { customerId?: string | null; lines: InvoiceLine[]; discount: number; method: PayMethod; note?: string }): Result {
            return sellRow(input);
        },

        voidInvoice(invoiceId: string, reason: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'إلغاء فاتورة');
            const invoice = ops.front.invoices.find((row) => row.id === invoiceId);
            if (!invoice) return { ok: false, text: 'الفاتورة دي مش موجودة.' };
            if (invoice.voidedAt) return { ok: false, text: 'الفاتورة دي ملغية أصلاً.' };
            const young = Date.now() - invoice.at < 900000;
            const sameDay = dayKey(invoice.at) === dayKey(Date.now());
            if (!young && !(sameDay && can(role, 'cash.undo'))) {
                return { ok: false, text: 'فات أكتر من ربع ساعة على الفاتورة، وإلغاء فواتير اليوم كله من صلاحية صاحب المحل بس.' };
            }
            if (!reason.trim()) return { ok: false, text: 'اكتب سبب الإلغاء، عشان يفضل مكتوب في الفاتورة.' };
            return voidInvoiceRow(invoice, reason.trim());
        },

        redeem(customerId: string, rewardId: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'استبدال مكافأة');
            const reward = data.rewards.find((item) => item.id === rewardId);
            if (!reward) return { ok: false, text: 'المكافأة دي مش موجودة.' };
            const current = balance(customerId);
            if (reward.costStamps > 0 && current.stamps < reward.costStamps) return { ok: false, text: 'الأختام مش كفاية.' };
            if (reward.costPoints > 0 && current.points < reward.costPoints) return { ok: false, text: 'النقاط مش كفاية.' };
            const duplicate = data.ledger.find(
                (entry) => entry.customerId === customerId && entry.kind === 'redeem' && entry.reward === reward.id && Date.now() - entry.at < 120000,
            );
            if (duplicate) return { ok: false, text: 'المكافأة دي اتخصمت من دقيقتين. لو العميل عايزها تاني، استنى دقيقتين.' };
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
            return { ok: true, ref: entry.id, text: `تم استبدال «${reward.name}». الباقي: ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}.` };
        },

        undoEntry(entryId: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'تراجع عن حركة');
            const entry = data.ledger.find((item) => item.id === entryId);
            if (!entry) return { ok: false, text: 'الحركة دي مش موجودة في الدفتر.' };
            if (entry.kind === 'undo') return { ok: false, text: 'الحركة دي ملغية أصلاً.' };
            if (Date.now() - entry.at > 900000) return { ok: false, text: 'فات أكتر من ربع ساعة على الحركة، فمش هتتلغي من هنا.' };
            const already = data.ledger.find((item) => item.kind === 'undo' && item.key === `undo:${entry.id}`);
            if (already) return { ok: false, text: 'الحركة دي اتلغت قبل كده.' };
            // A sale now has a receipt behind it, so reversing it goes through the
            // receipt: points, cash and stock come back together.
            const invoice = ops.front.invoices.find((row) => row.entryId === entry.id && !row.voidedAt);
            if (invoice) return voidInvoiceRow(invoice, 'تراجع من الكاشير');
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
            return { ok: true, text: `اتلغت: ${entryText(entry)}. الحركة العكسية اتكتبت في الدفتر، والأصل باقي مكانه.` };
        },

        // Notes: one list for the whole shop, filtered by what it hangs on. The
        // cap is checked here and refused out loud rather than trimming the
        // oldest note in the background.
        addNote(input): Result {
            const text = input.text.trim();
            if (text.length < 2) return { ok: false, text: 'اكتب الملاحظة الأول.' };
            const notes = ops.front.notes || [];
            if (notes.length >= NOTE_CAP) return { ok: false, text: `الجهاز بيشيل ${NOTE_CAP} ملاحظة. امسح ملاحظة قديمة الأول، ومفيش حاجة بتتشال لوحدها.` };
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
            return { ok: true, text: 'الملاحظة اتحفظت.' };
        },
        setNoteDone(noteId: string, done: boolean): Result {
            const notes = (ops.front.notes || []).map((note) => (note.id === noteId ? { ...note, done: done ? Date.now() : undefined, snoozeUntil: undefined } : note));
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: done ? 'اتقفلت.' : 'رجعت مفتوحة.' };
        },
        snoozeNote(noteId: string, days: number): Result {
            const until = Date.now() + days * 86400000;
            const notes = (ops.front.notes || []).map((note) => (note.id === noteId ? { ...note, snoozeUntil: until } : note));
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: `هترجع بعد ${days} يوم.` };
        },
        deleteNote(noteId: string): Result {
            const notes = (ops.front.notes || []).filter((note) => note.id !== noteId);
            saveOps({ front: fitFront({ ...ops.front, notes }) });
            return { ok: true, text: 'الملاحظة اتشالت.' };
        },
        notesFor(target: NoteTarget, ref?: string): Note[] {
            return (ops.front.notes || []).filter((note) => {
                if (note.target !== target) return false;
                if (ref !== undefined && note.ref !== ref) return false;
                if (note.done) return false;
                return true;
            });
        },
        addCustomer(name: string, phone: string, consent: boolean, extra?: { birthday?: string; notes?: string; tags?: string[] }): Result {
            if (!can(role, 'loyalty.customers')) return deny('loyalty.customers', 'إضافة عميل');
            if (name.trim().length < 2) return { ok: false, text: 'اكتب اسم العميل.' };
            if (!validPhone(phone)) return { ok: false, text: 'الرقم لازم يكون موبايل مصري صح، زي 01012345678.' };
            if (data.customers.length >= CUSTOMER_LIMIT) return { ok: false, text: `النسخة دي بتشيل ${CUSTOMER_LIMIT} عميل. امسح عميل قديم أو استخدم النسخة اللي على سيرفر.` };
            const normalized = normalizePhone(phone);
            if (data.customers.some((item) => item.phone === normalized)) return { ok: false, text: 'الرقم ده متسجل لعميل تاني عندك.' };
            const birthday = extra && extra.birthday ? extra.birthday.trim() : '';
            if (birthday && !/^(\d{4}-)?\d{1,2}-\d{1,2}$/.test(birthday)) return { ok: false, text: 'تاريخ الميلاد بالشكل 14-03 أو 1997-03-14.' };
            const customerId = id('c');
            const customer: Customer = {
                id: customerId,
                name: name.trim(),
                phone: normalized,
                code: codeFor(customerId + normalized),
                consent,
                createdAt: Date.now(),
                birthday: birthday || undefined,
                notes: extra && extra.notes ? extra.notes.trim() || undefined : undefined,
                tags: extra && extra.tags ? extra.tags.filter((tag) => tag.trim().length > 0) : undefined,
            };
            saveData({ ...data, customers: [customer, ...data.customers] });
            return { ok: true, ref: customer.id, text: `تم. ${customer.name} اتضاف بكود ${customer.code}.` };
        },

        setCustomerInfo(customerId: string, patch: Partial<Customer>): Result {
            if (!can(role, 'loyalty.customers')) return deny('loyalty.customers', 'تعديل بيانات العميل');
            const customer = data.customers.find((row) => row.id === customerId);
            if (!customer) return { ok: false, text: 'العميل مش موجود.' };
            const next: Customer = { ...customer, ...patch };
            if (patch.name !== undefined) {
                if (patch.name.trim().length < 2) return { ok: false, text: 'اكتب اسم العميل.' };
                next.name = patch.name.trim();
            }
            if (patch.birthday !== undefined) {
                const text = patch.birthday.trim();
                if (text && !/^(\d{4}-)?\d{1,2}-\d{1,2}$/.test(text)) return { ok: false, text: 'تاريخ الميلاد بالشكل 14-03 أو 1997-03-14.' };
                next.birthday = text || undefined;
            }
            if (patch.phone !== undefined) {
                if (!validPhone(patch.phone)) return { ok: false, text: 'الرقم لازم يكون موبايل مصري صح.' };
                const normalized = normalizePhone(patch.phone);
                if (data.customers.some((row) => row.id !== customerId && row.phone === normalized)) return { ok: false, text: 'الرقم ده متسجل لعميل تاني عندك.' };
                next.phone = normalized;
            }
            if (patch.notes !== undefined) next.notes = patch.notes.trim() || undefined;
            if (patch.address !== undefined) next.address = patch.address.trim() || undefined;
            if (patch.tags !== undefined) next.tags = patch.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
            saveData({ ...data, customers: data.customers.map((row) => (row.id === customerId ? next : row)) });
            return { ok: true, text: 'اتحفظت بيانات العميل.' };
        },

        // ---------- the counter ----------

        openShift(float: number): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'فتح وردية');
            if (currentShift(ops.front)) return { ok: false, text: 'فيه وردية مفتوحة بالفعل. اقفلها الأول، وبعدها افتح واحدة جديدة.' };
            const value = money(float);
            if (!Number.isFinite(value) || value < 0) return { ok: false, text: 'اكتب الفكة اللي في الدرج الأول.' };
            const shift: Shift = { id: id('sh'), openedAt: Date.now(), openedBy: me.name, openingFloat: value };
            saveOps({ front: fitFront({ ...ops.front, shifts: [shift, ...ops.front.shifts] }) });
            return { ok: true, text: `الوردية فتحت بفكة ${egp(value)} ج.م. كل فاتورة وحركة من دلوقتي بتتحسب عليها.` };
        },

        closeShift(counted: number, note: string): Result {
            if (!can(role, 'loyalty.cashier')) return deny('loyalty.cashier', 'تقفيل وردية');
            const shift = currentShift(ops.front);
            if (!shift) return { ok: false, text: 'مفيش وردية مفتوحة تقفلها.' };
            const value = money(counted);
            if (!Number.isFinite(value) || value < 0) return { ok: false, text: 'اكتب المبلغ اللي عدّيته في الدرج.' };
            const totals = shiftTotals(ops.cash, shift);
            const closed: Shift = { ...shift, closedAt: Date.now(), closedBy: me.name, counted: value, expected: totals.expected, note: note.trim() };
            saveOps({ front: fitFront({ ...ops.front, shifts: ops.front.shifts.map((row) => (row.id === shift.id ? closed : row)) }) });
            const diff = Math.round((value - totals.expected) * 100) / 100;
            if (diff === 0) return { ok: true, text: `الوردية اتقفلت متطابقة: ${egp(value)} ج.م في الدرج زي المتوقع بالظبط.` };
            return {
                ok: true,
                text: diff > 0 ? `الوردية اتقفلت بزيادة ${egp(diff)} ج.م عن المتوقع (${egp(totals.expected)} ج.م).` : `الوردية اتقفلت بعجز ${egp(-diff)} ج.م عن المتوقع (${egp(totals.expected)} ج.م).`,
            };
        },

        logMessages(input: { templateId: string; label: string; customerIds: string[]; text: string }): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', 'تجهيز رسايل');
            const ids = input.customerIds.filter((customerId) => data.customers.some((row) => row.id === customerId));
            if (ids.length === 0) return { ok: false, text: 'مفيش عميل موافق على الرسايل في القايمة دي.' };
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
            saveOps({ front: fitFront({ ...ops.front, messages: [log, ...ops.front.messages] }) });
            return { ok: true, text: `اتسجلت في سجل الرسايل: ${ids.length} رسالة بتكلفة تقديرية ${egp(cost)} ج.م. النص جاهز للنسخ.` };
        },

        setConsent(customerId: string, consent: boolean) {
            saveData({ ...data, customers: data.customers.map((item) => (item.id === customerId ? { ...item, consent } : item)) });
        },

        removeCustomer(customerId: string): Result {
            if (!can(role, 'shop.delete')) return deny('shop.delete', 'حذف بيانات عميل');
            const customer = data.customers.find((item) => item.id === customerId);
            if (!customer) return { ok: false, text: 'العميل مش موجود.' };
            const carry = { ...data.carry };
            delete carry[customerId];
            saveData({
                ...data,
                customers: data.customers.filter((item) => item.id !== customerId),
                ledger: data.ledger.filter((entry) => entry.customerId !== customerId),
                carry,
            });
            return { ok: true, text: `اتمسح: ${customer.name} وكل حركاته.` };
        },

        addReward(name: string, costPoints: number, costStamps: number): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', 'تعديل المكافآت');
            if (name.trim().length < 2) return { ok: false, text: 'اكتب اسم المكافأة.' };
            if (costPoints <= 0 && costStamps <= 0) return { ok: false, text: 'التكلفة لازم تكون أكبر من صفر.' };
            saveData({
                ...data,
                rewards: [...data.rewards, { id: id('rw'), name: name.trim(), costPoints: Math.max(0, costPoints), costStamps: Math.max(0, costStamps) }],
            });
            return { ok: true, text: `تم. «${name.trim()}» اتضافت.` };
        },

        saveShop(patch: Partial<Shop>): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', 'تعديل إعدادات المحل');
            saveData({ ...data, shop: { ...shop, ...patch } });
            return { ok: true, text: 'تم الحفظ. القواعد الجديدة بتتحسب من الحركة الجاية.' };
        },

        async addAccount(input: { name: string; phone: string; role: Role; password: string }): Promise<Result> {
            if (!can(role, 'loyalty.team')) return deny('loyalty.team', 'إضافة حساب');
            if (input.name.trim().length < 2) return { ok: false, text: 'اكتب اسم الموظف.' };
            if (!validPhone(input.phone)) return { ok: false, text: 'الرقم لازم يكون موبايل مصري صح.' };
            if (input.password.length < 8) return { ok: false, text: 'كلمة السر ٨ حروف أو أرقام على الأقل.' };
            const normalized = normalizePhone(input.phone);
            if (accounts.some((account) => account.phone === normalized)) return { ok: false, text: 'الرقم ده متسجل لحساب تاني.' };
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
            return { ok: true, text: `تم. ${input.name.trim()} يدخل برقمه وكلمة السر دي، وأول دخول هيطلب منه يغيّرها.` };
        },

        resetShop(): Result {
            if (!can(role, 'loyalty.settings')) return deny('loyalty.settings', 'إعادة ضبط المحل');
            if (shop.id === 'shop-demo') {
                const seed = seedShopData(shop.id, shop.name, shop.area, me.name);
                saveData({ ...seed, shop });
                return { ok: true, text: 'رجعت بيانات العرض زي الأول.' };
            }
            saveData({ ...data, customers: [], ledger: [], carry: {} });
            return { ok: true, text: 'اتمسح كل العملاء والحركات من المحل ده.' };
        },

        deleteShop() {
            onDeleteShop();
        },

        logout() {
            onLogout();
        },

        // ---------- the cash box ----------

        addCash(kind: CashKind, amount: number, note: string, category?: string): Result {
            if (!can(role, 'cash.add')) return deny('cash.add', 'تسجيل حركة في الخزينة');
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب مبلغ أكبر من صفر.' };
            if (!note.trim()) return { ok: false, text: 'اكتب الحركة دي إيه، عشان تفتكرها بعدين.' };
            const cashId = id('cx');
            pushCash({ id: cashId, at: Date.now(), kind, amount: value, note: note.trim(), by: me.name, category: kind === 'expense' ? category || 'أخرى' : undefined });
            return { ok: true, ref: cashId, text: `تم. ${value} ج.م اتسجلوا في الخزينة، والرصيد بقى ${cashBalance({ ...ops.cash, entries: [{ id: 'tmp', at: Date.now(), kind, amount: value, note: '', by: '' }, ...ops.cash.entries] })} ج.م.` };
        },

        undoCash(entryId: string): Result {
            if (!can(role, 'cash.undo')) return deny('cash.undo', 'التراجع عن حركة خزينة');
            const entry = ops.cash.entries.find((row) => row.id === entryId);
            if (!entry) return { ok: false, text: 'الحركة دي مش موجودة في الخزينة.' };
            if (entry.kind === 'adjust') return { ok: false, text: 'الحركة دي تسوية أصلاً.' };
            if (entry.ref) return { ok: false, text: 'الحركة دي جاية من فاتورة أو مورد أو راتب، فبتتلغي من مكانها الأصلي مش من الخزينة.' };
            if (dayKey(entry.at) !== dayKey(Date.now())) return { ok: false, text: 'الحركة دي من يوم تاني، فمينفعش تتلغي من هنا. سجّل حركة تسوية بالمبلغ.' };
            pushCash({ id: id('cx'), at: Date.now(), kind: 'adjust', amount: -signedAmount(entry), note: `عكس حركة: ${entry.note}`, by: me.name, ref: entry.id });
            return { ok: true, text: 'اتكتبت حركة عكسية في الخزينة، والأصل باقي مكانه في السجل.' };
        },

        setOpening(value: number): Result {
            if (!can(role, 'cash.add')) return deny('cash.add', 'تعديل رصيد أول المدة');
            if (!Number.isFinite(value)) return { ok: false, text: 'اكتب رقم.' };
            saveOps({ cash: { ...ops.cash, opening: money(value) } });
            return { ok: true, text: `رصيد أول المدة بقى ${money(value)} ج.م.` };
        },

        // ---------- suppliers ----------

        addSupplier(input: { name: string; phone: string; kind: string; note: string }): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', 'إضافة مورد');
            if (input.name.trim().length < 2) return { ok: false, text: 'اكتب اسم المورد.' };
            const supplier: Supplier = {
                id: id('sp'),
                name: input.name.trim(),
                phone: normalizePhone(input.phone),
                kind: input.kind,
                note: input.note.trim(),
                open: 0,
                createdAt: Date.now(),
            };
            saveOps({ partners: fitPartners({ ...ops.partners, suppliers: [supplier, ...ops.partners.suppliers] }) });
            return { ok: true, ref: supplier.id, text: `تم. ${supplier.name} اتضاف للموردين.` };
        },

        addInvoice(supplierId: string, amount: number, note: string, dueAt?: number): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', 'تسجيل فاتورة مورد');
            const supplier = ops.partners.suppliers.find((item) => item.id === supplierId);
            if (!supplier) return { ok: false, text: 'المورد مش موجود.' };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب قيمة الفاتورة.' };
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
            saveOps({ partners: fitPartners({ ...ops.partners, docs: [doc, ...ops.partners.docs] }) });
            const owed = supplierOwed({ ...ops.partners, docs: [doc, ...ops.partners.docs] }, supplierId);
            return {
                ok: true,
                text: `تم. فاتورة ${value} ج.م على ${supplier.name}${doc.dueAt ? `، تستحق ${formatDay(doc.dueAt)}` : ''}. المستحق بقى ${owed} ج.م.`,
            };
        },

        paySupplier(supplierId: string, amount: number, note: string): Result {
            if (!can(role, 'suppliers.manage')) return deny('suppliers.manage', 'دفعة لمورد');
            const supplier = ops.partners.suppliers.find((item) => item.id === supplierId);
            if (!supplier) return { ok: false, text: 'المورد مش موجود.' };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب مبلغ الدفعة.' };
            const owed = supplierOwed(ops.partners, supplierId);
            if (value > owed + 0.01) return { ok: false, text: `المستحق لـ${supplier.name} ${owed} ج.م بس. لو دفعت أكتر، سجّل الفرق كمصروف.` };
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'supplier', amount: value, note: `دفعة لـ${supplier.name}`, by: me.name };
            const doc: SupplierDoc = { id: id('sd'), supplierId, kind: 'payment', amount: value, at: cash.at, note: note.trim() || 'دفعة', by: me.name, cashRef: cash.id };
            cash.ref = doc.id;
            saveOps({
                partners: fitPartners({ ...ops.partners, docs: [doc, ...ops.partners.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            return { ok: true, text: `تم. ${value} ج.م اتدفعت لـ${supplier.name} واتسجلت في الخزينة. الباقي ${money(owed - value)} ج.م.` };
        },

        // ---------- staff and payroll ----------

        addStaff(input: { name: string; phone: string; job: string; salary: number; shiftStart: string; shiftEnd: string }): Result {
            if (!can(role, 'staff.manage')) return deny('staff.manage', 'إضافة موظف');
            if (input.name.trim().length < 2) return { ok: false, text: 'اكتب اسم الموظف.' };
            const salary = money(input.salary);
            if (!Number.isFinite(salary) || salary <= 0) return { ok: false, text: 'اكتب الراتب.' };
            if (parseClock(input.shiftStart) === null || parseClock(input.shiftEnd) === null) return { ok: false, text: 'وقت الشيفت لازم يكون بالشكل ١٠:٠٠.' };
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
            return { ok: true, ref: staff.id, text: `تم. ${staff.name} اتضاف بمرتب ${salary} ج.م وشيفت ${staff.shiftStart}–${staff.shiftEnd}.` };
        },

        setSalary(staffId: string, salary: number): Result {
            if (!can(role, 'staff.manage')) return deny('staff.manage', 'تعديل الراتب');
            const value = money(salary);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب الراتب.' };
            saveOps({ people: { ...ops.people, staff: ops.people.staff.map((item) => (item.id === staffId ? { ...item, salary: value } : item)) } });
            return { ok: true, text: `الراتب بقى ${value} ج.م.` };
        },

        payAdvance(staffId: string, amount: number, note: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', 'قبض سلفة');
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب مبلغ السلفة.' };
            if (value > staff.salary) return { ok: false, text: `السلفة أكبر من الراتب (${staff.salary} ج.م).` };
            const month = monthKey(Date.now());
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'advance', amount: value, note: `سلفة ${staff.name}`, by: me.name };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'advance', amount: value, at: cash.at, month, note: note.trim() || 'سلفة', by: me.name, cashRef: cash.id };
            cash.ref = doc.id;
            saveOps({
                people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            const people = { ...ops.people, docs: [doc, ...ops.people.docs] };
            return { ok: true, text: `تم. سلفة ${value} ج.م لـ${staff.name}. الباقي من الشهر ده ${money(staff.salary - advancesInMonth(people, staffId, month))} ج.م.` };
        },

        paySalary(staffId: string, month: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', 'قبض راتب');
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            const net = netSalary(ops.people, staff, month);
            if (net <= 0) return { ok: false, text: `مفيش متبقي لـ${staff.name} في الشهر ده. الراتب ${staff.salary} ج.م والسلف والمدفوع اتخصموا.` };
            const cash: CashEntry = { id: id('cx'), at: Date.now(), kind: 'salary', amount: net, note: `راتب ${staff.name}`, by: me.name };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'salary', amount: net, at: cash.at, month, note: `راتب ${month}`, by: me.name, cashRef: cash.id };
            cash.ref = doc.id;
            saveOps({
                people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            return { ok: true, text: `تم. ${net} ج.م اتدفعوا لـ${staff.name} واتسجلوا في الخزينة.` };
        },

        addDeduction(staffId: string, amount: number, note: string, month: string): Result {
            if (!can(role, 'payroll.pay')) return deny('payroll.pay', 'خصم على الموظف');
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            const value = money(amount);
            if (!Number.isFinite(value) || value <= 0) return { ok: false, text: 'اكتب مبلغ الخصم.' };
            if (value > staff.salary) return { ok: false, text: `الخصم أكبر من الراتب (${staff.salary} ج.م).` };
            const doc: StaffDoc = { id: id('sdoc'), staffId, kind: 'deduction', amount: value, at: Date.now(), month, note: note.trim() || 'خصم', by: me.name };
            saveOps({ people: fitPeople({ ...ops.people, docs: [doc, ...ops.people.docs] }) });
            const left = netSalary({ ...ops.people, docs: [doc, ...ops.people.docs] }, staff, month);
            return { ok: true, text: `اتسجل خصم ${value} ج.م على ${staff.name}. المتبقي في الشهر ${left} ج.م. الخصم مش بيطلع فلوس من الخزينة، بيقلل المتبقي بس.` };
        },

        // ---------- attendance ----------

        punchIn(staffId: string): Result {
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            if (!can(role, 'attendance.all') && staff.phone !== me.phone) return { ok: false, text: 'إنت بتسجل حضورك إنت بس.' };
            const day = dayKey(Date.now());
            const existing = punchOf(ops.people, staffId, day);
            if (existing) return { ok: false, text: `${staff.name.split(' ')[0]} مسجل حضور النهاردة الساعة ${String(Math.floor(existing.i / 60)).padStart(2, '0')}:${String(existing.i % 60).padStart(2, '0')}.` };
            const now = minutesOfDay(Date.now());
            const punch: Punch = { id: id('pn'), s: staffId, d: day, i: now, o: null, by: me.name };
            saveOps({ people: fitPeople({ ...ops.people, punches: [punch, ...ops.people.punches] }) });
            const start = parseClock(staff.shiftStart);
            const late = start === null ? 0 : Math.max(0, now - start);
            const clockText = `${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`;
            return {
                ok: true,
                text: late > 0
                    ? `تم تسجيل حضور ${staff.name.split(' ')[0]} الساعة ${clockText}، متأخر ${late} دقيقة عن الشيفت.`
                    : `تم تسجيل حضور ${staff.name.split(' ')[0]} الساعة ${clockText}، في ميعاد الشيفت.`,
            };
        },

        punchOut(staffId: string): Result {
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            if (!can(role, 'attendance.all') && staff.phone !== me.phone) return { ok: false, text: 'إنت بتسجل انصرافك إنت بس.' };
            const day = dayKey(Date.now());
            const existing = punchOf(ops.people, staffId, day);
            if (!existing) return { ok: false, text: `${staff.name.split(' ')[0]} مسجلش حضور النهاردة، فمفيش انصراف.` };
            if (existing.o !== null) return { ok: false, text: 'الانصراف متسجل بالفعل النهاردة.' };
            const now = minutesOfDay(Date.now());
            if (now <= existing.i) return { ok: false, text: 'وقت الانصراف لازم يكون بعد الحضور. لو الشيفت بيخلص بعد نص الليل، عدّل الوقت من كشف الحضور.' };
            saveOps({ people: fitPeople({ ...ops.people, punches: ops.people.punches.map((punch) => (punch.id === existing.id ? { ...punch, o: now, by: me.name } : punch)) }) });
            const end = parseClock(staff.shiftEnd);
            const overtime = end === null ? 0 : Math.max(0, now - end);
            return {
                ok: true,
                text: `تم تسجيل انصراف ${staff.name.split(' ')[0]}. اشتغل ${Math.floor((now - existing.i) / 60)} ساعة و${(now - existing.i) % 60} دقيقة${overtime > 0 ? `، منهم ${overtime} دقيقة إضافي` : ''}.`,
            };
        },

        setPunch(staffId: string, day: string, inText: string, outText: string): Result {
            if (!can(role, 'attendance.manage')) return deny('attendance.manage', 'تعديل حضور');
            const staff = ops.people.staff.find((item) => item.id === staffId);
            if (!staff) return { ok: false, text: 'الموظف مش موجود.' };
            const inMin = parseClock(inText);
            const outMin = outText.trim() ? parseClock(outText) : null;
            if (inMin === null) return { ok: false, text: 'وقت الحضور لازم يكون بالشكل ١٠:١٥.' };
            if (outText.trim() && outMin === null) return { ok: false, text: 'وقت الانصراف لازم يكون بالشكل ١٩:٣٠.' };
            if (outMin !== null && outMin <= inMin) return { ok: false, text: 'الانصراف لازم يكون بعد الحضور.' };
            const existing = punchOf(ops.people, staffId, day);
            const punches = existing
                ? ops.people.punches.map((punch) => (punch.id === existing.id ? { ...punch, i: inMin, o: outMin, by: me.name } : punch))
                : [{ id: id('pn'), s: staffId, d: day, i: inMin, o: outMin, by: me.name }, ...ops.people.punches];
            saveOps({ people: fitPeople({ ...ops.people, punches }) });
            return { ok: true, text: `تم تعديل حضور ${staff.name.split(' ')[0]} يوم ${day}.` };
        },

        // ---------- stock ----------

        addItem(input: { name: string; sku: string; qty: number; cost: number; price: number; minQty: number; supplierId?: string; barcode?: string; shelf?: string; unit?: string }): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', 'إضافة صنف');
            if (input.name.trim().length < 2) return { ok: false, text: 'اكتب اسم الصنف.' };
            const cost = money(input.cost);
            const price = money(input.price);
            const qty = Math.round(input.qty);
            if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(price) || price <= 0) return { ok: false, text: 'اكتب تكلفة وسعر بيع صح.' };
            if (!Number.isFinite(qty) || qty < 0) return { ok: false, text: 'اكتب كمية صح.' };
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
            return { ok: true, ref: item.id, text: `تم. ${item.name} اتضاف بكمية ${qty} وتكلفة ${cost} ج.م.` };
        },

        buyStock(itemId: string, qty: number, cost: number, note: string): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', 'شراء مخزون');
            const item = ops.stock.items.find((row) => row.id === itemId);
            if (!item) return { ok: false, text: 'الصنف مش موجود.' };
            const count = Math.round(qty);
            const unit = money(cost);
            if (!Number.isFinite(count) || count <= 0) return { ok: false, text: 'اكتب كمية أكبر من صفر.' };
            if (!Number.isFinite(unit) || unit <= 0) return { ok: false, text: 'اكتب تكلفة الوحدة.' };
            const total = money(count * unit);
            const move: Move = { id: id('mv'), it: itemId, at: Date.now(), q: count, r: 'شراء', by: me.name };
            const cash: CashEntry = { id: id('cx'), at: move.at, kind: 'purchase', amount: total, note: `شراء ${count} × ${item.name}${note.trim() ? ` — ${note.trim()}` : ''}`, by: me.name, ref: move.id };
            saveOps({
                stock: fitStock({ ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, qty: row.qty + count, cost: unit } : row)), moves: [move, ...ops.stock.moves] }),
                cash: fitCash({ ...ops.cash, entries: [cash, ...ops.cash.entries] }),
            });
            return { ok: true, text: `تم. ${count} × ${item.name} اتضافوا للمخزون، و${total} ج.م خرجوا من الخزينة. الكمية بقت ${item.qty + count}.` };
        },

        takeStock(itemId: string, qty: number, reason: string): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', 'صرف من المخزون');
            const item = ops.stock.items.find((row) => row.id === itemId);
            if (!item) return { ok: false, text: 'الصنف مش موجود.' };
            const count = Math.round(qty);
            if (!Number.isFinite(count) || count <= 0) return { ok: false, text: 'اكتب كمية أكبر من صفر.' };
            if (count > item.qty) return { ok: false, text: `المتاح ${item.qty} بس.` };
            const move: Move = { id: id('mv'), it: itemId, at: Date.now(), q: -count, r: reason.trim() || 'صرف', by: me.name };
            saveOps({ stock: fitStock({ ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, qty: row.qty - count } : row)), moves: [move, ...ops.stock.moves] }) });
            return { ok: true, text: `تم. ${count} من ${item.name} خرجوا من المخزون (${move.r}). الباقي ${item.qty - count}.` };
        },

        setItem(itemId: string, patch: Partial<Item>): Result {
            if (!can(role, 'stock.manage')) return deny('stock.manage', 'تعديل صنف');
            saveOps({ stock: { ...ops.stock, items: ops.stock.items.map((row) => (row.id === itemId ? { ...row, ...patch } : row)) } });
            return { ok: true, text: 'تم تعديل الصنف.' };
        },
    };
}
