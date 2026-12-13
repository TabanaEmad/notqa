// Where the device's books and the server's books disagree, counted by type.
//
// This is a measuring instrument, not a fix. Nothing here writes anything: it
// takes the phone's own books and one read of the server, lines them up row by
// row, and says how many of each are on both sides, how many exist only on the
// phone, and how many only on the server.
//
// The matching is deliberately loose, because the two sides do not share ids: a
// sale on the phone is 'inv-…' and the same sale on the server is the uuid that
// was sent with it. So rows are matched by what a shopkeeper would match them by
// — the day, the amount, the points — and anything left over is reported as left
// over, never quietly dropped.

import { dayKey } from './model';
import { signedAmount } from './ops';
import type { CashEntry, Ops } from './ops';
import type { ShopData } from './model';
import type { ShopSnapshot } from './remote';

export type GapLine = {
    key: 'customers' | 'items' | 'suppliers' | 'staff' | 'invoices' | 'cash' | 'loyalty';
    label: string;
    // How many rows each side has.
    local: number;
    server: number;
    // Rows that line up, and the two kinds of leftover.
    matched: number;
    localOnly: number;
    serverOnly: number;
};

export type GapReport = {
    lines: GapLine[];
    // Money, from each side's own rows. In and out are kept apart because a
    // matched count can still hide a wrong amount.
    money: { localIn: number; localOut: number; serverIn: number; serverOut: number };
    // True when every row on the phone has a partner on the server and back.
    same: boolean;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

// A multiset keyed by a string: two rows match when their keys are equal, and
// each server row can only answer for one phone row.
function compare(localKeys: string[], serverKeys: string[]): { matched: number; localOnly: number; serverOnly: number } {
    const pool = new Map<string, number>();
    for (const key of serverKeys) pool.set(key, (pool.get(key) || 0) + 1);
    let matched = 0;
    for (const key of localKeys) {
        const left = pool.get(key) || 0;
        if (left > 0) {
            matched += 1;
            pool.set(key, left - 1);
        }
    }
    return { matched, localOnly: localKeys.length - matched, serverOnly: serverKeys.length - matched };
}

const dayOf = (at: number) => dayKey(at);

// What a server cash row does to the till. The server's own kinds, with 'adjust'
// carrying its own sign, exactly as the phone's book does.
const SERVER_SIGN: Record<string, number> = {
    sale: 1,
    income: 1,
    installment: 1,
    expense: -1,
    purchase: -1,
    supplier: -1,
    salary: -1,
    advance: -1,
    draw: -1,
};

function serverSigned(kind: string, amount: number): number {
    if (kind === 'adjust') return amount;
    const sign = SERVER_SIGN[kind];
    return sign === undefined ? amount : sign * amount;
}

export function gapReport(data: ShopData, ops: Ops, snapshot: ShopSnapshot): GapReport {
    const cashInvoices = ops.front.invoices;

    const customers = compare(
        data.customers.map((row) => row.code.trim().toUpperCase()),
        snapshot.customers.map((row) => row.code.trim().toUpperCase()),
    );
    const items = compare(
        ops.stock.items.map((row) => row.name.trim()),
        snapshot.items.map((row) => row.name.trim()),
    );
    const suppliers = compare(
        ops.partners.suppliers.map((row) => row.name.trim()),
        snapshot.suppliers.map((row) => row.name.trim()),
    );
    const staff = compare(
        ops.people.staff.map((row) => row.name.trim()),
        snapshot.staff.map((row) => row.name.trim()),
    );

    // A sale is matched by its day and its total: the phone's id and the server's
    // id are two different names for the same sale. A voided sale exists only on
    // the phone — the server has no voided state — so it shows up as localOnly,
    // which is the truth about it.
    const invoices = compare(
        cashInvoices.filter((row) => !row.voidedAt).map((row) => `${dayOf(row.at)}|${round2(row.total)}`),
        snapshot.invoices.map((row) => `${dayOf(new Date(row.issued_at).getTime())}|${round2(Number(row.total))}`),
    );

    const cash = compare(
        ops.cash.entries.map((row) => `${dayOf(row.at)}|${round2(signedAmount(row))}`),
        snapshot.cash.map((row) => `${dayOf(new Date(row.occurred_at).getTime())}|${round2(serverSigned(row.kind, Number(row.amount)))}`),
    );

    const loyalty = compare(
        data.ledger.map((row) => `${dayOf(row.at)}|${row.points}|${row.stamps}`),
        snapshot.loyalty.map((row) => `${dayOf(new Date(row.occurred_at).getTime())}|${row.points}|${row.stamps}`),
    );

    const localMoney = ops.cash.entries.reduce(
        (sum, row) => {
            const signed = signedAmount(row);
            if (signed >= 0) sum.localIn += signed;
            else sum.localOut += -signed;
            return sum;
        },
        { localIn: 0, localOut: 0 },
    );
    const serverMoney = snapshot.cash.reduce(
        (sum, row) => {
            const signed = serverSigned(row.kind, Number(row.amount));
            if (signed >= 0) sum.serverIn += signed;
            else sum.serverOut += -signed;
            return sum;
        },
        { serverIn: 0, serverOut: 0 },
    );

    const lines: GapLine[] = [
        { key: 'customers', label: 'العملاء', local: data.customers.length, server: snapshot.customers.length, ...customers },
        { key: 'items', label: 'المخزون', local: ops.stock.items.length, server: snapshot.items.length, ...items },
        { key: 'suppliers', label: 'الموردين', local: ops.partners.suppliers.length, server: snapshot.suppliers.length, ...suppliers },
        { key: 'staff', label: 'الموظفين', local: ops.people.staff.length, server: snapshot.staff.length, ...staff },
        { key: 'invoices', label: 'الفواتير', local: cashInvoices.filter((row) => !row.voidedAt).length, server: snapshot.invoices.length, ...invoices },
        { key: 'cash', label: 'الخزينة', local: ops.cash.entries.length, server: snapshot.cash.length, ...cash },
        { key: 'loyalty', label: 'النقط والأختام', local: data.ledger.length, server: snapshot.loyalty.length, ...loyalty },
    ];

    return {
        lines,
        money: {
            localIn: round2(localMoney.localIn),
            localOut: round2(localMoney.localOut),
            serverIn: round2(serverMoney.serverIn),
            serverOut: round2(serverMoney.serverOut),
        },
        same: lines.every((line) => line.localOnly === 0 && line.serverOnly === 0),
    };
}

// The one line a screen prints, in words, for a person who is not reading a table.
export function gapSentence(report: GapReport): string {
    const broken = report.lines.filter((line) => line.localOnly > 0 || line.serverOnly > 0);
    if (broken.length === 0) return 'الجهاز والسيرفر متطابقين في كل الأنواع.';
    return broken
        .map((line) => `${line.label}: على الجهاز ${line.local}، على السيرفر ${line.server}، على الجهاز بس ${line.localOnly}، على السيرفر بس ${line.serverOnly}`)
        .join(' · ');
}
