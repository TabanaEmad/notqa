import { useLang } from './lib/lang';
import { num } from './lib/i18n';
import React, { useEffect, useMemo, useState } from 'react';
import { Callout } from './kit';
import { Btn, Empty, Field, Panel } from './ui';
import type { Result } from './ui';
import { adsWords, fillWords } from './lib/adsStrings';
import { CANVASES, CANVAS_ORDER, GOALS, PLATFORMS, VARIANTS, adCaption, adDefaults, adItems, downloadName, goalKicker } from './lib/ads';
import type { AdCanvasId, AdGoal, AdSourceKind, PlatformId } from './lib/ads';
import { paintPoster } from './lib/poster';
import { isOfferError, listOffers } from './lib/offers';
import type { Offer } from './lib/offers';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { liveSession } from './lib/supabase';
import { shopInfo } from './lib/model';
import { ServerSignIn } from './ServerAuth';
import type { Store } from './store';

// Ads: one campaign, made here, then two ways out of the door.
//
// The shop owner either takes the picture and the words and posts them from his
// own account, which works today and needs nothing from anyone, or lets the app
// publish it as a paid ad, which needs a Meta app and a TikTok app with review
// before it can exist. Both are on the screen, and the second one is honest
// about being shut: no fake connection, no pretend publish, no money.
//
// Every word on this screen comes from the ads strings file, so the screen can
// move to the app's three languages without touching its markup.

// The connections are the truth as this build knows it: there is no OAuth for
// either platform yet, so nothing is connected. When that work lands, this
// constant is what reads the real state, and the publish button follows it.
const CONNECTIONS: { id: PlatformId; needsKey: string }[] = [
    { id: 'facebook', needsKey: 'ads.conn.fbNeeds' },
    { id: 'instagram', needsKey: 'ads.conn.igNeeds' },
    { id: 'tiktok', needsKey: 'ads.conn.ttNeeds' },
];

