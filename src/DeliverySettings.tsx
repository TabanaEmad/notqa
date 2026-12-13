import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';

// إعدادات التوصيل والدفع والنقط.
//
// كل الخانات بتتحقق هنا قبل ما تروح للسيرفر، لأن رسوم بالسالب أو نسبة خصم فوق
// ١٠٠ مش حاجة صاحب المحل يقصدها. ولو الحفظ فشل، القيم تفضل زي ما هو كتبها —
// مش بنرجّع الشاشة لحالة قديمة وهو لسه بيكتب.
//
// الأرقام اللي بتتحسب (رسوم، إجمالي) مش هنا: السيرفر هو اللي بيحسبها في
// quote_order، والشاشات التانية بتقرا منه.

const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);

export type DeliveryZone = { id: string; name: string; fee: number; minOrder: number; minutes: number };

export type DeliverySettings = {
    open: boolean;
    fee: number;
    freeOver: number;
    minOrder: number;
    prepMinutes: number;
    zones: DeliveryZone[];
    // Where the customer transfers the money, and who they are paying.
    instapay: string;
    vodafoneCash: string;
    accountName: string;
    payNote: string;
    // How much of an order points may cover, as a percentage.
    maxPointsPercent: number;
};

export const EMPTY_DELIVERY: DeliverySettings = {
    open: false,
    fee: 0,
    freeOver: 0,
    minOrder: 0,
    prepMinutes: 0,
    zones: [],
    instapay: '',
    vodafoneCash: '',
    accountName: '',
    payNote: '',
    maxPointsPercent: 0,
};

const numberOr = (text: string, fallback = 0) => {
    const value = Number(text.replace(/,/g, ''));
    return Number.isFinite(value) ? value : fallback;
};

