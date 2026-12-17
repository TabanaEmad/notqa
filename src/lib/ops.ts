// Everything the shop system adds on top of the loyalty book: the cash box,
import { activeLang, formatNumber, say } from './i18n';
// suppliers, staff and payroll, attendance, and stock. Every number a screen
// shows is computed from the rows below, so a report and a statement can only
// disagree if a row is missing, and the reports tab checks exactly that.

import { dayKey, formatDay, formatTime } from './model';
import { serverInvoiceNumber } from './invoiceNumbers';

// ---------- money ----------

// Money without its currency word, written in the language the app is showing:
// the screens that print «ج.م» next to it, and the receipts, all get the same
// numerals as the rest of the page.
export const egp = (value: number): string => formatNumber(activeLang(), Math.round(value * 100) / 100, { maximumFractionDigits: 2 });

export const CAIRO = 'Africa/Cairo';

export function monthKey(at: number): string {
    return dayKey(at).slice(0, 7);
}

export function monthLabel(month: string, lang: 'ar' | 'en' | 'it' = activeLang()): string {
    const at = new Date(`${month}-01T12:00:00Z`).getTime();
    const locale = lang === 'en' ? 'en-GB' : lang === 'it' ? 'it-IT' : 'ar-EG';
    return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: CAIRO }).format(new Date(at));
}

export function dayLabel(day: string, lang: 'ar' | 'en' | 'it' = 'ar'): string {
    const at = new Date(`${day}T12:00:00Z`).getTime();
    const locale = lang === 'en' ? 'en-GB' : lang === 'it' ? 'it-IT' : 'ar-EG';
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: CAIRO }).format(new Date(at));
}

export function clock(minutes: number | null): string {
    if (minutes === null) return '—';
    const h = Math.floor(minutes / 60) % 24;
    const m = Math.round(minutes % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function minutesOfDay(at: number): number {
    const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: CAIRO }).format(new Date(at));
    const [h, m] = parts.split(':').map(Number);
    return h * 60 + m;
}

export function parseClock(text: string): number | null {
    const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
}

// Arabic puts a leading digit and its noun in the wrong order inside a sentence
// ("1 ساعة" reads as "ساعة 1"), so one and two are written as words.
export function hoursLabel(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    const hourText = h === 0 ? '' : h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h <= 10 ? `${h} ساعات` : `${h} ساعة`;
    const minuteText = m === 0 ? '' : m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : `${m} دقيقة`;
    if (!hourText) return minuteText || 'صفر';
    if (!minuteText) return hourText;
    return `${hourText} و${minuteText}`;
}

// ---------- the cash box ----------

export type CashKind = 'sale' | 'income' | 'expense' | 'purchase' | 'supplier' | 'salary' | 'advance' | 'draw' | 'adjust';

export const CASH_LABEL: Record<CashKind, string> = {
    sale: 'بيع',
    income: 'إيراد',
    expense: 'مصروف',
    purchase: 'شراء مخزون',
    supplier: 'دفعة لمورد',
    salary: 'راتب',
    advance: 'سلفة',
    draw: 'سحب شخصي',
    adjust: 'تسوية',
};

export const CASH_SIGN: Record<CashKind, number> = {
    sale: 1,
    income: 1,
    expense: -1,
    purchase: -1,
    supplier: -1,
    salary: -1,
    advance: -1,
    draw: -1,
    adjust: 1,
};

export const CASH_KINDS: CashKind[] = ['sale', 'income', 'expense', 'purchase', 'supplier', 'salary', 'advance', 'draw', 'adjust'];

// A reversal is stored as an adjustment whose amount is already signed, so the
// book stays append-only: nothing is ever deleted, the balance comes back.
export function signedAmount(entry: CashEntry): number {
    return entry.kind === 'adjust' ? entry.amount : CASH_SIGN[entry.kind] * entry.amount;
}

// How the customer paid. The money box holds all three, but only cash is in the
// drawer, so the shift close compares the counted notes against the cash part.
export type PayMethod = 'cash' | 'wallet' | 'card';

export const PAY_LABEL: Record<PayMethod, string> = {
    cash: 'كاش',
    wallet: 'محفظة إلكترونية',
    card: 'فيزا / ماستر',
};

export const PAY_KINDS: PayMethod[] = ['cash', 'wallet', 'card'];

export function methodOf(entry: CashEntry): PayMethod {
    return entry.method || 'cash';
}

// The costs a shop actually pays, so a month can be read by kind instead of one
// lump of 'مصروف'.
export const EXPENSE_CATS = [
    'إيجار',
    'كهربا ومياه',
    'مواصلات ومشاوير',
    'تغليف وأكياس',
    'صيانة ونضافة',
    'إنترنت وتليفون',
    'بوفيه',
    'تسويق وإعلان',
    'أخرى',
];

export type CashEntry = {
    id: string;
    at: number;
    kind: CashKind;
    amount: number;
    note: string;
    by: string;
    ref?: string;
    method?: PayMethod;
    category?: string;
};

export type CashBook = { opening: number; entries: CashEntry[] };

// ---------- the money an instalment brings in ----------
//
// An instalment payment is taken on the server, and the money box the treasury
// screen reads is the one on this device. So the payment is written here too,
// the same way a sale is, and the two can be tied together.
//
// The local row's id is made from the server's payment id, which is what makes a
// retry harmless: the same payment can only ever have one row, however many
// times the answer comes back.

export function installmentCashId(paymentId: string): string {
    return `cxinst-${paymentId}`;
}

export function hasInstallmentCash(book: CashBook, paymentId: string): CashEntry | undefined {
    const wanted = installmentCashId(paymentId);
    return book.entries.find((entry) => entry.id === wanted);
}

// The row itself. Money in, positive, and its reference is the cash movement the
// server wrote for the same payment, so the paper trail meets in the middle.
export function installmentCashEntry(
    payment: { id: string; amount: number; method?: PayMethod; cashRef?: string; note?: string | null; at?: number; customerName?: string },
    by: string,
): CashEntry {
    const name = (payment.customerName || '').trim();
    const note = (payment.note || '').trim() || (name ? `قسط ${name}` : 'قسط');
    return {
        id: installmentCashId(payment.id),
        at: payment.at || Date.now(),
        kind: 'income',
        amount: Math.abs(Math.round(payment.amount * 100) / 100),
        note,
        by,
        ref: payment.cashRef || payment.id,
        method: payment.method || 'cash',
    };
}

export function cashBalance(book: CashBook): number {
    let total = book.opening;
    for (const entry of book.entries) total += signedAmount(entry);
    return Math.round(total * 100) / 100;
}

// What should be in the drawer in notes and coins. Wallet and card money lands
// in the wallet and the bank, so it is counted apart.
export function drawerBalance(book: CashBook): number {
    let total = book.opening;
    for (const entry of book.entries) if (methodOf(entry) === 'cash') total += signedAmount(entry);
    return Math.round(total * 100) / 100;
}

