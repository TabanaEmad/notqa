import React, { useEffect, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { addZone, listZones, readDeliverySettings, saveDeliverySettings, setZoneActive, updateZone } from './lib/deliveryApi';
import type { DeliverySettings, Zone } from './lib/deliveryApi';

// إعدادات التوصيل والدفع والنقط.
//
// القواعد دي بتقراها شاشة الحجز عند العميل، والحساب نفسه بيحصل على السيرفر
// (quote_order). الشاشة هنا بتكتب الأرقام وخلاص — مفيش أي مبلغ أو رسوم بتتحسب
// في المتصفح، عشان مايبقاش فيه رقمين مختلفين لنفس الطلب.
//
// التحقق قبل الحفظ: رسوم بالسالب أو نسبة خصم فوق ١٠٠ مش حاجة صاحب المحل يقصدها.
// ولو الحفظ فشل، القيم تفضل زي ما هو كتبها — مش بنرجّع الشاشة لحالة قديمة.

const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);

const numberOr = (text: string, fallback = 0) => {
    const value = Number(String(text).replace(/,/g, ''));
    return Number.isFinite(value) ? value : fallback;
};

export function DeliverySettingsPanel() {
    const [stage, setStage] = useState<'loading' | 'no-session' | 'no-shop' | 'ready'>('loading');
    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');

    const [open, setOpen] = useState(false);
    const [fee, setFee] = useState('0');
    const [freeOver, setFreeOver] = useState('0');
    const [minOrder, setMinOrder] = useState('0');
    const [prepMinutes, setPrepMinutes] = useState('0');
    const [maxPointsPercent, setMaxPointsPercent] = useState('0');
    const [instapay, setInstapay] = useState('');
    const [vodafoneCash, setVodafoneCash] = useState('');
    const [accountName, setAccountName] = useState('');
    const [payNote, setPayNote] = useState('');

    const [zones, setZones] = useState<Zone[]>([]);
    const [newZoneName, setNewZoneName] = useState('');
    const [newZoneFee, setNewZoneFee] = useState('0');

    const [saved, setSaved] = useState<Result | null>(null);
    const [zoneNote, setZoneNote] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);

    function fill(settings: DeliverySettings) {
        setOpen(Boolean(settings.deliveryEnabled));
        setFee(String(settings.defaultFee ?? 0));
        setFreeOver(String(settings.freeAbove ?? 0));
        setMinOrder(String(settings.minOrder ?? 0));
        setPrepMinutes(String(settings.prepMinutes ?? 0));
        setMaxPointsPercent(String(settings.maxPointsPercent ?? 0));
        setInstapay(settings.instapayAddress || '');
        setVodafoneCash(settings.walletNumber || '');
        setAccountName(settings.walletName || '');
        setPayNote(settings.payNote || '');
    }

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            if (!alive) return;
            if (!live) {
                setStage('no-session');
                return;
            }
            const id = (await resolveShopId(live)) || linkedShop() || '';
            if (!alive) return;
            if (!id) {
                setStage('no-shop');
                return;
            }
            setSession(live);
            setShopId(id);
            const [settings, rows] = await Promise.all([readDeliverySettings(live, id), listZones(live, id)]);
            if (!alive) return;
            if ('error' in settings) {
                setSaved({ ok: false, text: settings.error });
            } else {
                fill(settings.settings);
            }
            setZones('error' in rows ? [] : rows.zones);
            setStage('ready');
        })();
        return () => {
            alive = false;
        };
    }, []);

    const feeValue = numberOr(fee);
    const freeOverValue = numberOr(freeOver);
    const minOrderValue = numberOr(minOrder);
    const prepValue = numberOr(prepMinutes);
    const pointsValue = numberOr(maxPointsPercent);

    const negative = feeValue < 0 || freeOverValue < 0 || minOrderValue < 0 || prepValue < 0;
    const percentBad = pointsValue < 0 || pointsValue > 100;
    const activeZones = zones.filter((zone) => zone.active);

    async function save() {
        if (busy || !session) return;
        if (negative) {
            setSaved({ ok: false, text: sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') });
            return;
        }
        if (percentBad) {
            setSaved({ ok: false, text: sw('delivery.err_percent', 'نسبة الخصم من صفر لـ١٠٠.') });
            return;
        }
        setBusy(true);
        const answer = await saveDeliverySettings(session, shopId, {
            deliveryEnabled: open,
            defaultFee: feeValue,
            freeAbove: freeOverValue,
            minOrder: minOrderValue,
            prepMinutes: prepValue,
            maxPointsPercent: pointsValue,
            instapayAddress: instapay.trim(),
            walletNumber: vodafoneCash.trim(),
            walletName: accountName.trim(),
            payNote: payNote.trim(),
        });
        setBusy(false);
        if ('error' in answer) {
            // القيم اللي كتبها صاحب المحل تفضل مكانها عشان يعدّلها ويجرب تاني.
            setSaved({ ok: false, text: answer.error });
            return;
        }
        fill(answer.settings);
        setSaved({ ok: true, text: sw('delivery.saved', 'الإعدادات اتحفظت.') });
    }

    async function reloadZones() {
        if (!session) return;
        const rows = await listZones(session, shopId);
        if (!('error' in rows)) setZones(rows.zones);
    }

    async function createZone() {
        if (!session || busy) return;
        if (newZoneName.trim().length < 2) {
            setZoneNote({ ok: false, text: sw('delivery.zones.need_name', 'اكتب اسم المنطقة.') });
            return;
        }
        if (numberOr(newZoneFee) < 0) {
            setZoneNote({ ok: false, text: sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') });
            return;
        }
        setBusy(true);
        const answer = await addZone(session, shopId, { name: newZoneName.trim(), fee: numberOr(newZoneFee) });
        setBusy(false);
        if ('error' in answer) {
            setZoneNote({ ok: false, text: answer.error });
            return;
        }
        setNewZoneName('');
        setNewZoneFee('0');
        setZoneNote({ ok: true, text: sw('delivery.zones.added', 'المنطقة اتضافت.') });
        await reloadZones();
    }

    async function patchZone(zone: Zone, patch: { name?: string; fee?: number; active?: boolean }) {
        if (!session || busy) return;
        setBusy(true);
        const answer = patch.active !== undefined && Object.keys(patch).length === 1
            ? await setZoneActive(session, zone.id, Boolean(patch.active))
            : await updateZone(session, zone.id, patch);
        setBusy(false);
        if ('error' in answer) {
            setZoneNote({ ok: false, text: answer.error });
            return;
        }
        setZoneNote({ ok: true, text: sw('delivery.zones.saved', 'المنطقة اتحفظت.') });
        await reloadZones();
    }

    if (stage === 'loading') {
        return (
            <Panel title={sw('delivery.settings.title', 'التوصيل')}>
                <p className="nq-sub">{sw('delivery.loading', 'بيقرا الإعدادات…')}</p>
            </Panel>
        );
    }

    if (stage === 'no-session' || stage === 'no-shop') {
        return (
            <Panel
                title={sw('delivery.settings.title', 'التوصيل')}
                sub={sw('delivery.settings.sub', 'التوصيل بيشتغل لما يكون مفتوح وفيه منطقة واحدة على الأقل. الرسوم والحد الأدنى بيتحسبوا على السيرفر وقت الطلب.')}
            >
                <p className="nq-note is-err" role="status">
                    {stage === 'no-session'
                        ? sw('delivery.need_signin', 'إعدادات التوصيل بتتحفظ على السيرفر. سجّل دخول حساب المحل الأول.')
                        : sw('delivery.need_shop', 'الحساب ده مش مربوط بمحل على السيرفر. اربطه من «السيرفر» الأول.')}
                </p>
            </Panel>
        );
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

                {open && activeZones.length === 0 ? (
                    <p className="nq-note is-err" role="status">{sw('delivery.warn_zones', 'التوصيل مفتوح ومفيش مناطق شغالة. شغّل منطقة واحدة على الأقل، وإلا الطلب مش هيقدر يختار توصيل.')}</p>
                ) : null}

                <Field label={sw('delivery.fee', 'رسوم التوصيل')} value={fee} onChange={setFee} inputMode="decimal" error={feeValue < 0 ? sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') : null} />
                <Field label={sw('delivery.free_over', 'توصيل مجاني فوق')} value={freeOver} onChange={setFreeOver} inputMode="decimal" hint={sw('delivery.free_over_hint', 'صفر معناها مفيش توصيل مجاني.')} />
                <Field label={sw('delivery.min_order', 'أقل مبلغ للتوصيل')} value={minOrder} onChange={setMinOrder} inputMode="decimal" />
                <Field label={sw('delivery.prep', 'زمن التحضير بالدقايق')} value={prepMinutes} onChange={setPrepMinutes} inputMode="numeric" />
            </Panel>

            <Panel title={sw('delivery.zones.title', 'مناطق التوصيل')} sub={sw('delivery.zones.sub', 'كل منطقة ليها رسومها. وقف المنطقة بدل ما تمسحها — الطلبات القديمة بتفضل شايفة اسمها.')}>
                <ul className="nq-zones">
                    {zones.map((zone) => (
                        <ZoneRow key={zone.id} zone={zone} busy={busy} onSave={patchZone} />
                    ))}
                </ul>
                {zones.length === 0 ? <p className="nq-fine">{sw('delivery.zones.empty', 'مفيش مناطق لسه.')}</p> : null}
                <Field label={sw('delivery.zones.name', 'اسم المنطقة')} value={newZoneName} onChange={setNewZoneName} placeholder={sw('delivery.zones.name_eg', 'مثال: شبين الكوم')} />
                <Field label={sw('delivery.zones.fee', 'رسومها')} value={newZoneFee} onChange={setNewZoneFee} inputMode="decimal" />
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => { void createZone(); }} disabled={busy}>{sw('delivery.zones.add', 'ضيف منطقة')}</Btn>
                </div>
                <Note result={zoneNote} />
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
                    error={percentBad ? sw('delivery.err_percent', 'نسبة الخصم من صفر لـ١٠٠.') : null}
                    hint={sw('delivery.points.hint', 'النسبة دلوقتي {percent}٪ من الفاتورة.', { percent: num(pointsValue) })}
                />
                <div className="nq-act nq-act-row">
                    <Btn onClick={() => { void save(); }} disabled={busy}>{busy ? sw('delivery.saving', 'بيحفظ…') : sw('delivery.save', 'حفظ الإعدادات')}</Btn>
                </div>
                <Note result={saved} />
                <p className="nq-fine">{tr('delivery.owner_only', 'الإعدادات دي لصاحب المحل بس.')}</p>
            </Panel>
        </>
    );
}

// A zone row keeps its own typing so a half-edited name is not thrown away when
// another row is saved.
function ZoneRow({
    zone,
    busy,
    onSave,
}: {
    zone: Zone;
    busy: boolean;
    onSave: (zone: Zone, patch: { name?: string; fee?: number; active?: boolean }) => Promise<void> | void;
}) {
    const [name, setName] = useState(zone.name);
    const [fee, setFee] = useState(String(zone.fee));
    const [note, setNote] = useState<string | null>(null);

    useEffect(() => {
        setName(zone.name);
        setFee(String(zone.fee));
    }, [zone.id, zone.name, zone.fee]);

    const feeBad = numberOr(fee) < 0;

    return (
        <li className={zone.active ? 'nq-zone' : 'nq-zone is-off'}>
            <Field
                label={sw('delivery.zones.name', 'اسم المنطقة')}
                value={name}
                onChange={setName}
                error={note}
            />
            <Field
                label={sw('delivery.zones.fee', 'رسومها')}
                value={fee}
                onChange={setFee}
                inputMode="decimal"
                error={feeBad ? sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.') : null}
            />
            <div className="nq-act nq-act-row">
                <Btn
                    small
                    kind="ghost"
                    disabled={busy}
                    onClick={() => {
                        if (name.trim().length < 2) {
                            setNote(sw('delivery.zones.need_name', 'اكتب اسم المنطقة.'));
                            return;
                        }
                        if (feeBad) {
                            setNote(sw('delivery.err_negative', 'الأرقام ماتكونش بالسالب.'));
                            return;
                        }
                        setNote(null);
                        void onSave(zone, { name: name.trim(), fee: numberOr(fee) });
                    }}
                >
                    {sw('delivery.zones.save', 'احفظ المنطقة')}
                </Btn>
                <Btn small kind="ghost" disabled={busy} onClick={() => { void onSave(zone, { active: !zone.active }); }}>
                    {zone.active ? sw('delivery.zones.stop', 'وقّف المنطقة') : sw('delivery.zones.start', 'شغّل المنطقة')}
                </Btn>
            </div>
            {!zone.active ? <p className="nq-fine">{sw('delivery.zones.stopped', 'المنطقة دي موقوفة، مش هتظهر للعميل.')}</p> : null}
        </li>
    );
}
