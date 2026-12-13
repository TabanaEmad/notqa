import React, { useEffect, useState } from 'react';
import { Btn, Field, Note } from './ui';
import type { Result } from './ui';
import { CONFIRM_EMAIL } from './lib/flags';
import { createShopOnServer, loadProfile, liveSession, signIn, signOut, signUp, storedSession } from './lib/supabase';
import type { ServerProfile, ServerSession } from './lib/supabase';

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
function useServerSession() {
    const [session, setSession] = useState<ServerSession | null>(() => storedSession());
    const [profile, setProfile] = useState<ServerProfile | null>(null);
    useEffect(() => {
        let alive = true;
        (async () => {
            const live = await liveSession();
            if (!alive) return;
            setSession(live);
            if (live) {
                const next = await loadProfile(live);
                if (alive && !('error' in next)) setProfile(next);
            }
        })();
        return () => {
            alive = false;
        };
    }, []);
    return { session, setSession, profile, setProfile };
}

function SignedIn({ session, profile, onLeave }: { session: ServerSession; profile: ServerProfile | null; onLeave: () => void }) {
    return (
        <div className="nq-serverbox">
            <p className="nq-sub">إنت داخل بحساب السيرفر:</p>
            <ul className="nq-list">
                <li><span>الحساب</span><b>{session.user.email}</b></li>
                <li><span>الحالة</span><b>{session.user.confirmedAt ? 'متأكد' : 'مستني تأكيد الإيميل'}</b></li>
                <li><span>الفرع</span><b>{profile ? (profile.shops.length ? profile.shops.map((shop) => shop.name || shop.id).join(' · ') : 'لسه مفيش فرع على السيرفر') : 'بيتقرا…'}</b></li>
            </ul>
            <p className="nq-fine">
                الجلسة محفوظة على الجهاز ده، وبترجع لوحدها بعد الريفريش، وبتتجدد قبل ما تنتهي. الخروج بيمسحها من الجهاز ومن السيرفر.
            </p>
            <div className="nq-act nq-act-row">
                <Btn kind="ghost" small onClick={onLeave}>خروج من حساب السيرفر</Btn>
            </div>
        </div>
    );
}

export function ServerSignIn() {
    const { session, setSession, profile, setProfile } = useServerSession();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    async function enter() {
        if (busy) return;
        if (!emailOk(email)) {
            setResult({ ok: false, text: 'اكتب إيميل بالشكل الصح.' });
            return;
        }
        if (password.length < 6) {
            setResult({ ok: false, text: 'كلمة السر 6 حروف على الأقل.' });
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
        setResult({ ok: true, text: 'دخلت بحساب السيرفر.' });
        const next = await loadProfile(answer.session);
        if ('error' in next) setResult({ ok: false, text: next.error });
        else setProfile(next);
    }

    async function leave() {
        await signOut(session);
        setSession(null);
        setProfile(null);
        setResult({ ok: true, text: 'خرجت، والجلسة اتمسحت من الجهاز.' });
    }

    if (session) {
        return (
            <>
                <SignedIn session={session} profile={profile} onLeave={() => { void leave(); }} />
                <Note result={result} />
            </>
        );
    }

    return (
        <div className="nq-serverbox">
            <p className="nq-sub">عندك حساب على السيرفر؟ دخول بالإيميل. الحساب ده بيفتح من أي جهاز، والكتب اللي على الجهاز ده تفضل على الجهاز.</p>
            <Field label="الإيميل" value={email} onChange={setEmail} type="text" placeholder="name@example.com" autoComplete="username" />
            <Field label="كلمة السر" value={password} onChange={setPassword} type="password" autoComplete="current-password" onEnter={() => { void enter(); }} />
            <div className="nq-act">
                <Btn onClick={() => { void enter(); }} disabled={busy}>{busy ? 'بيفتح…' : 'دخول بحساب السيرفر'}</Btn>
            </div>
            <Note result={result} />
        </div>
    );
}

export function ServerNewShop() {
    const { session, setSession, profile, setProfile } = useServerSession();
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
            setResult({ ok: false, text: 'كلمة السر 6 حروف على الأقل.' });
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
            setResult({ ok: true, text: 'الحساب اتعمل. افتح الإيميل وأكد الحساب، وبعدها ادخل من «دخول» وأعمل المحل.' });
            return;
        }
        const shop = await createShopOnServer(account.session, { name: shopName.trim(), area: area.trim(), ownerName: ownerName.trim() });
        setBusy(false);
        if ('text' in shop) {
            setSession(account.session);
            setResult({ ok: false, text: `الحساب اتعمل بس المحل مأتعملش: ${shop.text}` });
            return;
        }
        setSession(account.session);
        setPassword('');
        setResult({ ok: true, text: `المحل اتعمل على السيرفر ودخلت على طول. رقمه ${shop.shopId.slice(0, 8)}…` });
        const next = await loadProfile(account.session);
        if (!('error' in next)) setProfile(next);
    }

    async function leave() {
        await signOut(session);
        setSession(null);
        setProfile(null);
        setResult({ ok: true, text: 'خرجت، والجلسة اتمسحت من الجهاز.' });
    }

    if (session) {
        return (
            <>
                <SignedIn session={session} profile={profile} onLeave={() => { void leave(); }} />
                <Note result={result} />
                <p className="nq-fine">عايز محل تاني على نفس الحساب؟ اخرج الأول، وبعدين اعمل محل جديد بنفس الإيميل من هنا.</p>
            </>
        );
    }

    return (
        <div className="nq-serverbox">
            <p className="nq-sub">
                المحل على السيرفر: بيتفتح من أي جهاز، والبيانات مش مربوطة بمتصفح واحد. اكتب اسم المحل واسمك، واعمل حساب بالإيميل — الحساب والفرع بيتعملوا مع بعض.
            </p>
            <Field label="اسم المحل" value={shopName} onChange={setShopName} placeholder="مثال: موبايلات النخلة" />
            <Field label="المنطقة" value={area} onChange={setArea} placeholder="مثال: شبين الكوم، المنوفية" />
            <Field label="اسمك" value={ownerName} onChange={setOwnerName} placeholder="اسم صاحب المحل" />
            <Field label="الإيميل" value={email} onChange={setEmail} type="text" placeholder="name@example.com" autoComplete="username" />
            <Field label="كلمة السر" value={password} onChange={setPassword} type="password" hint="6 حروف على الأقل." autoComplete="new-password" onEnter={() => { void create(); }} />
            <div className="nq-act">
                <Btn onClick={() => { void create(); }} disabled={busy}>{busy ? 'بيعمل الحساب والفرع…' : 'اعمل الحساب والفرع'}</Btn>
            </div>
            <Note result={result} />
            {waiting || CONFIRM_EMAIL ? (
                <p className="nq-fine">تأكيد الإيميل شغال على السيرفر: الحساب بيستنى تأكيد قبل الدخول، وشاشة الانتظار دي هي اللي بتظهر.</p>
            ) : null}
            <p className="nq-fine">لو عايز محل على الجهاز ده بس من غير حساب، اقفل التبديل اللي فوق واملا «محل جديد» على الجهاز.</p>
        </div>
    );
}
