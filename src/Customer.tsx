import React, { useEffect, useState } from 'react';
import { Callout, Closing, FileCard, Header } from './kit';
import { Btn, Panel, Stamp } from './ui';
import { formatDay, formatTime } from './lib/model';
import { dayStart } from './lib/snapshot';
import type { Snapshot } from './lib/snapshot';
import { listOffers, offerImageUrl, shopPublic } from './lib/offers';
import type { Offer, PublicShop } from './lib/offers';
import { ChipRow, PHONE_LABEL, StepList, cardStepsFor, useDevice } from './lib/install';
import { CustomerShop } from './CustomerShop';
import { StorefrontTop } from './StorefrontTop';
import { readLiveCard, savePhone4, savedPhone4 } from './cardBalance';
import { enterStoreTheme } from './lib/theme';
import type { LiveCard } from './cardBalance';
import { MyOrders } from './MyOrders';
import { CustomerGame } from './CustomerGame';
import type { PhoneKind } from './lib/install';
import { CustomerInstalments } from './Installments';
import { ReviewForm, ReviewsSection } from './Reviews';
// What a customer sees when they open the code on their card. It never shows the
// shop's money, staff, suppliers or other customers: only the record inside the
// link, which is this customer's own status.
//
// The page is read by someone standing at a counter, on a phone, in a hurry: one
// column, big numbers, no taps needed to see the balance.

function whenText(daysAgo: number): string {
    if (daysAgo <= 0) return 'النهاردة';
    if (daysAgo === 1) return 'إمبارح';
    return `من ${daysAgo} يوم`;
}

function visitDate(snapshot: Snapshot, daysAgo: number): string {
    return formatDay(dayStart(snapshot.day - daysAgo));
}

// Two sources can fill this page, and it says which one it used. On a device
// that holds the shop's books the numbers are read live from the record. On the
// customer's own phone they come from the link, stamped with the minute the link
// was made, and the page says the till is the authority: a reward is handed over
// on the shop's screen from the shop's record, so a card whose numbers were
// edited in the address bar cannot take anything.

