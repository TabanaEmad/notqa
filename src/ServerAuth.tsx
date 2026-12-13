import React, { useEffect, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { CONFIRM_EMAIL } from './lib/flags';
import { loadProfile, liveSession, signIn, signOut, signUp, storedSession } from './lib/supabase';
import type { ServerProfile, ServerSession } from './lib/supabase';

// The server account screen. Two things it must do plainly:
//
// 1. Keep the session across a reload. The session is written to storage when it
//    arrives and read back on mount; if the access token has run out it is
//    refreshed before anything is shown.
// 2. Never pretend the local device account and the server account are the same
//    thing. The local shop still lives in this browser; this is the account that
//    will hold the shop on the server, and the screen says which one it is
//    showing.
//
// With email confirmation off, signing up returns a session straight away. The
// waiting screen stays in the code behind CONFIRM_EMAIL, so turning confirmation
// back on does not mean rebuilding this screen.

export function ServerAuth() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [session, setSession] = useState<ServerSession | null>(() => storedSession());
    const [profile, setProfile] = useState<ServerProfile | null>(null);
    const [waiting, setWaiting] = useState(false);

    // On mount: bring the stored session back, refresh it if it is about to run
    // out, and read the account's shops. A reload keeps the user signed in.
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

    async function run(kind: 'in' | 'up') {
        if (busy) return;
        const mail = email.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
            setResult({ ok: false, text: 'اكتب إيميل بالشكل الصح.' });
            return;
        }
        if (password.length < 6) {
            setResult({ ok: false, text: 'كلمة السر 6 حروف على الأقل.' });
            return;
        }
        setBusy(true);
        const answer = kind === 'in' ? await signIn(mail, password) : await signUp(mail, password);
        setBusy(false);
        if ('text' in answer) {
            setResult({ ok: false, text: answer.text });
            return;
        }
        if (!answer.session) {
            setWaiting(true);
            setResult({ ok: true, text: 'الحساب اتعمل. افتح الإيميل وأكد الحساب، وبعدها ادخل.' });
            return;
        }
        setSession(answer.session);
        setPassword('');
        setResult({ ok: true, text: kind === 'in' ? 'دخلت.' : 'الحساب اتعمل ودخلت على طول.' });
        const next = await loadProfile(answer.session);
        if (!('error' in next)) setProfile(next);
        else setResult({ ok: false, text: next.error });
    }

    async function leave() {
        await signOut(session);
        setSession(null);
        setProfile(null);
        setResult({ ok: true, text: 'خرجت، والجلسة اتمسحت من الجهاز.' });
    }

    if (session) {
        return (
            <Panel title="حساب السيرفر" sub={session.user.email}>
                <ul className="nq-list">
                    <li><span>الحساب</span><b>{session.user.email}</b></li>
                    <li><span>الحالة</span><b>{session.user.confirmedAt ? 'متأكد' : 'مستني تأكيد الإيميل'}</b></li>
                    <li><span>الفروع</span><b>{profile ? (profile.shops.length ? profile.shops.map((shop) => shop.name || shop.id).join(' · ') : 'لسه مفيش فرع على السيرفر') : 'بيتقرا…'}</b></li>
                </ul>
                <p className="nq-fine">
                    الجلسة محفوظة على الجهاز ده، وبترجع لوحدها بعد الريفريش، وبتتجدد قبل ما تنتهي. الخروج بيمسحها من الجهاز ومن السيرفر.
                </p>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={leave}>خروج من حساب السيرفر</Btn>
                </div>
                <Note result={result} />
                <p className="nq-fine">
                    حساب السيرفر ده بيتحكم في اللي بيتخزن على السيرفر. الكتب اللي على الجهاز ده لسه على الجهاز، وأي شغل بينهم هيبان على الشاشة لما نوصل طبقة
                    القراءة.
                </p>
            </Panel>
        );
    }

    return (
        <Panel title="حساب السيرفر" sub="إيميل وكلمة سر. ده الحساب اللي هيبقى عليه المحل على السيرفر، وبيشتغل من أي جهاز.">
            {waiting || CONFIRM_EMAIL ? (
                <Note result={result} />
            ) : null}
            <Field label="الإيميل" value={email} onChange={setEmail} type="text" inputMode="text" placeholder="name@example.com" autoComplete="username" />
            <Field label="كلمة السر" value={password} onChange={setPassword} type="password" hint="6 حروف على الأقل." autoComplete="current-password" onEnter={() => { void run('in'); }} />
            <div className="nq-act nq-act-row">
                <Btn onClick={() => { void run('in'); }} disabled={busy}>{busy ? 'بيفتح…' : 'دخول'}</Btn>
                <Btn kind="ghost" onClick={() => { void run('up'); }} disabled={busy}>حساب جديد</Btn>
            </div>
            <Note result={result} />
            <p className="nq-fine">
                الإيميل مفعّل والتسجيل مفتوح. لو تأكيد الإيميل اتشغّل، الحساب بيستنى تأكيد قبل الدخول، والشاشة دي بتقولك كده. لو التأكيد مقفول، الحساب بيدخل على
                طول.
            </p>
        </Panel>
    );
}
