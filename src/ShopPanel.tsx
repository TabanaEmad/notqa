import React, { useState } from 'react';
import { useLang } from './lib/lang';
import { LANGS } from './lib/i18n';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { roleLabel, shopInfo } from './lib/model';
import type { Store } from './store';
import { DeliverySettingsPanel } from './DeliverySettings';
import type { DeliverySettings } from './DeliverySettings';

export function ShopPanel({ store }: { store: Store }) {
    const { shop } = store.data;
    const { lang, setLang, t } = useLang();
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
    // الحفظ على السيرفر. لسه null لحد ما طبقة التوصيل توصل من الـmulti-tenant،
    // والشاشة بتقولها بصراحة بدل ما توهم صاحب المحل إن الإعدادات اتحفظت.
    const [deliverySave] = useState<((next: DeliverySettings) => Promise<Result>) | null>(null);

    const [rewardName, setRewardName] = useState('');
    const [rewardCost, setRewardCost] = useState('');
    const [rewardKind, setRewardKind] = useState<'points' | 'stamps'>('points');
    const [rewardNote, setRewardNote] = useState<Result | null>(null);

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

    function addReward() {
        const cost = Math.round(Number(rewardCost));
        const outcome = store.addReward(rewardName, rewardKind === 'points' ? cost : 0, rewardKind === 'stamps' ? cost : 0);
        setRewardNote(outcome);
        if (outcome.ok) {
            setRewardName('');
            setRewardCost('');
        }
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
                والحساب نفسه بيحصل على السيرفر. الحفظ بيوصّل بطبقة السيرفر
                (lib/deliveryApi) — قبل كده الشاشة بتقول إن الحفظ مش موصول. */}
            <DeliverySettingsPanel onSave={deliverySave} />

            <Panel title="المكافآت" sub="كل مكافأة بتتكلف نقاط أو أختام، مش الاتنين.">
                <ul className="nq-rewards">
                    {store.data.rewards.map((reward) => (
                        <li key={reward.id}>
                            <div>
                                <p className="nq-name">{reward.name}</p>
                                <p className="nq-sub">{reward.costStamps > 0 ? `${reward.costStamps} أختام` : `${reward.costPoints} نقطة`}</p>
                            </div>
                        </li>
                    ))}
                </ul>
                <Field label="اسم المكافأة الجديدة" value={rewardName} onChange={setRewardName} placeholder="مثال: سكرينة حماية" />
                <div className="nq-switch" role="tablist" aria-label="نوع التكلفة">
                    <button type="button" role="tab" aria-selected={rewardKind === 'points'} className={rewardKind === 'points' ? 'is-on' : ''} onClick={() => setRewardKind('points')}>بالنقاط</button>
                    <button type="button" role="tab" aria-selected={rewardKind === 'stamps'} className={rewardKind === 'stamps' ? 'is-on' : ''} onClick={() => setRewardKind('stamps')}>بالأختام</button>
                </div>
                <Field label={rewardKind === 'points' ? 'التكلفة بالنقاط' : 'التكلفة بالأختام'} value={rewardCost} onChange={setRewardCost} inputMode="numeric" onEnter={addReward} />
                <div className="nq-act">
                    <Btn kind="ghost" onClick={addReward} disabled={!rewardName.trim() || !rewardCost}>ضيف المكافأة</Btn>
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
