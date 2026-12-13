import React, { useState } from 'react';
import { Callout } from './kit';
import { Btn, Field, Note, Panel, Tabs } from './ui';
import type { Result } from './ui';
import { DEMO, normalizePhone, validPhone } from './lib/model';
import type { Account } from './lib/model';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64, verifyPassword } from './lib/hash';

type Props = {
    accounts: Account[];
    ready: boolean;
    onCreateShop: (input: { shopName: string; area: string; ownerName: string; phone: string; password: string; salt: string; iter: number; hash: string }) => Result;
    onLogin: (account: Account) => void;
    storageMessage?: string;
};

export function Login({ accounts, ready, onCreateShop, onLogin, storageMessage }: Props) {
    const [mode, setMode] = useState('login');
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
    const [fails, setFails] = useState<{ count: number; until: number }>({ count: 0, until: 0 });

    async function login(phoneValue: string, passwordValue: string) {
        if (busy) return;
        if (Date.now() < fails.until) return;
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
            if (count >= 5) {
                setFails({ count: 0, until: Date.now() + 60000 });
                setResult({ ok: false, text: '5 محاولات غلط. استنى دقيقة وجرب تاني.' });
            } else {
                setFails({ count, until: 0 });
                setResult({ ok: false, text: `الرقم أو كلمة السر مش مظبوطين. فاضلك ${5 - count} محاولات.` });
            }
            return;
        }
        setFails({ count: 0, until: 0 });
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

    if (!ready) {
        return <Panel title="بجهّز الصفحة"><p className="nq-sub">لحظة واحدة…</p></Panel>;
    }

    return (
        <>
            <Tabs
                label="الدخول"
                value={mode}
                onChange={(next) => { setMode(next); setResult(null); }}
                items={[{ id: 'login', label: 'دخول' }, { id: 'new', label: 'محل جديد' }]}
            />

            {mode === 'login' ? (
                <Panel title="دخول المحل" sub="الرقم وكلمة السر بتاعت حسابك. الكاشير بيدخل بحسابه هو، وبيشوف شغله هو بس.">
                    <Field label="رقم الموبايل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" autoComplete="username" />
                    <Field label="كلمة السر" value={password} onChange={setPassword} type="password" autoComplete="current-password" onEnter={() => { void login(phone, password); }} />
                    <div className="nq-act">
                        <Btn onClick={() => { void login(phone, password); }} disabled={busy || Date.now() < fails.until}>
                            {busy ? 'بتحقق…' : 'دخول'}
                        </Btn>
                    </div>
                    <Note result={result} />
                    <Callout title="حساب عرض جاهز" tone="note">
                        <p className="nq-callout-p">التجربة دي فيها محل جاهز ببيانات. دخول صاحب المحل: <bdi>01000000001</bdi> وكلمة السر <bdi>notqa2026</bdi>. دخول الكاشير: <bdi>01000000002</bdi> وكلمة السر <bdi>cashier2026</bdi>.</p>
                        <p className="nq-callout-p">كلمتين السر دول مكتوبين في كود الصفحة عشان تقدر تجرب من غير ما تسجل. أي محل حقيقي بيعمل حساب بكلمة سر بتاعته، ودي مش بتتخزن كنص.</p>
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.owner.phone); setPassword(DEMO.owner.password); void login(DEMO.owner.phone, DEMO.owner.password); }} disabled={busy}>
                                ادخل كصاحب المحل
                            </Btn>
                            <Btn kind="ghost" small onClick={() => { setPhone(DEMO.cashier.phone); setPassword(DEMO.cashier.password); void login(DEMO.cashier.phone, DEMO.cashier.password); }} disabled={busy}>
                                ادخل ككاشير
                            </Btn>
                        </div>
                    </Callout>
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

            {storageMessage ? <p className="nq-fine">{storageMessage}</p> : null}
        </>
    );
}
