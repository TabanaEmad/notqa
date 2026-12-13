import React, { useMemo, useState } from 'react';
import { num } from './lib/i18n';
import { CopyButton } from './kit';
import { Btn, Panel } from './ui';
import { egp } from './lib/ops';
import { balanceOf, daysSince, lifetimeOf } from './lib/model';
import type { Store } from './store';

// تعلّم: ست دروس قصيرة، كل واحد بياخد أرقام المحل ده ويحسب عليها قدامه.
// المحتوى مكتوب جوه الصفحة، فمفيش مفتاح ولا نت ولا تكلفة.
// آخر كل درس زرار «طبّقها» بيفتح الشاشة اللي بتعمل اللي الدرس بيقوله.

type Go = (group: string, sub?: string) => void;

// The text of a lesson is mostly prose, but a line can carry a number inside a
// <b> or a <span>. So the children are walked one by one: a string has its digits
// written in the interface numerals, and a React element is left exactly as it is
// — passing the whole children array to a formatter turns it into
// «[object Object]» on the screen.
function withNumbers(node: React.ReactNode): React.ReactNode {
    if (typeof node === 'string') return num(node);
    if (Array.isArray(node)) return node.map((child, index) => <React.Fragment key={index}>{withNumbers(child)}</React.Fragment>);
    return node;
}

function H({ children }: { children: React.ReactNode }) {
    return <p className="nq-learn-h">{withNumbers(children)}</p>;
}
function P({ children }: { children: React.ReactNode }) {
    return <p className="nq-learn-p">{withNumbers(children)}</p>;
}
function Rule({ children }: { children: React.ReactNode }) {
    return <p className="nq-learn-rule">{withNumbers(children)}</p>;
}

const DAY = 86400000;

