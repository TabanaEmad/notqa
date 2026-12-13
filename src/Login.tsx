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
import { storeWord } from './i18n/store';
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

// Arabic counts a small number of tries by name, and the dictionary's own
// sentence carries the count, so the screen passes the number and nothing else.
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
    storageSaved?: boolean;
    devMode?: boolean;
};

export function Login({ accounts, ready, onCreateShop, onCreateDeveloper, onLogin, storageMessage, storageSaved = false, devMode = false }: Props) {
    const { t, lang, num } = useLang();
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

    // «1 minuti» is the kind of line that makes a screen look machine-written, and
    // the lock starts at one minute, so every sentence that carries a unit has a
    // form for one and a form for more.
    const lockTryAgain = (tries: number, minutes: number) =>
        minutes === 1
            ? storeWord(lang, 'login.lock.try_again_minute', 'الجهاز مقفول بعد {tries} محاولات غلط. جرب تاني بعد دقيقة.', { tries: num(tries) })
            : t('login.lock.try_again_minutes', 'الجهاز مقفول بعد {tries} محاولات غلط. جرب تاني بعد {minutes} دقيقة.', { tries: num(tries), minutes: num(minutes) });
    const lockWait = (tries: number, seconds: number) =>
        seconds === 1
            ? storeWord(lang, 'login.lock.wait_second', 'الجهاز مقفول بعد {tries} محاولات غلط. استنى ثانية واحدة.', { tries: num(tries) })
            : t('login.lock.wait_seconds', 'الجهاز مقفول بعد {tries} محاولات غلط. استنى {seconds} ثانية.', { tries: num(tries), seconds: num(seconds) });
    const lockNow = (tries: number, minutes: number) =>
        minutes === 1
            ? storeWord(lang, 'login.error.locked_now_one', '{tries} محاولات غلط. الجهاز مقفول دقيقة واحدة، والعدّاد مش بيترجع بالريفريش.', { tries: num(tries) })
            : t('login.error.locked_now', '{tries} محاولات غلط. الجهاز مقفول {minutes} دقيقة، والعدّاد مش بيترجع بالريفريش.', { tries: num(tries), minutes: num(minutes) });
    const lockFine = (tries: number, minutes: number) =>
        minutes === 1
            ? storeWord(
                  lang,
                  'login.fine_print_one',
                  'بعد {tries} محاولات غلط الجهاز بيقفل دقيقة واحدة، والقفل بيفضل لو عملت ريفريش. القفل ده على الجهاز ده: اللي بيمسح بيانات المتصفح بيرجّع العدّاد، والقفل اللي ميتخطاش محتاج سيرفر.',
                  { tries: num(tries) },
              )
            : t(
                  'login.fine_print',
                  'بعد {tries} محاولات غلط الجهاز بيقفل {minutes} دقيقة، والقفل بيفضل لو عملت ريفريش. القفل ده على الجهاز ده: اللي بيمسح بيانات المتصفح بيرجّع العدّاد، والقفل اللي ميتخطاش محتاج سيرفر.',
                  { tries: num(tries), minutes: num(minutes) },
              );

    function rememberFails(next: Fails) {
        setFails(next);
        writeFails(next);
        setNow(Date.now());
    }

    // While the lock is on, the button counts down and comes back on its own. The
    // lock's end time is on disk, so a reload lands on the same countdown.
    useEffect(() => {
        if (fails.until <= Date.now()) return undefined;
        setResult({ ok: false, text: lockTryAgain(LOCK_TRIES, LOCK_MINUTES) });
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
            setResult({ ok: false, text: lockWait(LOCK_TRIES, Math.max(1, Math.ceil((fails.until - Date.now()) / 1000))) });
            return;
        }
        const normalized = normalizePhone(phoneValue);
        if (!normalized || !passwordValue) {
            setResult({ ok: false, text: t('login.error.empty_fields', 'اكتب رقم الموبايل وكلمة السر.') });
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
                setResult({ ok: false, text: lockNow(LOCK_TRIES, LOCK_MINUTES) });
            } else {
                rememberFails({ count, until: 0 });
                setResult({ ok: false, text: t('login.error.wrong_left', 'الرقم أو كلمة السر مش مظبوطين. فاضل {left} محاولة.', { left: num(LOCK_TRIES - count) }) });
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
            setResult({ ok: false, text: t('login.error.no_shop_name', 'اكتب اسم المحل.') });
            return;
        }
        if (!ownerName.trim()) {
            setResult({ ok: false, text: t('login.error.no_name', 'اكتب اسمك.') });
            return;
        }
        if (!validPhone(newPhone)) {
            setResult({ ok: false, text: t('login.error.bad_phone', 'رقم الموبايل لازم يكون رقم مصري صح، زي 01012345678.') });
            return;
        }
        if (newPassword.length < 8) {
            setResult({ ok: false, text: t('login.error.short_password', 'كلمة السر ٨ حروف أو أرقام على الأقل.') });
            return;
        }
        if (newPassword !== repeat) {
            setResult({ ok: false, text: t('login.error.mismatch', 'كلمتين السر مش زي بعض.') });
            return;
        }
        if (accounts.some((item) => item.phone === normalizePhone(newPhone))) {
            setResult({ ok: false, text: t('login.error.phone_taken', 'الرقم ده متسجل قبل كده. سجّل دخول بيه.') });
            return;
        }
        setBusy(true);
        const salt = randomSaltB64();
        const hash = await hashPassword(newPassword, salt, PBKDF2_ITERATIONS);
        setBusy(false);
        const done = onCreateShop({
            shopName: shopName.trim(),
            area: area.trim() || storeWord(lang, 'login.newshop.area_default', 'مصر'),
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
        if (devName.trim().length < 2) return setResult({ ok: false, text: t('login.error.no_name', 'اكتب اسمك.') });
        if (!validPhone(devPhone)) return setResult({ ok: false, text: t('login.error.bad_phone', 'رقم الموبايل لازم يكون رقم مصري صح، زي 01012345678.') });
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
        return <Panel title={storeWord(lang, 'login.preparing', 'بجهّز الصفحة')}><p className="nq-sub">{t('login.loading', 'لحظة واحدة…')}</p></Panel>;
    }

    return (
        <>
            {/* Before anyone signs in: the first screen a new person sees has to
                offer the language without them hunting for it. */}
            <div className="nq-langrow">
                <LangSwitch />
            </div>

            <Tabs
                label={t('login.tabs.label', 'الدخول')}
                value={mode}
                onChange={(next) => { setMode(next); setResult(null); }}
                items={
                    devMode
                        ? [
                              { id: 'login', label: t('login.tab.sign_in', 'دخول') },
                              { id: 'new', label: t('login.tab.new_shop', 'محل جديد') },
                              { id: 'dev', label: t('login.tab.developer', 'مبرمج المشروع') },
                          ]
                        : [
                              { id: 'login', label: t('login.tab.sign_in', 'دخول') },
                              { id: 'new', label: t('login.tab.new_shop', 'محل جديد') },
                          ]
                }
            />

            <div className="nq-switch nq-switch-two" role="tablist" aria-label={t('login.where.label', 'فين الحساب')}>
                <button type="button" role="tab" aria-selected={where === 'device'} className={where === 'device' ? 'is-on' : ''} onClick={() => { setWhere('device'); setResult(null); }}>
                    {t('login.where.device', 'على الجهاز ده')}
                </button>
                <button type="button" role="tab" aria-selected={where === 'server'} className={where === 'server' ? 'is-on' : ''} onClick={() => { setWhere('server'); setResult(null); }}>
                    {t('login.where.server', 'على السيرفر')}
                </button>
            </div>

            {mode === 'login' && where === 'server' ? (
                <Panel title={t('login.server.title', 'دخول بحساب السيرفر')} sub={t('login.server.sub', 'إيميل وكلمة سر. بيفتح من أي جهاز.')}>
                    <ServerSignIn />
                </Panel>
            ) : mode === 'login' ? (
                <Panel title={t('login.shop.title', 'دخول المحل')} sub={t('login.shop.sub', 'الرقم وكلمة السر بتاعت حسابك. الكاشير بيدخل بحسابه هو، وبيشوف شغله هو بس.')}>
                    <Field label={t('login.field.phone', 'رقم الموبايل')} value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                    <Field label={t('login.field.password', 'كلمة السر')} value={password} onChange={setPassword} type="password" autoComplete="current-password" onEnter={() => { void login(phone, password); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { void login(phone, password); }} disabled={busy || now < fails.until}>
                            {busy
                            ? t('login.checking', 'بتحقق…')
                            : now < fails.until
                              ? t('login.locked_button', 'مقفول {seconds} ث', { seconds: num(Math.max(1, Math.ceil((fails.until - now) / 1000))) })
                              : t('login.tab.sign_in', 'دخول')}
                        </Btn>
                    </div>
                    <Note result={result} />
                    <p className="nq-fine">
                        {lockFine(LOCK_TRIES, LOCK_MINUTES)}
                    </p>
                    <div className="nq-demo">
                        <p>{t('login.demo.title', 'تجربة سريعة بحساب جاهز:')}</p>
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.owner.phone); setPassword(DEMO.owner.password); void login(DEMO.owner.phone, DEMO.owner.password); }} disabled={busy}>
                                {t('login.demo.owner', 'ادخل كصاحب المحل')}
                            </Btn>
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.cashier.phone); setPassword(DEMO.cashier.password); void login(DEMO.cashier.phone, DEMO.cashier.password); }} disabled={busy}>
                                {t('login.demo.cashier', 'ادخل ككاشير')}
                            </Btn>
                        </div>
                        <p className="nq-demo-fine">{t('login.demo.fine', 'كلمتين السر مكتوبين في كود الصفحة للتجربة بس. أي محل حقيقي بيعمل كلمة سر بتاعته، ومش بتتخزن كنص.')}</p>
                    </div>
                </Panel>
            ) : mode === 'dev' ? (
                developer ? (
                    <Panel title={t('login.dev.exists_title', 'حساب المبرمج على الجهاز ده')} sub={`${developer.name} · ${developer.phone}`}>
                        <p className="nq-sub">{t('login.dev.exists_sub', 'حساب مبرمج المشروع موجود بالفعل. دخولك من تاب «دخول» بنفس رقمك وكلمة السر.')}</p>
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={() => setMode('login')}>
                                {t('login.dev.go_login', 'روح لشاشة الدخول')}
                            </Btn>
                        </div>
                    </Panel>
                ) : (
                    <Panel
                        title={t('login.dev.setup_title', 'إعداد حساب المبرمج')}
                        sub={t('login.dev.setup_sub', 'ده حساب مبرمج المشروع على الجهاز ده: بيعمل الفروع، ويسلّم كلمات السر، ويقدر يدخل أي فرع للدعم. مرة واحدة بس، وبكلمة سر تختارها إنت.')}
                    >
                        <Field label={t('login.dev.name', 'اسمك')} value={devName} onChange={setDevName} placeholder={t('login.dev.name_placeholder', 'اسم مبرمج المشروع')} />
                        <Field label={t('login.dev.phone', 'رقم موبايلك')} value={devPhone} onChange={setDevPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                        <Field
                            label={t('login.field.password', 'كلمة السر')}
                            value={devPass}
                            onChange={setDevPass}
                            type="password"
                            hint={t('login.dev.password_hint', '٨ حروف أو أرقام على الأقل، وفيها حرف ورقم.')}
                            autoComplete="new-password"
                        />
                        <Field
                            label={t('login.dev.repeat', 'كرر كلمة السر')}
                            value={devRepeat}
                            onChange={setDevRepeat}
                            type="password"
                            autoComplete="new-password"
                            onEnter={() => { void createDeveloper(); }}
                        />
                        <div className="nq-act">
                            <Btn onClick={() => { void createDeveloper(); }} disabled={busy}>
                                {busy ? t('login.dev.creating', 'بيتعمل…') : t('login.dev.create', 'اعمل حساب المبرمج وادخل')}
                            </Btn>
                        </div>
                        <Note result={result} />
                        <Callout title={t('login.dev.callout_title', 'قبل ما تكمّل')} tone="warning">
                            <p className="nq-callout-p">{t('login.dev.callout_1', 'الحسابات بتتخزن في المتصفح اللي بيفتح الصفحة. يعني حساب المبرمج ده بيعيش على الجهاز ده: أي حد يفتح اللينك من جهاز تاني مش هيشوفه، ومش هيشوف الفروع اللي عملتها.')}</p>
                            <p className="nq-callout-p">{t('login.dev.callout_2', 'ولحد ما يبقى فيه سيرفر، أي حد بيستخدم الجهاز ده قبل ما تعمل الحساب يقدر يعمله مكانك. اعمله أول حاجة.')}</p>
                        </Callout>
                    </Panel>
                )
            ) : where === 'server' ? (
                <Panel title={t('login.newshop.server_title', 'محل جديد على السيرفر')} sub={t('login.newshop.server_sub', 'حساب وفرع مع بعض، وبيفتح من أي جهاز.')}>
                    <ServerNewShop />
                </Panel>
            ) : (
                <Panel title={t('login.newshop.title', 'محل جديد')} sub={t('login.newshop.sub', 'بيتعمل على الجهاز ده، ببيانات فاضية ومكافآت جاهزة تقدر تعدّلها.')}>
                    <Field label={t('login.newshop.shop_name', 'اسم المحل')} value={shopName} onChange={setShopName} placeholder={t('login.newshop.shop_placeholder', 'مثال: موبايلات النخلة')} />
                    <Field label={t('login.newshop.area', 'المنطقة')} value={area} onChange={setArea} placeholder={t('login.newshop.area_placeholder', 'مثال: شبين الكوم، المنوفية')} />
                    <Field label={t('login.dev.name', 'اسمك')} value={ownerName} onChange={setOwnerName} placeholder={t('login.newshop.owner_placeholder', 'اسم صاحب المحل')} />
                    <Field label={t('login.dev.phone', 'رقم موبايلك')} value={newPhone} onChange={setNewPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                    <Field
                        label={t('login.field.password', 'كلمة السر')}
                        value={newPassword}
                        onChange={setNewPassword}
                        type="password"
                        hint={t('login.newshop.password_hint', '٨ حروف أو أرقام على الأقل. بتتخزن مشفّرة، ومش بتتبعت لأي مكان.')}
                        autoComplete="new-password"
                    />
                    <Field
                        label={t('login.dev.repeat', 'كرر كلمة السر')}
                        value={repeat}
                        onChange={setRepeat}
                        type="password"
                        autoComplete="new-password"
                        onEnter={() => { void create(); }}
                    />
                    <div className="nq-act">
                        <Btn onClick={() => { void create(); }} disabled={busy}>{busy ? t('login.newshop.preparing', 'بجهّز الحساب…') : t('login.newshop.create', 'اعمل المحل وادخل')}</Btn>
                    </div>
                    <Note result={result} />
                </Panel>
            )}

            {/* A program message, not data: a dictionary key comes through here
                and is translated; anything else is shown as it arrived. */}
            {storageSaved ? <p className="nq-fine">{t('app.saved', 'اتحفظ')}</p> : storageMessage ? <p className="nq-fine">{storageMessage}</p> : null}
        </>
    );
}
