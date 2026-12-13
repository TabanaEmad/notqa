import React, { useEffect, useState } from 'react';
import { Btn } from './ui';
import { StampsRing } from './Charts';
import { balanceOf, daysSince, entryText, formatDay, formatTime, pointsLabel, stampsLabel, tierLabel, tierOf } from './lib/model';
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
    const [open, setOpen] = useState(false);
    const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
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

    return (
        <div className={open ? 'nq-sheet-back is-on' : 'nq-sheet-back'} role="dialog" aria-modal="true" aria-label={`ملف ${customer.name}`} onClick={onClose}>
            <div className="nq-sheet-card" onClick={(event) => event.stopPropagation()}>
                <div className="nq-sheet-grip" aria-hidden="true" />
                <div className="nq-sheet-head">
                    <div>
                        <p className="nq-sheet-name">{customer.name}</p>
                        <p className="nq-sheet-sub">
                            {customer.phone} · {customer.code} · {tierLabel(tier)}
                        </p>
                    </div>
                    <button type="button" className="nq-sheet-close" onClick={onClose} aria-label="اقفل">
                        ×
                    </button>
                </div>

                <div className="nq-sheet-body">
                    <StampsRing
                        title="أختامه"
                        caption={lastDays === null ? 'لسه مزارش' : lastDays === 0 ? 'زار النهاردة' : `آخر زيارة من ${lastDays} يوم`}
                        value={balance.stamps}
                        target={store.data.shop.stampsForFree}
                    />
                    <div className="nq-sheet-figures">
                        <div>
                            <span>النقاط</span>
                            <b>{pointsLabel(balance.points)}</b>
                        </div>
                        <div>
                            <span>الأختام</span>
                            <b>{stampsLabel(balance.stamps)}</b>
                        </div>
                        <div>
                            <span>آخر 3 زيارات</span>
                            <b>{spend ? `${spend} ج.م` : '—'}</b>
                        </div>
                    </div>
                </div>

                <ul className="nq-sheet-list">
                    {visits.length === 0 ? <li className="nq-sub">مفيش زيارات مسجلة.</li> : null}
                    {visits.map((entry) => (
                        <li key={entry.id}>
                            <span>
                                {formatDay(entry.at)} · {formatTime(entry.at)}
                            </span>
                            <b>{entryText(entry)}</b>
                            <i>{entry.amount ? `${entry.amount} ج.م` : ''}</i>
                        </li>
                    ))}
                </ul>

                <div className="nq-sheet-actions">
                    <Btn onClick={() => onStartSale(customer.id)}>ابدأ فاتورة</Btn>
                    <Btn kind="ghost" onClick={() => onOpenFile(customer.id)}>
                        الملف الكامل
                    </Btn>
                    <Btn kind="ghost" onClick={onClose}>
                        اقفل
                    </Btn>
                </div>
            </div>
        </div>
    );
}