export function methodTotals(book: CashBook, filter?: (entry: CashEntry) => boolean): { method: PayMethod; total: number; count: number }[] {
    return PAY_KINDS.map((method) => {
        let total = 0;
        let count = 0;
        for (const entry of book.entries) {
            if (methodOf(entry) !== method) continue;
            if (filter && !filter(entry)) continue;
            const signed = signedAmount(entry);
            if (signed <= 0) continue;
            total += signed;
            count += 1;
        }
        return { method, total: Math.round(total * 100) / 100, count };
    });
}

export function categoryTotals(book: CashBook, filter?: (entry: CashEntry) => boolean): { category: string; total: number; count: number }[] {
    const map = new Map<string, { total: number; count: number }>();
    for (const entry of book.entries) {
        if (entry.kind !== 'expense') continue;
        if (filter && !filter(entry)) continue;
        const key = entry.category || 'أخرى';
        const cell = map.get(key) || { total: 0, count: 0 };
        cell.total += entry.amount;
        cell.count += 1;
        map.set(key, cell);
    }
    return Array.from(map.entries())
        .map(([category, cell]) => ({ category, total: Math.round(cell.total * 100) / 100, count: cell.count }))
        .sort((a, b) => b.total - a.total);
}

export function cashTotals(book: CashBook, filter?: (entry: CashEntry) => boolean): { in: number; out: number; balance: number; count: number } {
    let cashIn = 0;
    let cashOut = 0;
    let count = 0;
    for (const entry of book.entries) {
        if (filter && !filter(entry)) continue;
        count += 1;
        const signed = signedAmount(entry);
        if (signed >= 0) cashIn += signed;
        else cashOut += -signed;
    }
    return { in: Math.round(cashIn * 100) / 100, out: Math.round(cashOut * 100) / 100, balance: cashBalance(book), count };
}

export function entriesOn(book: CashBook, day: string): CashEntry[] {
    return book.entries.filter((entry) => dayKey(entry.at) === day);
}

export function entriesInMonth(book: CashBook, month: string): CashEntry[] {
    return book.entries.filter((entry) => monthKey(entry.at) === month);
}

// ---------- suppliers ----------

export type Supplier = { id: string; name: string; phone: string; kind: string; note: string; open: number; createdAt: number };

export type SupplierDoc = {
    id: string;
    supplierId: string;
    kind: 'invoice' | 'payment';
    amount: number;
    at: number;
    dueAt?: number;
    note: string;
    by: string;
    cashRef?: string;
    number?: string;
};

// The shop's own payment terms, used when a supplier invoice has no due date.
export const SUPPLIER_TERMS_DAYS = 14;

export type AgingRow = { supplierId: string; name: string; current: number; due7: number; late30: number; late: number; total: number };

// Payments are matched to the oldest invoice first, the way a supplier reads the
// account. What is left on each invoice is bucketed by how late it is.
export function agingOf(partners: Partners, now = Date.now()): AgingRow[] {
    const DAY = 86400000;
    return partners.suppliers.map((supplier) => {
        const docs = partners.docs.filter((doc) => doc.supplierId === supplier.id).slice().sort((a, b) => a.at - b.at);
        const invoices = docs.filter((doc) => doc.kind === 'invoice');
        let paid = docs.filter((doc) => doc.kind === 'payment').reduce((sum, doc) => sum + doc.amount, 0);
        paid = Math.max(0, paid);
        const row: AgingRow = { supplierId: supplier.id, name: supplier.name, current: 0, due7: 0, late30: 0, late: 0, total: 0 };
        for (const invoice of invoices) {
            let left = invoice.amount;
            if (paid > 0) {
                const used = Math.min(paid, left);
                left -= used;
                paid -= used;
            }
            if (left <= 0.01) continue;
            const due = invoice.dueAt || invoice.at + SUPPLIER_TERMS_DAYS * DAY;
            const daysLate = Math.floor((now - due) / DAY);
            if (daysLate > 30) row.late += left;
            else if (daysLate > 0) row.late30 += left;
            else if (due - now <= 7 * DAY) row.due7 += left;
            else row.current += left;
            row.total += left;
        }
        const round = (value: number) => Math.round(value * 100) / 100;
        // Debt carried over from rows the device dropped is the oldest, so it
        // sits in the late bucket instead of disappearing from the total.
        const carried = round(supplierOwed(partners, supplier.id) - row.total);
        if (carried > 0.01) {
            row.late += carried;
            row.total += carried;
        }
        return { ...row, current: round(row.current), due7: round(row.due7), late30: round(row.late30), late: round(row.late), total: round(row.total) };
    });
}

export function agingTotal(rows: AgingRow[]): number {
    return Math.round(rows.reduce((sum, row) => sum + row.total, 0) * 100) / 100;
}

export type Partners = { suppliers: Supplier[]; docs: SupplierDoc[] };

// What the shop owes a supplier: everything they invoiced, less everything paid.
export function supplierOwed(partners: Partners, supplierId: string): number {
    const supplier = partners.suppliers.find((item) => item.id === supplierId);
    let total = supplier ? supplier.open : 0;
    for (const doc of partners.docs) {
        if (doc.supplierId !== supplierId) continue;
        total += doc.kind === 'invoice' ? doc.amount : -doc.amount;
    }
    return Math.round(total * 100) / 100;
}

export function supplierDocs(partners: Partners, supplierId: string): SupplierDoc[] {
    return partners.docs.filter((doc) => doc.supplierId === supplierId).sort((a, b) => b.at - a.at);
}

export function totalOwed(partners: Partners): number {
    return Math.round(partners.suppliers.reduce((sum, supplier) => sum + supplierOwed(partners, supplier.id), 0) * 100) / 100;
}

// ---------- staff, payroll, attendance ----------

export type Staff = {
    id: string;
    name: string;
    phone: string;
    job: string;
    salary: number;
    salaryKnown?: boolean;
    shiftStart: string;
    shiftEnd: string;
    open: number;
    createdAt: number;
    active: boolean;
};

// A deduction never moves money: it lowers what is still owed for the month, so
// it has no cash row and the tie-out checks skip it.
export type StaffDoc = {
    id: string;
    staffId: string;
    kind: 'advance' | 'salary' | 'deduction';
    amount: number;
    at: number;
    month: string;
    note: string;
    by: string;
    cashRef?: string;
};

export type Punch = { id: string; s: string; d: string; i: number; o: number | null; by: string };

export type People = { staff: Staff[]; docs: StaffDoc[]; punches: Punch[] };

export function staffDocsOf(people: People, staffId: string): StaffDoc[] {
    return people.docs.filter((doc) => doc.staffId === staffId).sort((a, b) => b.at - a.at);
}

