import pathlib

p = pathlib.Path('src/store.ts')
s = p.read_text()
pairs = []

pairs.append((
"import { can } from './lib/perms';",
"""import { can } from './lib/perms';
import { activeLang, countWord, formatMoney, num, say } from './lib/i18n';
import { entryWord } from './i18n/counts';"""))

pairs.append((
"export type Store = {",
"""// The result bar under every button is read by the same person who reads the
// screen, so the store answers in the shop's language. Money comes out with its
// currency, counts with the language's numerals and its counting words.
const moneyText = (value: number) => formatMoney(activeLang(), value);
const payWord = (method: PayMethod) => say(`labels.pay.${method}`, PAY_LABEL[method]);
const pointsWord = (value: number) => countWord('points', value, say, num);
const stampsWord = (value: number) => countWord('stamps', value, say, num);
const roleWord = (role: Role) => say(`labels.role.${role}`, roleLabel(role));

export type Store = {"""))

pairs.append((
"const deny = (action: Action, what: string): Result => ({ ok: false, text: `مش من صلاحيتك: ${what}. الحساب ده ${roleLabel(role)}.` });",
"const deny = (action: Action, what: string): Result => ({ ok: false, text: say('store.deny', 'مش من صلاحيتك: {what}. الحساب ده {role}.', { what, role: roleWord(role) }) });"))

short = [
 ("'ضيف صنف واحد على الأقل للفاتورة.'", 'store.err.no_lines'),
 ("'فيه صنف في الفاتورة مش موجود في المخزون.'", 'store.err.line_missing'),
 ("'إجمالي الفاتورة لازم يكون أكبر من صفر.'", 'store.err.total_zero'),
 ("'العميل مش موجود.'", 'store.err.customer_missing'),
 ("'الفاتورة دي ملغية أصلاً.'", 'store.err.invoice_voided'),
 ("'الفاتورة دي مش موجودة.'", 'store.err.invoice_missing'),
 ("'المكافأة دي مش موجودة.'", 'store.err.reward_missing'),
 ("'الأختام مش كفاية.'", 'store.err.stamps_short'),
 ("'النقاط مش كفاية.'", 'store.err.points_short'),
 ("'الحركة دي مش موجودة في الدفتر.'", 'store.err.move_missing'),
 ("'الحركة دي ملغية أصلاً.'", 'store.err.move_voided'),
 ("'الحركة دي اتلغت قبل كده.'", 'store.err.undo_done'),
 ("'اكتب الملاحظة الأول.'", 'store.err.note_empty'),
 ("'الملاحظة اتحفظت.'", 'store.note.saved'),
 ("'الملاحظة اتشالت.'", 'store.note.deleted'),
 ("'اكتب اسم العميل.'", 'store.err.customer_name'),
 ("'الرقم لازم يكون موبايل مصري صح، زي 01012345678.'", 'store.err.phone_example'),
 ("'الرقم ده متسجل لعميل تاني عندك.'", 'store.err.phone_taken'),
 ("'تاريخ الميلاد بالشكل 14-03 أو 1997-03-14.'", 'store.err.birthday_shape'),
 ("'الرقم لازم يكون موبايل مصري صح.'", 'store.err.phone_invalid'),
 ("'اتحفظت بيانات العميل.'", 'store.customer.saved'),
 ("'الفاتورة دي متسجلة قبل كده من أقل من دقيقة ونص، فمش هتتسجل مرتين. لو دي فاتورة تانية بنفس المبلغ، استنى دقيقة ونص.'", 'store.err.duplicate_sale'),
 ("'فات أكتر من ربع ساعة على الفاتورة، وإلغاء فواتير اليوم كله من صلاحية صاحب المحل بس.'", 'store.err.void_window'),
 ("'اكتب سبب الإلغاء، عشان يفضل مكتوب في الفاتورة.'", 'store.err.void_reason'),
 ("'المكافأة دي اتخصمت من دقيقتين. لو العميل عايزها تاني، استنى دقيقتين.'", 'store.err.reward_duplicate'),
 ("'فات أكتر من ربع ساعة على الحركة، فمش هتتلغي من هنا.'", 'store.err.undo_window'),
]
for old, key in short:
    pairs.append((old, "say('%s', %s)" % (key, old)))