export function Ads({ store }: { store: Store }) {
    // The ads tab says what the rest of the page says: its words follow the
    // language the shop picked, and the Arabic is the fallback inside adsWords.
    const { lang } = useLang();
    const words = useMemo(() => adsWords(lang), [lang]);
    const owner = store.role === 'owner';
    const shop = store.data.shop;
    const info = shopInfo(shop);

    const [kind, setKind] = useState<AdSourceKind>('offer');
    const [offers, setOffers] = useState<Offer[] | null>(null);
    const [offerProblem, setOfferProblem] = useState('');
    const [serverSession, setServerSession] = useState(false);
    const [signInOpen, setSignInOpen] = useState(false);
    const [offerId, setOfferId] = useState('');
    const [itemId, setItemId] = useState('');
    const [goal, setGoal] = useState<AdGoal>('offer');
    const [headline, setHeadline] = useState('');
    const [price, setPrice] = useState('');
    const [body, setBody] = useState('');
    const [variant, setVariant] = useState(0);
    const [images, setImages] = useState<Record<AdCanvasId, string> | null>(null);
    const [result, setResult] = useState<Result | null>(null);
    const [copied, setCopied] = useState(false);

    const items = useMemo(() => adItems(store.ops.stock.items), [store.ops.stock.items]);
    const offer = offers ? offers.find((row) => row.id === offerId) || null : null;
    const item = items.find((row) => row.id === itemId) || null;

    const source = useMemo(() => {
        if (kind === 'offer' && offer) return { title: offer.title, detail: offer.body || '', price: null as number | null };
        if (kind === 'item' && item) return { title: item.name, detail: '', price: item.price as number | null };
        return { title: '', detail: '', price: null as number | null };
    }, [kind, offer, item]);

    // The offers come from the offers tab's own reader, so the ad always shows
    // the offer the customer is actually being shown today.
    const [offersRound, setOffersRound] = useState(0);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const shopId = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setServerSession(Boolean(live));
            if (!shopId) {
                setOffers([]);
                return;
            }
            const rows = await listOffers(shopId, live);
            if (!alive) return;
            if (isOfferError(rows)) {
                setOfferProblem(rows.error);
                setOffers([]);
                return;
            }
            setOfferProblem('');
            setOffers(rows);
        })();
        return () => {
            alive = false;
        };
    }, [offersRound]);

    // Picking a source or a goal lays the first draft of the words. A brief is
    // the owner's own typing, so it is never overwritten.
    useEffect(() => {
        if (kind === 'brief') return;
        if (!source.title) {
            setHeadline('');
            setPrice('');
            setBody('');
            return;
        }
        const next = adDefaults(goal, { kind, ...source }, shop, words);
        setHeadline(next.headline);
        setPrice(next.price);
        setBody(next.body);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, offerId, itemId, goal]);

    const contact = info.phone ? fillWords(words['ads.contact'], { phone: info.phone }) : info.address || shop.area;

    // The three pictures, drawn on the device. A short wait after the last
    // keystroke keeps typing smooth: a 1080x1920 canvas is two million pixels.
    useEffect(() => {
        let alive = true;
        if (!headline.trim()) {
            setImages(null);
            return;
        }
        const timer = window.setTimeout(() => {
            void (async () => {
                const out = {} as Record<AdCanvasId, string>;
                for (const id of CANVAS_ORDER) {
                    const canvas = document.createElement('canvas');
                    await paintPoster(canvas, {
                        w: CANVASES[id].w,
                        h: CANVASES[id].h,
                        safe: CANVASES[id].safe,
                        variant,
                        kicker: goalKicker(goal, words),
                        headline,
                        price,
                        body,
                        shop: shop.name,
                        contact,
                    });
                    out[id] = canvas.toDataURL('image/png');
                }
                if (alive) setImages(out);
            })();
        }, 220);
        return () => {
            alive = false;
            window.clearTimeout(timer);
        };
    }, [headline, price, body, variant, goal, shop.name, contact, words]);

    const caption = useMemo(() => adCaption(goal, { headline, body }, shop, words), [goal, headline, body, shop, words]);

    function download(canvasId: AdCanvasId) {
        const href = images ? images[canvasId] : '';
        if (!href) return;
        const link = document.createElement('a');
        link.href = href;
        link.download = downloadName(canvasId, shop.name);
        document.body.appendChild(link);
        link.click();
        link.remove();
        setResult({ ok: true, text: `${downloadName(canvasId, shop.name)}` });
    }

    async function copyCaption() {
        try {
            await navigator.clipboard.writeText(caption);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        } catch {
            setResult({ ok: false, text: words['ads.self.shareFail'] });
        }
    }

    async function share(canvasId: AdCanvasId) {
        const href = images ? images[canvasId] : '';
        if (!href) return;
        try {
            const blob = await (await fetch(href)).blob();
            const file = new File([blob], downloadName(canvasId, shop.name), { type: 'image/png' });
            const payload: ShareData = { files: [file], text: caption };
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share(payload);
                return;
            }
            setResult({ ok: false, text: words['ads.self.shareFail'] });
        } catch {
            setResult({ ok: false, text: words['ads.self.shareFail'] });
        }
    }

    if (!owner) {
        return (
            <Panel title={words['ads.title']} sub={words['ads.sub']}>
                <Callout title={words['ads.ownerOnly']} tone="note">
                    <p className="nq-callout-p">{words['ads.ownerOnly']}</p>
                </Callout>
            </Panel>
        );
    }

    const ready = Boolean(headline.trim());
    const initial = shop.name.trim().charAt(0) || 'ن';

    return (
        <>
            <Panel title={words['ads.title']} sub={words['ads.sub']}>
                <p className="nq-fine">{words['ads.self.note']}</p>
            </Panel>

            <Panel title={words['ads.step.source']}>
                <div className="nq-chips">
                    {(['offer', 'item', 'brief'] as AdSourceKind[]).map((option) => (
                        <button
                            key={option}
                            type="button"
                            className={kind === option ? 'nq-chip is-on' : 'nq-chip'}
                            onClick={() => {
                                setKind(option);
                                setResult(null);
                            }}
                        >
                            {words[`ads.src.${option}`]}
                        </button>
                    ))}
                </div>

                {kind === 'offer' ? (
                    <>
                        {offerProblem ? <p className="nq-fine">{offerProblem}</p> : null}
                        {offers === null ? (
                            <p className="nq-sub">{words['ads.building']}</p>
                        ) : offers.length === 0 && !serverSession ? (
                            // The offers live on the server, so a device that is
                            // not signed in has nothing to show. The way in sits
                            // here instead of sending him off to find it.
                            signInOpen ? (
                                <div className="nq-adsignin">
                                    <p className="nq-hint">{words['ads.src.signInWhy']}</p>
                                    <ServerSignIn />
                                    <div className="nq-act nq-act-row">
                                        <Btn
                                            small
                                            kind="teal"
                                            onClick={() => {
                                                setSignInOpen(false);
                                                setOffers(null);
                                                setOffersRound((round) => round + 1);
                                            }}
                                        >
                                            {words['ads.src.signInDone']}
                                        </Btn>
                                    </div>
                                </div>
                            ) : (
                                <Empty
                                    title={words['ads.src.offerEmpty']}
                                    sub={words['ads.src.offerHint']}
                                    action={words['ads.src.signIn']}
                                    onAction={() => setSignInOpen(true)}
                                />
                            )
                        ) : offers.length === 0 ? (
                            <Empty title={words['ads.src.offerEmpty']} sub={words['ads.src.offerHint']} />
                        ) : (
                            <label className="nq-field">
                                <span>{words['ads.src.pickOffer']}</span>
                                <select value={offerId} onChange={(event) => setOfferId(event.target.value)}>
                                    <option value="">—</option>
                                    {offers.map((row) => (
                                        <option key={row.id} value={row.id}>
                                            {row.title}
                                        </option>
                                    ))}
                                </select>
                                <i className="nq-hint">{words['ads.src.offerHint']}</i>
                            </label>
                        )}
                    </>
                ) : null}

                {kind === 'item' ? (
                    items.length === 0 ? (
                        <Empty title={words['ads.src.itemEmpty']} />
                    ) : (
                        <label className="nq-field">
                            <span>{words['ads.src.pickItem']}</span>
                            <select value={itemId} onChange={(event) => setItemId(event.target.value)}>
                                <option value="">—</option>
                                {items.map((row) => (
                                    <option key={row.id} value={row.id}>
                                        {row.name}
                                    </option>
                                ))}
                            </select>
                            <i className="nq-hint">{words['ads.src.itemHint']}</i>
                        </label>
                    )
                ) : null}

                {kind === 'brief' ? (
                    <>
                        <Field label={words['ads.src.briefHead']} value={headline} onChange={setHeadline} placeholder="مثال: خصم ١٥٪ على الشواحن" />
                        <Field label={words['ads.src.briefLine']} value={body} onChange={setBody} placeholder="سطر واحد تحت العنوان" />
                        <p className="nq-hint">{words['ads.src.briefHint']}</p>
                    </>
                ) : null}
            </Panel>

            <Panel title={words['ads.step.goal']}>
                <div className="nq-chips">
                    {GOALS.map((option) => (
                        <button
                            key={option.id}
                            type="button"
                            className={goal === option.id ? 'nq-chip is-on' : 'nq-chip'}
                            onClick={() => setGoal(option.id)}
                        >
                            {words[option.key]}
                        </button>
                    ))}
                </div>
            </Panel>

            {kind !== 'brief' ? (
                <Panel title={words['ads.step.words']} sub={words['ads.w.hint']}>
                    {images ? (
                        <div className="nq-adsticky">
                            <img src={images.feed} alt="" />
                            <span>
                                {words['ads.form.feed']} <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.feed.w, h: CANVASES.feed.h })}</bdi>
                            </span>
                        </div>
                    ) : null}
                    <Field label={words['ads.w.headline']} value={headline} onChange={setHeadline} />
                    <Field label={words['ads.w.price']} value={price} onChange={setPrice} />
                    <Field label={words['ads.w.body']} value={body} onChange={setBody} />
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" onClick={() => setVariant((current) => (current + 1) % VARIANTS)} disabled={!ready}>
                            {words['ads.regen']}
                        </Btn>
                        <span className="nq-fine">
                            {fillWords(words['ads.design'], { n: num((variant % VARIANTS) + 1), total: num(VARIANTS) })}
                        </span>
                    </div>
                </Panel>
            ) : (
                <Panel title={words['ads.step.words']} sub={words['ads.w.hint']}>
                    {images ? (
                        <div className="nq-adsticky">
                            <img src={images.feed} alt="" />
                            <span>
                                {words['ads.form.feed']} <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.feed.w, h: CANVASES.feed.h })}</bdi>
                            </span>
                        </div>
                    ) : null}
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" onClick={() => setVariant((current) => (current + 1) % VARIANTS)} disabled={!ready}>
                            {words['ads.regen']}
                        </Btn>
                        <span className="nq-fine">
                            {fillWords(words['ads.design'], { n: num((variant % VARIANTS) + 1), total: num(VARIANTS) })}
                        </span>
                    </div>
                </Panel>
            )}

            <Panel title={words['ads.preview']} sub={words['ads.previewSub']}>
                {!ready || !images ? (
                    <Empty title={words['ads.empty.title']} sub={words['ads.empty.sub']} />
                ) : (
                    <div className="nq-adgrid">
                        <article className="nq-adcard">
                            <p className="nq-adcard-label">{words['ads.platform.facebook']}</p>
                            <div className="nq-adcard-head">
                                <span className="nq-adcard-ava">{initial}</span>
                                <div>
                                    <b>{shop.name}</b>
                                    <i>{words['ads.sponsored']}</i>
                                </div>
                            </div>
                            <img className="nq-adcard-img" src={images.feed} alt="" />
                            <div className="nq-adcard-foot">
                                <p className="nq-adcard-engage">{words['ads.engage']}</p>
                                <p className="nq-adcard-cap">{caption.split('\n')[0]}</p>
                            </div>
                            <p className="nq-adcard-size">
                                <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.feed.w, h: CANVASES.feed.h })}</bdi>
                            </p>
                        </article>

                        <article className="nq-adcard">
                            <p className="nq-adcard-label">{words['ads.platform.instagram']}</p>
                            <div className="nq-adcard-head">
                                <span className="nq-adcard-ava">{initial}</span>
                                <div>
                                    <b>{shop.name}</b>
                                    <i>{words['ads.sponsored']}</i>
                                </div>
                            </div>
                            <img className="nq-adcard-img" src={images.feed} alt="" />
                            <div className="nq-adcard-foot">
                                <p className="nq-adcard-engage">{words['ads.engage']}</p>
                                <p className="nq-adcard-cap">{caption.split('\n')[0]}</p>
                            </div>
                            <div className="nq-adstory">
                                <img src={images.story} alt="" />
                                <span
                                    className="nq-adstory-safe"
                                    style={{
                                        top: `${(CANVASES.story.safe.top / CANVASES.story.h) * 100}%`,
                                        bottom: `${(CANVASES.story.safe.bottom / CANVASES.story.h) * 100}%`,
                                        left: `${(CANVASES.story.safe.left / CANVASES.story.w) * 100}%`,
                                        right: `${(CANVASES.story.safe.right / CANVASES.story.w) * 100}%`,
                                    }}
                                />
                                <i className="nq-adstory-note">{words['ads.safe']}</i>
                            </div>
                            <p className="nq-adcard-size">
                                {words['ads.form.feed']} <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.feed.w, h: CANVASES.feed.h })}</bdi>
                                {' · '}
                                {words['ads.form.story']} <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.story.w, h: CANVASES.story.h })}</bdi>
                            </p>
                        </article>

                        <article className="nq-adcard">
                            <p className="nq-adcard-label">{words['ads.platform.tiktok']}</p>
                            <div className="nq-adtiktok">
                                <img src={images.tiktok} alt="" />
                                <span
                                    className="nq-adstory-safe"
                                    style={{
                                        top: `${(CANVASES.tiktok.safe.top / CANVASES.tiktok.h) * 100}%`,
                                        bottom: `${(CANVASES.tiktok.safe.bottom / CANVASES.tiktok.h) * 100}%`,
                                        left: `${(CANVASES.tiktok.safe.left / CANVASES.tiktok.w) * 100}%`,
                                        right: `${(CANVASES.tiktok.safe.right / CANVASES.tiktok.w) * 100}%`,
                                    }}
                                />
                                <div className="nq-adtiktok-side" aria-hidden="true">
                                    <span>♡</span>
                                    <span>💬</span>
                                    <span>↗</span>
                                </div>
                                <div className="nq-adtiktok-cap">
                                    <b dir="ltr">@{shop.name.replace(/\s+/g, '_')}</b>
                                    <span>{caption.split('\n')[0]}</span>
                                </div>
                            </div>
                            <p className="nq-adcard-size">
                                <bdi dir="ltr">{fillWords(words['ads.size'], { w: CANVASES.tiktok.w, h: CANVASES.tiktok.h })}</bdi>
                            </p>
                        </article>
                    </div>
                )}
            </Panel>

            <Panel title={words['ads.self.title']} sub={words['ads.self.sub']}>
                {!ready || !images ? (
                    <Empty title={words['ads.empty.title']} sub={words['ads.empty.sub']} />
                ) : (
                    <>
                        <div className="nq-adrows">
                            {PLATFORMS.map((platform) => (
                                <div className="nq-adrow" key={platform.id}>
                                    <b>{words[platform.nameKey]}</b>
                                    <div className="nq-adrow-act">
                                        {platform.canvases.map((canvasId) => (
                                            <Btn key={canvasId} small kind="ghost" onClick={() => download(canvasId)}>
                                                {fillWords(words['ads.self.download'], { platform: words[platform.nameKey] })}
                                                {platform.canvases.length > 1
                                                    ? ` · ${canvasId === 'story' ? words['ads.form.story'] : words['ads.form.feed']}`
                                                    : ''}
                                            </Btn>
                                        ))}
                                        <Btn small kind="teal" onClick={() => { void share(platform.canvases[0]); }}>
                                            {words['ads.self.share']}
                                        </Btn>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <p className="nq-hint">{words['ads.self.shareHint']}</p>

                        <div className="nq-adcaption">
                            <div className="nq-adcaption-head">
                                <b>{words['ads.self.caption']}</b>
                                <button type="button" className="nq-adcopy" onClick={() => { void copyCaption(); }}>
                                    {copied ? words['ads.self.copied'] : words['ads.self.copy']}
                                </button>
                            </div>
                            <pre className="nq-adcaption-text">{caption}</pre>
                            <p className="nq-fine">
                                {fillWords(words['ads.self.chars'], { count: caption.length })}
                                {PLATFORMS.filter((platform) => caption.length > platform.captionMax).map((platform) => (
                                    <React.Fragment key={platform.id}>
                                        {' · '}
                                        {fillWords(words['ads.self.over'], { platform: words[platform.nameKey], max: platform.captionMax })}
                                    </React.Fragment>
                                ))}
                            </p>
                        </div>
                        {result ? (
                            <Callout title={result.ok ? words['ads.self.copied'] : words['ads.self.shareFail']} tone={result.ok ? 'note' : 'warning'}>
                                <p className="nq-callout-p">{result.text}</p>
                            </Callout>
                        ) : null}
                    </>
                )}
            </Panel>

            <Panel title={words['ads.paid.title']} sub={words['ads.paid.sub']}>
                <div className="nq-adrows">
                    {PLATFORMS.map((platform) => (
                        <div className="nq-adrow is-locked" key={platform.id}>
                            <b>{words[platform.nameKey]}</b>
                            <span className="nq-adsoon">{words['ads.paid.soon']}</span>
                        </div>
                    ))}
                </div>
                <div className="nq-act nq-act-row">
                    <Btn disabled>{words['ads.paid.cta']}</Btn>
                    <span className="nq-adsoon">{words['ads.paid.soon']}</span>
                </div>
                <p className="nq-fine">{words['ads.paid.blocked']}</p>
                <p className="nq-fine">{words['ads.paid.noCharge']}</p>
            </Panel>

            <Panel
                title={words['ads.conn.title']}
                sub={`${words['ads.conn.sub']} ${fillWords(words['ads.conn.count'], { n: num(0), total: num(CONNECTIONS.length) })}`}
            >
                <div className="nq-adconns">
                    {CONNECTIONS.map((row) => (
                        <div className="nq-adconn" key={row.id}>
                            <div className="nq-adconn-top">
                                <b>{words[`ads.platform.${row.id}`]}</b>
                                <span className="nq-adstate">{words['ads.conn.state']}</span>
                            </div>
                            <p className="nq-adconn-needs">
                                <em>{words['ads.conn.needs']}</em> {words[row.needsKey]}
                            </p>
                            <p className="nq-adconn-off">{words['ads.conn.unavailable']}</p>
                        </div>
                    ))}
                </div>
                <p className="nq-fine">{words['ads.conn.ownerWork']}</p>
            </Panel>
        </>
    );
}