// The shop's running offers, on the customer's own page. Public reads only, and
// Arabic whatever language the shop chose for its staff screens. Nothing shows
// when there is nothing running: an empty block would read as a broken page.
function OffersBlock({ offers, shopName }: { offers: Offer[]; shopName?: string }) {
    if (offers.length === 0) return null;
    return (
        <Panel title="عروض شغالة دلوقتي" sub={shopName}>
            <ul className="nq-offers">
                {offers.map((offer) => (
                    <li key={offer.id} className="nq-offer is-live">
                        {offer.image_path ? <img className="nq-offer-img" src={offerImageUrl(offer.image_path) || ''} alt="" loading="lazy" /> : null}
                        <div className="nq-offer-body">
                            <b>{offer.title}</b>
                            {offer.body ? <p>{offer.body}</p> : null}
                            <i>{offer.ends_at ? `لحد ${formatDay(new Date(offer.ends_at).getTime())}` : 'مفتوح'}</i>
                        </div>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

// الكارت بيتحفظ على موبايل العميل كاختصار على الشاشة الرئيسية. العميل مش بيعمل
// حساب في البرنامج، فالمكان الوحيد اللي يعرف منه إزاي يحتفظ بالكارت هو الصفحة دي.
// الخطوات نفسها اللي في تاب الدليل، ومصادرها في src/lib/install.tsx.
function CardOnPhone() {
    const info = useDevice();
    const [device, setDevice] = useState<PhoneKind>(info.device === 'android' ? 'android' : 'ios');
    return (
        <>
            <ChipRow<PhoneKind>
                label="نوع الموبايل"
                value={device}
                onPick={setDevice}
                items={(['ios', 'android'] as PhoneKind[]).map((kind) => ({ id: kind, label: PHONE_LABEL[kind] }))}
            />
            <StepList steps={cardStepsFor(device)} />
            <p className="nq-gfine">لو اللينك ضاع منك، كلّم المحل وهو يبعته تاني — مفيش حساب تفتح بيه الكارت، اللينك هو الكارت.</p>
        </>
    );
}

const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);

export function CustomerPage({
    code,
    shopId,
    record,
    link,
    onShopLogin,
    viewingFromShop,
}: {
    code: string;
    // The shop's id on the server, when the link carries one. Without it the
    // page is exactly what it was: the numbers inside the link, and nothing
    // asked of any server.
    shopId?: string | null;
    record: Snapshot | null;
    link: Snapshot | null;
    onShopLogin: () => void;
    // صاحب محل فتح لينك كارت محل تاني وهو داخل بحسابه: الصفحة بتفتح للزائر،
    // وشريط فوق بيرجّعه لمحله.
    viewingFromShop?: boolean;
}) {
    // الوضع الليلي بيخص كل الصفحات؛ الصفحة دي بتتأكد إنه متطبق وهي مفتوحة
    // (لو اتحوّل من تاب تاني) وبتسيب الاختيار زي ما هو لما تقفل.
    useEffect(() => {
        const stop = enterStoreTheme();
        return () => {
            stop();
        };
    }, []);

    // The customer's phone has no session, so everything here is read with the
    // public key only: the shop's own header and its running offers. Both are
    // public on purpose, and both stay Arabic whatever language the shop chose
    // for its own screens.
    const [shop, setShop] = useState<PublicShop | null>(null);
    const [offers, setOffers] = useState<Offer[]>([]);
    // الرصيد الحقيقي: بيتقرا من السيرفر بآخر ٤ أرقام من موبايل العميل، وبيتحفظوا
    // على جهازه عشان كل فتحة بعد كده تبقى لوحدها.
    const [card, setCard] = useState<LiveCard | null>(null);
    const [askPhone4, setAskPhone4] = useState(false);
    const [phone4, setPhone4] = useState('');
    const [phone4Busy, setPhone4Busy] = useState(false);
    const [phone4Note, setPhone4Note] = useState('');
    useEffect(() => {
        if (!shopId) return;
        let alive = true;
        void (async () => {
            const [head, running] = await Promise.all([shopPublic(shopId), listOffers(shopId, null)]);
            if (!alive) return;
            if (!('error' in head)) setShop(head);
            if (!('error' in running)) setOffers(running);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);
    // آخر ٤ أرقام محفوظين من مرة قبل كده؟ الرصيد بيتبعت لوحده من غير ما نسأل تاني.
    useEffect(() => {
        const saved = savedPhone4(code);
        if (!saved || !shopId) return;
        let alive = true;
        void (async () => {
            const answer = await readLiveCard(shopId, code, saved);
            if (!alive) return;
            if ('error' in answer) {
                setPhone4Note(answer.error);
                return;
            }
            setCard(answer);
        })();
        return () => {
            alive = false;
        };
    }, [shopId, code]);

    async function refreshBalance() {
        const digits = phone4.replace(/[^0-9\u0660-\u0669]/g, '').replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).slice(0, 4);
        if (digits.length !== 4) {
            setPhone4Note('اكتب آخر ٤ أرقام من رقم موبايلك.');
            return;
        }
        setPhone4Busy(true);
        setPhone4Note('');
        const answer = await readLiveCard(shopId, code, digits);
        setPhone4Busy(false);
        if ('error' in answer) {
            setPhone4Note(answer.error);
            return;
        }
        savePhone4(code, digits);
        setCard(answer);
        setAskPhone4(false);
        setPhone4('');
    }

    const snap = record || link;
    const backToShop = () => {
        window.location.hash = '';
        window.location.search = '';
    };
    const ownerBar = viewingFromShop ? (
        <div className="nq-cust-owners">
            <p>
                {(() => {
                    const name = (shop && shop.name) || (snap && snap.shop) || '';
                    return name ? (
                        <>
                            إنت بتشوف صفحة العميل لمحل <b>{name}</b> — ده لينك كارت، مش شاشة محلك.
                        </>
                    ) : (
                        <>إنت بتشوف صفحة عميل لمحل تاني — ده لينك كارت، مش شاشة محلك.</>
                    );
                })()}
            </p>
            <button type="button" onClick={backToShop}>
                ارجع لمحلي
            </button>
        </div>
    ) : null;
    const live = Boolean(record);
    if (!snap) {
        return (
            <FileCard lang="ar" dir="rtl">
                <Header
                    title={shop ? shop.name : 'كارت العميل'}
                    fact={shop ? `${shop.area || ''} · الكود ${code}`.trim() : `الكود ${code}`}
                    intro="الكود ده بيعرّف المحل عليك. الأرقام بتتقرا من سجل المحل، والموبايل ده مش عليه سجل المحل."
                />
                {ownerBar}
                {shopId ? (
                    <StorefrontTop shopId={shopId} shopName={shop ? shop.name : undefined} area={shop ? shop.area || '' : ''} branch={shop ? shop.branch || '' : ''} />
                ) : null}
                <Panel title="الرصيد مش على الموبايل ده">
                    <p className="nq-sub">
                        الكود <bdi>{code}</bdi> بيعرّف المحل عليك بس، ومفيش معاه حالة الكارت. عشان تشوف نقاطك وأختامك ومكافآتك، اطلب من الكاشير يعرضلك كارتك
                        على شاشة المحل، أو يبعتلك لينك الكارت على واتساب.
                    </p>
                    <Callout title="ليه؟" tone="note">
                        <p className="nq-callout-p">الكارت اللي فيه الأرقام هو اللينك اللي المحل بيعمله، أو شاشة الكاشير. الكود لوحده بيعرّفك من غير رصيد.</p>
                    </Callout>
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={onShopLogin}>أنا من المحل: دخول</Btn>
                    </div>
                </Panel>
                <div id="notqa-offers">
                    <div id="notqa-offers">
                <OffersBlock offers={offers} shopName={shop ? `${shop.name}${shop.branch ? ` · ${shop.branch}` : ''}` : undefined} />
            </div>
                </div>

                {/* اللينك اللي معاه كود بس (كارت مطبوع، أو لينك اتبعت من غير
                    الصورة) لازم يفتح المتجر و«طلباتي» برضه: المحل في اللينك،
                    والمنتجات بتيجي من السيرفر من غير أي حساب. */}
                {shopId ? <MyOrders shopId={shopId} code={code} /> : null}
                {shopId ? (
                    <div id="notqa-shelf">
                        <CustomerShop code={code} shopId={shopId} customerName={shop ? shop.name : ''} points={0} />
                    </div>
                ) : null}

                {/* How to keep the card on the phone belongs on every card page,
                    including this one where the code arrived without its state. */}
                <Panel title="خلي الكارت على موبايلك" sub="زي اختصار على الشاشة الرئيسية، من غير تطبيق ولا حساب.">
                    <CardOnPhone />
                </Panel>

                <p className="nq-fine">الكارت بيخص عميل واحد، ومفيهوش رقم موبايل ولا عنوان ولا أي بيانات عن المحل.</p>
            </FileCard>
        );
    }

    // الرصيد اللي بيتعرض هو رصيد السيرفر (`card_public`) وبس.
    //
    // صورة اللينك وأرقام دفتر الجهاز حاجات تاريخية: بعد ما الطلب خصم النقاط على
    // السيرفر، الدفتر لسه شايل الرصيد القديم — ورقمين لنفس العميل على نفس الشاشة
    // أسوأ من رقم واحد متأخر. لو السيرفر لسه مجابش، بنقول إن الرصيد مش متقرا
    // ونطلب من العميل يحدّثه، بدل ما نعرض رقم من مكان تاني.
    const pointsNow = card ? card.points : null;
    const stampsNow = card ? card.stamps : 0;
    const stampsForFree = card ? card.stampsForFree : snap.stampsForFree;
    const shownPoints = pointsNow === null ? 0 : pointsNow;
    const left = Math.max(0, stampsForFree - stampsNow);
    const stampRounds = Math.floor(stampsNow / stampsForFree);
    const worth = Math.floor(shownPoints * (card ? card.pointValue : snap.pointValue));
    const ready = card
        ? snap.rewards.filter((reward) => (reward.points === 0 || shownPoints >= reward.points) && (reward.stamps === 0 || stampsNow >= reward.stamps))
        : [];
    const short = snap.rewards
        .filter((reward) => !ready.includes(reward))
        .map((reward) => ({ ...reward, needPoints: Math.max(0, reward.points - shownPoints), needStamps: Math.max(0, reward.stamps - stampsNow) }))
        .sort((a, b) => a.needPoints - b.needPoints || a.needStamps - b.needStamps)
        .slice(0, 2);
    const stampReward = snap.rewards.find((reward) => reward.stamps > 0);

    return (
        <FileCard lang="ar" dir="rtl">
            <Header
                title={snap.shop}
                fact={`كارت ${snap.name.split(' ')[0]} · الكود ${snap.code}`}
                intro="ده كارتك عند المحل: نقاطك، وأختامك، والمكافآت اللي تقدر تستلمها، وآخر زياراتك. من غير تسجيل دخول."
            />

            {ownerBar}

            {shopId ? (
                <StorefrontTop shopId={shopId} shopName={snap.shop} phone={snap.shopPhone || ''} area={shop ? shop.area || '' : ''} branch={shop ? shop.branch || '' : ''} />
            ) : null}

            <p className="nq-cust-badge">كارت عميل · مش شاشة المحل</p>

            <p className="nq-cust-stamp">
                {card
                    ? 'الرصيد ده متقرا من سجل المحل على السيرفر دلوقتي.'
                    : savedPhone4(code)
                      ? 'الرصيد مش متقرا من السجل دلوقتي — اضغط «حدّث رصيدي» تحت.'
                      : snap.at
                        ? `عشان تشوف رصيدك دلوقتي، اكتب آخر ٤ أرقام من موبايلك تحت. الأرقام اللي فوق حالة الكارت يوم ${formatDay(dayStart(snap.day))} الساعة ${formatTime(snap.at)}.`
                        : `عشان تشوف رصيدك دلوقتي، اكتب آخر ٤ أرقام من موبايلك تحت. الأرقام اللي فوق حالة الكارت يوم ${formatDay(dayStart(snap.day))}.`}
            </p>

            <div className="nq-cust-hero">
                <b>{pointsNow === null ? '—' : arNum(pointsNow)}</b>
                <span>نقطة</span>
                {pointsNow === null ? (
                    <i>الرصيد بيتقرا من سجل المحل — اضغط «حدّث رصيدي» تحت.</i>
                ) : worth > 0 ? (
                    <i>تساوي خصم {arNum(worth)} ج.م على أي فاتورة</i>
                ) : (
                    <i>أول ما تجمع نقاط هتلاقيها هنا</i>
                )}
            </div>

            {card ? (
                <p className="nq-fine">
                    وقت ما اللينك ده اتعمل كان {arNum(snap.points)} نقطة و{arNum(snap.stamps)} أختام، وده اللي محفوظ في الصورة.
                </p>
            ) : null}
            <div className="nq-shop-balance">
                {card ? null : askPhone4 ? (
                    <p>اكتب آخر ٤ أرقام من رقم موبايلك، ونشوف رصيدك.</p>
                ) : (
                    <p>الرقم اللي فوق صورة وقت ما اللينك اتعمل. حدّثه تشوف رصيدك دلوقتي.</p>
                )}
                {askPhone4 ? (
                    <div className="nq-shop-p4">
                        <input
                            value={phone4}
                            onChange={(event) => setPhone4(event.target.value)}
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="٤ أرقام"
                            aria-label="آخر ٤ أرقام من الموبايل"
                        />
                        <button type="button" onClick={() => void refreshBalance()} disabled={phone4Busy}>
                            {phone4Busy ? 'بجيب…' : 'اعرض رصيدي'}
                        </button>
                    </div>
                ) : (
                    <button type="button" className="nq-shop-again" onClick={() => { setAskPhone4(true); setPhone4Note(''); }}>
                        حدّث رصيدي
                    </button>
                )}
                {phone4Note ? <p className="nq-shop-problem">{phone4Note}</p> : null}
            </div>

            <Panel
                title="أختامك"
                sub={
                    left === 0
                        ? stampRounds > 1
                            ? `عندك ${arNum(stampsNow)} ختم، وفيهم ${arNum(stampRounds)} مكافآت جاهزة.`
                            : `كمّلت الأختام: عندك مكافأة جاهزة على الأختام.`
                        : `فاضل ${arNum(left)} ختم وتاخد ${stampReward ? stampReward.name : 'مكافأة'}.`
                }
            >
                <div className="nq-cust-stamps">
                    {Array.from({ length: stampsForFree }, (_, index) => <Stamp key={index} on={index < Math.min(stampsNow, stampsForFree)} />)}
                </div>
                {left === 0 ? null : (
                    <p className="nq-sub">
                        {arNum(stampsNow)} من {arNum(stampsForFree)} أختام.
                    </p>
                )}
            </Panel>

            {shopId ? <MyOrders shopId={shopId} code={snap.code} /> : null}

            {shopId ? (
                <div id="notqa-shelf">
                    <CustomerShop code={snap.code} shopId={shopId} customerName={snap.name} points={shownPoints} />
                </div>
            ) : null}

            {shopId ? <CustomerGame shopId={shopId} code={snap.code} customerName={snap.name} /> : null}

            <Panel title="مكافآتك">
                {ready.length > 0 ? (
                    ready.slice(0, 3).map((reward) => (
                        <div className="nq-cust-reward" key={reward.name}>
                            <span className="nq-cust-reward-name">{reward.name}</span>
                            <span>جاهزة تستلمها</span>
                        </div>
                    ))
                ) : (
                    <p className="nq-sub">لسه مفيش مكافأة جاهزة. أول مكافأة قريبة تحت.</p>
                )}
                {short.map((reward) => (
                    <div className="nq-cust-reward is-short" key={reward.name}>
                        <span className="nq-cust-reward-name">{reward.name}</span>
                        <span>
                            {reward.needPoints > 0 ? `فاضل ${arNum(reward.needPoints)} نقطة` : ''}
                            {reward.needPoints > 0 && reward.needStamps > 0 ? ' و' : ''}
                            {reward.needStamps > 0 ? `${arNum(reward.needStamps)} ختم` : ''}
                        </span>
                    </div>
                ))}
                {snap.rewards.length === 0 ? <p className="nq-sub">المحل لسه مضافش مكافآت.</p> : null}
            </Panel>

            <Panel title="آخر زياراتك" sub={snap.visits.length > 0 ? 'أحدث ٥ زيارات، بالتاريخ وقيمة الفاتورة.' : undefined}>
                {snap.visits.length > 0 ? (
                    snap.visits.map((visit) => (
                        <div className="nq-cust-visit" key={`${visit.daysAgo}-${visit.amount}`}>
                            <span>
                                <b>{visitDate(snap, visit.daysAgo)}</b>
                                <i>{whenText(visit.daysAgo)}</i>
                            </span>
                            <b>{visit.amount} ج.م</b>
                        </div>
                    ))
                ) : (
                    <p className="nq-sub">لسه مفيش زيارات مسجلة على الكارت ده.</p>
                )}
            </Panel>

            <Panel title="خلّي الكارت على موبايلك" sub="الكارت بيفتح من اللينك ده على طول، من غير تسجيل دخول. ضيفه للشاشة الرئيسية وهتلاقيه في ثانية.">
                <CardOnPhone />
            </Panel>

            <Panel title="المحل" sub={snap.shopHours ? `مواعيد العمل: ${snap.shopHours}` : undefined}>
                <ul className="nq-cust-shop">
                    <li><span>المحل</span><b>{snap.shop}</b></li>
                    {snap.shopPhone ? <li><span>تليفون</span><b>{snap.shopPhone}</b></li> : null}
                    <li><span>الكارت</span><b>كود {snap.code}</b></li>
                    <li><span>الحالة</span><b>{formatDay(dayStart(snap.day))}</b></li>
                </ul>
                {snap.shopPhone ? <p className="nq-fine">لو محتاج تسأل عن رصيدك أو مكافأة، كلّم المحل على الرقم ده وقول كود الكارت.</p> : null}
            </Panel>

            {live ? (
                <p className="nq-fine">
                    الأرقام دي متقراة من سجل المحل على الجهاز ده، من نفس الدفتر اللي الكاشير بيقرا منه، بتاريخ {formatDay(dayStart(snap.day))}.
                </p>
            ) : (
                <Callout title="المحل هو المرجع" tone="note">
                    <p className="nq-callout-p">
                        الأرقام اللي فوق هي حالة الكارت وقت ما اللينك اتعمل، مش رصيدك دلوقتي. الكاشير بيفتح كارتك من سجل المحل على شاشته، والاستبدال بيحصل
                        هناك من السجل.
                    </p>
                    <p className="nq-callout-p">
                        لو عدّلت في اللينك، إنت بتغيّر اللي شايفه إنت بس: مش هتاخد مكافأة زيادة، ومش هتحوّل نقط. والكارت اللي ميتعدّلش أصلاً محتاج توقيع من
                        السيرفر.
                    </p>
                </Callout>
            )}

            <CustomerInstalments />

            <OffersBlock offers={offers} shopName={shop ? `${shop.name}${shop.branch ? ` · ${shop.branch}` : ''}` : undefined} />
            <ReviewsSection shopId={shopId} />
            <ReviewForm shopId={shopId} code={snap.code} />

            <p className="nq-fine">
                الصفحة دي بتوري حالة الكارت من غير تسجيل دخول، ومفيش فيها رقم موبايل ولا عنوان ولا أي بيانات عن المحل غير اللي فوق.
            </p>

            <div className="nq-act nq-act-row">
                <Btn kind="ghost" small onClick={onShopLogin}>أنا من المحل: دخول</Btn>
            </div>

            <p className="nq-fine">الكارت بيخص عميل واحد بس، وبيتعرض من غير تسجيل دخول عشان يفتح على أي موبايل.</p>

            {shopId ? <ShelfBar code={snap.code} shopId={shopId} /> : null}
        </FileCard>
    );
}

// شريط ثابت تحت صفحة العميل: بيوري عدد اللي في السلة وبينط للمنتجات.
//
// الكارت هو أول حاجة العميل بيشوفها (ده اللي بيفتح اللينك عشانه)، فمش بنقلب
// الصفحة. الشريط ده بيخلي الطريق للمنتجات خطوة واحدة من أي مكان.
function ShelfBar({ code, shopId }: { code: string; shopId: string }) {
    const [count, setCount] = useState(0);

    useEffect(() => {
        const read = () => {
            try {
                const raw = window.localStorage.getItem(`notqa.card.cart.v1.${code}`);
                const rows = raw ? (JSON.parse(raw) as { qty?: number }[]) : [];
                setCount(Array.isArray(rows) ? rows.reduce((sum, row) => sum + Math.max(0, Math.round(Number(row.qty) || 0)), 0) : 0);
            } catch {
                setCount(0);
            }
        };
        read();
        window.addEventListener('notqa:cart', read);
        window.addEventListener('storage', read);
        return () => {
            window.removeEventListener('notqa:cart', read);
            window.removeEventListener('storage', read);
        };
    }, [code]);

    const go = () => {
        const shelf = document.getElementById('notqa-shelf');
        if (shelf) shelf.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // «طلباتي» مكانه تحت المتجر، والزرار ده بينط ليه من أي حتة في الصفحة: العميل
    // بيرجع لحجز قديم من غير ما يستنى حد يبعتله لينك.
    const goOrders = () => {
        const orders = document.getElementById('notqa-orders');
        if (orders) orders.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    return (
        <div className="nq-shelfbar">
            <button type="button" onClick={go}>
                اطلب
                {count > 0 ? <span className="nq-shelfbar-count">{new Intl.NumberFormat('ar-EG').format(count)}</span> : null}
            </button>
            <button type="button" className="nq-shelfbar-second" onClick={goOrders}>
                طلباتي
            </button>
            <a href={`#c=${code}&s=${shopId}`} className="nq-shelfbar-link" onClick={(event) => { event.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                الكارت
            </a>
        </div>
    );
}
