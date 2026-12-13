import React, { useEffect, useState } from 'react';
import { Callout } from './kit';
import { Btn, Field, Note, Panel, Tabs } from './ui';
import type { Result } from './ui';
import { DEMO, normalizePhone, passwordIssue, validPhone } from './lib/model';
import type { Account } from './lib/model';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64, verifyPassword } from './lib/hash';
import { ServerNewShop, ServerSignIn } from './ServerAuth';
import { LangSwitch } from './LangSwitch';
import { useLang } from './lib/lang';
import { storedSession } from './lib/supabase';

// Wrong-password attempts are counted on the device, not in the form. A refresh
// used to reset the count, which made the lock pointless: anyone could try five
// passwords, reload, and try five more. The count and the lock's end time live
// in storage, so a reload continues where the last attempt stopped.
//
// This is a speed bump, not real protection: clearing the browser's data clears
// the counter, and someone with the device can edit it. The lock that cannot be
// cleared needs the server, and it is one of the things the server work brings.
const LOCK_KEY = 'notqa.login.lock.v1';

// Arabic counts a small number of tries by name: one try, two tries, then the
// plural. «فاضلك 1 محاولات» is the kind of line that makes the whole screen look
// machine-written.
function attemptsLeft(left: number): string {
    if (left <= 0) return 'مفيش محاولات فاضلة.';
    if (left === 1) return 'فاضلاك محاولة واحدة.';
    if (left === 2) return 'فاضلاك محاولتين.';
    return `فاضلاك ${left} محاولات.`;
}
const LOCK_TRIES = 5;
const LOCK_MINUTES = 1;

type Fails = { count: number; until: number };

function readFails(): Fails {
    try {
        const raw = window.localStorage.getItem(LOCK_KEY);
        if (!raw) return { count: 0, until: 0 };
        const parsed = JSON.parse(raw) as Partial<Fails>;
        const until = typeof parsed.until === 'number' && Number.isFinite(parsed.until) ? parsed.until : 0;
        const count = typeof parsed.count === 'number' && parsed.count > 0 ? Math.min(LOCK_TRIES, Math.floor(parsed.count)) : 0;
        if (until > 0 && Date.now() >= until) return { count: 0, until: 0 };
        return { count, until };
    } catch {
        return { count: 0, until: 0 };
    }
}

function writeFails(next: Fails) {
    try {
        if (next.count === 0 && next.until === 0) window.localStorage.removeItem(LOCK_KEY);
        else window.localStorage.setItem(LOCK_KEY, JSON.stringify(next));
    } catch {
        // a browser that blocks storage still locks within this visit
    }
}

// Two doors for a shopkeeper: sign in, or open a new shop. The server account
// sits inside both doors as a switch (on this device / on the server) instead of
// its own tab, because a first-time user does not need to know the difference
// before they have used the app once. The developer tab only appears when the
// page is opened with ?dev=1, so the product does not look half-built to a shop.

type Props = {
    accounts: Account[];
    ready: boolean;
    onCreateShop: (input: { shopName: string; area: string; ownerName: string; phone: string; password: string; salt: string; iter: number; hash: string }) => Result;
    onCreateDeveloper: (input: { name: string; phone: string; password: string }) => Promise<Result>;
    onLogin: (account: Account) => void;
    storageMessage?: string;
    devMode?: boolean;
};