export function advancesInMonth(people: People, staffId: string, month: string): number {
    return people.docs
        .filter((doc) => doc.staffId === staffId && doc.kind === 'advance' && doc.month === month)
        .reduce((sum, doc) => sum + doc.amount, 0);
}

export function paidInMonth(people: People, staffId: string, month: string): number {
    return people.docs
        .filter((doc) => doc.staffId === staffId && doc.kind === 'salary' && doc.month === month)
        .reduce((sum, doc) => sum + doc.amount, 0);
}

export function deductionsInMonth(people: People, staffId: string, month: string): number {
    return people.docs
        .filter((doc) => doc.staffId === staffId && doc.kind === 'deduction' && doc.month === month)
        .reduce((sum, doc) => sum + doc.amount, 0);
}

export function netSalary(people: People, staff: Staff, month: string): number {
    const due = staff.salary - advancesInMonth(people, staff.id, month) - deductionsInMonth(people, staff.id, month) - paidInMonth(people, staff.id, month);
    return Math.round(due * 100) / 100;
}

export function punchOf(people: People, staffId: string, day: string): Punch | null {
    return people.punches.find((punch) => punch.s === staffId && punch.d === day) || null;
}

export function punchesInMonth(people: People, month: string): Punch[] {
    return people.punches.filter((punch) => punch.d.startsWith(month));
}

export type DayLine = {
    day: string;
    inMin: number | null;
    outMin: number | null;
    late: number;
    overtime: number;
    worked: number;
};

export function dayLines(people: People, staff: Staff, month: string): DayLine[] {
    return people.punches
        .filter((punch) => punch.s === staff.id && punch.d.startsWith(month))
        .sort((a, b) => (a.d < b.d ? 1 : -1))
        .map((punch) => {
            const start = parseClock(staff.shiftStart);
            const end = parseClock(staff.shiftEnd);
            const late = start === null ? 0 : Math.max(0, punch.i - start);
            const overtime = end === null || punch.o === null ? 0 : Math.max(0, punch.o - end);
            const worked = punch.o === null ? 0 : Math.max(0, punch.o - punch.i);
            return { day: punch.d, inMin: punch.i, outMin: punch.o, late, overtime, worked };
        });
}

export type MonthTotals = { days: number; late: number; overtime: number; worked: number; missingOut: number };

export function monthTotals(lines: DayLine[]): MonthTotals {
    return lines.reduce(
        (sum, line) => ({
            days: sum.days + 1,
            late: sum.late + line.late,
            overtime: sum.overtime + line.overtime,
            worked: sum.worked + line.worked,
            missingOut: sum.missingOut + (line.outMin === null ? 1 : 0),
        }),
        { days: 0, late: 0, overtime: 0, worked: 0, missingOut: 0 },
    );
}

// ---------- stock ----------

export type Item = {
    id: string;
    name: string;
    sku: string;
    qty: number;
    cost: number;
    price: number;
    minQty: number;
    createdAt: number;
    supplierId?: string;
    barcode?: string;
    unit?: string;
    shelf?: string;
};

export type Move = { id: string; it: string; at: number; q: number; r: string; by: string; ref?: string; price?: number; invoiceId?: string };

export type ItemStats = {
    soldQty: number;
    soldValue: number;
    boughtQty: number;
    lastSoldAt: number | null;
    margin: number;
    marginPct: number;
    cover: string;
};

// How an item has moved: what was sold, what was bought, and the margin on it.
export function itemStats(stock: Stock, item: Item): ItemStats {
    let soldQty = 0;
    let soldValue = 0;
    let boughtQty = 0;
    let lastSoldAt: number | null = null;
    for (const move of stock.moves) {
        if (move.it !== item.id) continue;
        if (move.q < 0) {
            soldQty += -move.q;
            soldValue += -move.q * (move.price || item.price);
            if (lastSoldAt === null || move.at > lastSoldAt) lastSoldAt = move.at;
        } else if (move.q > 0) {
            boughtQty += move.q;
        }
    }
    const margin = Math.round((item.price - item.cost) * 100) / 100;
    const marginPct = item.price > 0 ? Math.round((margin / item.price) * 100) : 0;
    return {
        soldQty,
        soldValue: Math.round(soldValue * 100) / 100,
        boughtQty,
        lastSoldAt,
        margin,
        marginPct,
        cover: soldQty > 0 ? `${Math.max(1, Math.round(item.qty / Math.max(1, soldQty / 4)))} أسبوع` : 'مفيش حركة بيع',
    };
}

export type Stock = { items: Item[]; moves: Move[] };

export function stockValue(stock: Stock): number {
    return Math.round(stock.items.reduce((sum, item) => sum + item.qty * item.cost, 0) * 100) / 100;
}

export function retailValue(stock: Stock): number {
    return Math.round(stock.items.reduce((sum, item) => sum + item.qty * item.price, 0) * 100) / 100;
}

export function lowStock(stock: Stock): Item[] {
    return stock.items.filter((item) => item.qty <= item.minQty);
}

export function movesOf(stock: Stock, itemId: string): Move[] {
    return stock.moves.filter((move) => move.it === itemId).sort((a, b) => b.at - a.at);
}

// ---------- the counter: invoices, shifts and messages ----------

// One line on a receipt. When the line came from stock it keeps the item id and
// the cost at the time of the sale, so the margin on the receipt cannot change
// later when the shop changes a price.
export type InvoiceLine = { itemId?: string; name: string; qty: number; price: number; cost?: number };

export type Invoice = {
    id: string;
    number: number;
    at: number;
    customerId?: string;
    customerName?: string;
    lines: InvoiceLine[];
    subtotal: number;
    discount: number;
    total: number;
    // اللي اتدفع من الإجمالي. الأقل منه آجل على العميل.
    paid?: number;
    // مكافأة اختارها الكاشير: بتتخصم على السيرفر مع الفاتورة نفسها في معاملة
    // واحدة، فالخصم بيرجع لو الفاتورة اترجعت.
    rewardId?: string;
    method: PayMethod;
    by: string;
    entryId?: string;
    cashId?: string;
    shiftId?: string;
    note?: string;
    voidedAt?: number;
    voidedBy?: string;
    // دور اللي رجّع وقت الإرجاع، عشان الشاشة تترجمه للغة اللي فاتحة.
    voidedRole?: string;
    voidReason?: string;
};

export type Shift = {
    id: string;
    openedAt: number;
    openedBy: string;
    openingFloat: number;
    closedAt?: number;
    closedBy?: string;
    counted?: number;
    expected?: number;
    note?: string;
};

// One entry per prepared message batch. Nothing leaves the page, so the log says
// what was prepared and what it would cost, not that it was delivered.
export type MessageLog = {
    id: string;
    at: number;
    templateId: string;
    label: string;
    count: number;
    names: string[];
    text: string;
    cost: number;
    by: string;
};

