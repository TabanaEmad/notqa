import React, { useEffect, useState } from 'react';
import { num } from './lib/i18n';
import { Callout } from './kit';
import { Btn, Empty, Field, Panel } from './ui';
import type { Result } from './ui';
import { formatDay, formatTime } from './lib/model';
import { createOffer, deleteOffer, isOfferError, listOffers, offerImageUrl, updateOffer, uploadOfferImage } from './lib/offers';
import type { Offer } from './lib/offers';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import { ServerSignIn } from './ServerAuth';
import type { ServerSession } from './lib/supabase';
import type { Store } from './store';

// Offers: the owner writes them, the counter and the customer read them.
//
// Everything a shopkeeper sees on this screen is here, so translating the screen
// later is one file: the words live in this const, not inside the markup.
const T = {
    title: 'العروض',
    sub: 'عرض بينزل هنا، وبيبان للعميل على صفحة كارتة طول ما هو شغال.',
    noServer: 'العروض بتتخزن على السيرفر، والجهاز ده مش داخل بحساب سيرفر.',
    noShop: 'الحساب ده لسه مالوش فرع على السيرفر، فمفيش مكان يتخزن فيه العرض.',
    noServerWhy: 'العروض بتتخزن على السيرفر، وبتظهر لعميل بيفتح كارتة من موبايله. الجهاز ده مش داخل بحساب سيرفر.',
    signIn: 'سجّل دخول السيرفر',
    signInWhy: 'الحساب اللي عليه فرع المحل. أول ما تدخل، الصفحة دي هتقرا العروض لوحدها.',
    signInDone: 'دخلت — اقرا العروض',
    byMessages: 'ولو عايز تنشر عرض على الجهاز لوحده دلوقتي، الرسايل هي الطريقة: اكتب الرسالة وابعت منها نسخة للعميل.',
    titleField: 'عنوان العرض',
    bodyField: 'نص العرض',
    imageField: 'صورة (اختياري)',
    startsField: 'يبدأ',
    endsField: 'يخلص (اختياري)',
    save: 'انزل العرض',
    saving: 'بينزل…',
    active: 'شغال',
    stopped: 'موقوف',
    stop: 'وقّفه',
    start: 'شغّله',
    remove: 'امسح',
    confirmRemove: 'متأكد؟ العرض هيتمسح خالص.',
    emptyOwner: 'مفيش عروض لسه',
    emptyOwnerSub: 'اكتب أول عرض فوق، وهيبان للعميل على صفحة كارتة.',
    emptyCashier: 'مفيش عروض شغالة دلوقتي',
    emptyCashierSub: 'لما صاحب المحل ينزل عرض شغال، هيبان هنا.',
    cashierNote: 'الكاشير بيقرا العروض بس. الإنشاء والتعديل لصاحب المحل.',
    liveNow: 'شغال دلوقتي',
    scheduled: 'مجدول',
    ended: 'خلص',
    loading: 'بيقرا العروض…',
    imageHint: 'صورة واحدة، لحد ٥ ميجا (jpeg أو png أو webp أو gif).',
    imageTooBig: 'الصورة أكبر من ٥ ميجا.',
    errTitle: 'اكتب عنوان العرض.',
    saved: 'العرض اتنزل.',
    noShopBody: 'الحساب ده متسجل، بس لسه مالوش فرع على السيرفر، فمفيش مكان يتخزن فيه العرض. اعمل فرع من «محل جديد» على السيرفر.',
    problemTitle: 'في حاجة مش مقروءة',
    newTitle: 'عرض جديد',
    newSub: 'العنوان والنص والصورة، ومدة العرض لو عايزه يخلص.',
    titlePlaceholder: 'مثال: خصم ١٥٪ على الشواحن',
    bodyPlaceholder: 'سطر أو سطرين: العرض على إيه ولحد إمتى.',
    scheduleHint: 'من غير تاريخ بداية، العرض بيبدأ دلوقتي. من غير تاريخ نهاية، بيفضل شغال لحد ما توقفه.',
    done: 'تم',
    failed: 'مش اتعمل',
    from: 'من {when}',
    until: 'لحد {when}',
};

type Word = keyof typeof T;

function stateOf(offer: Offer): 'live' | 'scheduled' | 'ended' | 'stopped' {
    const now = Date.now();
    const starts = new Date(offer.starts_at).getTime();
    const ends = offer.ends_at ? new Date(offer.ends_at).getTime() : null;
    if (ends !== null && ends <= now) return 'ended';
    if (starts > now) return 'scheduled';
    return 'live';
}

