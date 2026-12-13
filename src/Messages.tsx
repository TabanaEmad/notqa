import React, { useMemo, useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Callout, CopyButton } from './kit';
import { Btn, Empty, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { MESSAGE_TEMPLATES, birthdayDays, customersLabel, daysSince, lifetimeOf, renderMessage, waLink } from './lib/model';
import type { Customer } from './lib/model';
import { egp, monthKey, monthLabel } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { messagesDoc } from './lib/docs';

type Segment = 'lapsed' | 'near' | 'birthday' | 'big' | 'all';

const SEGMENTS: { id: Segment; label: string; rule: string }[] = [
    { id: 'lapsed', label: 'غايبين ٣٠ يوم', rule: 'آخر زيارة من ٣٠ يوم أو أكتر' },
    { id: 'near', label: 'قريب من مكافأة', rule: 'فاضل له ٥٠ نقطة أو أقل، أو ختم أو اتنين' },
    { id: 'birthday', label: 'عيد ميلاده قريب', rule: 'عيد ميلاده خلال ١٤ يوم' },
    { id: 'big', label: 'أعلى قيمة شراء', rule: 'أكبر ١٠ عملاء بقيمة الشراء المسجلة' },
    { id: 'all', label: 'كل العملاء', rule: 'كل عميل على الجهاز' },
];

export function Messages({ store }: { store: Store }) {
    const { shop, customers, ledger } = store.data;
    const [segment, setSegment] = useState<Segment>('lapsed');
    const [templateId, setTemplateId] = useState(MESSAGE_TEMPLATES[0].id);
    const [text, setText] = useState(MESSAGE_TEMPLATES[0].text);
    const [result, setResult] = useState<Result | null>(null);
    const [openLog, setOpenLog] = useState<string | null>(null);

    const audience = useMemo(() => {
        const rows = customers.map((customer) => {
            const life = lifetimeOf(store.data.carry, ledger, customer.id);
            const balance = store.balance(customer.id);
            const lastDays = life.lastAt === null ? null : daysSince(life.lastAt);
            const birth = birthdayDays(customer);
            const nearest = store.data.rewards.reduce(
                (best, reward) => (reward.costPoints > 0 && balance.points < reward.costPoints ? Math.min(best, reward.costPoints - balance.points) : best),
                Number.POSITIVE_INFINITY,
            );
            return { customer, life, balance, lastDays, birth, nearest };
        });
        if (segment === 'lapsed') return rows.filter((row) => row.lastDays !== null && row.lastDays >= 30);
        if (segment === 'near') return rows.filter((row) => row.nearest <= 50 || row.balance.stamps >= Math.max(1, shop.stampsForFree - 2));
        if (segment === 'birthday') return rows.filter((row) => row.birth !== null && row.birth <= 14);
        if (segment === 'big') return rows.slice().sort((a, b) => b.life.spend - a.life.spend).slice(0, 10);
        return rows;
    }, [customers, ledger, segment, shop, store]);

    const allowed = audience.filter((row) => row.customer.consent);
    const blocked = audience.length - allowed.length;
    const cost = Math.round(allowed.length * shop.messageCostEgp * 100) / 100;
    const first = allowed[0] || null;
    const preview = first ? renderMessage(text, first.customer, first.balance, shop) : '';
    const month = monthKey(Date.now());
    const logs = store.ops.front.messages;
    const monthLogs = logs.filter((log) => monthKey(log.at) === month);
    const monthCost = Math.round(monthLogs.reduce((sum, log) => sum + log.cost, 0) * 100) / 100;

    function pickTemplate(id: string) {
        const template = MESSAGE_TEMPLATES.find((item) => item.id === id);
        setTemplateId(id);
        if (template) setText(template.text);
        setResult(null);
    }

    function log() {
        const outcome = store.logMessages({
            templateId,
            label: MESSAGE_TEMPLATES.find((item) => item.id === templateId)?.label || 'رسالة',
            customerIds: allowed.map((row) => row.customer.id),
            text,
        });
        setResult(outcome);
    }

    return (
        <>
            <ReportBar doc={messagesDoc(store)} note={translate(activeLang(), 'messages.reportbar', 'سجل الرسايل وتكلفتها، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={num(allowed.length)} label="عميل موافق على الرسايل" />
                <Kpi value={num(customers.length - allowed.length)} label="مش موافق" />
                <Kpi value={`${egp(shop.messageCostEgp)}`} label="تكلفة الرسالة (ج.م)" />
                <Kpi value={`${egp(monthCost)}`} label={`تكلفة ${monthLabel(month)}`} />
            </div>

            <Callout title="الرسالة بتتجهز هنا، ومبتخرجش لوحدها" tone="note">
                الصفحة دي بتجهز النص وتحسب التكلفة وتسجله في سجل الرسايل. الإرسال نفسه بيمشي من واتساب بيزنس بتاعك أو من موبايلك، بعد ما تنسخ النص. مفيش رسالة بتتبعت من الصفحة دي، ومفيش رقم واتساب متوصل بيها.
            </Callout>

            <Panel title="اختار نوع الرسالة" sub="كل قالب فيه سطر إلغاء في آخره، ومتغيرات بتتملا من ملف العميل.">
                <div className="nq-chips" role="tablist" aria-label="نوع الرسالة">
                    {MESSAGE_TEMPLATES.map((template) => (
                        <button
                            key={template.id}
                            type="button"
                            role="tab"
                            aria-selected={templateId === template.id}
                            className={templateId === template.id ? 'nq-chip is-on' : 'nq-chip'}
                            onClick={() => pickTemplate(template.id)}
                        >
                            {template.label}
                        </button>
                    ))}
                </div>
                <p className="nq-fine">{MESSAGE_TEMPLATES.find((item) => item.id === templateId)?.why}</p>
                <label className="nq-field">
                    <span>نص الرسالة</span>
                    <textarea rows={5} value={text} onChange={(event) => setText(event.target.value)} />
                    <i className="nq-hint">
                        المتغيرات: {'{{الاسم}}'} {'{{النقاط}}'} {'{{الأختام}}'} {'{{المحل}}'}. سيب سطر الإلغاء في آخر الرسالة.
                    </i>
                </label>
            </Panel>

            <Panel title="المستلمين" sub="الرسالة بتتحسب على اللي موافقين على واتساب بس.">
                <div className="nq-chips" role="tablist" aria-label="الفئة">
                    {SEGMENTS.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={segment === item.id} className={segment === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => { setSegment(item.id); setResult(null); }}>
                            {item.label}
                        </button>
                    ))}
                </div>
                <p className="nq-fine">{SEGMENTS.find((item) => item.id === segment)?.rule}</p>
                <ul className="nq-list">
                    <li><span>الفئة فيها</span><b>{customersLabel(audience.length, num)}</b></li>
                    <li><span>منهم موافقين على الرسايل</span><b>{num(allowed.length)}</b></li>
                    {blocked > 0 ? <li><span>مش موافقين (خارج الحساب)</span><b>{num(blocked)}</b></li> : null}
                    <li><span>التكلفة التقديرية</span><b>{egp(cost)} ج.م</b></li>
                </ul>
                {allowed.length === 0 ? <p className="nq-sub">مفيش عميل موافق في الفئة دي.</p> : null}
            </Panel>

            {allowed.length > 0 ? (
                <Panel title={`قايمة المستلمين (${num(allowed.length)})`} sub="كل واحد برقمه ولينك واتساب جاهز برسالته هو: اسمه ونقاطه وأختامه. اللينك بيفتح واتساب بالرسالة مكتوبة، وإنت بتدوس إرسال.">
                    <ul className="nq-pick">
                        {allowed.map((row) => {
                            const mine = renderMessage(text, row.customer, row.balance, shop);
                            return (
                                <li key={row.customer.id}>
                                    <div className="nq-wa-row">
                                        <span>
                                            <b>{num(row.customer.name)}</b>
                                            <i>
                                                {row.customer.phone} · {num(row.balance.points)} نقطة · {num(row.balance.stamps)} ختم
                                                {row.lastDays !== null && row.lastDays > 0 ? ` · آخر زيارة من ${num(row.lastDays)} يوم` : ''}
                                            </i>
                                        </span>
                                        <a className="nq-btn is-ghost is-small" href={waLink(row.customer.phone, mine)} target="_blank" rel="noreferrer">
                                            افتح واتساب
                                        </a>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    <p className="nq-fine">
                        اللينك ده بيفتح واتساب ويب على الكمبيوتر، أو تطبيق واتساب على الموبايل، والرسالة مكتوبة في الخانة. مفيش رسالة بتتبعت من الصفحة دي: إنت اللي بتدوس إرسال.
                    </p>
                    <p className="nq-fine">
                        لو واتساب ويب مش متفتح على الجهاز، اللينك بيطلب منك تفتحه بمسح كود من الموبايل. الرسالة نفسها مش بتتحفظ على أي سيرفر.
                    </p>
                </Panel>
            ) : null}

            {first ? (
                <Panel title="معاينة الرسالة" sub={`زي ما هتوصل لـ${first.customer.name.split(' ')[0]} بالظبط.`}>
                    <div className="nq-wa">
                        <div className="nq-wa-head">
                            <div>
                                <p className="nq-name">{num(shop.name)}</p>
                                <p className="nq-wa-sub">واتساب بيزنس</p>
                            </div>
                        </div>
                        <div className="nq-bubble">{preview}</div>
                    </div>
                    <div className="nq-act nq-act-row">
                        <CopyButton text={preview} label="انسخ الرسالة" />
                        <Btn kind="ghost" small onClick={log}>سجّل إنها اتجهزت</Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">
                        «سجّل إنها اتجهزت» بيكتب في السجل: النوع، وعدد المستلمين، والنص، والتكلفة التقديرية. مش بيسجل إنها وصلت، لأن الصفحة مبتبعتش.
                    </p>
                </Panel>
            ) : null}

            <Panel title="سجل الرسايل" sub="كل دفعة اتجهزت، بتاريخها وتكلفتها. ده سجل المحل، مش سجل واتساب.">
                <ul className="nq-list">
                    {logs.map((row) => (
                        <li key={row.id}>
                            <span>
                                {row.label} · {num(row.count)} رسالة
                                <br />
                                <i>
                                    {monthLabel(monthKey(row.at))} · {row.by} · {egp(row.cost)} ج.م
                                </i>
                            </span>
                            <span className="nq-row-end">
                                <b>{row.names.slice(0, 3).join(' · ')}{row.names.length > 3 ? '…' : ''}</b>
                                <Btn kind="ghost" small onClick={() => setOpenLog(openLog === row.id ? null : row.id)}>{openLog === row.id ? 'اقفل' : 'النص'}</Btn>
                            </span>
                        </li>
                    ))}
                </ul>
                {logs.length === 0 ? <Empty title="مفيش رسايل مسجلة لسه" sub="كل دفعة تجهزها وتنسخها بتتسجل هنا بتكلفتها." /> : null}
                {openLog ? <div className="nq-bubble is-preview">{logs.find((row) => row.id === openLog)?.text}</div> : null}
                <p className="nq-fine">
                    التكلفة تقديرية على {egp(shop.messageCostEgp)} ج.م للرسالة، وبتتغير من إعدادات المحل. الفاتورة الحقيقية بتيجي من مزود الواتساب.
                </p>
            </Panel>

            <Panel title="قبل ما تبعت" sub="الحاجات اللي بتفرق بين رسالة مقبولة ورقم بيتقفل.">
                <ul className="nq-list">
                    <li><span>الموافقة</span><b>مطلوبة قبل أول رسالة تسويقية</b></li>
                    <li><span>سطر الإلغاء</span><b>في آخر كل رسالة</b></li>
                    <li><span>هوية المرسل</span><b>اسم المحل ظاهر في أول الرسالة</b></li>
                    <li><span>الوقت</span><b>من ١٠ الصبح لـ ٨ بالليل</b></li>
                    <li><span>التكرار</span><b>رسالة واحدة كل أسبوعين للعميل</b></li>
                </ul>
                <p className="nq-fine">
                    قانون 151 لسنة 2020 (مادة 17) بيطلب موافقة العميل، وهوية المرسل، ومخرج واضح يلغي بيه، وسجل بالموافقات 3 سنين من آخر إرسال. البرنامج بيحفظ حالة الموافقة في ملف كل عميل، ومخرج الرسالة في آخر كل قالب.
                </p>
            </Panel>
        </>
    );
}
