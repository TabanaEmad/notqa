import React, { useState } from 'react';
import { useLang } from './lib/lang';
import { LANGS } from './lib/i18n';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { roleLabel, shopInfo } from './lib/model';
import type { Store } from './store';
import { DeliverySettingsPanel } from './DeliverySettings';
import { liveSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import { disableReward, listRewards, saveReward } from './lib/rewardsApi';
import type { ServerReward } from './lib/rewardsApi';

export function ShopPanel({ store }: { store: Store }) {
    const { shop } = store.data;
    const { lang, setLang, t, num } = useLang();
    const info = shopInfo(shop);
    const [name, setName] = useState(shop.name);
    const [area, setArea] = useState(shop.area);
    const [branch, setBranch] = useState(shop.branch);
    const [phone, setPhone] = useState(info.phone);
    const [address, setAddress] = useState(info.address);
    const [hours, setHours] = useState(info.hours);
    const [invoiceFooter, setInvoiceFooter] = useState(info.invoiceFooter);
    const [cardNote, setCardNote] = useState(info.cardNote);
    const [tierSilver, setTierSilver] = useState(String(info.tierSilver));
    const [tierGold, setTierGold] = useState(String(info.tierGold));
    const [messageCost, setMessageCost] = useState(String(shop.messageCostEgp));
    const [perEgp, setPerEgp] = useState(String(shop.pointsPerEgp));
    const [pointValue, setPointValue] = useState(String(shop.pointValueEgp));
    const [stampMin, setStampMin] = useState(String(shop.stampMinEgp));
    const [stampsFree, setStampsFree] = useState(String(shop.stampsForFree));
    const [template, setTemplate] = useState(shop.template);
    const [saved, setSaved] = useState<Result | null>(null);

    const [rewardName, setRewardName] = useState('');
    const [rewardCost, setRewardCost] = useState('');
    const [rewardKind, setRewardKind] = useState<'points' | 'stamps'>('points');
    const [rewardNote, setRewardNote] = useState<Result | null>(null);
    // المكافآت على السيرفر بس. اللي على الجهاز (DEFAULT_REWARDS) مش بيتعرض
    // خلاص: كان بيعدّل ويحذف في مكان والكاشير بيقرا من مكان تاني.
    const [rewards, setRewards] = useState<ServerReward[] | null>(null);
    const [rewardsProblem, setRewardsProblem] = useState('');
    const [rewardsBusy, setRewardsBusy] = useState(false);
    const [editing, setEditing] = useState<{ id: string; name: string; cost: string; unit: 'points' | 'stamps' } | null>(null);

    const [cashierName, setCashierName] = useState('');
    const [cashierPhone, setCashierPhone] = useState('');
    const [cashierPassword, setCashierPassword] = useState('');
    const [teamNote, setTeamNote] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);

    const [confirmReset, setConfirmReset] = useState(false);
    const [resetNote, setResetNote] = useState<Result | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);

    function save() {
        const outcome = store.saveShop({
            name: name.trim() || shop.name,
            area: area.trim(),
            branch: branch.trim(),
            phone: phone.trim(),
            address: address.trim(),
            hours: hours.trim(),
            invoiceFooter: invoiceFooter.trim() || info.invoiceFooter,
            cardNote: cardNote.trim(),
            tierSilver: Math.max(1, Number(tierSilver) || info.tierSilver),
            tierGold: Math.max(1, Number(tierGold) || info.tierGold),
            messageCostEgp: Math.max(0, Number(messageCost) || shop.messageCostEgp),
            pointsPerEgp: Math.max(1, Number(perEgp) || shop.pointsPerEgp),
            pointValueEgp: Math.max(0.01, Number(pointValue) || shop.pointValueEgp),
            stampMinEgp: Math.max(0, Number(stampMin) || 0),
            stampsForFree: Math.max(1, Math.round(Number(stampsFree) || shop.stampsForFree)),
            template: template.trim() || shop.template,
        });
        setSaved(outcome);
    }

    async function loadRewards() {
        const live = await liveSession();
        if (!live) {
            setRewards([]);
            setRewardsProblem(t('rewards.need_server', 'المكافآت بتتقرا من السيرفر — سجّل دخول الأول.'));
            return;
        }
        const shopId = (await resolveShopId(live)) || '';
        if (!shopId) {
            setRewards([]);
            setRewardsProblem(t('rewards.no_shop', 'مفيش محل مربوط بالسيرفر.'));
            return;
        }
        const answer = await listRewards(live, shopId, { includeInactive: true });
        if ('error' in answer) {
            setRewardsProblem(answer.error);
            setRewards([]);
            return;
        }
        setRewardsProblem('');
        setRewards(answer.rewards);
    }

    React.useEffect(() => {
        void loadRewards();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // كل كتابة على المكافآت بترجع تقرا من السيرفر: اللي على الشاشة هو اللي هناك.
    async function writeReward(run: (live: NonNullable<Awaited<ReturnType<typeof liveSession>>>, shopId: string) => Promise<{ ok: true } | { error: string }>) {
        if (rewardsBusy) return;
        const live = await liveSession();
        if (!live) {
            setRewardNote({ ok: false, text: t('rewards.need_server', 'المكافآت بتتقرا من السيرفر — سجّل دخول الأول.') });
            return;
        }
        const shopId = (await resolveShopId(live)) || '';
        if (!shopId) {
            setRewardNote({ ok: false, text: t('rewards.no_shop', 'مفيش محل مربوط بالسيرفر.') });
            return;
        }
        setRewardsBusy(true);
        const answer = await run(live, shopId);
        setRewardsBusy(false);
        if ('error' in answer) {
            setRewardNote({ ok: false, text: answer.error });
            return;
        }
        setRewardNote({ ok: true, text: t('rewards.saved', 'تم. القايمة اتحدّثت من السيرفر.') });
        await loadRewards();
    }

    function addReward() {
        const cost = Math.round(Number(rewardCost));
        void writeReward(async (live, shopId) => {
            const answer = await saveReward(live, shopId, { name: rewardName, cost, unit: rewardKind });
            if ('error' in answer) return { error: answer.error };
            setRewardName('');
            setRewardCost('');
            return { ok: true };
        });
    }

    function saveEdit() {
        if (!editing) return;
        const cost = Math.round(Number(editing.cost));
        void writeReward(async (live, shopId) => {
            const answer = await saveReward(live, shopId, { id: editing.id, name: editing.name, cost, unit: editing.unit });
            if ('error' in answer) return { error: answer.error };
            setEditing(null);
            return { ok: true };
        });
    }

    function turnOff(reward: ServerReward) {
        if (!window.confirm(t('rewards.off.confirm', 'تعطّل «{name}»؟ هتختفي من الكاشير، والاستبدالات القديمة تفضل في سجل العميل.', { name: reward.name }))) return;
        void writeReward(async (live, shopId) => {
            const answer = await disableReward(live, shopId, reward.id);
            if ('error' in answer) return { error: answer.error };
            return { ok: true };
        });
    }

    // رجوع المكافأة المعطّلة: نفس الحفظ بالقيم اللي هي عليها، و`reward_save`
    // بيفعّلها تاني. مفيش دالة زيادة.
    function turnOn(reward: ServerReward) {
        void writeReward(async (live, shopId) => {
            const unit: 'points' | 'stamps' = reward.costStamps > 0 ? 'stamps' : 'points';
            const cost = unit === 'stamps' ? reward.costStamps : reward.costPoints;
            const answer = await saveReward(live, shopId, { id: reward.id, name: reward.name, cost, unit });
            if ('error' in answer) return { error: answer.error };
            return { ok: true };
        });
    }

    // الأربعة الافتراضية: بتتعمل على السيرفر بدوسة واحدة بدل ما تتزرع من الكود.
    const DEFAULT_LIST: { name: string; cost: number; unit: 'points' | 'stamps' }[] = [
        { name: 'سكرينة حماية مجانية', cost: 6, unit: 'stamps' },
        { name: 'كابل شحن مجاني', cost: 100, unit: 'points' },
        { name: 'خصم ٥٠ ج.م على أي شاشة', cost: 250, unit: 'points' },
        { name: 'خصم ١٠٠ ج.م على موبايل', cost: 500, unit: 'points' },
    ];

    function seedDefaults() {
        void writeReward(async (live, shopId) => {
            for (const item of DEFAULT_LIST) {
                const answer = await saveReward(live, shopId, { name: item.name, cost: item.cost, unit: item.unit });
                if ('error' in answer) return { error: answer.error };
            }
            return { ok: true };
        });
    }

    async function addCashier() {
        if (busy) return;
        setBusy(true);
        const outcome = await store.addAccount({ name: cashierName, phone: cashierPhone, role: 'cashier', password: cashierPassword });
        setBusy(false);
        setTeamNote(outcome);
        if (outcome.ok) {
            setCashierName('');
            setCashierPhone('');
            setCashierPassword('');
        }
    }

    const team = store.accounts.filter((account) => account.shopId === shop.id);

    return (
        <>
            <Panel title={t('settings.language.title', 'اللغة')} sub={t('settings.language.sub', 'لغة البرنامج في المحل ده. العربي هو الافتراضي.')}>
                <label className="nq-field">
                    <span>{t('settings.language.field', 'اللغة')}</span>
                    <select value={lang} onChange={(event) => setLang(event.target.value as 'ar' | 'en' | 'it')}>
                        {LANGS.map((item) => (
                            <option key={item.id} value={item.id}>{item.native}</option>
                        ))}
                    </select>
                </label>
                <p className="nq-fine">
                    {t('settings.language.scope', 'التغيير من هنا بيغيّر البرنامج كله: اتجاه الصفحة، والزرار، والأرقام. محتوى الشاشات بيتترجم على مراحل، فبعض الكلام ممكن يفضل عربي لحد ما تخلص.')}
                </p>
                <p className="nq-fine">
                    {t('settings.language.note', 'الاختيار بيتخزن مع المحل، فأي جهاز يفتح المحل ده بيلاقيه بنفس اللغة — وبيتخزن على الجهاز كمان. العربي زي ما هو، والإنجليزي والإيطالي من القاموس المعتمد. كارت العميل والرسايل اللي بتوصل للعميل عربي دايمًا مهما اختارت هنا.')}
                </p>
            </Panel>

            <Panel title="بيانات المحل" sub="الأرقام دي هي قواعد اللعبة: عليها بيتحسب كل رصيد.">
                <Field label="اسم المحل" value={name} onChange={setName} />
                <Field label="المنطقة" value={area} onChange={setArea} />
                <Field label="الفرع" value={branch} onChange={setBranch} />
                <Field label="تليفون المحل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01000000001" hint="بيظهر على الإيصال وفي كارت العميل." />
                <Field label="العنوان" value={address} onChange={setAddress} placeholder="شارع الجيش، شبين الكوم" hint="العنوان اللي بيظهر للعميل." />
                <Field label="مواعيد العمل" value={hours} onChange={setHours} placeholder="كل يوم ١٠ ص — ١١ م، الجمعة ٢ م — ١١ م" />
                <Field label="النقطة لكل كام جنيه" value={perEgp} onChange={setPerEgp} inputMode="numeric" hint="افتراضي: نقطة لكل ٥ جنيه." />
                <Field label="قيمة النقطة بالجنيه" value={pointValue} onChange={setPointValue} inputMode="decimal" hint="٠٫٢ يعني ٥ نقاط = جنيه خصم." />
                <Field label="الختم من كام جنيه" value={stampMin} onChange={setStampMin} inputMode="numeric" hint="الزيارة الأقل من الرقم ده مش بتاخد ختم." />
                <Field label="كام ختم للمكافأة" value={stampsFree} onChange={setStampsFree} inputMode="numeric" />
                <Field label="حد الفئة الفضية (قيمة شراء ج.م)" value={tierSilver} onChange={setTierSilver} inputMode="numeric" hint="العميل بيتحول لفضي لما مجموع شرائه المسجل يوصل الرقم ده." />
                <Field label="حد الفئة الذهبية (قيمة شراء ج.م)" value={tierGold} onChange={setTierGold} inputMode="numeric" hint="لازم يكون أكبر من حد الفضي." />
                <Field label="تكلفة الرسالة (ج.م)" value={messageCost} onChange={setMessageCost} inputMode="decimal" hint="الرقم ده بيتضرب في عدد المستلمين لحساب التكلفة التقديرية." />
                <label className="nq-field">
                    <span>نص رسالة الواتساب</span>
                    <textarea rows={4} value={template} onChange={(event) => setTemplate(event.target.value)} />
                    <i className="nq-hint">المتغيرات: {'{{الاسم}}'} {'{{النقاط}}'} {'{{الأختام}}'} {'{{المحل}}'}. سيب سطر الإلغاء في آخر الرسالة.</i>
                </label>
                <label className="nq-field">
                    <span>سطر آخر الفاتورة</span>
                    <textarea rows={3} value={invoiceFooter} onChange={(event) => setInvoiceFooter(event.target.value)} />
                    <i className="nq-hint">بيطبع في آخر كل إيصال. اكتب فيه الضمان أو طريقة الاستبدال.</i>
                </label>
                <label className="nq-field">
                    <span>ملاحظة على كارت العميل</span>
                    <textarea rows={2} value={cardNote} onChange={(event) => setCardNote(event.target.value)} />
                    <i className="nq-hint">سطر واحد بيظهر تحت الكارت المطبوع. سيبه فاضي لو مش عايزه.</i>
                </label>
                <div className="nq-act">
                    <Btn onClick={save}>احفظ الإعدادات</Btn>
                </div>
                <Note result={saved} />
                <p className="nq-fine">القواعد دي بتتحسب من الحركة الجاية. الأرصدة القديمة مش بتتغير، لأن كل رصيد محسوب من الحركة اللي حصلت بقواعدها.</p>
            </Panel>

            {/* التوصيل والدفع والنقط: قواعد بتقراها شاشة الحجز عند العميل،
                والحساب نفسه بيحصل على السيرفر. */}
            <DeliverySettingsPanel />

            <Panel title="المكافآت" sub="كل مكافأة بتتكلف نقاط أو أختام، مش الاتنين. القايمة من السيرفر — اللي بتشوفه هنا هو اللي الكاشير بيشوفه.">
                {rewardsProblem ? <p className="nq-note is-err">{rewardsProblem}</p> : null}
                {rewards === null ? <p className="nq-sub">{t('rewards.loading', 'بقرا من السيرفر…')}</p> : null}
                {rewards && rewards.length === 0 && !rewardsProblem ? (
                    <div className="nq-quick">
                        <p className="nq-sub">{t('rewards.empty', 'مفيش مكافآت على المحل. الكاشير مش هيلاقي حاجة يستبدلها.')}</p>
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={seedDefaults} disabled={rewardsBusy}>
                                {t('rewards.seed', 'ضيف المكافآت الافتراضية')}
                            </Btn>
                        </div>
                    </div>
                ) : null}
                {rewards && rewards.length > 0 ? (
                    <ul className="nq-rewards">
                        {rewards.map((reward) => (
                            <li key={reward.id} className={reward.active === false ? 'is-off' : ''}>
                                {editing && editing.id === reward.id ? (
                                    <div>
                                        <Field label={t('rewards.edit.name', 'اسم المكافأة')} value={editing.name} onChange={(value) => setEditing({ ...editing, name: value })} />
                                        <div className="nq-switch" role="tablist" aria-label={t('rewards.edit.unit', 'نوع التكلفة')}>
                                            <button type="button" role="tab" aria-selected={editing.unit === 'points'} className={editing.unit === 'points' ? 'is-on' : ''} onClick={() => setEditing({ ...editing, unit: 'points' })}>{t('rewards.unit.points', 'بالنقاط')}</button>
                                            <button type="button" role="tab" aria-selected={editing.unit === 'stamps'} className={editing.unit === 'stamps' ? 'is-on' : ''} onClick={() => setEditing({ ...editing, unit: 'stamps' })}>{t('rewards.unit.stamps', 'بالأختام')}</button>
                                        </div>
                                        <Field
                                            label={editing.unit === 'stamps' ? t('rewards.edit.cost_stamps', 'التكلفة بالأختام') : t('rewards.edit.cost_points', 'التكلفة بالنقاط')}
                                            value={editing.cost}
                                            onChange={(value) => setEditing({ ...editing, cost: value })}
                                            inputMode="numeric"
                                        />
                                        <div className="nq-act nq-act-row">
                                            <Btn onClick={saveEdit} disabled={rewardsBusy || !editing.name.trim() || !editing.cost}>{t('rewards.edit.save', 'احفظ')}</Btn>
                                            <Btn kind="ghost" onClick={() => setEditing(null)}>{t('rewards.edit.cancel', 'إلغاء')}</Btn>
                                        </div>
                                        <p className="nq-fine">{t('rewards.edit.note', 'التعديل بيمشي على الاستبدالات الجديدة بس. اللي اتعمل قبل كده بيفضل باسمه وقيمته في سجل العميل.')}</p>
                                    </div>
                                ) : (
                                    <div>
                                        <p className="nq-name">{reward.name}</p>
                                        <p className="nq-sub">
                                            {reward.costStamps > 0 ? `${num(reward.costStamps)} أختام` : `${num(reward.costPoints)} نقطة`}
                                            {reward.active === false ? ` · ${t('rewards.off_tag', 'معطّلة')}` : ''}
                                        </p>
                                        <div className="nq-act nq-act-row">
                                            <Btn
                                                kind="ghost"
                                                small
                                                onClick={() =>
                                                    setEditing({
                                                        id: reward.id,
                                                        name: reward.name,
                                                        cost: String(reward.costStamps > 0 ? reward.costStamps : reward.costPoints),
                                                        unit: reward.costStamps > 0 ? 'stamps' : 'points',
                                                    })
                                                }
                                            >
                                                {t('rewards.action.edit', 'عدّل')}
                                            </Btn>
                                            {reward.active === false ? (
                                                <Btn kind="ghost" small onClick={() => turnOn(reward)} disabled={rewardsBusy}>
                                                    {t('rewards.action.on', 'رجّعها')}
                                                </Btn>
                                            ) : (
                                                <Btn kind="ghost" small onClick={() => turnOff(reward)} disabled={rewardsBusy}>
                                                    {t('rewards.action.off', 'عطّل')}
                                                </Btn>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : null}
                <Field label={t('rewards.add.name', 'اسم المكافأة الجديدة')} value={rewardName} onChange={setRewardName} placeholder={t('rewards.add.placeholder', 'مثال: سكرينة حماية')} />
                <div className="nq-switch" role="tablist" aria-label={t('rewards.edit.unit', 'نوع التكلفة')}>
                    <button type="button" role="tab" aria-selected={rewardKind === 'points'} className={rewardKind === 'points' ? 'is-on' : ''} onClick={() => setRewardKind('points')}>{t('rewards.unit.points', 'بالنقاط')}</button>
                    <button type="button" role="tab" aria-selected={rewardKind === 'stamps'} className={rewardKind === 'stamps' ? 'is-on' : ''} onClick={() => setRewardKind('stamps')}>{t('rewards.unit.stamps', 'بالأختام')}</button>
                </div>
                <Field
                    label={rewardKind === 'points' ? t('rewards.edit.cost_points', 'التكلفة بالنقاط') : t('rewards.edit.cost_stamps', 'التكلفة بالأختام')}
                    value={rewardCost}
                    onChange={setRewardCost}
                    inputMode="numeric"
                    onEnter={addReward}
                />
                <div className="nq-act">
                    <Btn kind="ghost" onClick={addReward} disabled={rewardsBusy || !rewardName.trim() || !rewardCost}>{t('rewards.add.action', 'ضيف المكافأة')}</Btn>
                </div>
                <Note result={rewardNote} />
            </Panel>

            <Panel title="فريق العمل" sub="صاحب المحل بيشوف كل حاجة. الكاشير بيسجل فواتير ويستبدل مكافآت بس.">
                <ul className="nq-list">
                    {team.map((account) => (
                        <li key={account.id}>
                            <span>{account.name}<br /><i>{account.phone}</i></span>
                            <b>{roleLabel(account.role)}</b>
                        </li>
                    ))}
                </ul>
                <Field label="اسم الكاشير" value={cashierName} onChange={setCashierName} />
                <Field label="موبايل الكاشير" value={cashierPhone} onChange={setCashierPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <Field label="كلمة السر" value={cashierPassword} onChange={setCashierPassword} type="password" hint="٨ حروف على الأقل. بتتخزن مشفّرة، ومحدش يقدر يشوفها بعد كده، ولا إنت." autoComplete="new-password" />
                <div className="nq-act">
                    <Btn kind="ghost" onClick={() => { void addCashier(); }} disabled={busy || !cashierName.trim() || !cashierPhone.trim() || cashierPassword.length < 8}>
                        {busy ? 'بجهّز الحساب…' : 'ضيف كاشير'}
                    </Btn>
                </div>
                <Note result={teamNote} />
            </Panel>

            <Panel title="إعادة الضبط" sub="بترجّع العملاء والدفتر لحالتهم الأولى. الحسابات والإعدادات بتفضل زي ما هي.">
                {confirmReset ? (
                    <div className="nq-act">
                        <p className="nq-note is-err">ده بيمسح أي عميل أو حركة ضفتها في التجربة.</p>
                        <Btn onClick={() => { setResetNote(store.resetShop()); setConfirmReset(false); }}>أيوه، رجّع البيانات</Btn>
                        <Btn kind="ghost" onClick={() => setConfirmReset(false)}>إلغاء</Btn>
                    </div>
                ) : (
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => setConfirmReset(true)}>إعادة ضبط بيانات العرض</Btn>
                    </div>
                )}
                <Note result={resetNote} />
            </Panel>

            <Panel title="مسح المحل من الجهاز" sub="بيمسح بيانات المحل وحساباته من المتصفح ده. مفيش رجوع.">
                {confirmDelete ? (
                    <div className="nq-act">
                        <p className="nq-note is-err">متأكد؟ المحل كله هيتشال من الجهاز ده.</p>
                        <Btn onClick={() => store.deleteShop()}>أيوه، امسح المحل</Btn>
                        <Btn kind="ghost" onClick={() => setConfirmDelete(false)}>إلغاء</Btn>
                    </div>
                ) : (
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => setConfirmDelete(true)}>امسح المحل</Btn>
                    </div>
                )}
            </Panel>
        </>
    );
}
