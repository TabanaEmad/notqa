// الفاتورة على السيرفر: معرّفها هناك هو نفس المعرّف اللي بيتبعت مع الطلب
// (p_id)، لأن ده اللي بيخلي إعادة الإرسال ما تعملش فاتورة تانية. بنحتفظ بالربط
// على الجهاز عشان زرار «رجّع الفاتورة» يعرف يبعت للسيرفر رقم الفاتورة الصح.
//
// الأجهزة اللي سجلت فواتير قبل الملف ده مفيهاش الربط، فالسيرفر مش هيتعرف عليه
// من المحلي، والشاشة بتقول كده بدل ما ترجّع فاتورة غلط.

const LINK_KEY = 'notqa.server.invoices.v1';
const REVERSED_KEY = 'notqa.server.reversed.v1';

function read<T>(key: string, fallback: T): T {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
        return fallback;
    }
}

function write(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // التخزين مقفول: الربط بيعيش للزيارة دي بس
    }
}

export function rememberServerInvoice(localId: string, serverId: string) {
    if (!localId || !serverId) return;
    const map = read<Record<string, string>>(LINK_KEY, {});
    map[localId] = serverId;
    write(LINK_KEY, map);
}

export function serverInvoiceId(localId: string): string | null {
    const map = read<Record<string, string>>(LINK_KEY, {});
    return map[localId] || null;
}

export function markReversed(localId: string) {
    const rows = read<Record<string, number>>(REVERSED_KEY, {});
    rows[localId] = Date.now();
    write(REVERSED_KEY, rows);
}

export function reversedAt(): Record<string, number> {
    return read<Record<string, number>>(REVERSED_KEY, {});
}

// رسالة الرفض اللي جاية من السيرفر ممكن تكون SQL إنجليزي خام. اللي بيشوفها
// صاحب المحل لازم تكون جملة عربية قصيرة، والتفاصيل في الكونسول بس.
export function cleanReason(text: string): string {
    const raw = String(text || '').trim();
    if (!raw) return '';
    const technical = /duplicate key|unique constraint|violates|PGRST|syntax error|uuid|column|relation|permission denied|_idx/i.test(raw);
    const arabic = /[\u0600-\u06FF]/.test(raw);
    if (!technical && arabic) return raw;
    if (/duplicate key|unique constraint/i.test(raw)) return 'بيانات مكررة على السيرفر — كلّم الدعم.';
    return 'الرفع اترفض. التفاصيل في سجل الأخطاء.';
}
