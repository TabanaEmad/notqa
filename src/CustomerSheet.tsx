import React, { useEffect, useState } from 'react';
import { useLang } from './lib/lang';
import { countWord, tierWord } from './i18n/counts';
import { Btn } from './ui';
import { StampsRing } from './Charts';
import { useServerPoints } from './serverPoints';
import { balanceOf, daysSince, tierOf } from './lib/model';
import type { Customer } from './lib/model';
import type { Store } from './store';

// A customer tapped in the list opens here, over the page, instead of taking the
// whole screen: the cashier can look at points and the last visits and start a
// sale without losing the list behind it. Closes on the backdrop, on Escape, or
// with the button at the bottom.
export function CustomerSheet({
    store,
    customer,
    onClose,
    onStartSale,
    onOpenFile,
}: {
    store: Store;
    customer: Customer;
    onClose: () => void;
    onStartSale: (customerId: string) => void;
    onOpenFile: (customerId: string) => void;
}) {
    const { t, num, money, day, time } = useLang();
    const [open, setOpen] = useState(false);
    const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
    // الرصيد المعروض من السيرفر؛ «—» لحد ما يوصل.
    const seatPoints = useServerPoints();
    const livePoints = seatPoints.pointsOf({ id: customer.id, code: customer.code, phone: customer.phone });
    const liveStamps = seatPoints.stampsOf({ id: customer.id, code: customer.code, phone: customer.phone });
    const life = store.data.ledger.filter((entry) => entry.customerId === customer.id);
    const visits = life.filter((entry) => entry.kind === 'earn').slice(0, 3);
    const spend = visits.reduce((sum, entry) => sum + (entry.amount || 0), 0);
    const tier = tierOf(life.reduce((sum, entry) => sum + (entry.kind === 'earn' ? entry.amount || 0 : 0), 0), store.data.shop);
    const lastDays = life.length ? daysSince(life[0].at) : null;

    useEffect(() => {
        const frame = requestAnimationFrame(() => setOpen(true));
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('keydown', onKey);
        };
    }, [onClose]);

    const lastVisitCaption = lastDays === null ? t('sheet.never_visited', 'لسه مزارش') : lastDays === 0 ? t('sheet.visited_today', 'زار النهاردة') : t('sheet.last_visit', 'آخر زيارة من {days} يوم', { days: num(lastDays) });
    // What a visit moved, in the language of the page: the sign is the movement's,
    // the word is the dictionary's.
    const entryWords = (entry: { points: number; stamps: number }) => {
        const parts: string[] = [];
        const signed = (value: number) => `${value > 0 ? '+' : ''}${num(value)}`;
        if (entry.points !== 0) parts.push(t('labels.entry.points', '{points} نقطة', { points: signed(entry.points) }));
        if (entry.stamps !== 0) parts.push(t('labels.entry.stamps', '{stamps} ختم', { stamps: signed(entry.stamps) }));
        return parts.join(' · ');
    };

    return (
        <div className={open ? 'nq-sheet-back is-on' : 'nq-sheet-back'} role="dialog" aria-modal="true" aria-label={t('sheet.aria', 'ملف {name}', { name: customer.name })} onClick={onClose}>
            <div className="nq-sheet-card" onClick={(event) => event.stopPropagation()}>
                <div className="nq-sheet-grip" aria-hidden="true" />
                <div className="nq-sheet-head">
                    <div>
                        <p className="nq-sheet-name">{customer.name}</p>
                        <p className="nq-sheet-sub">
                            {customer.phone} · {customer.code} · {tierWord(tier, t)}
                        </p>
                    </div>
                    <button type="button" className="nq-sheet-close" onClick={onClose} aria-label={t('sheet.close', 'اقفل')}>
                        ×
                    </button>
                </div>

                <div className="nq-sheet-body">
                    <StampsRing title={t('sheet.stamps', 'أختامه')} caption={lastVisitCaption} value={liveStamps === null ? 0 : liveStamps} target={store.data.shop.stampsForFree} />
                    <div className="nq-sheet-figures">
                        <div>
                            <span>{t('sheet.points', 'النقاط')}</span>
                            <b>{livePoints === null ? '—' : countWord('points', livePoints, t, num)}</b>
                        </div>
                        <div>
                            <span>{t('sheet.stamps_label', 'الأختام')}</span>
                            <b>{liveStamps === null ? '—' : countWord('stamps', liveStamps, t, num)}</b>
                        </div>
                        <div>
                            <span>{t('sheet.last3', 'آخر {count} زيارات', { count: num(3) })}</span>
                            <b>{spend ? money(spend) : '—'}</b>
                        </div>
                    </div>
                </div>

                <ul className="nq-sheet-list">
                    {visits.length === 0 ? <li className="nq-sub">{t('sheet.no_visits', 'مفيش زيارات مسجلة.')}</li> : null}
                    {visits.map((entry) => (
                        <li key={entry.id}>
                            <span>
                                {day(entry.at)} · {time(entry.at)}
                            </span>
                            <b>{entryWords(entry)}</b>
                            <i>{entry.amount ? money(entry.amount) : ''}</i>
                        </li>
                    ))}
                </ul>

                <div className="nq-sheet-actions">
                    <Btn onClick={() => onStartSale(customer.id)}>{t('sheet.start_invoice', 'ابدأ فاتورة')}</Btn>
                    <Btn kind="ghost" onClick={() => onOpenFile(customer.id)}>
                        {t('sheet.full_file', 'الملف الكامل')}
                    </Btn>
                    <Btn kind="ghost" onClick={onClose}>
                        {t('sheet.close', 'اقفل')}
                    </Btn>
                </div>
            </div>
        </div>
    );
}
