// رقم الفاتورة بييجي من السيرفر.
//
// الجهاز بيسجل الفاتورة الأول عشان الكاشير ما يستناش النت، لكن الرقم النهائي
// مش بتاعه: تسلسل واحد لكل محل على السيرفر، وإلا جهازين يطلعوا `INV-0001` في
// نفس المحل — وده يخرّب المرتجعات والحسابات.
//
// فالرقم اللي السيرفر رجّعه بيتحفظ هنا مربوطة بالفاتورة المحلية، وكل شاشة
// بتعرض أو بتطبع رقم فاتورة بتقراه من هنا. قبل ما يوصل: «معلّق».
const KEY = 'notqa.server.invoiceNumbers.v1';

function read(): Record<string, number> {
    try {
        const raw = window.localStorage.getItem(KEY);
        const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function write(map: Record<string, number>) {
    try {
        window.localStorage.setItem(KEY, JSON.stringify(map));
    } catch {
        // التخزين مقفول: الرقم بيعيش للزيارة دي بس
    }
}

export function rememberInvoiceNumber(localInvoiceId: string, number: number) {
    const value = Math.round(Number(number) || 0);
    if (!localInvoiceId || value <= 0) return;
    const map = read();
    if (map[localInvoiceId] === value) return;
    map[localInvoiceId] = value;
    write(map);
    try {
        window.dispatchEvent(new Event('notqa:invoice-number'));
    } catch {
        // مفيش حد بيسمع
    }
}

export function serverInvoiceNumber(localInvoiceId: string): number {
    if (!localInvoiceId) return 0;
    return Math.round(Number(read()[localInvoiceId]) || 0);
}
