import React, { useEffect, useMemo, useState } from 'react';
import { CopyButton } from './kit';
import { Avatar, Stamp } from './ui';
import { formatMoney, formatNumber } from './lib/i18n';
import { daysSince, formatDay, pointsLabel, renderMessage, shopInfo, stampsLabel } from './lib/model';
import { encodeQr, qrPath } from './lib/qr';
import { encodeSnapshot, followLink, snapshotFor } from './lib/snapshot';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { liveSession } from './lib/supabase';
import type { Snapshot } from './lib/snapshot';
import type { Customer } from './lib/model';
import type { Store } from './store';

// The card's link is the app's own address plus the customer's code. Scanning it
// with a phone camera opens the app straight on that customer, so the cashier
// never types a code.
//
// The address is read from the page that builds the card, so a printed card
// always points at the shop it was printed from. The build uses a relative base
// so it works under any folder; the same rule applies here: take whatever
// folder this page is served from. A card built from a file on disk (no http)
// cannot be scanned by anyone, so it falls back to the published address.
export const SITE_URL = (() => {
    const published = 'https://tabanaemad.github.io/notqa/';
    if (typeof window === 'undefined' || !window.location) return published;
    const { protocol, host, pathname } = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return published;
    let path = pathname.replace(/index\.html$/i, '');
    if (!path.endsWith('/')) path = path.slice(0, path.lastIndexOf('/') + 1) || '/';
    return `${protocol}//${host}${path}`;
})();

// The code on its own still opens the customer at the counter.
export function cardLink(code: string): string {
    return `${SITE_URL}?c=${code}`;
}

// The card the customer keeps also carries their own status, so it opens on
// their phone with no login and no shop data. The numbers are built from the
// same ledger the cashier reads, so the two cannot disagree at the moment the
// code is made.
export function cardSnapshot(store: Store, customer: Customer): Snapshot {
    const balance = store.balance(customer.id);
    const visits = store.data.ledger
        .filter((entry) => entry.customerId === customer.id && entry.kind === 'earn' && (entry.amount || 0) > 0)
        .slice(0, 5)
        .map((entry) => ({ at: entry.at, amount: entry.amount || 0 }));
    const info = shopInfo(store.data.shop);
    return snapshotFor({
        shop: { ...store.data.shop, phone: info.phone, hours: info.hours },
        customer,
        points: balance.points,
        stamps: balance.stamps,
        rewards: store.data.rewards,
        visits,
        now: Date.now(),
    });
}

// The link carries the customer's code and a snapshot of their status stamped
// with the minute it was made. Without a server the card has to work on the
// customer's own phone, and the only way to do that is to carry the numbers
// with it. The page says out loud that they are from that minute and that the
// shop's record is the authority: redeeming happens on the shop's screen, from
// the shop's books, so a card whose numbers were edited in the address bar
// cannot take a reward. The version that cannot be edited at all is a signed
// token from the server, and that is the next step.
// The link carries the shop's id on the server as its own parameter, next to the
// code and the snapshot. That id is what lets the customer's page ask the shop
// what it sells and reserve from it. It is not a secret: it is the same id every
// product link and every public read carries, and it opens nothing that the
// shop's public functions do not already hand to anyone who asks. A shop that is
// not on the server makes a link without it, and that card works as it always did.
export function cardFollowLink(store: Store, customer: Customer, shop = linkedShop()): string {
    const base = followLink(SITE_URL, customer.code, encodeSnapshot(cardSnapshot(store, customer)));
    return shop ? `${base}&s=${shop}` : base;
}

// The shop's id on the server, discovered the same way every other screen finds
// it. A device that signed in with a server account used to have nothing written
// down, so the card and its QR went out without the shop id and the customer's
// page could not ask the shop anything.
function useLinkedShop(): string {
    const [shop, setShop] = useState(() => linkedShop() || '');
    useEffect(() => {
        if (shop) return;
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const found = live ? await resolveShopId(live) : null;
            if (alive && found) setShop(found);
        })();
        return () => {
            alive = false;
        };
    }, [shop]);
    return shop;
}

