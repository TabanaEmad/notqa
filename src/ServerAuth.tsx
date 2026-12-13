import React, { useEffect, useState } from 'react';
import { Btn, Field, Note } from './ui';
import type { Result } from './ui';
import { CONFIRM_EMAIL } from './lib/flags';
import { useLang } from './lib/lang';
import { createShopOnServer, loadProfile, liveSession, signIn, signOut, signUp, storedSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';

// The server account, kept inside «دخول» and «محل جديد» instead of its own tab:
// a shopkeeper opening the app for the first time sees two doors, not four.
//
// Two things this must do plainly:
// 1. Keep the session across a reload. The session is written to storage when it
//    arrives and read back on mount; if the access token has run out it is
//    refreshed before anything is shown.
// 2. Never pretend the local device account and the server account are the same
//    thing. The local shop still lives in this browser; this is the account that
//    holds the shop on the server, and the screen says which one it is showing.
//
// With email confirmation off, signing up returns a session straight away. The
// waiting screen stays in the code behind CONFIRM_EMAIL, so turning confirmation
// back on does not mean rebuilding this screen.

function emailOk(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

// What is signed in right now, read from storage on mount and refreshed if it is
// about to expire. Shared by both doors so the two never disagree.
// The shop list has three states and the screen shows one of them: still asking,
// the shops it found, or why it could not ask. It never sits on «بيتقرا…» for
// good, because a spinner that never stops reads as a broken product.
type Shops = { status: 'loading' } | { status: 'ok'; shops: { id: string; name: string; role: string }[] } | { status: 'error'; text: string };

function useServerSession() {
    const [session, setSession] = useState<ServerSession | null>(() => storedSession());
    const [shops, setShops] = useState<Shops>({ status: 'loading' });
    useEffect(() => {
        let alive = true;
        (async () => {
            const live = await liveSession();
            if (!alive) return;
            setSession(live);
            if (!live) {
                setShops({ status: 'ok', shops: [] });
                return;
            }
            const next = await loadProfile(live);
            if (!alive) return;
            if ('error' in next) setShops({ status: 'error', text: next.error });
            else setShops({ status: 'ok', shops: next.shops });
        })();
        return () => {
            alive = false;
        };
    }, []);
    return { session, setSession, shops, setShops };
}

function shopsText(shops: Shops, t: (key: string, arabic: string, values?: Record<string, string | number>) => string): string {
    if (shops.status === 'loading') return t('auth.shops.loading', 'بيتقرا…');
    if (shops.status === 'error') return t('auth.shops.error', `مش قادر أجيب الفروع: ${shops.text}`, { error: shops.text });
    if (shops.shops.length === 0) return t('auth.shops.none', 'مفيش فرع على السيرفر');
    return shops.shops.map((shop) => shop.name || shop.id).join(' · ');
}

function SignedIn({ session, shops, onLeave }: { session: ServerSession; shops: Shops; onLeave: () => void }) {
    const { t } = useLang();
    return (
        <div className="nq-serverbox">
            <p className="nq-sub">{t('auth.in_as', 'إنت داخل بحساب السيرفر:')}</p>
            <ul className="nq-list">
                <li><span>{t('auth.account', 'الحساب')}</span><b>{session.user.email}</b></li>
                <li>
                    <span>{t('auth.status', 'الحالة')}</span>
                    <b>{session.user.confirmedAt ? t('auth.confirmed', 'متأكد') : t('auth.waiting_confirm', 'مستني تأكيد الإيميل')}</b>
                </li>
                <li><span>{t('auth.branch', 'الفرع')}</span><b>{shopsText(shops, t)}</b></li>
            </ul>
            <p className="nq-fine">{t('auth.session.note', 'الجلسة محفوظة على الجهاز ده، وبترجع لوحدها بعد الريفريش، وبتتجدد قبل ما تنتهي. الخروج بيمسحها من الجهاز ومن السيرفر.')}</p>
            <div className="nq-act nq-act-row">
                <Btn kind="ghost" small onClick={onLeave}>{t('auth.leave', 'خروج من حساب السيرفر')}</Btn>
            </div>
        </div>
    );
}

export function ServerSignIn() {
    const { t } = useLang();
    const { session, setSession, shops, setShops } = useServerSession();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    async function enter() {
        if (busy) return;
        if (!emailOk(email)) {
            setResult({ ok: false, text: t('auth.email.bad', 'اكتب إيميل بالشكل الصح.') });
            return;
        }
        if (password.length < 6) {
            setResult({ ok: false, text: t('auth.password.short', 'كلمة السر ٦ حروف على الأقل.') });
            return;
        }
        setBusy(true);
        const answer = await signIn(email.trim(), password);
        setBusy(false);
        if ('text' in answer) {
            setResult({ ok: false, text: answer.text });
            return;
        }
        setSession(answer.session);
        setPassword('');
        setResult({ ok: true, text: t('auth.signed_in', 'دخلت بحساب السيرفر.') });
        const next = await loadProfile(answer.session);
        if ('error' in next) setShops({ status: 'error', text: next.error });
        else setShops({ status: 'ok', shops: next.shops });
    }

    async function leave() {
        await signOut(session);
        setSession(null);
        setShops({ status: 'ok', shops: [] });
        setResult({ ok: true, text: t('auth.left', 'خرجت، والجلسة اتمسحت من الجهاز.') });
    }

    if (session) {
        return (
            <>
                <SignedIn session={session} shops={shops} onLeave={() => { void leave(); }} />
                <Note result={result} />
            </>
        );
    }

    return (
        <div className="nq-serverbox">
            <p className="nq-sub">{t('auth.signin.sub', 'عندك حساب على السيرفر؟ دخول بالإيميل. الحساب ده بيفتح من أي جهاز، والكتب اللي على الجهاز ده تفضل على الجهاز.')}</p>
            <Field label={t('auth.email', 'الإيميل')} value={email} onChange={setEmail} type="text" placeholder="name@example.com" autoComplete="username" />
            <Field label={t('auth.password', 'كلمة السر')} value={password} onChange={setPassword} type="password" autoComplete="current-password" onEnter={() => { void enter(); }} />
            <div className="nq-act">
                <Btn onClick={() => { void enter(); }} disabled={busy}>{busy ? t('auth.signin.busy', 'بيفتح…') : t('auth.signin.submit', 'دخول بحساب السيرفر')}</Btn>
            </div>
            <Note result={result} />
        </div>
    );
}

export function ServerNewShop() {
    const { t } = useLang();
    const { session, setSession, shops, setShops } = useServerSession();
    const [shopName, setShopName] = useState('');
    const [area, setArea] = useState('');
    const [ownerName, setOwnerName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [waiting, setWaiting] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    async function create() {
        if (busy) return;
        if (shopName.trim().length < 2) {
            setResult({ ok: false, text: 'اكتب اسم المحل.' });
            return;
        }
        if (ownerName.trim().length < 2) {
            setResult({ ok: false, text: 'اكتب اسمك.' });
            return;
        }
        if (!emailOk(email)) {
            setResult({ ok: false, text: 'اكتب إيميل بالشكل الصح.' });
            return;
        }
        if (password.length < 6) {
            setResult({ ok: false, text: t('auth.password.short', 'كلمة السر ٦ حروف على الأقل.') });
            return;
        }
        setBusy(true);
        const account = await signUp(email.trim(), password);
        if ('text' in account) {
            setBusy(false);
            setResult({ ok: false, text: account.text });
            return;
        }
        if (!account.session) {
            setBusy(false);
            setWaiting(true);
            setResult({ ok: true, text: t('auth.new.done_wait', 'الحساب اتعمل. افتح الإيميل وأكد الحساب، وبعدها ادخل من «دخول» وأعمل المحل.') });
            return;
        }
        const shop = await createShopOnServer(account.session, { name: shopName.trim(), area: area.trim(), ownerName: ownerName.trim() });
        setBusy(false);
        if ('text' in shop) {
            setSession(account.session);
            setResult({ ok: false, text: t('auth.new.failed', `الحساب اتعمل بس المحل مأتعملش: ${shop.text}`, { error: shop.text }) });
            return;
        }
        setSession(account.session);
        setPassword('');
        setResult({ ok: true, text: t('auth.new.done', `المحل اتعمل على السيرفر ودخلت على طول. رقمه ${shop.shopId.slice(0, 8)}…`, { id: shop.shopId.slice(0, 8) }) });
        const next = await loadProfile(account.session);
        setShops('error' in next ? { status: 'error', text: next.error } : { status: 'ok', shops: next.shops });
    }

    async function leave() {
        await signOut(session);
        setSession(null);
        setShops({ status: 'ok', shops: [] });
        setResult({ ok: true, text: t('auth.left', 'خرجت، والجلسة اتمسحت من الجهاز.') });
    }

    if (session) {
        return (
            <>
                <SignedIn session={session} shops={shops} onLeave={() => { void leave(); }} />
                <Note result={result} />
                <p className="nq-fine">{t('auth.another', 'عايز محل تاني على نفس الحساب؟ اخرج الأول، وبعدين اعمل محل جديد بنفس الإيميل من هنا.')}</p>
            </>
        );
    }

    return (
        <div className="nq-serverbox">
            <p className="nq-sub">{t('auth.new.sub', 'المحل على السيرفر: بيتفتح من أي جهاز، والبيانات مش مربوطة بمتصفح واحد. اكتب اسم المحل واسمك، واعمل حساب بالإيميل — الحساب والفرع بيتعملوا مع بعض.')}</p>
            <Field label={t('auth.shop.name', 'اسم المحل')} value={shopName} onChange={setShopName} placeholder={t('auth.shop.name_placeholder', 'مثال: موبايلات النخلة')} />
            <Field label={t('auth.shop.area', 'المنطقة')} value={area} onChange={setArea} placeholder={t('auth.shop.area_placeholder', 'مثال: شبين الكوم، المنوفية')} />
            <Field label={t('auth.owner.name', 'اسمك')} value={ownerName} onChange={setOwnerName} placeholder={t('auth.owner.name_placeholder', 'اسم صاحب المحل')} />
            <Field label={t('auth.email', 'الإيميل')} value={email} onChange={setEmail} type="text" placeholder="name@example.com" autoComplete="username" />
            <Field
                label={t('auth.password', 'كلمة السر')}
                value={password}
                onChange={setPassword}
                type="password"
                hint={t('auth.password.short', 'كلمة السر ٦ حروف على الأقل.')}
                autoComplete="new-password"
                onEnter={() => { void create(); }}
            />
            <div className="nq-act">
                <Btn onClick={() => { void create(); }} disabled={busy}>
                    {busy ? t('auth.new.busy', 'بيعمل الحساب والفرع…') : t('auth.new.submit', 'اعمل الحساب والفرع')}
                </Btn>
            </div>
            <Note result={result} />
            {waiting || CONFIRM_EMAIL ? (
                <p className="nq-fine">{t('auth.confirm.note', 'تأكيد الإيميل شغال على السيرفر: الحساب بيستنى تأكيد قبل الدخول، وشاشة الانتظار دي هي اللي بتظهر.')}</p>
            ) : null}
            <p className="nq-fine">{t('auth.local.note', 'لو عايز محل على الجهاز ده بس من غير حساب، اقفل التبديل اللي فوق واملا «محل جديد» على الجهاز.')}</p>
        </div>
    );
}
