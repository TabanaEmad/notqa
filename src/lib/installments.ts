// Instalments: a customer takes goods now and pays across months.
//
// This file is the contract the screens are built on: the shapes that are stored
// and the arithmetic that decides what is owed, what is late and what is due this
// month. Nothing here touches storage, the network or React, so a screen can call
// any of it with plain values and a test can call it with a fixed date.
//
// Money is Egyptian pounds as a number, the same as the rest of the books. Days
// are 'YYYY-MM-DD' keys, the same as dayKey() in lib/model, so a due date is
// compared as text and never drifts with a timezone.

import type { PayMethod } from './ops';

export type PlanStatus = 'open' | 'done' | 'cancelled';

// A part's state is worked out, never stored: the date and the payments decide.
export type PartStatus = 'paid' | 'late' | 'due' | 'upcoming';

export type InstallmentPlan = {
    id: string;
    // The server's own row, once the plan has been sent. A plan that lives only
    // on the device has no serverId, and the customer's code cannot point at it.
    serverId?: string;
    shopId: string;
    customerId: string;
    customerName: string;
    // Whether the customer is still a live customer in this shop, as the server
    // says it. A plan whose customer was archived keeps its history; the screen
    // only needs to know not to offer a new collection to somebody who left.
    // Undefined on a plan that lives only on the device.
    customerArchived?: boolean;
    // The invoice that opened the plan, when it came from the counter.
    invoiceId?: string;
    total: number;
    // What the customer paid at the counter the day the plan opened.
    downPayment: number;
    parts: number;
    // The first due date, and how many months apart the parts are. 1 is monthly,
    // and the due day stays the same day of the month for the whole plan.
    startsOn: string;
    everyMonths: number;
    note?: string;
    status: PlanStatus;
    createdAt: number;
    createdBy: string;
};

export type InstallmentPart = {
    id: string;
    planId: string;
    seq: number;
    dueOn: string;
    amount: number;
};

export type InstallmentPayment = {
    id: string;
    planId: string;
    partId: string;
    at: number;
    amount: number;
    method: PayMethod;
    // The money box movement this payment wrote, so the books and the plan can
    // be tied together the same way a supplier payment is.
    cashRef?: string;
    by: string;
    note?: string;
};

// What the shop says to its customers. The owner writes it, the owner approves
// it, and the owner can take it down. A cashier never publishes.
export type PostState = 'draft' | 'pending' | 'published' | 'removed';

export type ShopPost = {
    id: string;
    shopId: string;
    title: string;
    body: string;
    imagePath?: string | null;
    state: PostState;
    createdBy: string;
    createdAt: number;
    approvedBy?: string | null;
    approvedAt?: number | null;
};

const DAY = 86400000;
const CAIRO = 'Africa/Cairo';

// ---------- days ----------

// The day a payment happened, on the shop's clock. A payment at 00:30 in Cairo is
// still the 14th, not the 13th because the machine thinks in UTC: the same rule
// the rest of the books use.
export function dayText(at: number): string {
    return new Date(at).toLocaleDateString('en-CA', { timeZone: CAIRO });
}

function parts(day: string): { year: number; month: number; day: number } {
    return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) };
}