export function QrSvg({ value, size = 128 }: { value: string; size?: number }) {
    const code = useMemo(() => encodeQr(value), [value]);
    const path = useMemo(() => qrPath(code), [code]);
    return (
        <svg
            className="nq-qr"
            viewBox={`0 0 ${code.size} ${code.size}`}
            width={size}
            height={size}
            role="img"
            aria-label="كود QR بيفتح كارت العميل ده"
            shapeRendering="crispEdges"
        >
            <rect width={code.size} height={code.size} fill="#ffffff" />
            <path d={path} fill="#111111" />
        </svg>
    );
}

export function CustomerCard({ store, customer }: { store: Store; customer: Customer }) {
    const { shop } = store.data;
    const balance = store.balance(customer.id);
    const worth = Math.floor(balance.points * shop.pointValueEgp);
    const left = Math.max(0, shop.stampsForFree - balance.stamps);
    const shopLink = useLinkedShop();
    const link = cardFollowLink(store, customer, shopLink);
    // The card is Arabic whatever language the shop picked, so every number on it
    // is written with the Arabic numerals too: a card that says «13 نوفمبر» next
    // to «٥٨١ نقطة» reads like two different cards.
    const cardNum = (value: number) => formatNumber('ar', value);
    const cardDay = (at: number) => formatDay(at).replace(/\d+/g, (digits) => cardNum(Number(digits)));

    return (
        <div className="nq-card">
            <div className="nq-who">
                <Avatar letter={customer.name.slice(0, 1)} />
                <div>
                    <p className="nq-name">{customer.name}</p>
                    <p className="nq-sub">
                        عضو من {cardDay(customer.createdAt)} · {customer.consent ? 'موافق على رسايل واتساب' : 'مش موافق على رسايل واتساب'}
                    </p>
                </div>
            </div>

            <div className="nq-points">
                <p className="nq-points-num">{cardNum(balance.points)}</p>
                <p className="nq-points-label">نقطة</p>
                <p className="nq-points-sub">تساوي خصم {formatMoney('ar', worth)} على أي فاتورة</p>
            </div>

            <div className="nq-block">
                <p className="nq-label">أختامه</p>
                <div className="nq-stamprow">
                    {Array.from({ length: shop.stampsForFree }, (_, i) => <Stamp key={i} on={i < balance.stamps} />)}
                </div>
                <p className="nq-sub">
                    {left === 0 ? 'كمّل الأختام: عنده مكافأة جاهزة.' : `فاضل ${stampsLabel(left, cardNum)} وتاخد ${store.data.rewards.find((r) => r.costStamps > 0)?.name || 'مكافأة'}.`}
                </p>
                <p className="nq-sub">{pointsLabel(balance.points, cardNum)} و{stampsLabel(balance.stamps, cardNum)}.</p>
            </div>

            <div className="nq-codebox">
                <div className="nq-code-row">
                    <QrSvg value={link} />
                    <div className="nq-code-side">
                        <p className="nq-label">كارت العميل</p>
                        <p className="nq-code">{customer.code}</p>
                        <p className="nq-fine">
                            الكاشير بيمسح الكود بكاميرا الموبايل، والبرنامج بيفتح على العميل ده على طول. ولو العميل مسحه بموبايله، بيفتح على كارت حالته: نقاطه
                            وأختامه ومكافآته وآخر زياراته، بتاريخ اللحظة اللي الكارت اتولد فيها. والكود اللي تحت الكود المربع بيتكتب لو الكاميرا مش شغالة.
                        </p>
                    </div>
                </div>
                <div className="nq-act nq-act-row">
                    <CopyButton text={link} label="انسخ لينك كارت العميل" />
                </div>
                <label className="nq-field">
                    <span>لينك كارت العميل</span>
                    <textarea className="nq-link" rows={3} readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
                    <i className="nq-hint">ده اللينك اللي في الكود المربع. ابعته للعميل على واتساب، أو اطبعه على الكارت.</i>
                </label>
                <p className="nq-fine">
                    اللينك جواه حالة الكارت وقت ما اتعمل: النقاط والأختام والمكافآت وآخر الزيارات، ومكتوب عليه التاريخ والوقت. مفيش فيه رقم موبايل ولا عنوان.
                    وكل ما حالة العميل تتغيّر، اعمل لينك جديد لو بعتّه على واتساب.
                </p>
                <p className="nq-fine">
                    الأرقام اللي في اللينك دي صورة وقت اللينك، والمحل هو المرجع: الكاشير بيفتح الكارت من سجل المحل، والاستبدال بيحصل على شاشته من السجل. يعني لو
                    حد عدّل الأرقام في اللينك، هو بيغيّر اللي شايفه هو بس، ومش بياخد مكافأة ولا بيحوّل نقط. الكارت اللي ميتعدّلش أصلاً محتاج توقيع من السيرفر،
                    وده الشغل الجاي.
                </p>
            </div>
        </div>
    );
}