export function Learn({ store, onGo }: { store: Store; onGo: Go }) {
    const [open, setOpen] = useState<string | null>('stock');

    // الأرقام اللي كل الدروس بتقرا منها. بتتحسب مرة واحدة.
    const data = useMemo(() => {
        const now = Date.now();
        const items = store.ops.stock.items.map((item) => {
            const moves = store.ops.stock.moves.filter((move) => move.it === item.id);
            const sold30 = moves.filter((move) => move.q < 0 && move.at >= now - 30 * DAY).reduce((sum, move) => sum + -move.q, 0);
            const lastSale = moves.filter((move) => move.q < 0).reduce<number | null>((latest, move) => (latest === null || move.at > latest ? move.at : latest), null);
            const margin = Math.round((item.price - item.cost) * 100) / 100;
            const marginPct = item.price > 0 ? Math.round((margin / item.price) * 100) : 0;
            const tied = Math.round(item.qty * item.cost * 100) / 100;
            const weeks = sold30 > 0 ? Math.round((item.qty / (sold30 / 4.3)) * 10) / 10 : null;
            const profit30 = Math.round(margin * sold30 * 100) / 100;
            return { item, sold30, lastSale, margin, marginPct, tied, weeks, profit30, soldValue: Math.round(sold30 * item.price * 100) / 100 };
        });
        const dead = items
            .filter((row) => row.item.qty > 0 && (row.lastSale === null || now - row.lastSale >= 30 * DAY))
            .sort((a, b) => b.tied - a.tied);
        const slowest = items.filter((row) => row.item.qty > 0).sort((a, b) => (b.weeks ?? 999) - (a.weeks ?? 999));
        const bySales = items.slice().sort((a, b) => b.soldValue - a.soldValue);
        const byProfit = items.slice().sort((a, b) => b.profit30 - a.profit30);
        const customers = store.data.customers.map((customer) => {
            const life = lifetimeOf(store.data.carry, store.data.ledger, customer.id);
            const balance = balanceOf(store.data.carry, store.data.ledger, customer.id);
            return { customer, life, balance, days: life.lastAt === null ? null : daysSince(life.lastAt) };
        });
        const lapsed = customers.filter((row) => row.days !== null && row.days >= 30);
        const averageMargin = items.filter((row) => row.item.price > 0).length
            ? Math.round(items.filter((row) => row.item.price > 0).reduce((sum, row) => sum + row.marginPct, 0) / items.filter((row) => row.item.price > 0).length)
            : 30;
        return { items, dead, slowest, bySales, byProfit, customers, lapsed, averageMargin };
    }, [store.ops.stock, store.data]);

    const tiedTotal = data.dead.reduce((sum, row) => sum + row.tied, 0);

    // ---------- الدرس 1: فلوسك واقفة فين ----------
    const stockLesson = (
        <>
            <P>
                المخزون مش فلوس لحد ما يتباع. كل صنف قاعد على الرف بيمسك فلوس مدفوعة، والسؤال مش «إيه اللي عندي» لكن «إيه اللي قاعد بقاله قد إيه».
            </P>
            <Rule>الدوران: الصنف بيقعد كام أسبوع على الرف بالسرعة اللي بيتباع بيها دلوقتي. رقم كبير معناه فلوس نايمة.</Rule>
            <H>اللي عندك دلوقتي</H>
            {data.dead.length ? (
                <ul className="nq-learn-rows">
                    {data.dead.slice(0, 5).map((row) => (
                        <li key={row.item.id}>
                            <span>
                                <b>{num(row.item.name)}</b>
                                <i>
                                    {num(row.item.qty)} قطعة · {row.lastSale ? `آخر بيع من ${num(daysSince(row.lastSale))} يوم` : 'مبيعش خالص'}
                                </i>
                            </span>
                            <span className="nq-learn-num">{egp(row.tied)} ج.م</span>
                        </li>
                    ))}
                </ul>
            ) : (
                <P>مفيش صنف واقف من ٣٠ يوم. ده وضع كويس، خليه كده.</P>
            )}
            {data.dead.length ? (
                <P>
                    الفلوس المربوطة في اللي واقف: <b>{egp(tiedTotal)} ج.م</b>. دي مش خسارة، دي فلوس مش بتلف — ومش هترجع تلف غير لما تتحول لبضاعة بتتباع.
                </P>
            ) : null}
            <P>اللي بتعمله: أول حاجة، تعمل عرض على أقدم ٥ أصناف واقفة. مش خصم عام على المحل كله — عرض على اللي واقف بس.</P>
        </>
    );

    // ---------- الدرس 2: الهامش مش المبيعات ----------
    const topSales = data.bySales[0];
    const topProfit = data.byProfit[0];
    const marginLesson = (
        <>
            <P>
                الصنف اللي بيتباع أكتر مش دايمًا اللي بيجيب فلوس. اللي بيفرق هو الجنيه اللي بيفضل بعد ما تخصم تكلفته — يعني الهامش بالجنيه، مش السعر.
            </P>
            <Rule>الهامش بالجنيه = سعر البيع − تكلفة الشراء. وربح الشهر من صنف = الهامش × عدد القطع اللي اتباعت.</Rule>
            <H>المقارنة على أرقامك (آخر ٣٠ يوم)</H>
            <div className="nq-learn-compare">
                <div>
                    <span>الأكثر بيعًا بالسعر</span>
                    <b>{topSales ? topSales.item.name : '—'}</b>
                    <i>{topSales ? `${egp(topSales.soldValue)} ج.م مبيعات · ربح ${egp(topSales.profit30)} ج.م` : 'مفيش حركة بيع'}</i>
                </div>
                <div>
                    <span>الأكثر ربحًا فعلًا</span>
                    <b>{topProfit ? topProfit.item.name : '—'}</b>
                    <i>{topProfit ? `${num(topProfit.sold30)} قطعة · ربح ${egp(topProfit.profit30)} ج.م` : 'مفيش حركة بيع'}</i>
                </div>
            </div>
            {topSales && topProfit && topSales.item.id !== topProfit.item.id ? (
                <P>
                    الاتنين مش نفس الصنف. ده معناه إن اللي بتشوفه بيتباع كتير مش هو اللي بيعمّرك. رتّب رفك على الربح، مش على الشكل.
                </P>
            ) : (
                <P>عندك الصنف اللي بيتباع أكتر هو نفسه الأكثر ربحًا. ده مش مضمون يفضل كده، راقبه كل شهر.</P>
            )}
            <P>اللي بتعمله: شوف كل صنف بهامشه بالجنيه، وقرر تشتري منه تاني ولا لأ على أساس الربح مش الكمية.</P>
        </>
    );

    // ---------- الدرس 3: التخفيض من غير خسارة ----------
    const [discount, setDiscount] = useState('10');
    const value = Math.max(0, Math.min(90, Number(discount.replace(/,/g, '')) || 0));
    const margin = Math.max(1, Math.min(95, data.averageMargin));
    const keep = margin - value;
    const extra = keep > 0 ? Math.round((value / keep) * 100) : null;
    const sample = data.items.filter((row) => row.item.price > 0).sort((a, b) => b.marginPct - a.marginPct)[0];
    const discountLesson = (
        <>
            <P>
                الخصم مش بينزل من السعر، بينزل من الهامش. خصم 10% على صنف هامشه 30% مش بياخد 10% من ربحك، بياخد ثلثه.
            </P>
            <Rule>عشان تفضل زي ما إنت: الزيادة المطلوبة في القطع = الخصم ÷ (الهامش − الخصم).</Rule>
            <div className="nq-learn-lab">
                <label className="nq-field">
                    <span>الخصم اللي بتفكر فيه (%)</span>
                    <input value={discount} inputMode="numeric" onChange={(event) => setDiscount(event.target.value)} />
                </label>
                <div className={extra === null ? 'nq-lab-out is-bad' : 'nq-lab-out'}>
                    <span>عشان تكسب نفس الربح</span>
                    <b>{extra === null ? 'الخصم ده بيوكل الربح كله' : `لازم تبيع ${num(extra)}% أكتر`}</b>
                </div>
                <p className="nq-learn-p">
                    متوسط هامشك {num(margin)}%. خصم {num(value)}% بينزّله لـ{num(Math.max(0, keep))}%،{' '}
                    {extra === null ? 'وده شغل ببلاش.' : `فمحتاج تبيع ${num(extra)}% قطع أكتر في نفس المدة عشان توصل لنفس الجنيه.`}
                </p>
                {sample ? (
                    <p className="nq-learn-p">
                        على <b>{num(sample.item.name)}</b>: سعره {egp(sample.item.price)} ج.م وتكلفته {egp(sample.item.cost)} ج.م. خصم {num(value)}% بينزّل{' '}
                        {egp(Math.round((sample.item.price * value) / 100))} ج.م من أصل هامش {egp(sample.margin)} ج.م.
                    </p>
                ) : null}
            </div>
            <P>اللي بتعمله: قبل أي عرض، احسب الزيادة المطلوبة. لو مش هتزيد المبيعات بالنسبة دي، العرض خسارة مش تسويق.</P>
        </>
    );

    // ---------- الدرس 4: إيميل يتقري ----------
    const [kind, setKind] = useState('offer');
    const [product, setProduct] = useState('');
    const [offer, setOffer] = useState('');
    const [deadline, setDeadline] = useState('');
    const draft = useMemo(() => {
        const shop = store.data.shop.name;
        // Empty fields read as a fill-in template, not as broken Arabic.
        const item = product.trim() || '[اسم الصنف]';
        const deal = offer.trim() || '[العرض]';
        const until = deadline.trim() || '[آخر ميعاد]';
        if (kind === 'offer') {
            return `الموضوع: ${deal} — ${until}\n\nأهلاً، أنا ${shop}.\n${item} عليه ${deal} لحد ${until}.\nلو تحب تحجزه، رد على الرسالة دي بكلمة «احجز» وأنا أسيبه لك.\n\n${shop}`;
        }
        if (kind === 'back') {
            return `الموضوع: وحشتنا يا ${'{{الاسم}}'}\n\nأهلاً، أنا ${shop}.\nبقالك فترة مجتش، و${item} لسه مستنيك.\nلو تحب تعدي الأسبوع ده، رد بكلمة «جاي» وأنا أجهزه لك.\n\n${shop}`;
        }
        return `الموضوع: سؤال سريع من ${shop}\n\nأهلاً، أنا ${shop}.\nعايز أعرف رأيك في ${item} — سطر واحد يكفي.\nرد على الرسالة دي وهقراه بنفسي.\n\n${shop}`;
    }, [kind, product, offer, deadline, store.data.shop.name]);

    const emailLesson = (
        <>
            <P>الإيميل بيتقري أو بيترمي من عنوانه وأول سطر. الباقي بياخد ثانية ونص بس.</P>
            <H>التركيب</H>
            <ul className="nq-learn-list">
                <li>
                    <b>الموضوع</b> — سبع كلمات، فيه العرض مش اسم المحل.
                </li>
                <li>
                    <b>أول سطر</b> — مين إنت وليه بتكتب دلوقتي.
                </li>
                <li>
                    <b>طلب واحد</b> — طلب واحد بس، وواضح إزاي ينفذه.
                </li>
                <li>
                    <b>مدة</b> — العرض له آخر، والمدة بتخلي القارئ يتحرك.
                </li>
                <li>
                    <b>طول</b> — تحت ٦٠ كلمة. اللي أطول بيتقري بالعرض.
                </li>
            </ul>
            <Rule>عشان مايروحش للسبام: متبعتش لناس مش موافقة، ومتحطش كلام كله حروف كابيتال، ومتحطش أكتر من لينك واحد، وابعت من إيميل المحل مش من إيميل مجاني.</Rule>
            <H>كاتب الإيميل</H>
            <div className="nq-learn-lab">
                <label className="nq-field">
                    <span>نوع الرسالة</span>
                    <select value={kind} onChange={(event) => setKind(event.target.value)}>
                        <option value="offer">عرض على حاجة</option>
                        <option value="back">عميل غايب</option>
                        <option value="ask">سؤال رأي</option>
                    </select>
                </label>
                <label className="nq-field">
                    <span>الحاجة أو الموضوع</span>
                    <input value={product} onChange={(event) => setProduct(event.target.value)} placeholder="سكرينة حماية" />
                </label>
                <label className="nq-field">
                    <span>العرض</span>
                    <input value={offer} onChange={(event) => setOffer(event.target.value)} placeholder="خصم ١٥%" />
                </label>
                <label className="nq-field">
                    <span>لحد إمتى</span>
                    <input value={deadline} onChange={(event) => setDeadline(event.target.value)} placeholder="الجمعة ١٠ بالليل" />
                </label>
                <pre className="nq-learn-draft">{num(draft)}</pre>
                <div className="nq-act nq-act-row">
                    <CopyButton text={draft} label="انسخ المسودة" />
                </div>
            </div>
        </>
    );

    // ---------- الدرس 5: الهاشتاجات ----------
    const area = (store.data.shop.area || 'مصر').split(/[،,]/)[0].trim().replace(/\s+/g, '_');
    const categories = Array.from(new Set(data.items.map((row) => row.item.name.split(' ')[0]))).slice(0, 3).map((word) => word.replace(/\s+/g, '_'));
    const hashtagLesson = (
        <>
            <P>الهاشتاج مش سحر. هو طريقة إن اللي بيدوّر على حاجة يلاقيك. الهاشتاج الغلط بيجيب ناس مش من منطقتك ولا من مجالك.</P>
            <H>تلات طبقات</H>
            <ul className="nq-learn-list">
                <li>
                    <b>المكان</b> — بيجيب اللي يقدر يوصلك فعلًا.
                </li>
                <li>
                    <b>النوع</b> — بيجيب اللي بيدوّر على الحاجة نفسها.
                </li>
                <li>
                    <b>المناسبة</b> — بتقول ليه يفتح دلوقتي.
                </li>
            </ul>
            <Rule>٥ لـ٨ هاشتاجات مرتبطة بالمنشور. الـ٣٠ هاشتاج بيشتتوا، والهاشتاج الترند اللي ملوش علاقة بيقلل وصولك.</Rule>
            <H>مجموعات مبنية من محلك</H>
            <div className="nq-learn-tags">
                <div>
                    <span>المكان</span>
                    <p>{['#' + area, '#منوفية', '#مصر'].join(' ')}</p>
                </div>
                <div>
                    <span>النوع</span>
                    <p>{categories.map((word) => `#${word}`).join(' ') || '#موبايلات #اكسسوارات'}</p>
                </div>
                <div>
                    <span>المناسبة</span>
                    <p>#عرض_اليوم #خصم #توصيل</p>
                </div>
            </div>
            <P>
                اللي مش بنقوله: مفيش أرقام عن «الهاشتاج المنتشر» ولا عدد المنشورات. الأرقام دي مش متاحة من غير API من المنصات، ومش هنحط رقم مخترع.
                الطريقة الصح إنك تدوّر على الهاشتاج في المنصة قبل ما تستخدمه وتشوف فيه منشورات جديدة ولا ميت.
            </P>
        </>
    );

    // ---------- الدرس 6: العميل اللي غاب ----------
    const groups = useMemo(() => {
        const bucket = (from: number, to: number) => data.lapsed.filter((row) => (row.days || 0) >= from && (row.days || 0) < to);
        return [
            { id: 'a', label: 'غايب من ٣٠ لـ٦٠ يوم', rows: bucket(30, 60), message: 'لسه فاكره: رسالة قصيرة وعرض صغير على حاجة هو بيشتريها.' },
            { id: 'b', label: 'غايب من ٦٠ لـ٩٠ يوم', rows: bucket(60, 90), message: 'محتاج سبب يرجع: عرض أقوى، أو خدمة مجانية مع الزيارة.' },
            { id: 'c', label: 'غايب أكتر من ٩٠ يوم', rows: bucket(90, 100000), message: 'متعملش عليه عرض كبير. سؤال واحد: «إيه اللي ناقصنا؟» — ردوده بتعلّمك.' },
        ];
    }, [data.lapsed]);

    const lapsedLesson = (
        <>
            <P>العميل اللي غاب مش رقم واحد. اللي غاب شهر غير اللي غاب تلاتة، والرسالة اللي تنفع لواحد مش تنفع للتاني.</P>
            <H>الغايبين عندك دلوقتي</H>
            <div className="nq-learn-groups">
                {groups.map((group) => (
                    <div key={group.id}>
                        <span>{num(group.label)}</span>
                        <b>{group.rows.length} عميل</b>
                        <i>{num(group.message)}</i>
                        {group.rows.length ? (
                            <p className="nq-learn-names">{group.rows.slice(0, 4).map((row) => `${row.customer.name} (${row.days} يوم)`).join(' · ')}</p>
                        ) : null}
                    </div>
                ))}
            </div>
            <Rule>قاعدة: العرض بيزيد كل ما الغياب يطول، إلا بعد ٩٠ يوم — هناك السؤال أنفع من الخصم.</Rule>
            <P>اللي بتعمله: افتح الرسايل، اختار مجموعة، وابعت لكل واحد رسالة على واتساب بتاعه. البرنامج بيجهز النص، وإنت اللي بتدوس إرسال.</P>
        </>
    );

    const lessons = [
        { id: 'stock', title: 'فلوسك واقفة فين', why: 'الدوران: الصنف بيقعد كام أسبوع على الرف، وإيه اللي بيحوّل مخزون لفلوس.', body: stockLesson, go: () => onGo('stock') },
        { id: 'margin', title: 'الهامش مش المبيعات', why: 'اللي بيتباع أكتر مش دايمًا اللي بيجيب فلوس. الفرق بالجنيه.', body: marginLesson, go: () => onGo('stock') },
        // Lessons 3 and 5 have no screen of their own yet, so they carry no
        // «طبّقها» button: a button that opens a screen which does not do what the
        // lesson says is worse than no button.
        { id: 'discount', title: 'التخفيض من غير خسارة', why: 'الخصم بينزل من الهامش. احسب الزيادة المطلوبة قبل ما تعرض.', body: discountLesson },
        { id: 'email', title: 'إيميل يتقري', why: 'الموضوع وأول سطر وطلب واحد — وكاتب مسودة جاهز.', body: emailLesson },
        { id: 'hashtags', title: 'الهاشتاجات', why: 'إزاي بتشتغل، والفرق بين هاشتاج المنطقة والهاشتاج العام.', body: hashtagLesson },
        { id: 'lapsed', title: 'العميل اللي غاب', why: 'إمتى ترجع له، وتقول إيه، وتدي خصم ولا لأ.', body: lapsedLesson, go: () => onGo('marketing') },
    ];

    return (
        <>
            <Panel title="تعلّم" sub="ست دروس قصيرة، كل واحد على أرقام محلك إنت. مفيش مفتاح ولا تكلفة ولا نت.">
                <div className="nq-learn-summary">
                    <div>
                        <span>متوسط هامشك</span>
                        <b>{num(data.averageMargin)}%</b>
                    </div>
                    <div>
                        <span>فلوس واقفة</span>
                        <b>{egp(tiedTotal)} ج.م</b>
                    </div>
                    <div>
                        <span>عملاء غايبين</span>
                        <b>{num(data.lapsed.length)}</b>
                    </div>
                </div>
            </Panel>

            {lessons.map((lesson) => {
                const isOpen = open === lesson.id;
                return (
                    <section className={isOpen ? 'nq-lesson is-open' : 'nq-lesson'} key={lesson.id}>
                        <button type="button" className="nq-lesson-head" onClick={() => setOpen(isOpen ? null : lesson.id)} aria-expanded={isOpen}>
                            <span>
                                <b>{num(lesson.title)}</b>
                                <i>{num(lesson.why)}</i>
                            </span>
                            <span className="nq-lesson-meta">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d={isOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                                </svg>
                            </span>
                        </button>
                        {isOpen ? (
                            <div className="nq-lesson-body">
                                {lesson.body}
                                {lesson.go ? (
                                    <div className="nq-act">
                                        <Btn small kind="teal" onClick={lesson.go}>
                                            طبّقها
                                        </Btn>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </section>
                );
            })}
        </>
    );
}
