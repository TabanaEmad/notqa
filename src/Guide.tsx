import React, { useState } from 'react';
import { Callout } from './kit';
import { activeLang, num } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Panel } from './ui';
import { BROWSER_LABEL, ChipRow, DEVICE_LABEL, InstallSteps, stepsFor, useDevice } from './lib/install';
import type { BrowserKind, DeviceKind } from './lib/install';
import type { Store } from './store';

// الدليل: تثبيت البرنامج على الجهاز، والدخول، وأهم الحاجات اللي كل دور بيعملها.
//
// المحتوى مكتوب جوه الصفحة، ومفيش فيه حاجة البرنامج مش بيعملها. كل خطوة هنا
// موجودة في شاشة من شاشات البرنامج بنفس الاسم، واتأكدنا منها من الكود نفسه.
//
// خطوات التثبيت نفسها في src/lib/install.tsx، ومعاها مصادرها.

type Card = { title: string; why: string; steps: string[]; fine?: string; tone?: 'cream' };

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens. The guide is the one screen with no
// keys in the dictionary, so its English and Italian live in i18n/store.ts.
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

// Which card is which, so its words can be found by name instead of by position.
const OWNER_ORDER = ['sell', 'customer', 'cash', 'shift', 'note', 'offer', 'wa'];
const CASHIER_ORDER = ['sell', 'customer', 'reward', 'attend', 'notes', 'drawer'];

const OWNER_CARDS: Card[] = [
    {
        title: 'سجّل بيعة',
        why: 'ده اللي بيحصل على الكاشير كل دقيقة.',
        steps: [
            'من فوق: «بيعة جديدة». أو «البيع» ← «الكاشير».',
            'دوّر على العميل بالاسم، أو بآخر ٤ أرقام من موبايله، أو بكود الكارت. مش معاه كارت؟ «فاتورة زائر من غير كارت».',
            'دوس على الأصناف، وظبط الكمية والسعر. اللي مش في المخزون: اكتبه في «بند من غير مخزون».',
            'اختار طريقة الدفع (كاش / محفظة إلكترونية / فيزا / ماستر) ← «سجّل الفاتورة».',
        ],
        fine: 'الفاتورة بتكتب نفسها في الخزينة والمخزون، والنقاط والأختام بتتحسب لو العميل معاه كارت.',
    },
    {
        title: 'ضيف عميل',
        why: 'التسجيل بياخد عشر ثواني، والعميل بيفضل معاك بعد كده.',
        steps: [
            'في شاشة الكاشير، تحت: «عميل جديد».',
            'الاسم والموبايل، وتاريخ الميلاد لو عايز (يفتحلك قايمة الأعياد).',
            '«سجّله وابدأ الفاتورة».',
        ],
        fine: 'العميل بياخد كود كارت، وكارته بيتفتح من تاب «كارت العميل» في نفس الشاشة، وفيه اللينك اللي تبعتهوله على واتساب.',
    },
    {
        title: 'شوف الخزينة',
        why: 'الدرج والإيراد والمصروف في مكان واحد.',
        steps: [
            '«المال» ← «الخزينة».',
            'الرصيد فوق، وآخر الحركات تحت، كل واحدة بتاريخها واسم صاحبها.',
            'مصروف أو سحب شخصي: «حركة جديدة» ← اختار النوع، واكتب المبلغ والحركة دي إيه ← «سجّل في الخزينة».',
        ],
        fine: 'حركة الفاتورة بتتسجل لوحدها — متكتبهاش بإيدك، وإلا الدرج هيطلع غلط.',
    },
    {
        title: 'اقفل الوردية',
        why: 'الرقم اللي بتقفله كل يوم هو اللي بيخلي العجز يبان بدري.',
        steps: [
            '«المال» ← «الورديات».',
            'أول اليوم: اكتب الفكة اللي في الدرج فعلًا ← «افتح الوردية».',
            'آخر اليوم: اكتب اللي عدّيته ← «اقفل الوردية وعدّ الدرج».',
        ],
        fine: 'البرنامج بيقارن اللي عدّيته بالمتوقع ويوريك الفرق. المحفظة والفيزا مش في الدرج، فمش داخلين في العدّ.',
    },
    {
        title: 'اكتب ملاحظة للكاشير',
        why: 'تكتبها مرة، وتظهرله في اللحظة اللي تخصها.',
        steps: [
            '«الملاحظات» ← اكتب الملاحظة.',
            '«متعلقة بـ»: المحل، أو عميل، أو صنف، أو وردية.',
            '«مين يشوفها» ← «الكاشير كمان».',
            '«احفظ الملاحظة». لو ليها يوم، حدد «تنبّهني يوم».',
        ],
        fine: 'الكاشير بيشوفها في تاب الملاحظات، وبتطلع فوق شاشته أول ما تستحق.',
    },
    {
        title: 'انزل عرض',
        why: 'العرض بيظهر للعميل على صفحة كارتة طول ما هو شغال.',
        steps: [
            '«العروض» ← «عرض جديد».',
            'العنوان والنص، وصورة لو عايز، و«يبدأ» و«يخلص» (اختياريين).',
            '«انزل العرض».',
        ],
        fine: 'بيحتاج حساب سيرفر على الجهاز. لو الجهاز مش داخل بحساب سيرفر، التاب بيقول كده، وساعتها استعمل «الرسايل» تحت.',
    },
    {
        title: 'ابعت عرض على واتساب',
        why: 'البرنامج بيجهّز النص ويحسب التكلفة، وإنت اللي بتدوس إرسال.',
        steps: [
            '«الرسايل» ← اختار القالب من فوق («وحشتنا»، «رصيدك عندنا»…).',
            'عدّل النص، وسيب سطر الإلغاء في الآخر.',
            'اختار الفئة (غايبين ٣٠ يوم، قريب من مكافأة، عيد ميلاد…).',
            'لكل عميل: «افتح واتساب» والرسالة مكتوبة، وإنت بتدوس إرسال.',
            '«سجّل إنها اتجهزت» عشان الدفعة تفضل في سجل الرسايل بتكلفتها.',
        ],
        fine: 'البرنامج مبعتش رسالة لوحده، ومفيش رقم واتساب متوصل بيه.',
    },
];