function whenText(iso: string): string {
    const at = new Date(iso).getTime();
    return `${formatDay(at)} ${formatTime(at)}`;
}

export function Offers({ store }: { store: Store }) {
    const { t, lang, num } = useLang();
    // The words of this screen live in the shop's own file (src/i18n/store.ts),
    // because the app's dictionary belongs to someone else. Arabic is the
    // fallback here, exactly like t().
    const tr = (word: Word, values?: Record<string, string | number>) => storeWord(lang, `offers.${word}`, T[word], values);
    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState<string>('');
    const [offers, setOffers] = useState<Offer[] | null>(null);
    const [problem, setProblem] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const [title, setTitle] = useState('');
    const [body, setBody] = useState('');
    const [starts, setStarts] = useState('');
    const [ends, setEnds] = useState('');
    const [file, setFile] = useState<File | null>(null);
    // Signing in for the server used to mean leaving this tab, finding the login
    // screen, and coming back. The form opens over the tab instead, so the person
    // lands back on the same screen with the tab's own state untouched.
    const [signIn, setSignIn] = useState(false);
    const owner = store.role === 'owner';

    async function load(shop: string, live: ServerSession | null) {
        const rows = await listOffers(shop, live);
        if (isOfferError(rows)) {
            setProblem(rows.error);
            setOffers([]);
            return;
        }
        setProblem('');
        setOffers(rows);
    }

    useEffect(() => {
        let alive = true;
        (async () => {
            const live = await liveSession();
            const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(shop);
            if (!shop) {
                setOffers([]);
                return;
            }
            await load(shop, live);
        })();
        return () => {
            alive = false;
        };
    }, []);

    async function save() {
        if (!session || !shopId || busy) return;
        if (title.trim().length < 2) {
            setResult({ ok: false, text: tr('errTitle') });
            return;
        }
        setBusy(true);
        let imagePath: string | null = null;
        if (file) {
            const uploaded = await uploadOfferImage(session, shopId, file);
            if (isOfferError(uploaded)) {
                setBusy(false);
                setResult({ ok: false, text: uploaded.error });
                return;
            }
            imagePath = uploaded.path;
        }
        const created = await createOffer(session, shopId, {
            title: title.trim(),
            body: body.trim(),
            imagePath,
            startsAt: starts ? new Date(starts).toISOString() : undefined,
            endsAt: ends ? new Date(ends).toISOString() : null,
        });
        setBusy(false);
        if (isOfferError(created)) {
            setResult({ ok: false, text: created.error });
            return;
        }
        setResult({ ok: true, text: tr('saved') });
        setTitle('');
        setBody('');
        setStarts('');
        setEnds('');
        setFile(null);
        await load(shopId, session);
    }

    async function toggle(offer: Offer) {
        if (!session) return;
        const next = stateOf(offer) !== 'live';
        const done = await updateOffer(session, offer.id, { active: next });
        if ('error' in done) setResult({ ok: false, text: done.error });
        else await load(shopId, session);
    }

    async function remove(offer: Offer) {
        if (!session) return;
        const done = await deleteOffer(session, offer.id);
        if ('error' in done) setResult({ ok: false, text: done.error });
        else await load(shopId, session);
    }

    const visible = offers || [];

    return (
        <>
            <Panel title={tr('title')} sub={tr('sub')}>
                {!session ? (
                    // Same three beats as the ads screen's «عرض من العروض»: the
                    // sentence, a button, the form opening right here, and one
                    // button to re-read the offers once signed in.
                    signIn ? (
                        <div className="nq-adsignin">
                            <p className="nq-hint">{num(tr('signInWhy'))}</p>
                            <ServerSignIn />
                            <div className="nq-act nq-act-row">
                                <Btn
                                    small
                                    kind="teal"
                                    onClick={async () => {
                                        setSignIn(false);
                                        setOffers(null);
                                        const live = await liveSession();
                                        setSession(live);
                                        const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
                                        setShopId(shop);
                                        if (shop) await load(shop, live);
                                    }}
                                >
                                    {tr('signInDone')}
                                </Btn>
                            </div>
                        </div>
                    ) : (
                        <Callout title={tr('title')} tone="note">
                            <p className="nq-callout-p">{num(tr('noServerWhy'))}</p>
                            <div className="nq-act">
                                <Btn small onClick={() => setSignIn(true)}>{num(tr('signIn'))}</Btn>
                            </div>
                            <p className="nq-callout-p">{num(tr('byMessages'))}</p>
                        </Callout>
                    )
                ) : null}

                {session && !shopId ? (
                    <Callout title={tr('noShop')} tone="note">
                        <p className="nq-callout-p">{tr('noShopBody')}</p>
                    </Callout>
                ) : null}
                {problem ? <Callout title={tr('problemTitle')} tone="warning"><p className="nq-callout-p">{num(problem)}</p></Callout> : null}
                {!owner ? <p className="nq-fine">{num(tr('cashierNote'))}</p> : null}
            </Panel>

            {owner && session && shopId ? (
                <Panel title={tr('newTitle')} sub={tr('newSub')}>
                    <Field label={tr('titleField')} value={title} onChange={setTitle} placeholder={tr('titlePlaceholder')} />
                    <Field label={tr('bodyField')} value={body} onChange={setBody} placeholder={tr('bodyPlaceholder')} />
                    <label className="nq-field">
                        <span>{num(tr('imageField'))}</span>
                        <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            onChange={(event) => {
                                const picked = event.target.files && event.target.files[0];
                                if (picked && picked.size > 5 * 1024 * 1024) {
                                    setResult({ ok: false, text: tr('imageTooBig') });
                                    setFile(null);
                                    return;
                                }
                                setFile(picked || null);
                            }}
                        />
                        <i className="nq-hint">{num(tr('imageHint'))}</i>
                    </label>
                    <div className="nq-notegrid">
                        <label className="nq-field">
                            <span>{num(tr('startsField'))}</span>
                            <input type="datetime-local" value={starts} onChange={(event) => setStarts(event.target.value)} />
                        </label>
                        <label className="nq-field">
                            <span>{num(tr('endsField'))}</span>
                            <input type="datetime-local" value={ends} onChange={(event) => setEnds(event.target.value)} />
                        </label>
                    </div>
                    <div className="nq-act nq-act-row">
                        <Btn onClick={save} disabled={busy}>{busy ? tr('saving') : tr('save')}</Btn>
                    </div>
                    <p className="nq-fine">{tr('scheduleHint')}</p>
                    {result ? <Callout title={result.ok ? tr('done') : tr('failed')} tone={result.ok ? 'note' : 'warning'}><p className="nq-callout-p">{num(result.text)}</p></Callout> : null}
                </Panel>
            ) : null}

            <Panel title={tr('title')} sub={offers === null ? tr('loading') : t('offers.count', `${num(visible.length)} عرض`, { count: num(visible.length) })}>
                {offers === null ? (
                    <p className="nq-sub">{num(tr('loading'))}</p>
                ) : visible.length === 0 ? (
                    <Empty title={owner ? tr('emptyOwner') : tr('emptyCashier')} sub={owner ? tr('emptyOwnerSub') : tr('emptyCashierSub')} />
                ) : (
                    <ul className="nq-offers">
                        {visible.map((offer) => {
                            const state = stateOf(offer);
                            const src = offerImageUrl(offer.image_path);
                            return (
                                <li key={offer.id} className={state === 'live' && offer.id ? 'nq-offer is-live' : 'nq-offer'}>
                                    {src ? <img className="nq-offer-img" src={src} alt="" loading="lazy" /> : null}
                                    <div className="nq-offer-body">
                                        <b>{num(offer.title)}</b>
                                        {offer.body ? <p>{num(offer.body)}</p> : null}
                                        <i>
                                            {state === 'live' ? tr('liveNow') : state === 'scheduled' ? tr('scheduled') : tr('ended')} · {tr('from', { when: whenText(offer.starts_at) })}
                                            {offer.ends_at ? ` · ${tr('until', { when: whenText(offer.ends_at) })}` : ''}
                                        </i>
                                        {owner && session ? (
                                            <div className="nq-note-act">
                                                <button type="button" onClick={() => { void toggle(offer); }}>{state === 'live' ? tr('stop') : tr('start')}</button>
                                                <button type="button" className="is-quiet" onClick={() => { if (window.confirm(tr('confirmRemove'))) void remove(offer); }}>{num(tr('remove'))}</button>
                                            </div>
                                        ) : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </Panel>
        </>
    );
}
