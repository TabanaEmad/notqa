// What the database says when a row it already has is written again.
//
// Postgres answers a duplicate with 23505 and an English sentence naming the
// index — «duplicate key value violates unique constraint "customers_code_idx"».
// That is not something a shopkeeper can act on, and it says nothing about what
// to do next. Every upload path asks this file instead, so the same clash reads
// the same way wherever it happens, and the index name never reaches a screen.
//
// The index names here are the ones the database really has (checked against the
// schema): customers_code_idx, customers_phone_idx, inventory_items_sku_idx,
// invoices_shop_number_key, staff_shop_id_user_id_key, shop_members_shop_id_user_id_key.

import { say } from './i18n';

type Body = { message?: string; code?: string; details?: string } | null;

function parse(text: string): Body {
    try {
        return JSON.parse(text) as Body;
    } catch {
        return null;
    }
}

export function isDuplicate(status: number, text: string): boolean {
    if (status === 409) return true;
    const body = parse(text);
    if (body?.code === '23505') return true;
    return /duplicate key value/i.test(body?.message || text || '');
}

// One Arabic sentence per clash, or the general one when the index is not one we
// know by name.
export function duplicateMessage(text: string): string {
    const body = parse(text);
    const haystack = `${body?.message || ''} ${body?.details || ''} ${text || ''}`;
    if (/customers_code_idx/i.test(haystack)) {
        return say('dup.customer_code', 'الكود ده متسجل لعميل تاني في المحل. اطبع كارت بكود تاني.');
    }
    if (/customers_phone_idx/i.test(haystack)) {
        return say('dup.customer_phone', 'رقم الموبايل ده متسجل لعميل تاني في المحل.');
    }
    if (/inventory_items_sku_idx/i.test(haystack)) {
        return say('dup.item_sku', 'كود الصنف (SKU) ده متسجل لصنف تاني في المحل.');
    }
    if (/invoices_shop_number_key/i.test(haystack)) {
        return say('dup.invoice_number', 'رقم الفاتورة ده اتاخد قبل كده. جرّب تحفظ تاني.');
    }
    if (/staff_shop_id_user_id_key|shop_members_shop_id_user_id_key/i.test(haystack)) {
        return say('dup.member', 'الحساب ده متسجل في المحل قبل كده.');
    }
    return say('dup.general', 'البيانات دي متسجلة قبل كده على السيرفر.');
}