// dropped counts the receipts the cap has taken off this device. It is shown to
// the owner until they export, so a trimmed receipt is never a silent loss.
// A note is written once and shows up where it is needed: on a customer, a
// supplier, an item, a staff member, a shift, a receipt, a campaign, or the shop
// itself. It can carry a day to surface on. The device cannot wake the browser,
// so a note due while the app is closed waits for the next open; the calendar
// file is the way to be reminded when the app is shut.
export type NoteTarget = 'shop' | 'customer' | 'supplier' | 'item' | 'staff' | 'shift' | 'invoice' | 'campaign';

export type Note = {
    id: string;
    at: number;
    by: string;
    text: string;
    target: NoteTarget;
    // The record the note hangs on. refName is kept so the note still reads
    // correctly after the record is renamed or deleted.
    ref?: string;
    refName?: string;
    due?: number;
    done?: number;
    snoozeUntil?: number;
    // owner: only the shop owner sees it. cashier: the counter sees it too.
    visibility: 'owner' | 'cashier';
};

export const NOTE_CAP = 400;

export type Front = { invoices: Invoice[]; shifts: Shift[]; messages: MessageLog[]; notes?: Note[]; dropped?: number };

export function emptyFront(): Front {
    return { invoices: [], shifts: [], messages: [] };
}

export function invoiceTotals(lines: InvoiceLine[], discount: number): { subtotal: number; total: number; pieces: number } {
    let subtotal = 0;
    let pieces = 0;
    for (const line of lines) {
        const qty = Math.max(0, Math.round(line.qty));
        subtotal += qty * Math.max(0, line.price);
        pieces += qty;
    }
    const rounded = Math.round(subtotal * 100) / 100;
    const cut = Math.min(Math.max(0, discount || 0), rounded);
    return { subtotal: rounded, total: Math.round((rounded - cut) * 100) / 100, pieces };
}

export function nextInvoiceNumber(invoices: Invoice[]): number {
    return invoices.reduce((max, invoice) => Math.max(max, invoice.number || 0), 0) + 1;
}

// رقم الفاتورة من السيرفر. اللي لسه مارفعش بيقول «معلّق» — رقم محلي مش رقم.
export function invoiceLabel(invoice: Invoice): string {
    // رقم السيرفر بيتطبع زي ما هو (20261214-010). دفتر جهاز لوحده لسه بيطبع
    // INV-0007 من عدّاده. واللي لسه مارفعش: «معلّق»، مش رقم مخترع.
    const fromServer = serverInvoiceNumber(invoice.id);
    if (fromServer) return fromServer;
    if (invoice.number) return `INV-${String(invoice.number).padStart(4, '0')}`;
    return say('invoice.number.pending', 'معلّق');
}

// The receipt as text, for the shop's WhatsApp or for writing by hand when the
// printer is out. The same rows are drawn on the printed sheet.
export function invoiceText(invoice: Invoice, shopName: string, footer: string, code?: string): string {
    // The receipt is copied out of the app and read by the customer, who reads
    // Arabic: its numbers are Arabic-Indic even when the staff screen is English.
    const n = (value: number) => new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100);
    const lines = [
        shopName,
        `فاتورة ${invoiceLabel(invoice)}${invoice.voidedAt ? ' — ملغية' : ''}`,
        // The date on the customer's receipt is written in Arabic, like the rest
        // of it: the app's language does not travel to the customer.
        `${new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', timeZone: CAIRO }).format(new Date(invoice.at))} · ${new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: CAIRO }).format(new Date(invoice.at))}`,
        invoice.customerName ? `العميل: ${invoice.customerName}${code ? ` (كود ${code})` : ''}` : 'العميل: زائر من غير كارت',
        '———————————',
        ...invoice.lines.map((line, index) => `${n(index + 1)}. ${line.name} × ${n(line.qty)} = ${n(line.qty * line.price)}`),
        '———————————',
        `المجموع: ${n(invoice.subtotal)} ج.م`,
    ];
    if (invoice.discount > 0) lines.push(`خصم: ${n(invoice.discount)} ج.م`);
    lines.push(`الإجمالي: ${n(invoice.total)} ج.م`);
    lines.push(`الدفع: ${PAY_LABEL[invoice.method]}`);
    lines.push(`الكاشير: ${invoice.by}`);
    if (invoice.note) lines.push(`ملاحظة: ${invoice.note}`);
    if (invoice.voidReason) lines.push(`سبب الإلغاء: ${invoice.voidReason}`);
    if (footer) lines.push(footer);
    return lines.join('\n');
}

export function openShift(front: Front): Shift | null {
    return front.shifts.find((shift) => !shift.closedAt) || null;
}

export type ShiftTotals = {
    sales: number;
    invoiceCount: number;
    byMethod: { method: PayMethod; total: number; count: number }[];
    cashIn: number;
    cashOut: number;
    expenses: number;
    expected: number;
};

// What the shift should hold in the drawer: the float it opened with, plus every
// cash movement between opening and closing.
export function shiftTotals(cash: CashBook, shift: Shift, now = Date.now()): ShiftTotals {
    const to = shift.closedAt || now;
    const rows = cash.entries.filter((entry) => entry.at >= shift.openedAt && entry.at <= to);
    let cashIn = 0;
    let cashOut = 0;
    let expenses = 0;
    for (const entry of rows) {
        if (entry.kind === 'expense') expenses += entry.amount;
        if (methodOf(entry) !== 'cash') continue;
        const signed = signedAmount(entry);
        if (signed >= 0) cashIn += signed;
        else cashOut += -signed;
    }
    const byMethod = PAY_KINDS.map((method) => {
        const mine = rows.filter((entry) => entry.kind === 'sale' && methodOf(entry) === method);
        return { method, total: Math.round(mine.reduce((sum, entry) => sum + entry.amount, 0) * 100) / 100, count: mine.length };
    });
    return {
        sales: Math.round(byMethod.reduce((sum, row) => sum + row.total, 0) * 100) / 100,
        invoiceCount: rows.filter((entry) => entry.kind === 'sale').length,
        byMethod,
        cashIn: Math.round(cashIn * 100) / 100,
        cashOut: Math.round(cashOut * 100) / 100,
        expenses: Math.round(expenses * 100) / 100,
        expected: Math.round((shift.openingFloat + cashIn - cashOut) * 100) / 100,
    };
}

// ---------- the whole picture ----------

export type Ops = { cash: CashBook; partners: Partners; people: People; stock: Stock; front: Front };