pairs += [
 ("`المتاح من ${item.name} ${item.qty} بس.`",
  "say('store.err.stock_short', 'المتاح من {item} {qty} بس.', { item: item.name, qty: num(item.qty) })"),
 ("`الفاتورة دي أقل من ${shop.pointsPerEgp} جنيه، فمش هتاخد نقطة ولا ختم. تقدر تسجلها كفاتورة زائر من غير كارت.`",
  "say('store.err.below_points_min', 'الفاتورة دي أقل من {min} جنيه، فمش هتاخد نقطة ولا ختم. تقدر تسجلها كفاتورة زائر من غير كارت.', { min: num(shop.pointsPerEgp) })"),
 ("const receipt = `فاتورة ${invoiceLabel(invoice)} بـ ${egp(totals.total)} ج.م (${PAY_LABEL[input.method]}).`;",
  "const receipt = say('store.sale.receipt', 'فاتورة {invoice} بـ {total} ({method}).', { invoice: invoiceLabel(invoice), total: moneyText(totals.total), method: payWord(input.method) });"),
 ("text: `${receipt} زائر من غير كارت، فمفيش نقاط، والفاتورة اتسجلت في الخزينة.`",
  "text: say('store.sale.guest', '{receipt} زائر من غير كارت، فمفيش نقاط، والفاتورة اتسجلت في الخزينة.', { receipt })"),
 ("? `${receipt} ${first} بقى عنده ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}، وكمّل ${shop.stampsForFree} أختام: ${data.rewards.find((reward) => reward.costStamps > 0)?.name || 'مكافأة'} جاهزة.`",
  "? say('store.sale.points_reward', '{receipt} {name} بقى عنده {points} و{stamps}، وكمّل {need} أختام: {reward} جاهزة.', { receipt, name: first, points: pointsWord(next.points), stamps: stampsWord(next.stamps), need: num(shop.stampsForFree), reward: data.rewards.find((reward) => reward.costStamps > 0)?.name || say('store.reward_word', 'مكافأة') })"),
 (": `${receipt} ${first} بقى عنده ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}.`,",
  ": say('store.sale.points', '{receipt} {name} بقى عنده {points} و{stamps}.', { receipt, name: first, points: pointsWord(next.points), stamps: stampsWord(next.stamps) }),"),
 ("text: `اتلغت ${invoiceLabel(invoice)} (${egp(invoice.total)} ج.م). النقاط رجعت، والفلوس اتعملت حركة عكسية في الخزينة، والبضاعة رجعت للمخزون.`",
  "text: say('store.sale.voided', 'اتلغت {invoice} ({total}). النقاط رجعت، والفلوس اتعملت حركة عكسية في الخزينة، والبضاعة رجعت للمخزون.', { invoice: invoiceLabel(invoice), total: moneyText(invoice.total) })"),
 ("text: `تم استبدال «${reward.name}». الباقي: ${pointsLabel(next.points)} و${stampsLabel(next.stamps)}.`",
  "text: say('store.redeem.done', 'تم استبدال «{reward}». الباقي: {points} و{stamps}.', { reward: reward.name, points: pointsWord(next.points), stamps: stampsWord(next.stamps) })"),
 ("text: `اتلغت: ${entryText(entry)}. الحركة العكسية اتكتبت في الدفتر، والأصل باقي مكانه.`",
  "text: say('store.undo.done', 'اتلغت: {entry}. الحركة العكسية اتكتبت في الدفتر، والأصل باقي مكانه.', { entry: entryWord(entry, say, num) })"),
 ("text: `الجهاز بيشيل ${NOTE_CAP} ملاحظة. امسح ملاحظة قديمة الأول، ومفيش حاجة بتتشال لوحدها.`",
  "text: say('store.err.note_cap', 'الجهاز بيشيل {cap} ملاحظة. امسح ملاحظة قديمة الأول، ومفيش حاجة بتتشال لوحدها.', { cap: num(NOTE_CAP) })"),
 ("text: done ? 'اتقفلت.' : 'رجعت مفتوحة.'",
  "text: done ? say('store.note.closed', 'اتقفلت.') : say('store.note.reopened', 'رجعت مفتوحة.')"),
 ("text: `هترجع بعد ${days} يوم.`",
  "text: say('store.note.snoozed', 'هترجع بعد {days} يوم.', { days: num(days) })"),
 ("text: `النسخة دي بتشيل ${CUSTOMER_LIMIT} عميل. امسح عميل قديم أو استخدم النسخة اللي على سيرفر.`",
  "text: say('store.err.customer_cap', 'النسخة دي بتشيل {cap} عميل. امسح عميل قديم أو استخدم النسخة اللي على سيرفر.', { cap: num(CUSTOMER_LIMIT) })"),
 ("text: `تم. ${customer.name} اتضاف بكود ${customer.code}.`",
  "text: say('store.customer.added', 'تم. {name} اتضاف بكود {code}.', { name: customer.name, code: customer.code })"),
]

acts = {
 'تسجيل فاتورة': 'act.sale', 'إلغاء فاتورة': 'act.void_sale', 'استبدال مكافأة': 'act.redeem',
 'تراجع عن حركة': 'act.undo_move', 'إضافة عميل': 'act.add_customer', 'تعديل بيانات العميل': 'act.edit_customer',
 'فتح وردية': 'act.open_shift', 'تقفيل وردية': 'act.close_shift', 'تجهيز رسايل': 'act.messages',
 'حذف بيانات عميل': 'act.delete_customer', 'تعديل المكافآت': 'act.rewards', 'تعديل إعدادات المحل': 'act.shop_settings',
 'إضافة حساب': 'act.add_account', 'إعادة ضبط المحل': 'act.reset_shop', 'تسجيل حركة في الخزينة': 'act.cash_add',
 'التراجع عن حركة خزينة': 'act.cash_undo', 'تعديل رصيد أول المدة': 'act.cash_opening', 'إضافة مورد': 'act.add_supplier',
 'تسجيل فاتورة مورد': 'act.supplier_invoice', 'دفعة لمورد': 'act.supplier_payment', 'إضافة موظف': 'act.add_staff',
 'تعديل الراتب': 'act.salary', 'قبض سلفة': 'act.advance', 'قبض راتب': 'act.pay_salary', 'خصم على الموظف': 'act.deduction',
 'تعديل حضور': 'act.attendance_edit', 'إضافة صنف': 'act.add_item', 'شراء مخزون': 'act.stock_buy',
 'صرف من المخزون': 'act.stock_take', 'تعديل صنف': 'act.edit_item',
}

missing = []
for old, new in pairs:
    if old not in s:
        missing.append(old[:70])
        continue
    s = s.replace(old, new)

wrapped = 0
for ar, key in acts.items():
    old = ", '%s')" % ar
    if old in s:
        s = s.replace(old, ", say('%s', '%s'))" % (key, ar))
        wrapped += 1

p.write_text(s)
print('missing:', missing)
print('actions wrapped:', wrapped)