export function Login({ accounts, ready, onCreateShop, onCreateDeveloper, onLogin, storageMessage, devMode = false }: Props) {
    const { t } = useLang();
    const [mode, setMode] = useState('login');
    // A device that already holds a server session opens on that door: someone
    // signed in to their server account should not be shown the local form first
    // every time. It changes which screen opens, not what it may show: the
    // session screen lists the account and its shops, and no shop data.
    const [where, setWhere] = useState<'device' | 'server'>(() => (storedSession() ? 'server' : 'device'));
    const [phone, setPhone] = useState('');
    const [password, setPassword] = useState('');
    const [shopName, setShopName] = useState('');
    const [area, setArea] = useState('');
    const [ownerName, setOwnerName] = useState('');
    const [newPhone, setNewPhone] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [repeat, setRepeat] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [fails, setFails] = useState<Fails>(() => readFails());
    const [now, setNow] = useState(() => Date.now());
    const [devName, setDevName] = useState('');
    const [devPhone, setDevPhone] = useState('');
    const [devPass, setDevPass] = useState('');
    const [devRepeat, setDevRepeat] = useState('');
    const developer = accounts.find((account) => account.role === 'developer') || null;

    function rememberFails(next: Fails) {
        setFails(next);
        writeFails(next);
        setNow(Date.now());
    }

    // While the lock is on, the button counts down and comes back on its own. The
    // lock's end time is on disk, so a reload lands on the same countdown.
    useEffect(() => {
        if (fails.until <= Date.now()) return undefined;
        setResult({ ok: false, text: `الجهاز مقفول بعد ${LOCK_TRIES} محاولات غلط. جرب تاني بعد ${LOCK_MINUTES} دقيقة.` });
        const tick = window.setInterval(() => setNow(Date.now()), 1000);
        const done = window.setTimeout(() => {
            rememberFails({ count: 0, until: 0 });
            setResult(null);
        }, Math.max(0, fails.until - Date.now()));
        return () => {
            window.clearInterval(tick);
            window.clearTimeout(done);
        };
    }, [fails.until]);

    async function login(phoneValue: string, passwordValue: string) {
        if (busy) return;
        if (Date.now() < fails.until) {
            setResult({ ok: false, text: `الجهاز مقفول بعد ${LOCK_TRIES} محاولات غلط. استنى ${Math.max(1, Math.ceil((fails.until - Date.now()) / 1000))} ثانية.` });
            return;
        }
        const normalized = normalizePhone(phoneValue);
        if (!normalized || !passwordValue) {
            setResult({ ok: false, text: 'اكتب رقم الموبايل وكلمة السر.' });
            return;
        }
        const account = accounts.find((item) => item.phone === normalized);
        setBusy(true);
        const ok = account ? await verifyPassword(passwordValue, account) : false;
        setBusy(false);
        if (!account || !ok) {
            const count = fails.count + 1;
            if (count >= LOCK_TRIES) {
                rememberFails({ count: 0, until: Date.now() + LOCK_MINUTES * 60000 });
                setResult({ ok: false, text: `${LOCK_TRIES} محاولات غلط. الجهاز مقفول ${LOCK_MINUTES} دقيقة، والعدّاد مش بيترجع بالريفريش.` });
            } else {
                rememberFails({ count, until: 0 });
                setResult({ ok: false, text: `الرقم أو كلمة السر مش مظبوطين. ${attemptsLeft(LOCK_TRIES - count)}` });
            }
            return;
        }
        rememberFails({ count: 0, until: 0 });
        setResult(null);
        onLogin(account);
    }

    async function create() {
        if (busy) return;
        if (!shopName.trim()) {
            setResult({ ok: false, text: 'اكتب اسم المحل.' });
            return;
        }
        if (!ownerName.trim()) {
            setResult({ ok: false, text: 'اكتب اسمك.' });
            return;
        }
        if (!validPhone(newPhone)) {
            setResult({ ok: false, text: 'رقم الموبايل لازم يكون رقم مصري صح، زي 01012345678.' });
            return;
        }
        if (newPassword.length < 8) {
            setResult({ ok: false, text: 'كلمة السر 8 حروف أو أرقام على الأقل.' });
            return;
        }
        if (newPassword !== repeat) {
            setResult({ ok: false, text: 'كلمتين السر مش زي بعض.' });
            return;
        }
        if (accounts.some((item) => item.phone === normalizePhone(newPhone))) {
            setResult({ ok: false, text: 'الرقم ده متسجل قبل كده. سجّل دخول بيه.' });
            return;
        }
        setBusy(true);
        const salt = randomSaltB64();
        const hash = await hashPassword(newPassword, salt, PBKDF2_ITERATIONS);
        setBusy(false);
        const done = onCreateShop({
            shopName: shopName.trim(),
            area: area.trim() || 'مصر',
            ownerName: ownerName.trim(),
            phone: normalizePhone(newPhone),
            password: newPassword,
            salt,
            iter: PBKDF2_ITERATIONS,
            hash,
        });
        setResult(done);
        if (done.ok) {
            setNewPassword('');
            setRepeat('');
        }
    }

    async function createDeveloper() {
        if (busy) return;
        if (devName.trim().length < 2) return setResult({ ok: false, text: 'اكتب اسمك.' });
        if (!validPhone(devPhone)) return setResult({ ok: false, text: 'رقم الموبايل لازم يكون رقم مصري صح، زي 01012345678.' });
        const issue = passwordIssue(devPass, devRepeat);
        if (issue) return setResult({ ok: false, text: issue });
        setBusy(true);
        const done = await onCreateDeveloper({ name: devName, phone: normalizePhone(devPhone), password: devPass });
        setBusy(false);
        setResult(done);
        if (done.ok) {
            setDevPass('');
            setDevRepeat('');
        }
    }

    if (!ready) {
        return <Panel title="بجهّز الصفحة"><p className="nq-sub">لحظة واحدة…</p></Panel>;
    }

    return (
        <>
            {/* Before anyone signs in: the first screen a new person sees has to
                offer the language without them hunting for it. */}
            <div className="nq-langrow">
                <LangSwitch />
            </div>

            <Tabs
                label="الدخول"
                value={mode}
                onChange={(next) => { setMode(next); setResult(null); }}
                items={devMode ? [{ id: 'login', label: 'دخول' }, { id: 'new', label: 'محل جديد' }, { id: 'dev', label: 'مبرمج المشروع' }] : [{ id: 'login', label: 'دخول' }, { id: 'new', label: 'محل جديد' }]}
            />

            <div className="nq-switch nq-switch-two" role="tablist" aria-label="فين الحساب">
                <button type="button" role="tab" aria-selected={where === 'device'} className={where === 'device' ? 'is-on' : ''} onClick={() => { setWhere('device'); setResult(null); }}>
                    على الجهاز ده
                </button>
                <button type="button" role="tab" aria-selected={where === 'server'} className={where === 'server' ? 'is-on' : ''} onClick={() => { setWhere('server'); setResult(null); }}>
                    على السيرفر
                </button>
            </div>

            {mode === 'login' && where === 'server' ? (
                <Panel title="دخول بحساب السيرفر" sub="إيميل وكلمة سر. بيفتح من أي جهاز.">
                    <ServerSignIn />
                </Panel>
            ) : mode === 'login' ? (
                <Panel title="دخول المحل" sub="الرقم وكلمة السر بتاعت حسابك. الكاشير بيدخل بحسابه هو، وبيشوف شغله هو بس.">
                    <Field label="رقم الموبايل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                    <Field label="كلمة السر" value={password} onChange={setPassword} type="password" autoComplete="current-password" onEnter={() => { void login(phone, password); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { void login(phone, password); }} disabled={busy || now < fails.until}>
                            {busy ? 'بتحقق…' : now < fails.until ? `مقفول ${Math.max(1, Math.ceil((fails.until - now) / 1000))} ث` : 'دخول'}
                        </Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">
                        بعد {LOCK_TRIES} محاولات غلط الجهاز بيقفل {LOCK_MINUTES} دقيقة، والقفل بيفضل لو عملت ريفريش. القفل ده على الجهاز ده: اللي بيمسح بيانات
                        المتصفح بيرجّع العدّاد، والقفل اللي ميتخطاش محتاج سيرفر.
                    </p>
                    <div className="nq-demo">
                        <p>تجربة سريعة بحساب جاهز:</p>
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.owner.phone); setPassword(DEMO.owner.password); void login(DEMO.owner.phone, DEMO.owner.password); }} disabled={busy}>
                                ادخل كصاحب المحل
                            </Btn>
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.cashier.phone); setPassword(DEMO.cashier.password); void login(DEMO.cashier.phone, DEMO.cashier.password); }} disabled={busy}>
                                ادخل ككاشير
                            </Btn>
                        </div>
                        <p className="nq-demo-fine">كلمتين السر مكتوبين في كود الصفحة للتجربة بس. أي محل حقيقي بيعمل كلمة سر بتاعته، ومش بتتخزن كنص.</p>
                    </div>
                </Panel>
            ) : mode === 'dev' ? (
                developer ? (
                    <Panel title="حساب المبرمج على الجهاز ده" sub={`${developer.name} · ${developer.phone}`}>
                        <p className="nq-sub">حساب مبرمج المشروع موجود بالفعل. دخولك من تاب «دخول» بنفس رقمك وكلمة السر.</p>
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={() => setMode('login')}>
                                روح لشاشة الدخول
                            </Btn>
                        </div>
                    </Panel>
                ) : (
                    <Panel title="إعداد حساب المبرمج" sub="ده حساب مبرمج المشروع على الجهاز ده: بيعمل الفروع، ويسلّم كلمات السر، ويقدر يدخل أي فرع للدعم. مرة واحدة بس، وبكلمة سر تختارها إنت.">
                        <Field label="اسمك" value={devName} onChange={setDevName} placeholder="اسم مبرمج المشروع" />
                        <Field label="رقم موبايلك" value={devPhone} onChange={setDevPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                        <Field label="كلمة السر" value={devPass} onChange={setDevPass} type="password" hint="8 حروف أو أرقام على الأقل، وفيها حرف ورقم." autoComplete="new-password" />
                        <Field label="كرر كلمة السر" value={devRepeat} onChange={setDevRepeat} type="password" autoComplete="new-password" onEnter={() => { void createDeveloper(); }} />
                        <div className="nq-act">
                            <Btn onClick={() => { void createDeveloper(); }} disabled={busy}>
                                {busy ? 'بيتعمل…' : 'اعمل حساب المبرمج وادخل'}
                            </Btn>
                        </div>
                        <Note result={result} />
                        <Callout title="قبل ما تكمّل" tone="warning">
                            <p className="nq-callout-p">الحسابات بتتخزن في المتصفح اللي بيفتح الصفحة. يعني حساب المبرمج ده بيعيش على الجهاز ده: أي حد يفتح اللينك من جهاز تاني مش هيشوفه، ومش هيشوف الفروع اللي عملتها.</p>
                            <p className="nq-callout-p">ولحد ما يبقى فيه سيرفر، أي حد بيستخدم الجهاز ده قبل ما تعمل الحساب يقدر يعمله مكانك. اعمله أول حاجة.</p>
                        </Callout>
                    </Panel>
                )
            ) : where === 'server' ? (
                <Panel title="محل جديد على السيرفر" sub="حساب وفرع مع بعض، وبيفتح من أي جهاز.">
                    <ServerNewShop />
                </Panel>
            ) : (
                <Panel title="محل جديد" sub="بيتعمل على الجهاز ده، ببيانات فاضية ومكافآت جاهزة تقدر تعدّلها.">
                    <Field label="اسم المحل" value={shopName} onChange={setShopName} placeholder="مثال: موبايلات النخلة" />
                    <Field label="المنطقة" value={area} onChange={setArea} placeholder="مثال: شبين الكوم، المنوفية" />
                    <Field label="اسمك" value={ownerName} onChange={setOwnerName} placeholder="اسم صاحب المحل" />
                    <Field label="رقم موبايلك" value={newPhone} onChange={setNewPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                    <Field label="كلمة السر" value={newPassword} onChange={setNewPassword} type="password" hint="8 حروف أو أرقام على الأقل. بتتخزن مشفّرة، ومش بتتبعت لأي مكان." autoComplete="new-password" />
                    <Field label="كرر كلمة السر" value={repeat} onChange={setRepeat} type="password" autoComplete="new-password" onEnter={() => { void create(); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { void create(); }} disabled={busy}>{busy ? 'بجهّز الحساب…' : 'اعمل المحل وادخل'}</Btn>
                    </div>
                    <Note result={result} />
                </Panel>
            )}

            {/* A program message, not data: a dictionary key comes through here
                and is translated; anything else is shown as it arrived. */}
            {storageMessage ? (
                <p className="nq-fine">
                    {storageMessage.startsWith('app.')
                        ? t(storageMessage, 'البيانات محفوظة على الجهاز ده، وبترجع لما تفتح الصفحة تاني بنفس الحساب.')
                        : storageMessage}
                </p>
            ) : null}
        </>
    );
}