const CASHIER_CARDS: Card[] = [
    {
        title: 'سجّل بيعة',
        why: 'ده شغلك الأساسي على الكاشير.',
        steps: [
            'من فوق: «بيعة جديدة». أو «البيع» ← «الكاشير».',
            'دوّر على العميل بالاسم، أو بآخر ٤ أرقام من موبايله، أو بكود الكارت. مش معاه كارت؟ «فاتورة زائر من غير كارت».',
            'دوس على الأصناف، وظبط الكمية.',
            'اختار طريقة الدفع ← «سجّل الفاتورة».',
        ],
        fine: 'الفاتورة بتتكتب مرة واحدة: إيصال، وحركة في الخزينة، وحركة في المخزون. لو دُست مرتين، نفس الفاتورة للعميل نفسه خلال دقيقة ونص بتترفض.',
    },
    {
        title: 'ضيف عميل',
        why: 'العميل الجديد بيتسجل من نفس الشاشة، من غير ما تسيبها.',
        steps: [
            'في شاشة الكاشير، تحت: «عميل جديد».',
            'الاسم والموبايل.',
            '«سجّله وابدأ الفاتورة».',
        ],
        fine: 'الكارت بيتفتح على طول على تاب «كارت العميل»، ومنه تنسخ اللينك وتديهوله.',
    },
    {
        title: 'استبدل مكافأة',
        why: 'الاستبدال بيحصل عند الدفع، زي الخصم.',
        steps: [
            'افتح كارت العميل في الكاشير.',
            'تحت الفاتورة: «استبدال مكافأة».',
            'المكافأة الجاهزة عليها زرار «استبدل». اللي لسه مش جاهزة بتقول فاضل كام.',
        ],
        fine: 'الاستبدال بيتكتب على كارت العميل في السجل، فمش محتاج ورقة.',
    },
    {
        title: 'سجّل حضورك',
        why: 'وقتك بيتحسب من تسجيلك إنت، مش من حد يكتبه لك.',
        steps: [
            '«حضوري».',
            'أول ما توصل: «سجّل حضور دلوقتي».',
            'آخر اليوم: «سجّل انصراف دلوقتي».',
        ],
    },
    {
        title: 'شوف ملاحظات صاحب المحل',
        why: 'اللي صاحب المحل عايز يقوله لك بيظهرلك إنت كمان.',
        steps: [
            '«الملاحظات»: للقراءة بس، مفيش كتابة من هنا.',
            'الملاحظة اللي ليها ميعاد بتطلع فوق الشاشة أول ما تستحق.',
        ],
        fine: 'ملاحظات صاحب المحل لنفسه مش بتظهرلك.',
    },
    {
        title: 'الدرج والوردية',
        why: 'عدّ الدرج وتقفيل الوردية من حساب صاحب المحل — الشاشة دي مش ظاهرة لك.',
        steps: [
            'اللي عليك: كل بيعة تتسجل قبل ما العميل يمشي.',
            'وأي مصروف من الدرج يتسجل، مش يتاخد سايبه.',
        ],
        fine: 'ده اللي بيخلي عدّ آخر اليوم يطلع مظبوط، ويفرق بين عجز حقيقي وحركة متسجلتش.',
    },
];