// The card as it looks printed: name, shop, QR, and the four-letter code as a
// fallback. The hosted page cannot open a print dialog, so the printable sheet
// ships as a separate PDF made from this same layout.
export function PrintCard({ store, customer }: { store: Store; customer: Customer }) {
    const { shop } = store.data;
    const shopLink = useLinkedShop();
    const link = cardFollowLink(store, customer, shopLink);
    return (
        <div className="nq-printcard">
            <div className="nq-printcard-top">
                <p className="nq-printcard-shop">{shop.name}</p>
                <p className="nq-printcard-area">{shop.area}</p>
            </div>
            <QrSvg value={link} size={168} />
            <p className="nq-printcard-name">{customer.name}</p>
            <p className="nq-printcard-code">{customer.code}</p>
            <p className="nq-printcard-fine">امسح الكود تشوف رصيدك ومكافآتك وقت الطباعة، أو ورّيه للكاشير. من غير تطبيق.</p>
            {shopInfo(shop).cardNote ? <p className="nq-printcard-fine">{shopInfo(shop).cardNote}</p> : null}
            <p className="nq-printcard-fine">الحالة اللي على الكارت ده وقت الطباعة. للرصيد الحالي اطلب من الكاشير يعرضلك الكارت على شاشته.</p>
        </div>
    );
}

export function WhatsAppPreview({ store, customer }: { store: Store; customer: Customer }) {
    const { shop } = store.data;
    const balance = store.balance(customer.id);
    const message = renderMessage(shop.template, customer, balance, shop);

    return (
        <div className="nq-block">
            <div className="nq-wa">
                <div className="nq-wa-head">
                    <Avatar letter={shop.name.slice(0, 1)} small />
                    <div>
                        <p className="nq-name">{shop.name}</p>
                        <p className="nq-wa-sub">حساب بيزنس</p>
                    </div>
                </div>
                <div className="nq-bubble">{message}</div>
            </div>
            <div className="nq-act nq-act-row">
                <CopyButton text={message} label="انسخ نص الرسالة" />
            </div>
            <p className="nq-fine">
                معاينة بس، مش مبعوتة. الرسالة بتحتاج رقم واتساب بيزنس متحقق وقالب موافق عليه من ميتا، وموافقة العميل على الرسايل التسويقية (مادة 17 من قانون 151 لسنة 2020)، ومخرج واضح للإلغاء في كل رسالة.
            </p>
            {customer.consent ? null : <p className="nq-note is-err">العميل ده مش موافق على رسايل واتساب، فمينفعش تتبعتله رسالة تسويقية.</p>}
        </div>
    );
}

// One line about the last visit, in the interface language when a translator is
// passed in. Screens that render inside the language provider pass theirs; the
// printed card keeps the Arabic default, because the customer reads Arabic.
export function lastVisitText(store: Store, customer: Customer, tr?: (key: string, arabic: string, values?: Record<string, string | number>) => string, fmt?: (value: number) => string): string {
    const t = tr || ((_key, arabic) => arabic);
    const num = fmt || ((value: number) => String(value));
    const mine = store.data.ledger.filter((entry) => entry.customerId === customer.id);
    if (mine.length === 0) return t('labels.visit.none', 'مفيش زيارات');
    const days = daysSince(mine[0].at);
    if (days === 0) return t('labels.visit.today', 'زيارة النهاردة');
    if (days === 1) return t('labels.visit.yesterday', 'زيارة إمبارح');
    return t('labels.visit.ago', `آخر زيارة من ${num(days)} يوم`, { days: num(days) });
}
