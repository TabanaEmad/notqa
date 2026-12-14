/* ============================================================
   إعدادات المتجر — كل رقم فيه قابل للتغيير من مكان واحد
   ملاحظة: القيم المعلّمة ⚠️ مؤقتة للتجربة وبتحتاج قرار من عماد
   ============================================================ */

export const config = {
  brand: {
    name: 'الشرشابي للاستالس',
    short: 'الشرشابي',
    sub: 'للاستالس',
    latin: 'ELSHARSHABY',
    domain: 'elsharshaby.com',
  },

  currency: 'ج.م',

  // ⚠️ مؤقت — «تاريخ نهاية عرض الإطلاق» لسه قرار عماد (الخطة، بند 9)
  offer: {
    endsAt: '2027-01-15T23:59:59+02:00',
    provisional: true,
  },

  // نسب العربون — مقترح الخطة (40٪ جاهز / 50٪ مقاس خاص)، لسه قرار عماد (بند 2)
  deposit: { ready: 0.4, custom: 0.5 },
  depositProvisional: true,

  // ⚠️ بيانات التحويل مؤقتة — أرقام المحفظة وعنوان إنستاباي لسه مش متحددين (بند 7)
  payments: {
    vodafone: { id: 'vodafone', label: 'فودافون كاش', value: '0100 000 0000', provisional: true },
    instapay: { id: 'instapay', label: 'إنستاباي', value: 'elsharshaby@instapay', provisional: true },
    card: { id: 'card', label: 'فيزا / ماستركارد', state: 'soon', note: 'قريبًا — بوابة Kashier لسه بتتراجع' },
  },

  // مدد التصنيع بالأيام
  lead: { ready: [3, 5], made: [10, 16] },

  returns: { readyDays: 14, defectDays: 30 },
  customQuoteWindow: '24–48 ساعة',
  customQuoteExpiryDays: 7,
  unpaidOrderExpiryHours: 24,
  quoteValidityDays: 7,

  // ⚠️ مؤقت
  contact: { phone: '01X XXXX XXXX', whatsapp: null, provisional: true },

  // قايمة المراحل زي ما هي في الخطة
  orderFlow: [
    { id: 'awaiting_deposit', label: 'بانتظار العربون' },
    { id: 'review', label: 'تحت المراجعة' },
    { id: 'production', label: 'داخل التصنيع' },
    { id: 'ready', label: 'جاهز للتسليم' },
    { id: 'shipping', label: 'خرج للتوصيل' },
    { id: 'delivered', label: 'تم التسليم' },
  ],
};