function CardBox({ card, index, prefix }: { card: Card; index: number; prefix: string }) {
    return (
        <article className={card.tone === 'cream' ? 'nq-gcard is-cream' : 'nq-gcard'}>
            <div className="nq-ghead">
                <span className="nq-gnum" aria-hidden="true">{num(index + 1)}</span>
                <h3 className="nq-gtitle">{sw(`${prefix}.title`, card.title)}</h3>
            </div>
            <p className="nq-gwhy">{sw(`${prefix}.why`, card.why)}</p>
            <ol className="nq-gsteps">
                {card.steps.map((step, stepIndex) => (
                    <li key={stepIndex}>{sw(`${prefix}.s${stepIndex + 1}`, step)}</li>
                ))}
            </ol>
            {card.fine ? <p className="nq-gfine">{sw(`${prefix}.fine`, card.fine)}</p> : null}
        </article>
    );
}

export function Guide({ store }: { store: Store }) {
    const info = useDevice();
    const [device, setDevice] = useState<DeviceKind>(info.device);
    const [desk, setDesk] = useState<'chrome' | 'edge'>(info.browser === 'edge' ? 'edge' : 'chrome');
    const isOwner = store.role !== 'cashier';
    const cards = isOwner ? OWNER_CARDS : CASHIER_CARDS;
    const browser: BrowserKind = device === 'ios' ? 'safari' : device === 'android' ? 'chrome' : desk;
    const lang = activeLang();

    return (
        <>
            <Panel
                title={sw('guide.panel.title', 'الدليل')}
                sub={isOwner ? sw('guide.panel.sub_owner', 'تثبيت البرنامج على الجهاز، والدخول، وأهم الحاجات اللي بتعملها في المحل.') : sw('guide.panel.sub_cashier', 'تثبيت البرنامج على الجهاز، والدخول، وأهم الحاجات اللي بتعملها في شغلك.')}
            >
                <ul className="nq-list">
                    <li>
                        <span>{sw('guide.who.am', 'إنت داخل')}</span>
                        <b>{isOwner ? sw('guide.who.owner', 'صاحب المحل') : sw('guide.who.cashier', 'كاشير')}</b>
                    </li>
                    <li>
                        <span>{sw('guide.who.device', 'الجهاز اللي فاتح منه')}</span>
                        <b>
                            {sw(`guide.device.${info.device}`, DEVICE_LABEL[info.device])} · {sw(`guide.browser.${info.browser}`, BROWSER_LABEL[info.browser])}
                        </b>
                    </li>
                    <li>
                        <span>{sw('guide.who.installed', 'البرنامج مثبّت؟')}</span>
                        <b>{info.installed ? sw('guide.who.yes', 'أيوه، إنت فاتح من الأيقونة') : sw('guide.who.no', 'لسه — الخطوات تحت')}</b>
                    </li>
                </ul>
                {info.installed ? (
                    <Callout title={sw('guide.installed.title', 'إنت فاتح البرنامج من الأيقونة')} tone="note">
                        <p className="nq-callout-p">{sw('guide.installed.body', 'ده التطبيق المثبّت، مش تاب في المتصفح. الخطوات تحت لو حبيت تثبته على جهاز تاني.')}</p>
                    </Callout>
                ) : null}
            </Panel>

            <article className="nq-gcard is-wide">
                <div className="nq-ghead">
                    <span className="nq-gnum" aria-hidden="true">↓</span>
                    <h3 className="nq-gtitle">{sw('guide.install.title', 'ثبّت نقطة على الجهاز ده')}</h3>
                </div>
                <p className="nq-gwhy">{sw('guide.install.why', 'الأيقونة بتخليك تفتح البرنامج من الشاشة الرئيسية زي أي تطبيق، من غير ما تدوّر على اللينك.')}</p>
                <ChipRow<DeviceKind>
                    label={sw('guide.install.device_label', 'الجهاز')}
                    value={device}
                    onPick={setDevice}
                    items={(['ios', 'android', 'desktop'] as const).map((kind) => ({ id: kind, label: sw(`guide.device.${kind}`, DEVICE_LABEL[kind]) }))}
                />
                {device === 'desktop' ? (
                    <div className="nq-chips" role="tablist" aria-label={sw('guide.install.browser_label', 'المتصفح')}>
                        {(['chrome', 'edge'] as const).map((kind) => (
                            <button key={kind} type="button" role="tab" aria-selected={desk === kind} className={desk === kind ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setDesk(kind)}>
                                {sw(`guide.browser.${kind}`, BROWSER_LABEL[kind])}
                            </button>
                        ))}
                    </div>
                ) : null}
                <p className="nq-glead">{stepsFor(device, browser, lang).lead}</p>
                <InstallSteps device={device} browser={browser} lang={lang} />
                <p className="nq-gfine">{sw('guide.install.note', 'مفيش تنزيل من متجر تطبيقات: الأيقونة بتفتح نفس الصفحة، وأي تحديث بيوصل لوحده. الصفحة محتاجة نت عشان تفتح.')}</p>
            </article>

            <div className="nq-guide">
                <CardBox
                    index={0}
                    prefix={isOwner ? 'guide.login.owner' : 'guide.login.cashier'}
                    card={
                        isOwner
                            ? {
                                  title: 'ادخل كصاحب المحل',
                                  why: 'رقم موبايلك وكلمة السر اللي اخترتها.',
                                  steps: [
                                      'افتح البرنامج ← شاشة الدخول.',
                                      'اكتب رقم الموبايل وكلمة السر ← «دخول».',
                                      'على جهاز لسه جديد، فيه حسابين تجريبيين جاهزين: «ادخل كصاحب المحل» و«ادخل ككاشير» — للتجربة بس.',
                                  ],
                                  fine: 'بعد ٥ محاولات غلط الجهاز بيقفل دقيقة، والقفل بيفضل لو عملت ريفريش.',
                              }
                            : {
                                  title: 'ادخل ككاشير',
                                  why: 'نفس شاشة الدخول، بس بحسابك إنت.',
                                  steps: [
                                      'افتح البرنامج ← شاشة الدخول.',
                                      'اكتب رقم موبايلك وكلمة السر اللي صاحب المحل عملهالك ← «دخول».',
                                      'أول ما تدخل، البرنامج بيفتح على البيع على طول — مش على أرقام المحل.',
                                  ],
                                  fine: 'مش عارف كلمة السر؟ صاحب المحل هو اللي بيعملها من «الإدارة» ← «المحل» ← «فريق العمل» ← «ضيف كاشير».',
                              }
                    }
                />

                <CardBox
                    index={1}
                    prefix={isOwner ? 'guide.sees.owner' : 'guide.sees.cashier'}
                    card={
                        isOwner
                            ? {
                                  title: 'إنت شايف إيه',
                                  why: 'حساب صاحب المحل شايف البرنامج كله.',
                                  steps: [
                                      'اللوحة، والبيع (كاشير، فواتير، عملاء).',
                                      'المال: الخزينة، الورديات، الموردين.',
                                      'الناس: الموظفين والرواتب، والحضور.',
                                      'المخزون، والرسايل، والتقارير، والملاحظات.',
                                      'الإدارة: الصلاحيات، المحل، الحماية، النسخة الاحتياطية.',
                                  ],
                                  fine: 'الكاشير مش شايف ولا واحد من دول، وشاشته اللي تحت بتقول له كده.',
                                  tone: 'cream',
                              }
                            : {
                                  title: 'إنت شايف إيه',
                                  why: 'شاشتك فيها اللي بتعمله في شغلك، وبس.',
                                  steps: [
                                      'عندك: البيع (كاشير، فواتير، عملاء)، حضوري، المخزون، والملاحظات (قراءة)، والعروض (قراءة).',
                                      'مش شايف: الخزينة، الورديات، الموردين، الرواتب، الرسايل، التقارير، والإدارة.',
                                      'في المخزون بتشوف الكمية المتاحة، مش سعر الشراء ولا التكلفة.',
                                  ],
                                  fine: 'الحاجات دي مش مخفية عنك بالغلط: أرباح المحل ورواتب الناس مش شغل الكاشير.',
                                  tone: 'cream',
                              }
                    }
                />
            </div>

            <p className="nq-guide-title">{isOwner ? sw('guide.daily.owner', 'اللي بتعمله كل يوم') : sw('guide.daily.cashier', 'اللي بتعمله في شغلك')}</p>
            <div className="nq-guide">
                {cards.map((card, index) => (
                    <CardBox key={card.title} card={card} index={index} prefix={`guide.${isOwner ? 'own' : 'cash'}.${(isOwner ? OWNER_ORDER : CASHIER_ORDER)[index]}`} />
                ))}
            </div>
        </>
    );
}