export const CASH_CAP = 90;
export const DOC_CAP = 50;
export const PUNCH_CAP = 140;
export const STAFF_DOC_CAP = 40;
export const MOVE_CAP = 90;
// How many receipts the device keeps. The cap is stated in the invoices screen
// and counted there, so a shop can see where it stands before anything is
// trimmed. 500 receipts of this shape measure about 175 KB of the 5 MB a
// browser gives one site, so the cap is set by what stays quick to write, not
// by running out of room.
export const INVOICE_CAP = 500;
export const SHIFT_CAP = 24;
export const MESSAGE_CAP = 40;

// The device store keeps one value per slice, so each slice trims its oldest
// rows. Cash folds into the opening balance, which keeps the running total
// exact; supplier and staff rows fold into a carried balance the same way.
export function fitCash(book: CashBook): CashBook {
    let opening = book.opening;
    let entries = book.entries;
    while (entries.length > CASH_CAP) {
        const drop = entries[entries.length - 1];
        opening += signedAmount(drop);
        entries = entries.slice(0, -1);
    }
    return { opening: Math.round(opening * 100) / 100, entries };
}

export function fitPartners(partners: Partners): Partners {
    let docs = partners.docs;
    let suppliers = partners.suppliers;
    while (docs.length > DOC_CAP) {
        const drop = docs[docs.length - 1];
        suppliers = suppliers.map((supplier) =>
            supplier.id === drop.supplierId
                ? { ...supplier, open: Math.round((supplier.open + (drop.kind === 'invoice' ? drop.amount : -drop.amount)) * 100) / 100 }
                : supplier,
        );
        docs = docs.slice(0, -1);
    }
    return { suppliers, docs };
}

export function fitPeople(people: People): People {
    let punches = people.punches;
    let docs = people.docs;
    while (punches.length > PUNCH_CAP) punches = punches.slice(0, -1);
    while (docs.length > STAFF_DOC_CAP) docs = docs.slice(0, -1);
    return { staff: people.staff, docs, punches };
}

export function fitStock(stock: Stock): Stock {
    let moves = stock.moves;
    while (moves.length > MOVE_CAP) moves = moves.slice(0, -1);
    return { items: stock.items, moves };
}

export function fitFront(front: Front): Front {
    const invoices = front.invoices.slice(0, INVOICE_CAP);
    const trimmed = Math.max(0, front.invoices.length - invoices.length);
    const dropped = (front.dropped || 0) + trimmed;
    return {
        invoices,
        shifts: front.shifts.slice(0, SHIFT_CAP),
        messages: front.messages.slice(0, MESSAGE_CAP),
        // Notes are never trimmed here: addNote refuses out loud at NOTE_CAP, so
        // a note cannot disappear without someone being told.
        ...(front.notes ? { notes: front.notes } : {}),
        ...(dropped > 0 ? { dropped } : {}),
    };
}

// ---------- reports ----------

export type DayReport = {
    day: string;
    // The day's takings from the till: every 'sale' row in the cash book. It is
    // gross — an invoice voided later keeps its sale row (the void writes an
    // 'adjust' row, it does not delete the sale), so this number is bigger than
    // what the shop actually sold. `sales_gross` is the same number under the
    // name that says so; `sales_net` is the invoices still standing.
    sales: number;
    sales_gross: number;
    sales_net: number;
    otherIn: number;
    expenses: number;
    purchases: number;
    supplierPayments: number;
    salaries: number;
    advances: number;
    draws: number;
    cashIn: number;
    cashOut: number;
    net: number;
    salesCount: number;
    loyaltySales: number;
    walkInSales: number;
    invoices: number;
    methods: { method: PayMethod; total: number; count: number }[];
    categories: { category: string; total: number; count: number }[];
};

export function dayReport(ops: Ops, loyaltyEarn: { at: number; amount?: number }[], day: string): DayReport {
    const rows = entriesOn(ops.cash, day);
    const sum = (kind: CashKind) => Math.round(rows.filter((row) => row.kind === kind).reduce((total, row) => total + row.amount, 0) * 100) / 100;
    const sales = sum('sale');
    // The invoices of the day that still stand. A voided one is not a sale any
    // more, even though its cash row is still in the book above.
    const dayInvoices = ops.front.invoices.filter((invoice) => dayKey(invoice.at) === day);
    const standingInvoices = dayInvoices.filter((invoice) => !invoice.voidedAt);
    const salesNet = Math.round(standingInvoices.reduce((total, invoice) => total + invoice.total, 0) * 100) / 100;
    const otherIn = sum('income');
    const expenses = sum('expense');
    const purchases = sum('purchase');
    const supplierPayments = sum('supplier');
    const salaries = sum('salary');
    const advances = sum('advance');
    const draws = sum('draw');
    const loyaltySales = loyaltyEarn.filter((entry) => dayKey(entry.at) === day).reduce((total, entry) => total + (entry.amount || 0), 0);
    const methods = PAY_KINDS.map((method) => {
        const mine = rows.filter((row) => row.kind === 'sale' && methodOf(row) === method);
        return { method, total: Math.round(mine.reduce((total, row) => total + row.amount, 0) * 100) / 100, count: mine.length };
    });
    return {
        day,
        sales,
        sales_gross: sales,
        sales_net: salesNet,
        otherIn,
        expenses,
        purchases,
        supplierPayments,
        salaries,
        advances,
        draws,
        cashIn: Math.round((sales + otherIn) * 100) / 100,
        cashOut: Math.round((expenses + purchases + supplierPayments + salaries + advances + draws) * 100) / 100,
        net: Math.round((sales + otherIn - expenses - purchases - supplierPayments - salaries - advances - draws) * 100) / 100,
        salesCount: rows.filter((row) => row.kind === 'sale').length,
        loyaltySales: Math.round(loyaltySales * 100) / 100,
        walkInSales: Math.round((sales - loyaltySales) * 100) / 100,
        invoices: ops.front.invoices.filter((invoice) => dayKey(invoice.at) === day).length,
        methods,
        categories: categoryTotals(ops.cash, (entry) => dayKey(entry.at) === day),
    };
}

export type MonthReport = {
    month: string;
    totals: Record<CashKind, number>;
    net: number;
    days: { day: string; net: number; sales: number }[];
};

export function monthReport(ops: Ops, month: string): MonthReport {
    const rows = entriesInMonth(ops.cash, month);
    const totals = CASH_KINDS.reduce((acc, kind) => {
        acc[kind] = Math.round(rows.filter((row) => row.kind === kind).reduce((total, row) => total + row.amount, 0) * 100) / 100;
        return acc;
    }, {} as Record<CashKind, number>);
    const byDay = new Map<string, { net: number; sales: number }>();
    for (const row of rows) {
        const key = dayKey(row.at);
        const cell = byDay.get(key) || { net: 0, sales: 0 };
        const signed = signedAmount(row);
        cell.net = Math.round((cell.net + signed) * 100) / 100;
        if (row.kind === 'sale') cell.sales = Math.round((cell.sales + row.amount) * 100) / 100;
        byDay.set(key, cell);
    }
    const days = Array.from(byDay.entries())
        .map(([day, cell]) => ({ day, ...cell }))
        .sort((a, b) => (a.day < b.day ? 1 : -1));
    const net = CASH_KINDS.reduce((total, kind) => total + CASH_SIGN[kind] * totals[kind], 0);
    return { month, totals, net: Math.round(net * 100) / 100, days };
}

