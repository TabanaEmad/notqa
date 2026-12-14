// What each tie-out check says, in the page's language.
//
// The arithmetic lives in lib/ops.ts and comes back as data: an id, whether it
// passed, and the numbers it compared. The words live here, once, so the report
// screen and the printed sheet read the same sentence and neither of them
// carries a second copy of the check.
import { activeLang, formatMoney, formatNumber, translate } from './i18n';
import type { Lang } from './i18n';
import type { Check, CheckId } from './ops';

type Text = { name: string; ok?: string; bad?: string; detail?: string };

const AR: Record<CheckId, Text> = {
    sales_match: {
        name: 'حركات بيع الفواتير الواقفة = مجموع الفواتير الواقفة',
        ok: '{invoices} فاتورة واقفة بمجموع {receipts}، وكل واحدة مربوطة بحركة خزينة بنفس مبلغها',
        bad: 'الحركات المربوطة بفواتير واقفة {linked_cash}، والفواتير الواقفة {receipts}. إجمالي الدرج {till} (بيشمل فواتير اتلغت بعد البيع).',
    },
    invoice_cash: {
        name: 'كل فاتورة ليها حركة خزينة بنفس المبلغ',
        ok: 'كل الفواتير النهاردة مربوطة بمبلغها في الخزينة',
        bad: '{missing} فاتورة من غير حركة خزينة مطابقة',
    },
    customer_split: {
        name: 'فواتير العملاء داخل مبيعات الخزينة',
        detail: 'مبيعات الكارت {card}، وزوار من غير كارت {walkIn}',
    },
    supplier_paid: {
        name: 'كل دفعة مورد ليها حركة في الخزينة',
        ok: '{payments} دفعة النهاردة، كلها مربوطة',
        bad: '{missing} دفعة من غير حركة خزينة',
    },
    staff_paid: {
        name: 'كل راتب أو سلفة ليها حركة في الخزينة',
        ok: '{movements} حركة مرتبات النهاردة، كلها مربوطة',
        bad: '{missing} حركة من غير حركة خزينة',
    },
    purchase_stock: {
        name: 'كل شراء مخزون مسجّل حركة مخزون',
        ok: '{purchases} عملية شراء النهاردة، كلها مربوطة بحركة مخزون',
        bad: '{missing} عملية شراء من غير حركة مخزون',
    },
    balance_math: {
        name: 'رصيد الخزينة = الافتتاحي + الداخل − الخارج',
        detail: 'الحركة بحركة {balance}، وبإجمالي كل نوع {byKind}، والافتتاحي {opening}',
    },
    net_today: {
        name: 'صافي النهاردة = الداخل − الخارج',
        detail: '{in} − {out} = {net}',
    },
    stock_value: {
        name: 'قيمة المخزون = الكمية × التكلفة',
        detail: '{items} صنف، قيمة {value} بتكلفة الشراء',
    },
};

// The numbers each sentence needs, already written in the page's numerals and
// with the currency the language uses.
function valuesOf(check: Check, money: (value: number) => string, count: (value: number) => string): Record<string, string> {
    const v = check.values;
    const at = (key: string) => Number(v[key]) || 0;
    switch (check.id) {
        case 'sales_match':
            return { invoices: count(at('invoices')), linked_cash: money(at('linked_cash')), receipts: money(at('receipts')), till: money(at('till')), net: money(at('net')), unlinked: count(at('unlinked')) };
        case 'invoice_cash':
        case 'supplier_paid':
        case 'staff_paid':
        case 'purchase_stock':
            return { missing: count(at('missing')), payments: count(at('payments')), movements: count(at('movements')), purchases: count(at('purchases')) };
        case 'customer_split':
            return { card: money(at('card')), walkIn: money(at('walkIn')), sales: money(at('sales')) };
        case 'balance_math':
            return { balance: money(at('balance')), byKind: money(at('byKind')), opening: money(at('opening')) };
        case 'net_today':
            return { in: money(at('in')), out: money(at('out')), net: money(at('net')) };
        case 'stock_value':
            return { items: count(at('items')), value: money(at('value')) };
        default:
            return {};
    }
}

export function checkText(check: Check, lang: Lang = activeLang()): { name: string; detail: string } {
    const row = AR[check.id];
    const money = (value: number) => formatMoney(lang, value);
    const count = (value: number) => formatNumber(lang, value);
    const values = valuesOf(check, money, count);
    const name = translate(lang, `checks.${check.id}.name`, row.name);
    if (row.detail) return { name, detail: translate(lang, `checks.${check.id}.detail`, row.detail, values) };
    if (check.ok) return { name, detail: translate(lang, `checks.${check.id}.ok`, row.ok || '', values) };
    const bad = translate(lang, `checks.${check.id}.bad`, row.bad || '', values);
    // A sale row with no invoice is the one case that names its own count.
    const unlinked = Number(check.values.unlinked) || 0;
    if (check.id === 'sales_match' && unlinked > 0) {
        return { name, detail: `${bad} ${translate(lang, 'checks.sales_match.unlinked', '{unlinked} حركة بيع مش مربوطة بفاتورة.', { unlinked: count(unlinked) })}` };
    }
    return { name, detail: bad };
}
