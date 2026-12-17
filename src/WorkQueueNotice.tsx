import React, { useEffect, useState } from 'react';
import { useLang } from './lib/lang';
import { linkedShop } from './lib/sync';
import { SESSION_EVENT, storedSession } from './lib/supabase';
import { allWork, belongsToWork, removeWork, updateWork, WORK_EVENT } from './lib/workQueue';
import { flushQueue } from './lib/sync';
import { liveSession } from './lib/supabase';
import { Btn } from './ui';

export function useWorkChanges() {
    const [round, setRound] = useState(0);
    useEffect(() => {
        const changed = () => setRound((value) => value + 1);
        for (const event of [WORK_EVENT, 'storage', SESSION_EVENT, 'online']) window.addEventListener(event, changed);
        return () => { for (const event of [WORK_EVENT, 'storage', SESSION_EVENT, 'online']) window.removeEventListener(event, changed); };
    }, []);
    return round;
}

export function WorkQueueNotice() {
    const { t, num, day, time } = useLang();
    useWorkChanges();
    const shop = linkedShop();
    if (!shop) return null;
    const user = storedSession()?.user.id;
    const shopRows = allWork().filter((row) => row.shopId === shop);
    const rows = shopRows.filter((row) => belongsToWork(row, shop, user));
    const first = shopRows.find((row) => row.state === 'pending');
    const pending = rows.filter((row) => row.state === 'pending');
    const refused = rows.filter((row) => row.state === 'refused');
    const waitingError = pending.find((row) => row.error)?.error;
    // الصف المرفوض مابيتشالش لوحده: إما صاحب المحل يصلّح السبب ويجرّبه تاني، أو
    // يقول خلاص ويمسحه. من غير الاتنين، العداد بيفضل شايل رفض قديم للأبد.
    const retry = (row: (typeof rows)[number]) => {
        updateWork({ ...row, state: 'pending', error: undefined });
        void liveSession().then((session) => session && flushQueue(session)).catch(() => { /* الطابور بيحاول لوحده بعدين */ });
    };
    const kind = {
        sale: t('work.type.sale', 'فاتورة'),
        book: t('work.type.book', 'عملية في سجلات المحل'),
        cash: t('work.type.cash', 'حركة خزينة'),
        open: t('work.type.open', 'فتح وردية'),
        close: t('work.type.close', 'قفل وردية'),
        invoice_void: t('work.type.invoice_void', 'إلغاء فاتورة'),
        note_create: t('work.type.note', 'ملاحظة'),
        item_create: t('work.type.item', 'صنف جديد'),
        item_patch: t('work.type.item_edit', 'تعديل صنف'),
        customer_patch: t('work.type.customer', 'تعديل بيانات عميل'),
        stock_move: t('work.type.stock', 'حركة مخزون'),
        staff_save: t('work.type.staff', 'موظف'),
    };
    return (
        <div className="nq-note" aria-live="polite">
            <b>{t('work.pending', '{count} عملية لسه ماوصلتش للسيرفر.', { count: num(pending.length) })}</b>
            {first && !belongsToWork(first, shop, user) ? <p>{t('work.other_account', 'في عملية أقدم مستنية الحساب اللي سجلها على الجهاز ده. ادخل بالحساب ده الأول.')}</p> : null}
            {waitingError ? <p>{t('work.waiting_reason', 'سبب التأخير: {reason}', { reason: waitingError })}</p> : null}
            {refused.length ? (
                <details>
                    <summary>{t('work.refused', '{count} عملية مرفوضة. مش هتتبعت تاني تلقائيًا.', { count: num(refused.length) })}</summary>
                    <ul>
                        {refused.map((row) => (
                            <li key={row.id}>
                                {kind[row.kind]} · {`${day(row.at)} ${time(row.at)}`} · {row.error}
                                <span className="nq-act nq-act-row">
                                    <Btn small kind="ghost" onClick={() => retry(row)}>{t('work.refused.retry', 'جرّب تاني')}</Btn>
                                    <Btn small kind="ghost" onClick={() => removeWork(row)}>{t('work.refused.dismiss', 'امسح')}</Btn>
                                </span>
                            </li>
                        ))}
                    </ul>
                </details>
            ) : null}
        </div>
    );
}