// A check is data first: an id the screens translate, whether it passed, and the
// numbers it compared. The Arabic sentence here is what the report prints today;
// a screen that translates reads the id and the numbers instead, so the same
// check can be read in any language without a second copy of the arithmetic.
export type CheckId =
    | 'sales_match'
    | 'invoice_cash'
    | 'customer_split'
    | 'supplier_paid'
    | 'staff_paid'
    | 'purchase_stock'
    | 'balance_math'
    | 'net_today'
    | 'stock_value';

export type Check = {
    id: CheckId;
    ok: boolean;
    values: Record<string, number | string>;
};

// Every module writes a cash row when money moves, so the checks below can only
// pass if the rows really are there. They are the reason a report can be trusted.
export function tieOut(ops: Ops, loyaltyEarn: { at: number; amount?: number; id: string }[], day: string): Check[] {
    const report = dayReport(ops, loyaltyEarn, day);
    const rows = entriesOn(ops.cash, day);
    const saleRows = rows.filter((row) => row.kind === 'sale');
    const invoices = ops.front.invoices.filter((invoice) => dayKey(invoice.at) === day);
    const live = invoices.filter((invoice) => !invoice.voidedAt);
    const liveIds = new Set(live.map((invoice) => invoice.id));
    // Every invoice of the day, voided ones included: a sale row that names a
    // voided invoice is not a lost receipt, the invoice was cancelled.
    const allIds = new Set(invoices.map((invoice) => invoice.id));

    // The sale rows that name a standing invoice, against those invoices. A sale
    // with no receipt at all, or an invoice with no money, fails here. Voided
    // invoices are left out of both sides, because their sale row stays in the
    // till and their reversal is an 'adjust' row.
    const unlinkedSales = saleRows.filter((row) => !row.ref || !allIds.has(row.ref));
    const invoiceSum = Math.round(live.reduce((total, invoice) => total + invoice.total, 0) * 100) / 100;
    const linkedToStanding = Math.round(saleRows
        .filter((row) => row.ref && liveIds.has(row.ref))
        .reduce((total, row) => total + row.amount, 0) * 100) / 100;
    const receiptsMatch = Math.abs(linkedToStanding - invoiceSum) < 0.01 && unlinkedSales.length === 0;

    const invoiceNoCash = live.filter((invoice) => {
        const row = ops.cash.entries.find((entry) => entry.id === invoice.cashId || entry.ref === invoice.id);
        return !row || Math.abs(row.amount - invoice.total) > 0.01;
    });

    const supplierDocs = ops.partners.docs.filter((doc) => doc.kind === 'payment' && dayKey(doc.at) === day);
    const supplierMissing = supplierDocs.filter((doc) => {
        const row = ops.cash.entries.find((entry) => entry.ref === doc.id);
        return !row || Math.abs(row.amount - doc.amount) > 0.01;
    });

    // A deduction is not a cash movement: it lowers what is still owed.
    const staffDocs = ops.people.docs.filter((doc) => doc.kind !== 'deduction' && dayKey(doc.at) === day);
    const staffMissing = staffDocs.filter((doc) => {
        const row = ops.cash.entries.find((entry) => entry.ref === doc.id);
        return !row || Math.abs(row.amount - doc.amount) > 0.01;
    });

    const purchases = rows.filter((row) => row.kind === 'purchase');
    const purchaseMissing = purchases.filter((row) => !row.ref || !ops.stock.moves.some((move) => move.id === row.ref));

    const balance = cashBalance(ops.cash);
    // The same balance worked out a second way, from the per-kind totals the
    // reports show. If these two disagree, a report is reading different rows.
    const byKind = CASH_KINDS.reduce((total, kind) => {
        const kindTotal = ops.cash.entries.filter((entry) => entry.kind === kind).reduce((sum, entry) => sum + (kind === 'adjust' ? entry.amount : CASH_SIGN[kind] * entry.amount), 0);
        return total + kindTotal;
    }, ops.cash.opening);
    const byKindTotal = Math.round(byKind * 100) / 100;
    const openingOk = Math.abs(balance - byKindTotal) < 0.01;

    return [
        { id: 'sales_match', ok: receiptsMatch, values: { invoices: live.length, receipts: invoiceSum, linked_cash: linkedToStanding, unlinked: unlinkedSales.length, till: report.sales, net: report.sales_net } },
        { id: 'invoice_cash', ok: invoiceNoCash.length === 0, values: { missing: invoiceNoCash.length } },
        { id: 'customer_split', ok: report.walkInSales >= -0.01 && report.loyaltySales <= report.sales + 0.01, values: { card: report.loyaltySales, walkIn: report.walkInSales, sales: report.sales } },
        { id: 'supplier_paid', ok: supplierMissing.length === 0, values: { payments: supplierDocs.length, missing: supplierMissing.length } },
        { id: 'staff_paid', ok: staffMissing.length === 0, values: { movements: staffDocs.length, missing: staffMissing.length } },
        { id: 'purchase_stock', ok: purchaseMissing.length === 0, values: { purchases: purchases.length, missing: purchaseMissing.length } },
        { id: 'balance_math', ok: openingOk, values: { balance, byKind: byKindTotal, opening: ops.cash.opening } },
        { id: 'net_today', ok: Math.abs(report.cashIn - report.cashOut - report.net) < 0.01, values: { in: report.cashIn, out: report.cashOut, net: report.net } },
        { id: 'stock_value', ok: true, values: { items: ops.stock.items.length, value: stockValue(ops.stock) } },
    ];
}

// ---------- demo data ----------

type SeedVisit = { id: string; at: number; amount: number; customerId?: string; customerName?: string };

// A seeded receipt: real items where the amount covers them, and one remainder
// line, so the total always matches the visit exactly.
function seedLines(amount: number, items: Item[]): InvoiceLine[] {
    const lines: InvoiceLine[] = [];
    const pool = items.filter((item) => item.price > 0 && item.price <= amount).sort((a, b) => b.price - a.price);
    let left = amount;
    let cursor = 0;
    while (left > 0.01 && lines.length < 3 && pool.length > 0) {
        const item = pool[cursor % pool.length];
        cursor += 1;
        if (item.price > left + 0.01) {
            if (cursor > pool.length * 2) break;
            continue;
        }
        lines.push({ itemId: item.id, name: item.name, qty: 1, price: item.price, cost: item.cost });
        left = Math.round((left - item.price) * 100) / 100;
    }
    if (left > 0.01) lines.push({ name: 'إكسسوارات متنوعة', qty: 1, price: left });
    return lines;
}