export function DeliverySettingsPanel({
    value,
    onSave,
}: {
    value?: DeliverySettings;
    // The server's own save. Until it is connected the button says so instead of
    // pretending the settings were kept.
    onSave?: (next: DeliverySettings) => Promise<Result> | Result;
}) {
    const start = value || EMPTY_DELIVERY;
    const [open, setOpen] = useState(start.open);
    const [fee, setFee] = useState(String(start.fee));
    const [freeOver, setFreeOver] = useState(String(start.freeOver));
    const [minOrder, setMinOrder] = useState(String(start.minOrder));
    const [prepMinutes, setPrepMinutes] = useState(String(start.prepMinutes));
    const [zones, setZones] = useState<DeliveryZone[]>(start.zones);
    const [instapay, setInstapay] = useState(start.instapay);
    const [vodafoneCash, setVodafoneCash] = useState(start.vodafoneCash);
    const [accountName, setAccountName] = useState(start.accountName);
    const [payNote, setPayNote] = useState(start.payNote);
    const [maxPointsPercent, setMaxPointsPercent] = useState(String(start.maxPointsPercent));
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);

    const feeValue = numberOr(fee);
    const freeOverValue = numberOr(freeOver);
    const minOrderValue = numberOr(minOrder);
    const prepValue = numberOr(prepMinutes);
    const pointsValue = numberOr(maxPointsPercent);

    const feeBad = feeValue < 0;
    const freeOverBad = freeOverValue < 0;
    const minOrderBad = minOrderValue < 0;
    const prepBad = prepValue < 0;
    const pointsBad = pointsValue < 0 || pointsValue > 100;

    function addZone() {
        setZones((current) => [...current, { id: `zone-${Date.now()}-${current.length}`, name: '', fee: feeValue, minOrder: minOrderValue, minutes: prepValue }]);
    }

    function patchZone(id: string, patch: Partial<DeliveryZone>) {
        setZones((current) => current.map((zone) => (zone.id === id ? { ...zone, ...patch } : zone)));
    }

    async function save() {
        if (busy) return;
        if (feeBad || freeOverBad || minOrderBad || prepBad) {
            setResult({ ok: false, text: sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') });
            return;
        }
        if (pointsBad) {
            setResult({ ok: false, text: sw('delivery.err_percent', 'نسبة الخصم من صفر لـ١٠٠.') });
            return;
        }
        if (!onSave) {
            setResult({ ok: false, text: sw('delivery.not_wired', 'حفظ إعدادات التوصيل لسه مش موصول بطبقة السيرفر.') });
            return;
        }
        setBusy(true);
        const out = await onSave({
            open,
            fee: feeValue,
            freeOver: freeOverValue,
            minOrder: minOrderValue,
            prepMinutes: prepValue,
            zones: zones.filter((zone) => zone.name.trim().length > 0),
            instapay: instapay.trim(),
            vodafoneCash: vodafoneCash.trim(),
            accountName: accountName.trim(),
            payNote: payNote.trim(),
            maxPointsPercent: pointsValue,
        });
        setBusy(false);
        setResult(out);
    }

    return (
        <>
            <Panel title={sw('delivery.settings.title', 'التوصيل')} sub={sw('delivery.settings.sub', 'التوصيل بيشتغل لما يكون مفتوح وفيه منطقة واحدة على الأقل. الرسوم والحد الأدنى بيتحسبوا على السيرفر وقت الطلب.')}>
                <div className="nq-switch" role="tablist" aria-label={sw('delivery.open', 'التوصيل')}>
                    <button type="button" role="tab" aria-selected={open} className={open ? 'is-on' : ''} onClick={() => setOpen(true)}>
                        {sw('delivery.on', 'التوصيل شغال')}
                    </button>
                    <button type="button" role="tab" aria-selected={!open} className={!open ? 'is-on' : ''} onClick={() => setOpen(false)}>
                        {sw('delivery.off', 'مقفول')}
                    </button>
                </div>

                {open && zones.length === 0 ? (
                    <p className="nq-note is-err" role="status">{sw('delivery.warn_zones', 'التوصيل مفتوح ومفيش مناطق. ضيف منطقة واحدة على الأقل، وإلا الطلب مش هيقدر يختار توصيل.')}</p>
                ) : null}

                <Field label={sw('delivery.fee', 'رسوم التوصيل')} value={fee} onChange={setFee} inputMode="decimal" error={feeBad ? sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') : null} />
                <Field label={sw('delivery.free_over', 'توصيل مجاني فوق')} value={freeOver} onChange={setFreeOver} inputMode="decimal" hint={sw('delivery.free_over_hint', 'صفر معناها مفيش توصيل مجاني.')} />
                <Field label={sw('delivery.min_order', 'أقل مبلغ للتوصيل')} value={minOrder} onChange={setMinOrder} inputMode="decimal" />
                <Field label={sw('delivery.prep', 'زمن التحضير بالدقايق')} value={prepMinutes} onChange={setPrepMinutes} inputMode="numeric" />

                <p className="nq-fine">{sw('delivery.zones.title', 'مناطق التوصيل')}</p>
                <ul className="nq-pick">
                    {zones.map((zone) => (
                        <li key={zone.id}>
                            <Field label={sw('delivery.zones.name', 'اسم المنطقة')} value={zone.name} onChange={(text) => patchZone(zone.id, { name: text })} />
                            <Field label={sw('delivery.zones.fee', 'رسومها')} value={String(zone.fee)} onChange={(text) => patchZone(zone.id, { fee: numberOr(text) })} inputMode="decimal" />
                            <Field label={sw('delivery.zones.min', 'أقل مبلغ فيها')} value={String(zone.minOrder)} onChange={(text) => patchZone(zone.id, { minOrder: numberOr(text) })} inputMode="decimal" />
                            <Field label={sw('delivery.zones.minutes', 'وقتها بالدقايق')} value={String(zone.minutes)} onChange={(text) => patchZone(zone.id, { minutes: numberOr(text) })} inputMode="numeric" />
                            <Btn small kind="ghost" onClick={() => setZones((current) => current.filter((row) => row.id !== zone.id))}>
                                {sw('delivery.zones.remove', 'امسح المنطقة')}
                            </Btn>
                        </li>
                    ))}
                </ul>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={addZone}>{sw('delivery.zones.add', 'ضيف منطقة')}</Btn>
                </div>
            </Panel>

            <Panel title={sw('delivery.pay.title', 'الدفع')} sub={sw('delivery.pay.sub', 'اللي العميل بيحوّل عليه لما يختار إنستا باي أو فودافون كاش.')}>
                <Field label={sw('delivery.pay.instapay', 'عنوان إنستا باي')} value={instapay} onChange={setInstapay} />
                <Field label={sw('delivery.pay.vodafone', 'رقم فودافون كاش')} value={vodafoneCash} onChange={setVodafoneCash} type="tel" inputMode="tel" />
                <Field label={sw('delivery.pay.account', 'اسم صاحب الحساب')} value={accountName} onChange={setAccountName} />
                <Field label={sw('delivery.pay.note', 'نص قصير للعميل')} value={payNote} onChange={setPayNote} hint={sw('delivery.pay.note_hint', 'بيظهر تحت رقم التحويل. سيب مكانه فاضي لو مش محتاجه.')} />
            </Panel>

            <Panel title={sw('delivery.points.title', 'النقط')} sub={sw('delivery.points.sub', 'أقصى نسبة من الفاتورة تتدفع بالنقط.')}>
                <Field
                    label={sw('delivery.points.max', 'أقصى خصم بالنقط %')}
                    value={maxPointsPercent}
                    onChange={setMaxPointsPercent}
                    inputMode="numeric"
                    error={pointsBad ? sw('delivery.err_percent', 'نسبة الخصم من صفر لـ١٠٠.') : null}
                    hint={sw('delivery.points.hint', `النسبة دلوقتي ${num(pointsValue)}٪ من الفاتورة.`, { percent: num(pointsValue) })}
                />
            </Panel>

            <div className="nq-act nq-act-row">
                <Btn onClick={() => { void save(); }} disabled={busy}>{busy ? sw('delivery.saving', 'بيحفظ…') : sw('delivery.save', 'حفظ الإعدادات')}</Btn>
            </div>
            <Note result={result} />
            <p className="nq-fine">{tr('delivery.owner_only', 'الإعدادات دي لصاحب المحل بس.')}</p>
        </>
    );
}
