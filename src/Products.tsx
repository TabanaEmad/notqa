import React, { useEffect, useState } from 'react';
import { Callout } from './kit';
import { Btn, Empty, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { listItems } from './lib/inventoryApi';
import type { ServerItem } from './lib/inventoryApi';
import { storeWord } from './i18n/store';
import { createProduct, deleteProduct, dropReplacedPhoto, isAuthError, isShopError, listShopProducts, productImageUrl, updateProduct, uploadProductImage } from './lib/storefront';
import type { Product } from './lib/storefront';
import { linkProductItem, productsMissingItem, unlinkProductItem } from './lib/deliveryApi';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { liveSession, saveSession, sessionState } from './lib/supabase';
import { ServerSignIn } from './ServerAuth';
import type { ServerSession } from './lib/supabase';
import type { Store } from './store';

// The shop's window on the web: what a customer sees on their card and can
// reserve. It is not the till's shelf, and the screen says so in the first line,
// because two counts of the same thing that disagree is how a shopkeeper stops
// trusting both.
//
// Everything written here goes to the server. The device's own copy of the shop
// knows nothing about it, and that is on purpose: a product published on one
// device has to be the product a customer sees on their phone.
export function Products({ store }: { store: Store }) {
    const { lang, money, num, plural } = useLang();
    const t = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [products, setProducts] = useState<Product[] | null>(null);
    const [problem, setProblem] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
        // Signing in happens inside the tab, the same way the offers and ads tabs do
    // it: the sentence, a button, the form opening right here, and one button to
    // read the products again. A shopkeeper opening this tab for the first time
    // to add a product must not be thrown out to the sign-in screen.
    const [signIn, setSignIn] = useState(false);

    const [editing, setEditing] = useState<string | null>(null);
    const [title, setTitle] = useState('');
    const [price, setPrice] = useState('');
    const [description, setDescription] = useState('');
    const [visible, setVisible] = useState(true);
    const [file, setFile] = useState<File | null>(null);
    // المنتجات اللي مش مربوطة بصنف في الرف: مش بتنزل المتجر، ومخزونها مش بيتخصم.
    const [missing, setMissing] = useState<string[]>([]);
    const [linkFor, setLinkFor] = useState('');
    const [linkQuery, setLinkQuery] = useState('');
    // أصناف الرف من السيرفر: المنتج على السيرفر لازم يتـربط بـid صنف سيرفر، ولو
    // ربطنا صنف الجهاز (`it-...`) الربط ما بيتحفظش والمنتج يفضل «مش مربوط».
    const [shelfItems, setShelfItems] = useState<ServerItem[]>([]);
    // الرف بيتقرا من السيرفر بس: صنف الجهاز (`it-...`) مش هيتحفظ كـitem_id،
    // والمنتج يفضل «مش مربوط» من غير ما حد يفهم ليه.
    async function readShelf(live: ServerSession | null, shop: string) {
        if (!live || !shop) return;
        const answer = await listItems(live, shop);
        if (!('error' in answer)) setShelfItems(answer.items);
    }
    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!live || !shop || !alive) return;
            await readShelf(live, shop);
        })();
        return () => {
            alive = false;
        };
    }, []);
    const [linkNote, setLinkNote] = useState<Result | null>(null);
    // صنف الرف المختار في الفورم نفسه: المنتج الجديد بيتولد مربوط على طول،
    // بدل ما صاحب المحل ينشر ويطلع يدوّر على المنتج تاني عشان يربطه.
    const [formItem, setFormItem] = useState('');
    const [formItemQuery, setFormItemQuery] = useState('');

    // الرف اللي الشاشة بتقترح منه: أصناف السيرفر لما تكون موجودة، وإلا صنف الجهاز.
    const shelf = shelfItems.map((row) => ({ id: row.id, name: row.name, sku: row.sku, qty: row.qty }));
    const itemName = (id: string): string => (shelf.find((row) => row.id === id) || { name: '' }).name;
    // اقتراح بالاسم أو الكود — بيتعرض كزرار، والربط مايحصلش لوحده أبدًا.
    const guessFor = (text: string) => {
        const low = (text || '').toLowerCase().trim();
        if (low.length < 3) return null;
        return shelf.find((row) => row.sku && low.includes(String(row.sku).toLowerCase())) || shelf.find((row) => row.name && low.includes(row.name.toLowerCase())) || null;
    };

    const owner = store.role === 'owner';

    async function readMissing(shop: string, live: ServerSession | null) {
        if (!live) return;
        const answer = await productsMissingItem(live, shop);
        setMissing('error' in answer ? [] : answer.products.map((row) => row.id));
    }

    async function link(productId: string, itemId: string) {
        if (!session || !shopId) return;
        const answer = await linkProductItem(session, productId, itemId);
        if ('error' in answer) {
            setLinkNote({ ok: false, text: answer.error });
            return;
        }
        setLinkNote({ ok: true, text: t('products.link.done', 'المنتج اتربط بصنف الرف، ومخزونه بقى بيتخصم.') });
        setLinkFor('');
        setLinkQuery('');
        await readMissing(shopId, session);
        await load(shopId, session);
    }

    async function unlink(productId: string) {
        if (!session || !shopId) return;
        const answer = await unlinkProductItem(session, productId);
        if ('error' in answer) {
            setLinkNote({ ok: false, text: answer.error });
            return;
        }
        setLinkNote({ ok: true, text: t('products.link.off', 'المنتج اتفك ربطه، ومش هينزل في المتجر.') });
        await readMissing(shopId, session);
        await load(shopId, session);
    }

    async function load(shop: string, live: ServerSession | null) {
        if (!live) return;
        const rows = await listShopProducts(live, shop);
        if (isShopError(rows)) {
            // A session the server refuses is dropped, so the tab goes back to
            // the sign-in block instead of a form that cannot publish.
            if (isAuthError(rows)) {
                // The server's words here are about tokens and JWT parts. A
                // shopkeeper gets one plain sentence and the form; the raw text
                // goes to the console, where a developer can find it.
                console.warn('server session refused', rows.code, rows.error);
                saveSession(null);
                setSession(null);
                setShopId('');
                setSignIn(true);
                setProblem('');
                setProducts([]);
                return;
            }
            setProblem(rows.error);
            setProducts([]);
            return;
        }
        setProblem('');
        setProducts(rows);
        await readMissing(shop, live);
    }

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            // A stored session the server no longer accepts is dropped before
            // anything is drawn, so the tab opens on the sign-in block rather
            // than on a form that cannot publish.
            if (live && (await sessionState(live)) === 'refused') {
                saveSession(null);
                if (!alive) return;
                setSession(null);
                setShopId('');
                setSignIn(true);
                setProducts([]);
                return;
            }
            const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(shop);
            if (!shop || !live) {
                setProducts([]);
                return;
            }
            await load(shop, live);
        })();
        return () => {
            alive = false;
        };
    }, []);

    // After the form has signed in, the tab reads the products itself. A device
    // that has never opened the server tab has no shop linked yet, so the one
    // shop on the account is linked here rather than sending him somewhere else.
    async function afterSignIn() {
        setSignIn(false);
        setProducts(null);
        const live = await liveSession();
        setSession(live);
        const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
        setShopId(shop);
        await readShelf(live, shop);
        if (shop && live) await load(shop, live);
    }

    function resetForm() {
        setEditing(null);
        setTitle('');
        setPrice('');
        setDescription('');
        setVisible(true);
        setFormItem('');
        setFormItemQuery('');
        setFile(null);
    }

    function startEdit(product: Product) {
        setEditing(product.id);
        setTitle(product.title);
        setPrice(String(product.price));
        setDescription(product.description || '');
        setVisible(product.available);
        setFormItem(product.itemId || '');
        setFormItemQuery('');
        setFile(null);
        setResult(null);
    }

    async function save() {
        if (!session || !shopId || busy) return;
        const name = title.trim();
        if (name.length < 2) {
            setResult({ ok: false, text: t('products.needName', 'اكتب اسم المنتج.') });
            return;
        }
        const amount = Number(price.replace(/[^\d.]/g, ''));
        if (!Number.isFinite(amount) || amount <= 0) {
            setResult({ ok: false, text: t('products.needPrice', 'اكتب سعر أكبر من صفر.') });
            return;
        }
        setBusy(true);
        let imagePath: string | null | undefined;
        const previousImage = editing ? (products || []).find((item) => item.id === editing)?.image_path || null : null;
        if (file) {
            const uploaded = await uploadProductImage(session, shopId, file);
            if (isShopError(uploaded)) {
                setBusy(false);
                setResult({ ok: false, text: uploaded.error });
                return;
            }
            imagePath = uploaded.path;
        }
        const done = editing
            ? await updateProduct(session, editing, {
                  title: name,
                  description: description.trim(),
                  price: amount,
                  available: visible,
                  itemId: formItem || null,
                  ...(imagePath === undefined ? {} : { imagePath }),
              })
            : await createProduct(session, shopId, {
                  title: name,
                  description: description.trim(),
                  price: amount,
                  imagePath: imagePath === undefined ? null : imagePath,
                  available: visible,
                  itemId: formItem || null,
              });
        setBusy(false);
        if (isShopError(done)) {
            setResult({ ok: false, text: done.error });
            return;
        }
        // A new photo replaces the old one, and the old file does not stay behind.
        if (imagePath && previousImage && previousImage !== imagePath) await dropReplacedPhoto(session, previousImage);
        const savedId = editing || (done as Product).id || '';
        // الصنف اللي كان منشور: النشر التاني حدّث بياناته، والشاشة تقول كده.
        const wasUpdated = Boolean((done as { updated?: boolean }).updated);
        const wanted = formItem || '';
        const linkText = wanted ? t('products.link.done', 'المنتج اتربط بصنف الرف، ومخزونه بقى بيتخصم.') : '';
        resetForm();
        await load(shopId, session);
        if (wanted) {
            // مخزون صفر معناه المنتج مش ظاهر للعميل، والكلام لازم يطابق الصف.
            const shelfQty = wanted ? (shelf.find((row) => row.id === wanted) || { qty: 0 }).qty : null;
            const emptyShelf = shelfQty !== null && shelfQty <= 0;
            setResult({
                ok: true,
                text: `${
                    emptyShelf
                        ? t('products.published.empty', 'المنتج اتنشر، بس مخزونه صفر فمش ظاهر للعميل لحد ما تضيف كمية.')
                        : editing || wasUpdated
                          ? t('products.updated', 'الصنف ده كان منشور بالفعل، فبياناته اتحدّثت — مفيش منتج مكرر.')
                          : t('products.published', 'المنتج اتنشر، وبقى ظاهر على كارت العميل.')
                } ${emptyShelf ? '' : linkText}`.trim(),
            });
            return;
        }
        // بلا صنف من الرف المنتج مش بينزل المتجر — الكلام ده بيتقال هنا، وقت
        // الإضافة، مش بعدين لما صاحب المحل يلاقي المتجر فاضي.
        setLinkFor(savedId);
        setLinkQuery('');
        setResult({
            ok: false,
            text: t('products.unlinkedWarn', 'المنتج اتحفظ، بس لسه مش مربوط بصنف من الرف — مش هينزل في المتجر ومخزونه مش هيتخصم. اختار الصنف من اللي تحت.'),
        });
    }

    async function toggle(product: Product) {
        if (!session) return;
        if (missing.includes(product.id)) {
            setResult({ ok: false, text: t('products.toggle.unlinked', 'المنتج مش مربوط بصنف من الرف، فمش هينزل في المتجر — اربطه بصنف الأول.') });
            return;
        }
        const done = await updateProduct(session, product.id, { available: !product.available });
        if (isShopError(done)) setResult({ ok: false, text: done.error });
        else {
            setResult({ ok: true, text: product.available ? t('products.hiddenOk', 'المنتج اتخبّى، ومش هيبان للعميل.') : t('products.shownOk', 'المنتج رجع يبان للعميل.') });
            await load(shopId, session);
        }
    }

    async function remove(product: Product) {
        if (!session) return;
        if (!window.confirm(t('products.confirmRemove', 'تمسح المنتج ده؟ العميل مش هيشوفه تاني، والحجوزات اللي اتعملت بتفضل زي ما هي.'))) return;
        const done = await deleteProduct(session, product);
        if (isShopError(done)) setResult({ ok: false, text: done.error });
        else {
            setResult({ ok: true, text: done.photoKept ? t('products.photoLeft', 'المنتج اتمسح، بس صورته لسه في المخزن (كود {code}).', { code: done.photoKept }) : t('products.deleted', 'المنتج اتمسح، وصورته اتمسحت معاه.') });
            if (editing === product.id) resetForm();
            await load(shopId, session);
        }
    }

    const list = products || [];

    return (
        <>
            <Panel title={t('products.title', 'منتجات للبيع على النت')} sub={t('products.sub', 'اللي بتنشره هنا هو واجهة المحل: العميل بيشوفه على كارتة ويحجزه. ده مش مخزون التاب — المخزون هو اللي عندك فعلاً على الرف.')}>
                {!session ? (
                    signIn ? (
                        <div className="nq-adsignin">
                            <p className="nq-hint">{t('products.signInWhy', 'المنتجات بتتخزن على السيرفر، مش على الجهاز. دخول بحساب المحل على السيرفر، والنموذج بيفتح هنا.')}</p>
                            <ServerSignIn />
                            <div className="nq-act nq-act-row">
                                <Btn small kind="teal" onClick={() => { void afterSignIn(); }}>
                                    {t('products.signInDone', 'دخلت — اقرا المنتجات')}
                                </Btn>
                            </div>
                        </div>
                    ) : (
                        <Callout title={t('products.noServer', 'المنتجات بتتخزن على السيرفر، والجهاز ده مش داخل بحساب سيرفر.')} tone="note">
                            <p className="nq-callout-p">{t('products.noServerWhy', 'ادخل بحساب السيرفر هنا نفسه، والنموذج بيفتح جوه التاب من غير ما تسيب المنتجات.')}</p>
                            <div className="nq-act">
                                <Btn small onClick={() => setSignIn(true)}>
                                    {t('products.signIn', 'سجّل دخول السيرفر')}
                                </Btn>
                            </div>
                        </Callout>
                    )
                ) : null}
                {session && !shopId ? (
                    <Callout title={t('products.noShop', 'الحساب ده لسه مالوش فرع على السيرفر، فمفيش مكان يتخزن فيه المنتج.')} tone="note">
                        <p className="nq-callout-p">{t('products.noShopWhy', 'افتح تاب «السيرفر» واربط المحل، وبعدها ارجع هنا.')}</p>
                    </Callout>
                ) : null}
                {problem ? (
                    <Callout title={t('products.problem', 'في حاجة مش مقروءة')} tone="warning">
                        <p className="nq-callout-p">{problem}</p>
                    </Callout>
                ) : null}
                {!owner ? <p className="nq-fine">{t('products.ownerOnly', 'صاحب المحل بس هو اللي بيضيف ويعدّل المنتجات.')}</p> : null}
            </Panel>

            {owner && session && shopId ? (
                <Panel
                    title={editing ? t('products.editTitle', 'تعديل منتج') : t('products.newTitle', 'منتج جديد')}
                    sub={editing ? t('products.editSub', 'التغيير بيبان على كارت العميل على طول.') : t('products.newSub', 'الاسم والسعر والصورة، وهل هو معروض للعميل النهاردة.')}
                >
                    <Field label={t('products.name', 'اسم المنتج')} value={title} onChange={setTitle} placeholder={t('products.namePlaceholder', 'مثال: شاحن ٢٠ وات سريع')} />
                    <div className="nq-shop-two">
                        <Field label={t('products.price', 'السعر (ج.م)')} value={price} onChange={setPrice} inputMode="decimal" placeholder="150" />
                        {formItem ? (
                            <p className="nq-fine">
                                {t('products.qtyFromShelf', 'الكمية اللي العميل بيشوفها هي كمية الصنف في الرف: {count}', { count: num((shelf.find((row) => row.id === formItem) || { qty: 0 }).qty) })}
                            </p>
                        ) : null}
                    </div>
                    <div className="nq-quick">
                        <p className="nq-label">{t('products.item.title', 'صنف الرف اللي المنتج بياخد منه')}</p>
                        {formItem ? (
                            <p className="nq-fine">
                                <b>{itemName(formItem) || t('products.linked', 'مربوط بصنف الرف')}</b>{' '}
                                <button type="button" className="nq-chip" onClick={() => setFormItem('')}>
                                    {t('products.item.clear', 'شيل الربط')}
                                </button>
                            </p>
                        ) : (
                            <>
                                <p className="nq-fine">{t('products.item.why', 'من غير صنف من الرف المنتج مش بينزل في المتجر، ومخزونه مش بيتخصم.')}</p>
                                {(() => {
                                    const guess = guessFor(title);
                                    if (!guess) return null;
                                    return (
                                        <p className="nq-fine">
                                            {t('products.link.suggest', 'يمكن ده نفس الصنف:')}{' '}
                                            <button type="button" className="nq-chip" onClick={() => { setFormItem(guess.id); setFormItemQuery(''); }}>
                                                {t('products.link.suggest_action', 'اربطه بـ{name}', { name: guess.name })}
                                            </button>
                                        </p>
                                    );
                                })()}
                                <Field label={t('products.item.search', 'دوّر على صنف في الرف بالاسم أو الكود')} value={formItemQuery} onChange={setFormItemQuery} />
                                {shelf.length === 0 ? (
                                    <p className="nq-fine">{t('products.item.none', 'الرف فاضي — ضيف الصنف من تاب «المخزون» الأول.')}</p>
                                ) : (
                                    <ul>
                                        {shelf
                                            .filter((item) => !formItemQuery.trim() || `${item.name} ${item.sku}`.toLowerCase().includes(formItemQuery.trim().toLowerCase()))
                                            .slice(0, 6)
                                            .map((item) => (
                                                <li key={item.id}>
                                                    <button type="button" onClick={() => { setFormItem(item.id); setFormItemQuery(''); }}>
                                                        {item.name}
                                                        <span>{item.sku} · {t('products.link.qty', 'المخزون {count}', { count: num(item.qty) })}</span>
                                                    </button>
                                                </li>
                                            ))}
                                    </ul>
                                )}
                            </>
                        )}
                    </div>
                    <Field label={t('products.description', 'وصف قصير (اختياري)')} value={description} onChange={setDescription} placeholder={t('products.descPlaceholder', 'سطر واحد: المقاس أو اللون أو الميزة.')} />
                    <label className="nq-field">
                        <span>{t('products.photo', 'صورة (اختياري)')}</span>
                        <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            onChange={(event) => {
                                const picked = event.target.files && event.target.files[0];
                                if (picked && picked.size > 5 * 1024 * 1024) {
                                    setResult({ ok: false, text: t('products.photoTooBig', 'الصورة أكبر من ٥ ميجا.') });
                                    setFile(null);
                                    return;
                                }
                                setFile(picked || null);
                            }}
                        />
                        <i className="nq-hint">{t('products.photoHint', 'صورة واحدة، لحد ٥ ميجا (jpeg أو png أو webp أو gif).')}</i>
                    </label>
                    {formItem ? (
                        <label className="nq-shop-switch">
                            <input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} />
                            <span>{t('products.visible', 'ظاهر للعميل')}</span>
                        </label>
                    ) : (
                        <p className="nq-note">
                            {t('products.notVisibleYet', 'مش هيبان للعميل غير لما يتربط بصنف من الرف، وتكون كميته في الرف أكبر من صفر.')}
                        </p>
                    )}
                    <div className="nq-act nq-act-row">
                        <Btn onClick={() => { void save(); }} disabled={busy}>
                            {busy ? t('products.saving', 'بينشر…') : editing ? t('products.update', 'احفظ التعديل') : t('products.save', 'انشر المنتج')}
                        </Btn>
                        {editing ? (
                            <Btn kind="ghost" onClick={resetForm}>
                                {t('products.cancel', 'إلغاء')}
                            </Btn>
                        ) : null}
                    </div>
                    {result ? (
                        <Callout title={result.ok ? t('products.done', 'تم') : t('products.failed', 'مش اتعمل')} tone={result.ok ? 'note' : 'warning'}>
                            <p className="nq-callout-p">{result.text}</p>
                        </Callout>
                    ) : null}
                    <p className="nq-fine">{t('products.notice', 'الحجوزات اللي العميل بيعملها بتظهر في تاب «الحجوزات»، ومفيش أي فلوس بتتحصل عليها من هنا.')}</p>
                </Panel>
            ) : null}

            <Panel title={t('store.products', 'المنتجات')} sub={
                    products === null
                        ? t('products.loading', 'بيقرا المنتجات…')
                        : `${num(list.length)} ${plural(list.length, { ar: ['منتج', 'منتجين', 'منتجات'], en: ['product', 'products'], it: ['prodotto', 'prodotti'] })}`
                }>
                {missing.length > 0 ? (
                    <p className="nq-note is-err" role="status">
                        {t('products.missingBanner', '{count} منتجات مش مربوطة بصنف، مخزونها مش بيتخصم ومش بتنزل في المتجر.', { count: num(missing.length) })}
                    </p>
                ) : null}
                {products === null ? (
                    <p className="nq-sub">{t('products.loading', 'بيقرا المنتجات…')}</p>
                ) : list.length === 0 ? (
                    <Empty title={t('products.empty', 'مفيش منتجات لسه')} sub={t('products.emptySub', 'ضيف أول منتج فوق، وهيظهر على كارت كل عميل.')} />
                ) : (
                    <ul className="nq-shop-list">
                        {list.map((product) => {
                            const src = productImageUrl(product.image_path);
                            return (
                                <li key={product.id} className={product.available ? 'nq-shop-item is-on' : 'nq-shop-item'}>
                                    {src ? (
                                        <img className="nq-shop-thumb" src={src} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
                                    ) : (
                                        <span className="nq-shop-thumb is-empty" aria-hidden="true">▢</span>
                                    )}
                                    <div className="nq-shop-body">
                                        <b>{product.title}</b>
                                        {product.description ? <p>{product.description}</p> : null}
                                        <i>
                                            <span className="nq-shop-price">{money(product.price)}</span>
                                            {' · '}
                                            {missing.includes(product.id)
                                                ? t('products.not_shown_unlinked', 'مش ظاهر للعميل — مش مربوط بصنف، ومخزونه مش بيتخصم')
                                                : !product.available
                                                  ? t('products.hidden', 'متخبّي')
                                                  : (product.stock || 0) > 0
                                                    ? t('products.visible', 'ظاهر للعميل')
                                                    : t('products.outOfStock', 'خلص من الرف — مش ظاهر للعميل')}
                                            {product.stock === null || product.stock === undefined ? '' : ` · ${t('products.stockLeft', 'فاضل {count}', { count: num(product.stock) })}`}
                                        </i>
                                        {missing.includes(product.id) ? null : (
                                            <i className="nq-shop-linked">
                                                {itemName(product.itemId || '')
                                                    ? t('products.linkedTo', 'مربوط بصنف الرف: {name}', { name: itemName(product.itemId || '') })
                                                    : t('products.linked', 'مربوط بصنف الرف')}
                                            </i>
                                        )}
                                        {owner && session ? (
                                            <div className="nq-shop-act">
                                                <button type="button" onClick={() => { setLinkFor(linkFor === product.id ? '' : product.id); setLinkQuery(''); setLinkNote(null); }}>
                                                    {missing.includes(product.id) ? t('products.link.open', 'اربطه بصنف من الرف') : t('products.link.change', 'غيّر صنف الرف')}
                                                </button>
                                                {!missing.includes(product.id) ? (
                                                    <button type="button" className="is-quiet" onClick={() => { void unlink(product.id); }}>{t('products.link.remove', 'فك الربط')}</button>
                                                ) : null}
                                                <button type="button" onClick={() => startEdit(product)}>{t('products.edit', 'تعديل')}</button>
                                                {!missing.includes(product.id) ? (
                                                    <button type="button" onClick={() => { void toggle(product); }}>{product.available ? t('products.hide', 'اخفيه') : t('products.show', 'بيّنه')}</button>
                                                ) : null}
                                                <button type="button" className="is-quiet" onClick={() => { void remove(product); }}>{t('products.remove', 'امسح')}</button>
                                            </div>
                                        ) : null}
                                        {owner && session && linkFor === product.id ? (
                                            <div className="nq-shop-linkpick">
                                                {(() => {
                                                    // اقتراح من الاسم: لو اسم المنتج فيه اسم/كود صنف على الرف،
                                                    // بنعرضه كزرار — الربط مايحصلش لوحده أبدًا.
                                                    const guess = guessFor(product.title);
                                                    if (!guess) return null;
                                                    return (
                                                        <p className="nq-fine">
                                                            {t('products.link.suggest', 'يمكن ده نفس الصنف:')}{' '}
                                                            <button type="button" className="nq-chip" onClick={() => { void link(product.id, guess.id); }}>
                                                                {t('products.link.suggest_action', 'اربطه بـ{name}', { name: guess.name })}
                                                            </button>
                                                        </p>
                                                    );
                                                })()}
                                                <Field label={t('products.link.search', 'دوّر على صنف في الرف بالاسم أو الكود')} value={linkQuery} onChange={setLinkQuery} />
                                                <ul>
                                                    {shelf
                                                        .filter((item) => !linkQuery.trim() || `${item.name} ${item.sku}`.toLowerCase().includes(linkQuery.trim().toLowerCase()))
                                                        .slice(0, 6)
                                                        .map((item) => (
                                                            <li key={item.id}>
                                                                <button type="button" onClick={() => { void link(product.id, item.id); }}>
                                                                    {item.name}
                                                                    <span>{item.sku} · {t('products.link.qty', 'المخزون {count}', { count: num(item.qty) })}</span>
                                                                </button>
                                                            </li>
                                                        ))}
                                                </ul>
                                                {linkNote ? <Note result={linkNote} /> : null}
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