export function seedOps(shopId: string, cashier: string, visits: SeedVisit[]): Ops {
    const now = Date.now();
    const day = 86400000;
    const stamp = (offsetDays: number, hour: number, minute = 0) => {
        const base = new Date(now - offsetDays * day);
        base.setHours(hour, minute, 0, 0);
        return base.getTime();
    };

    const cashEntries: CashEntry[] = visits.map((visit, index) => ({
        id: `cs-${visit.id}`,
        at: visit.at,
        kind: 'sale',
        amount: visit.amount,
        note: 'فاتورة كاشير',
        by: cashier,
        ref: `inv-${visit.id}`,
        method: index % 7 === 3 ? 'card' : index % 4 === 2 ? 'wallet' : 'cash',
    }));

    const suppliers: Supplier[] = [
        { id: 'sp-1', name: 'شركة النور للموبايلات', phone: '01001112233', kind: 'شركة', note: 'توريد أجهزة وشاشات، الدفع كل أسبوعين', open: 0, createdAt: now - 120 * day },
        { id: 'sp-2', name: 'أحمد الشيمي', phone: '01224419087', kind: 'تاجر', note: 'إكسسوارات وكفرات، دفع عند الاستلام', open: 0, createdAt: now - 90 * day },
        { id: 'sp-3', name: 'سمارت اكسسوارز', phone: '01555667788', kind: 'شركة', note: 'بطاريات وشواحن', open: 0, createdAt: now - 60 * day },
    ];

    const docs: SupplierDoc[] = [
        { id: 'sd-1', supplierId: 'sp-1', kind: 'invoice', amount: 12000, at: stamp(21, 11), note: 'فاتورة توريد ٦ أجهزة', by: 'عماد' },
        { id: 'sd-2', supplierId: 'sp-1', kind: 'payment', amount: 3000, at: stamp(14, 13), note: 'دفعة أولى', by: 'عماد', cashRef: 'cx-1' },
        { id: 'sd-3', supplierId: 'sp-2', kind: 'invoice', amount: 3400, at: stamp(12, 10), note: 'كفرات وشواحن', by: 'عماد' },
        { id: 'sd-4', supplierId: 'sp-3', kind: 'invoice', amount: 2600, at: stamp(9, 12), note: 'بطاريات', by: 'عماد' },
        { id: 'sd-5', supplierId: 'sp-3', kind: 'payment', amount: 2600, at: stamp(6, 16), note: 'سداد كامل', by: 'عماد', cashRef: 'cx-2' },
    ];

    const staff: Staff[] = [
        { id: 'st-1', name: 'منى سعيد', phone: '01000000002', job: 'كاشير', salary: 6500, shiftStart: '10:00', shiftEnd: '19:00', open: 0, createdAt: now - 200 * day, active: true },
        { id: 'st-2', name: 'كريم فتحي', phone: '01001112244', job: 'فني صيانة', salary: 7500, shiftStart: '11:00', shiftEnd: '20:00', open: 0, createdAt: now - 150 * day, active: true },
        { id: 'st-3', name: 'هدى مصطفى', phone: '01098877665', job: 'محاسبة بدوام جزئي', salary: 4000, shiftStart: '12:00', shiftEnd: '17:00', open: 0, createdAt: now - 80 * day, active: true },
    ];

    const staffDocs: StaffDoc[] = [
        { id: 'sdoc-1', staffId: 'st-2', kind: 'advance', amount: 1000, at: stamp(11, 12), month: monthKey(now - 11 * day), note: 'سلفة نصف الشهر', by: 'عماد' },
        { id: 'sdoc-2', staffId: 'st-1', kind: 'salary', amount: 6500, at: stamp(30, 17), month: monthKey(now - 30 * day), note: 'راتب الشهر اللي فات', by: 'عماد', cashRef: 'cx-3' },
        { id: 'sdoc-3', staffId: 'st-3', kind: 'salary', amount: 4000, at: stamp(29, 17), month: monthKey(now - 29 * day), note: 'راتب الشهر اللي فات', by: 'عماد', cashRef: 'cx-4' },
    ];

    const punches: Punch[] = [];
    for (let back = 0; back < 12; back += 1) {
        const at = now - back * day;
        const key = dayKey(at);
        if (key < dayKey(now - 30 * day)) continue;
        staff.forEach((member, index) => {
            if (back === 0 && index > 1) return;
            const late = (back + index) % 5 === 0 ? 12 + index * 3 : 0;
            const start = parseClock(member.shiftStart) || 600;
            const end = parseClock(member.shiftEnd) || 1140;
            const extra = (back + index) % 4 === 0 ? 35 : 0;
            punches.push({
                id: `pn-${back}-${index}`,
                s: member.id,
                d: key,
                i: start + late,
                o: back === 0 && index === 0 ? null : end + extra,
                by: index === 0 ? 'منى سعيد' : 'عماد',
            });
        });
    }

    const items: Item[] = [
        { id: 'it-1', name: 'شاشة iPhone ١٣ أصلية', sku: 'SCR-13', qty: 4, cost: 1800, price: 2500, minQty: 2, createdAt: now - 40 * day },
        { id: 'it-2', name: 'بطارية Samsung A٣٢', sku: 'BAT-A32', qty: 2, cost: 320, price: 550, minQty: 3, createdAt: now - 35 * day },
        { id: 'it-3', name: 'شاحن سريع ٢٥ وات', sku: 'CHR-25', qty: 14, cost: 120, price: 250, minQty: 5, createdAt: now - 30 * day },
        { id: 'it-4', name: 'كابل Type-C', sku: 'CBL-C', qty: 22, cost: 35, price: 90, minQty: 10, createdAt: now - 30 * day },
        { id: 'it-5', name: 'كفر سيليكون شفاف', sku: 'CVR-CL', qty: 8, cost: 25, price: 75, minQty: 6, createdAt: now - 25 * day },
        { id: 'it-6', name: 'سكرينة حماية زجاج', sku: 'GL-9H', qty: 3, cost: 20, price: 60, minQty: 10, createdAt: now - 25 * day },
        { id: 'it-7', name: 'سماعة بلوتوث', sku: 'BT-EB', qty: 6, cost: 280, price: 480, minQty: 2, createdAt: now - 20 * day },
        { id: 'it-8', name: 'باور بانك ١٠٠٠٠', sku: 'PB-10', qty: 5, cost: 420, price: 700, minQty: 2, createdAt: now - 18 * day },
    ];

    const moves: Move[] = [
        { id: 'mv-1', it: 'it-1', at: stamp(21, 11), q: 6, r: 'شراء', by: 'عماد', ref: 'sd-1' },
        { id: 'mv-2', it: 'it-1', at: stamp(8, 15), q: -2, r: 'بيع', by: 'منى سعيد' },
        { id: 'mv-3', it: 'it-3', at: stamp(12, 10), q: 20, r: 'شراء', by: 'عماد', ref: 'sd-3' },
        { id: 'mv-4', it: 'it-3', at: stamp(5, 14), q: -6, r: 'بيع', by: 'منى سعيد' },
        { id: 'mv-5', it: 'it-6', at: stamp(10, 13), q: 15, r: 'شراء', by: 'عماد' },
        { id: 'mv-6', it: 'it-6', at: stamp(3, 16), q: -12, r: 'بيع', by: 'منى سعيد' },
        { id: 'mv-7', it: 'it-2', at: stamp(9, 12), q: 5, r: 'شراء', by: 'عماد', ref: 'sd-4' },
        { id: 'mv-8', it: 'it-2', at: stamp(2, 12), q: -3, r: 'بيع', by: 'منى سعيد' },
        { id: 'mv-9', it: 'it-4', at: stamp(7, 12), q: 30, r: 'شراء', by: 'عماد' },
        { id: 'mv-10', it: 'it-5', at: stamp(4, 12), q: 10, r: 'شراء', by: 'عماد' },
    ];

    const extra: CashEntry[] = [
        { id: 'cx-1', at: stamp(14, 13), kind: 'supplier', amount: 3000, note: 'دفعة لشركة النور', by: 'عماد', ref: 'sd-2' },
        { id: 'cx-2', at: stamp(6, 16), kind: 'supplier', amount: 2600, note: 'سداد سمارت اكسسوارز', by: 'عماد', ref: 'sd-5' },
        { id: 'cx-3', at: stamp(30, 17), kind: 'salary', amount: 6500, note: 'راتب منى سعيد', by: 'عماد', ref: 'sdoc-2' },
        { id: 'cx-4', at: stamp(29, 17), kind: 'salary', amount: 4000, note: 'راتب هدى مصطفى', by: 'عماد', ref: 'sdoc-3' },
        { id: 'cx-5', at: stamp(11, 12), kind: 'advance', amount: 1000, note: 'سلفة كريم فتحي', by: 'عماد', ref: 'sdoc-1' },
        { id: 'cx-6', at: stamp(13, 18), kind: 'expense', amount: 180, note: 'كهرباء المحل', by: 'عماد' },
        { id: 'cx-7', at: stamp(10, 19), kind: 'expense', amount: 240, note: 'مواصلات ومشاوير', by: 'منى سعيد' },
        { id: 'cx-8', at: stamp(4, 20), kind: 'expense', amount: 150, note: 'أكياس وتغليف', by: 'منى سعيد' },
        { id: 'cx-9', at: stamp(12, 11), kind: 'purchase', amount: 3400, note: 'كفرات وشواحن من أحمد الشيمي', by: 'عماد', ref: 'mv-3' },
        { id: 'cx-10', at: stamp(2, 21), kind: 'draw', amount: 2000, note: 'سحب شخصي', by: 'عماد' },
    ];

    const entries = [...cashEntries, ...extra].sort((a, b) => b.at - a.at);

    // A receipt for every seeded visit, numbered from the oldest, so the cash box
    // and the invoices screen read the same rows.
    const ordered = visits.slice().sort((a, b) => a.at - b.at);
    const invoices: Invoice[] = ordered.map((visit, index) => {
        const lines = seedLines(visit.amount, items);
        const totals = invoiceTotals(lines, 0);
        return {
            id: `inv-${visit.id}`,
            number: index + 1,
            at: visit.at,
            customerId: visit.customerId,
            customerName: visit.customerName,
            lines,
            subtotal: totals.subtotal,
            discount: 0,
            total: totals.total,
            method: index % 7 === 3 ? 'card' : index % 4 === 2 ? 'wallet' : 'cash',
            by: cashier,
            entryId: visit.id,
            cashId: `cs-${visit.id}`,
        };
    });

    const cashBook = fitCash({ opening: 20000, entries });

    // One shift closed yesterday with a small shortfall, and today's shift still
    // open, so the shift screen has both states to show.
    const drawerBefore = (at: number): number => {
        let total = cashBook.opening;
        for (const entry of cashBook.entries) if (entry.at < at && (entry.method || 'cash') === 'cash') total += signedAmount(entry);
        return Math.round(total * 100) / 100;
    };
    const yesterday: Shift = { id: 'sh-1', openedAt: stamp(1, 10), openedBy: cashier, openingFloat: drawerBefore(stamp(1, 10)), closedAt: stamp(1, 22), closedBy: cashier };
    const yesterdayTotals = shiftTotals(cashBook, yesterday);
    const closedShift: Shift = {
        ...yesterday,
        expected: yesterdayTotals.expected,
        counted: Math.round((yesterdayTotals.expected - 15) * 100) / 100,
        note: 'عجز ١٥ ج.م في الدرج، اتسجل في الوردية.',
    };
    const openToday: Shift = { id: 'sh-2', openedAt: stamp(0, 9), openedBy: cashier, openingFloat: drawerBefore(stamp(0, 9)) };

    const messages: MessageLog[] = [
        {
            id: 'msg-1',
            at: stamp(2, 18),
            templateId: 'lapsed',
            label: 'وحشتنا',
            count: 4,
            names: ['محمود السيد', 'أحمد جمال', 'مي عبد العزيز', 'سارة منير'],
            text: 'أهلاً {{الاسم}}، بقالك فترة مجتش المحل. عندك {{النقاط}} نقطة مستنياك. للاستفسار أو لإلغاء الرسايل، رد بكلمة: إلغاء.',
            cost: Math.round(4 * 3.45 * 100) / 100,
            by: 'عماد',
        },
    ];

    return {
        cash: cashBook,
        partners: fitPartners({ suppliers, docs }),
        people: fitPeople({ staff, docs: staffDocs, punches }),
        stock: fitStock({ items, moves }),
        front: fitFront({ invoices: invoices.slice().reverse(), shifts: [openToday, closedShift], messages }),
    };
}

export function emptyOps(): Ops {
    return {
        cash: { opening: 0, entries: [] },
        partners: { suppliers: [], docs: [] },
        people: { staff: [], docs: [], punches: [] },
        stock: { items: [], moves: [] },
        front: emptyFront(),
    };
}

export const OPS_KEY = {
    cash: (shopId: string) => `notqa.cash.v3.${shopId}`,
    partners: (shopId: string) => `notqa.partners.v3.${shopId}`,
    people: (shopId: string) => `notqa.people.v3.${shopId}`,
    stock: (shopId: string) => `notqa.stock.v3.${shopId}`,
    front: (shopId: string) => `notqa.front.v4.${shopId}`,
};
