import React, { useEffect, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { SESSION_EVENT, liveSession } from './lib/supabase';
import { createMemberAccount } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import { generatePassword } from './lib/membersApi';
import { ServerSignIn } from './ServerAuth';
import { isPlatformAdmin, platformAddMember, platformCreateShop, platformShops } from './lib/platformApi';
import type { PlatformShop } from './lib/platformApi';

// كونسول إدارة المنصة — لعماد لوحده.
//
// الصفحة مش في أي تاب ولا ليها لينك من أي مكان، وأي حد بيفتح المسار من غير ما
// يكون مشرف بياخد «الصفحة مش موجودة» ويرجع للصفحة الرئيسية: مفيش حتى «مش من
// صلاحيتك»، لأن ده بيقول إن فيه حاجة هنا. الفحص الحقيقي في السيرفر
// (`is_platform_admin()` في أول كل دالة).
//
// وضع الدعم قراءة بس: بنفتح بيانات المحل ونبص، من غير أي بيع ولا إلغاء ولا حذف.
export function Platform() {
    const { t, num, day } = useLang();
    const [session, setSession] = useState<ServerSession | null>(null);
    const [state, setState] = useState<'checking' | 'denied' | 'ready'>('checking');
    const [shops, setShops] = useState<PlatformShop[] | null>(null);
    const [problem, setProblem] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const [tab, setTab] = useState<'shops' | 'new' | 'member'>('shops');
    const [support, setSupport] = useState<PlatformShop | null>(null);
    const [email, setEmail] = useState('');
    const [shopName, setShopName] = useState('');
    const [area, setArea] = useState('');
    const [ownerName, setOwnerName] = useState('');
    const [memberEmail, setMemberEmail] = useState('');
    const [memberName, setMemberName] = useState('');
    const [memberShop, setMemberShop] = useState('');
    const [memberRole, setMemberRole] = useState<'owner' | 'cashier'>('cashier');
    // الباسورد المولّد بيتعرض مرة واحدة بس، زي دعوة الكاشير.
    const [fresh, setFresh] = useState<{ email: string; password: string; what: 'shop' | 'member' } | null>(null);

    const home = () => {
        // رجوع من غير ما نقول إن الصفحة كانت موجودة.
        window.location.hash = '';
        window.location.search = '';
    };

    async function load(live: ServerSession) {
        const admin = await isPlatformAdmin(live);
        if (!admin) {
            setState('denied');
            window.setTimeout(home, 1200);
            return;
        }
        setState('ready');
        const rows = await platformShops(live);
        if ('error' in rows) {
            setProblem(rows.error);
            setShops([]);
            return;
        }
        setProblem('');
        setShops(rows.shops);
        if (rows.shops[0] && !memberShop) setMemberShop(rows.shops[0].id);
    }

    // الحساب بيتعمل بـsignup بمفتاح anon (التأكيد مقفول على السيرفر)، والجلسة
    // اللي بترجع بتترمى زي دعوة الكاشير: جلسة عماد مش بتتغيّر.
    async function makeShop() {
        if (!session || busy) return;
        const clean = email.trim().toLowerCase();
        setBusy(true);
        const password = generatePassword(12);
        const made = await createMemberAccount(clean, password);
        if ('error' in made) {
            setBusy(false);
            setResult({ ok: false, text: made.error });
            return;
        }
        const shop = await platformCreateShop(session, { userId: made.userId, shopName, area, ownerName });
        setBusy(false);
        if ('error' in shop) {
            setResult({ ok: false, text: shop.error });
            if (shop.denied) home();
            return;
        }
        setFresh({ email: clean, password, what: 'shop' });
        setResult({ ok: true, text: t('platform.new.done', 'المحل اتعمل.') });
        // المحل الجديد هو اللي بيتفتح في تاب العضو: الإضافة على محل غلط
        // أسوأ من إنك تختار بنفسك.
        if (shop.shopId) setMemberShop(shop.shopId);
        setEmail('');
        setShopName('');
        setArea('');
        setOwnerName('');
        await load(session);
    }

    async function addMember() {
        if (!session || busy || !memberShop) return;
        const clean = memberEmail.trim().toLowerCase();
        setBusy(true);
        const password = generatePassword(12);
        const made = await createMemberAccount(clean, password);
        if ('error' in made) {
            setBusy(false);
            setResult({ ok: false, text: made.error });
            return;
        }
        const linked = await platformAddMember(session, {
            shopId: memberShop,
            userId: made.userId,
            role: memberRole,
            displayName: memberName || clean.split('@')[0],
        });
        setBusy(false);
        if ('error' in linked) {
            setResult({ ok: false, text: linked.error });
            if (linked.denied) home();
            return;
        }
        setFresh({ email: clean, password, what: 'member' });
        setResult({ ok: true, text: t('platform.member.done', 'العضو اتضاف.') });
        setMemberEmail('');
        setMemberName('');
        await load(session);
    }

    // طريق واحد للدخول: لو حد فتح #platform قبل ما يسجّل، يسجّل هنا ويرجع
    // للكونسول على طول — مش لقايمة المحلات. أي دخول بيعلن عن نفسه، فبنسمعه
    // وبنرجّع المسار وبنقرا تاني.
    useEffect(() => {
        const heard = () => {
            void (async () => {
                const live = await liveSession();
                if (!live) return;
                setSession(live);
                if (!/platform/i.test(`${window.location.hash}${window.location.search}`)) {
                    window.location.hash = '#/platform';
                }
                await load(live);
            })();
        };
        window.addEventListener(SESSION_EVENT, heard);
        return () => window.removeEventListener(SESSION_EVENT, heard);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            if (!alive) return;
            if (!live) {
                setState('ready');
                setSession(null);
                return;
            }
            setSession(live);
            await load(live);
        })();
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (state === 'denied') {
        return (
            <Panel title={t('platform.not_found', 'الصفحة مش موجودة')}>
                <p className="nq-sub">{t('platform.not_found.sub', 'اللينك ده مش بيفتح حاجة. رجّعناك للصفحة الرئيسية.')}</p>
            </Panel>
        );
    }

    if (!session) {
        return (
            <Panel title={t('platform.signin', 'دخول')} sub={t('platform.signin.sub', 'ادخل بحسابك.')}>
                <ServerSignIn />
                <div className="nq-act">
                    <Btn onClick={() => { void (async () => { const live = await liveSession(); if (live) { setSession(live); await load(live); } })(); }}>
                        {t('platform.signin.read', 'دخلت — اقرا')}
                    </Btn>
                </div>
            </Panel>
        );
    }

    if (state === 'checking') {
        return <Panel title={t('platform.checking', 'بنتأكد…')}>{null}</Panel>;
    }

    if (support) {
        return (
            <>
                <div className="nq-bar nq-bar-top">
                    <div>
                        <p className="nq-name">{t('platform.support.title', 'إنت في محل {shop} في وضع الدعم — مش حسابك', { shop: support.name || support.id.slice(0, 8) })}</p>
                        <p className="nq-sub">{t('platform.support.sub', 'قراءة بس: مفيش بيع، ولا إلغاء فاتورة، ولا حذف، ولا أي حركة مالية من هنا.')}</p>
                    </div>
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setSupport(null)}>{t('platform.support.back', 'رجوع للقايمة')}</Btn>
                    </div>
                </div>
                <Panel title={support.name || support.id.slice(0, 8)} sub={`${support.area || '—'} · ${support.ownerName || '—'} · ${support.ownerEmail || '—'}`}>
                    <ul className="nq-list">
                        <li><span>{t('platform.col.customers', 'عملاء')}</span><b>{num(support.customers)}</b></li>
                        <li><span>{t('platform.col.invoices', 'فواتير')}</span><b>{num(support.invoices)}</b></li>
                        <li><span>{t('platform.col.orders', 'طلبات')}</span><b>{num(support.orders)}</b></li>
                        <li><span>{t('platform.col.last', 'آخر نشاط')}</span><b>{support.lastActivity ? day(support.lastActivity) : '—'}</b></li>
                    </ul>
                    <p className="nq-fine">{t('platform.support.note', 'شاشات المحل الكاملة بتفتح من حسابه. هنا بتشوف أرقامه من السيرفر وتحل المشكلة من غير ما تلمس فلوسه.')}</p>
                </Panel>
            </>
        );
    }

    return (
        <>
            <div className="nq-bar nq-bar-top">
                <div>
                    <p className="nq-name">{t('platform.title', 'إدارة المنصة')}</p>
                    <p className="nq-sub">{t('platform.sub', 'المحلات، أصحابها، وأعضاؤها.')}</p>
                </div>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={home}>{t('platform.exit', 'خروج')}</Btn>
                </div>
            </div>

            <Panel title={t('platform.shops.title', 'المحلات')} sub={shops === null ? t('platform.loading', 'بقرا…') : t('platform.shops.count', '{count} محل', { count: num(shops.length) })}>
                {problem ? <p className="nq-note is-err">{problem}</p> : null}
                {shops && shops.length === 0 ? <p className="nq-sub">{t('platform.shops.none', 'مفيش محلات.')}</p> : null}
                {shops && shops.length > 0 ? (
                    <ul className="nq-pick">
                        {shops.map((row) => (
                            <li key={row.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setSupport(row)}>
                                    <span>
                                        <b>{row.name || row.id.slice(0, 8)}</b>
                                        <i>
                                            {row.area || '—'} · {row.ownerName || '—'}
                                            {row.ownerEmail ? ` · ${row.ownerEmail}` : ''}
                                        </i>
                                        <i>
                                            {t('platform.row.counts', '{customers} عميل · {invoices} فاتورة · {orders} طلب', {
                                                customers: num(row.customers),
                                                invoices: num(row.invoices),
                                                orders: num(row.orders),
                                            })}
                                            {row.lastActivity ? ` · ${t('platform.row.last', 'آخر نشاط {day}', { day: day(row.lastActivity) })}` : ''}
                                        </i>
                                    </span>
                                    <span className="nq-pick-bal">{t('platform.enter', 'ادخل المحل')}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </Panel>

            <Panel title={t('platform.new.title', 'محل جديد')} sub={t('platform.new.sub', 'إيميل وباسورد جداد لصاحب المحل: الحساب والمحل بيتعملوا هنا مرة واحدة.')}>
                <Field label={t('platform.new.email', 'إيميل صاحب المحل')} value={email} onChange={setEmail} placeholder="owner@example.com" />
                <Field label={t('platform.new.shop', 'اسم المحل')} value={shopName} onChange={setShopName} />
                <Field label={t('platform.new.area', 'المنطقة')} value={area} onChange={setArea} />
                <Field label={t('platform.new.owner', 'اسم صاحب المحل')} value={ownerName} onChange={setOwnerName} />
                <div className="nq-act">
                    <Btn onClick={() => void makeShop()} disabled={busy || !email.trim() || !shopName.trim()}>
                        {busy ? t('platform.busy', 'بيتعمل…') : t('platform.new.create', 'اعمل المحل')}
                    </Btn>
                </div>
                <p className="nq-fine">{t('platform.new.note', 'الباسورد بيتولّد هنا وبيتعرض مرة واحدة. الحساب بيتعمل بـsignup عادي، والتأكيد مقفول على السيرفر، فصاحب المحل يقدر يدخل على طول.')}</p>
                <Note result={result} />
            </Panel>

            <Panel title={t('platform.member.title', 'ضيف عضو لمحل')} sub={t('platform.member.sub', 'كاشير أو صاحب محل تاني: حساب جديد بإيميله وباسورد مولّد.')}>
                <label className="nq-field">
                    <span>{t('platform.member.shop', 'المحل')}</span>
                    <select value={memberShop} onChange={(event) => setMemberShop(event.target.value)}>
                        {(shops || []).map((row) => (
                            <option key={row.id} value={row.id}>{row.name || row.id.slice(0, 8)}</option>
                        ))}
                    </select>
                </label>
                <Field label={t('platform.member.email', 'إيميل العضو')} value={memberEmail} onChange={setMemberEmail} placeholder="cashier@example.com" />
                <Field label={t('platform.member.name', 'اسمه في المحل')} value={memberName} onChange={setMemberName} />
                <div className="nq-chips">
                    <button type="button" className={memberRole === 'cashier' ? 'is-on' : ''} onClick={() => setMemberRole('cashier')}>{t('platform.member.cashier', 'كاشير')}</button>
                    <button type="button" className={memberRole === 'owner' ? 'is-on' : ''} onClick={() => setMemberRole('owner')}>{t('platform.member.owner', 'صاحب المحل')}</button>
                </div>
                <div className="nq-act">
                    <Btn onClick={() => void addMember()} disabled={busy || !memberEmail.trim() || !memberShop}>
                        {busy ? t('platform.busy', 'بيتعمل…') : t('platform.member.add', 'ضيف العضو')}
                    </Btn>
                </div>
            </Panel>

            {fresh ? (
                <Panel title={t('platform.fresh.title', 'الباسورد — بيتعرض مرة واحدة بس')}>
                    <ul className="nq-list">
                        <li><span>{t('platform.fresh.email', 'الإيميل')}</span><b>{fresh.email}</b></li>
                        <li><span>{t('platform.fresh.password', 'الباسورد')}</span><b>{fresh.password}</b></li>
                    </ul>
                    <div className="nq-act nq-act-row">
                        <Btn
                            small
                            kind="ghost"
                            onClick={() => {
                                void navigator.clipboard.writeText(`${fresh.email} / ${fresh.password}`).catch(() => undefined);
                            }}
                        >
                            {t('platform.fresh.copy', 'انسخ الإيميل والباسورد')}
                        </Btn>
                        <Btn small kind="ghost" onClick={() => setFresh(null)}>{t('platform.fresh.hide', 'شيله من الشاشة')}</Btn>
                    </div>
                    <p className="nq-fine">{t('platform.fresh.warn', 'انسخه دلوقتي — مش هيظهر تاني.')}</p>
                </Panel>
            ) : null}
        </>
    );
}