function stamp(year: number, month: number, day: number): string {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function lastDayOf(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDay(day: string): number {
    const at = parts(day);
    return Date.UTC(at.year, at.month - 1, at.day);
}

export function addDays(day: string, days: number): string {
    return new Date(parseDay(day) + days * DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
    return Math.round((parseDay(to) - parseDay(from)) / DAY);
}

// The same day of the month, that many months later. The shop keeps a due day of
// its own (the 5th, the 31st), and a short month takes the last day it has: the
// 31st becomes the 30th in a 30-day month and the 28th or 29th in February. The
// due day itself never changes, so March goes back to the 31st.
export function addMonths(day: string, months: number): string {
    const at = parts(day);
    const monthIndex = at.month - 1 + months;
    const year = at.year + Math.floor(monthIndex / 12);
    const month = ((monthIndex % 12) + 12) % 12 + 1;
    return stamp(year, month, Math.min(at.day, lastDayOf(year, month)));
}

// Where a due day lands in a given month, clamped the same way. This is what a
// reminder asks: the part due in March for a customer whose day is the 31st.
export function dueDayIn(monthKey: string, dueDay: number): string {
    const year = Number(monthKey.slice(0, 4));
    const month = Number(monthKey.slice(5, 7));
    return stamp(year, month, Math.min(dueDay, lastDayOf(year, month)));
}

export function dueDayOf(day: string): number {
    return parts(day).day;
}

// ---------- the split ----------

// What the plan actually spreads: the total minus what was paid up front.
export function financedOf(plan: InstallmentPlan): number {
    return Math.max(0, Math.round((plan.total - plan.downPayment) * 100) / 100);
}

// The parts, as money. The last part carries the rounding, so the parts always
// add up to the financed amount exactly: a plan of 1,000 over 3 is 333.33 +
// 333.33 + 333.34, never 999.99.
export function partAmounts(plan: InstallmentPlan): number[] {
    const count = Math.max(1, Math.floor(plan.parts));
    const total = Math.round(financedOf(plan) * 100);
    const each = Math.floor(total / count);
    const amounts: number[] = [];
    for (let index = 0; index < count; index += 1) {
        amounts.push((index === count - 1 ? total - each * (count - 1) : each) / 100);
    }
    return amounts;
}

// The whole schedule, ready to be written once when the plan is opened.
export function scheduleOf(plan: InstallmentPlan): InstallmentPart[] {
    return partAmounts(plan).map((amount, index) => ({
        id: `${plan.id}-p${index + 1}`,
        planId: plan.id,
        seq: index + 1,
        dueOn: addMonths(plan.startsOn, index * Math.max(1, plan.everyMonths)),
        amount,
    }));
}

// ---------- what is paid and what is left ----------

export function paidOnPart(partId: string, payments: InstallmentPayment[]): number {
    const sum = payments.filter((payment) => payment.partId === partId).reduce((total, payment) => total + payment.amount, 0);
    return Math.round(sum * 100) / 100;
}

export function paidOf(plan: InstallmentPlan, payments: InstallmentPayment[]): number {
    const mine = payments.filter((payment) => payment.planId === plan.id);
    const sum = mine.reduce((total, payment) => total + payment.amount, 0);
    return Math.round((plan.downPayment + sum) * 100) / 100;
}

export function remainingOf(plan: InstallmentPlan, payments: InstallmentPayment[]): number {
    return Math.max(0, Math.round((plan.total - paidOf(plan, payments)) * 100) / 100);
}

// ---------- the state of one part ----------

export function partStatus(part: InstallmentPart, payments: InstallmentPayment[], today: string): PartStatus {
    const paid = paidOnPart(part.id, payments);
    if (paid >= part.amount - 0.005) return 'paid';
    if (part.dueOn < today) return 'late';
    if (part.dueOn === today) return 'due';
    return 'upcoming';
}

export type PlanStanding = {
    paid: number;
    remaining: number;
    late: number;
    lateParts: number;
    dueThisMonth: number;
    nextDueOn: string | null;
    nextDueAmount: number;
};

// Everything a screen or a reminder needs about one plan, in one pass.
export function standingOf(plan: InstallmentPlan, parts: InstallmentPart[], payments: InstallmentPayment[], today: string): PlanStanding {
    const month = today.slice(0, 7);
    let late = 0;
    let lateParts = 0;
    let dueThisMonth = 0;
    let nextDueOn: string | null = null;
    let nextDueAmount = 0;
    for (const part of parts) {
        const status = partStatus(part, payments, today);
        const left = Math.round((part.amount - paidOnPart(part.id, payments)) * 100) / 100;
        if (status === 'late') {
            late += left;
            lateParts += 1;
        }
        if ((status === 'late' || status === 'due') && part.dueOn.slice(0, 7) === month) dueThisMonth += left;
        if (status !== 'paid' && nextDueOn === null) {
            nextDueOn = part.dueOn;
            nextDueAmount = left;
        }
    }
    return {
        paid: paidOf(plan, payments),
        remaining: remainingOf(plan, payments),
        late: Math.round(late * 100) / 100,
        lateParts,
        dueThisMonth: Math.round(dueThisMonth * 100) / 100,
        nextDueOn,
        nextDueAmount: Math.round(nextDueAmount * 100) / 100,
    };
}

// A plan is done when nothing is left on it. The stored status follows this, it
// does not decide it.
export function planStatusOf(plan: InstallmentPlan, payments: InstallmentPayment[]): PlanStatus {
    if (plan.status === 'cancelled') return 'cancelled';
    return remainingOf(plan, payments) <= 0.005 ? 'done' : 'open';
}

// ---------- the customer's code ----------

// The address the customer opens. The code is the customer's own card code in
// that shop, which they already have; the part is what they were sent about.
// Nothing here is a secret the shop has to invent or remember.
export function installmentLink(siteUrl: string, shopId: string, code: string, partId: string): string {
    const base = siteUrl.replace(/\/$/, '');
    return `${base}/?s=${encodeURIComponent(shopId)}&c=${encodeURIComponent(code)}&p=${encodeURIComponent(partId)}`;
}
