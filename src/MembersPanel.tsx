import React, { useEffect, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { changeServerPassword, liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { createCashierAccount, generatePassword, listShopMembers } from './lib/membersApi';
import type { MemberRole, ShopMember } from './lib/membersApi';

// حسابات المحل: مين داخل عليه، وإضافة كاشير بإيميل وباسورد.
//
// الباسورد بيتولّد هنا وبيتعرض مرة واحدة وبس — مفيش إعادة تعيين من عند صاحب
// المحل، وده مكتوب على الشاشة بالنص عشان ما يبقاش مفاجأة بعدين.

export function MembersPanel() {
    const { lang, num, day } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [members, setMembers] = useState<ShopMember[] | null>(null);
    const [problem, setProblem] = useState('');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [phone, setPhone] = useState('');
    const [role, setRole] = useState<MemberRole>('cashier');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    // الباسورد المولّد: بيتعرض مرة واحدة بعد الإنشاء وخلاص.
    const [fresh, setFresh] = useState<{ email: string; password: string } | null>(null);
    // المحاولة الحالية: نفس الباسورد بيتستخدم في الإعادة، لأن الحساب اللي اتعمل
    // على السيرفر مفتاحه هو الباسورد ده — توليد واحد جديد بيحرق الإيميل.
    const [attempt, setAttempt] = useState<{ email: string; password: string; displayName: string; phone: string; role: MemberRole } | null>(null);
    const [newPassword, setNewPassword] = useState('');
    const [currentPassword, setCurrentPassword] = useState('');
    const [round, setRound] = useState(0);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(linked);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        void (async () => {
            const answer = await listShopMembers(session, shopId);
            if (!alive) return;
            if ('error' in answer) {
                setProblem(answer.error);
                setMembers([]);
                return;
            }
            setProblem('');
            setMembers(answer.members);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, round]);

    async function addCashier(retry?: { email: string; password: string; displayName: string; phone: string; role: MemberRole }) {
        if (!session || !shopId || busy) return;
        const plan = retry || { email: email.trim(), password: generatePassword(12), displayName: name.trim(), phone: phone.trim(), role };
        if (plan.displayName.length < 2) {
            setResult({ ok: false, text: w('member.err.name', 'اكتب اسم الكاشير.') });
            return;
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(plan.email)) {
            setResult({ ok: false, text: w('member.err.email', 'اكتب إيميل صح.') });
            return;
        }
        setBusy(true);
        const answer = await createCashierAccount(session, shopId, {
            email: plan.email,
            password: plan.password,
            displayName: plan.displayName,
            role: plan.role,
            phone: plan.phone || undefined,
        });
        setBusy(false);
        if (answer.ok === false) {
            // الحساب ممكن يكون اتعمل فعلًا قبل الرفض: الباسورد بيتعرض عشان
            // صاحب المحل يكمّل بنفس الحساب بدل ما يعمل واحد تاني ويحرق الإيميل.
            setAttempt(answer.account ? { ...plan } : null);
            setResult({ ok: false, text: answer.error });
            return;
        }
        setAttempt(null);
        setFresh({ email: plan.email, password: plan.password });
        setResult({ ok: true, text: w('member.added', 'الحساب اتعمل، والباسورد تحت — اعرضه مرة واحدة وسلّمه للكاشير.') });
        setName('');
        setEmail('');
        setPhone('');
        setRound((value) => value + 1);
    }

    async function changeOwn() {
        if (!session || busy) return;
        if (!currentPassword) {
            setResult({ ok: false, text: w('member.err.current', 'اكتب كلمة السر الحالية الأول.') });
            return;
        }
        if (newPassword.length < 8) {
            setResult({ ok: false, text: w('member.err.password', 'الباسورد لازم ٨ حروف على الأقل.') });
            return;
        }
        setBusy(true);
        const answer = await changeServerPassword(session, currentPassword, newPassword);
        setBusy(false);
        if (!answer.ok) {
            setResult({ ok: false, text: (answer as { ok: false; error: string }).error });
            return;
        }
        setNewPassword('');
        setCurrentPassword('');
        setResult({ ok: true, text: w('member.password.done', 'الباسورد اتغير.') });
    }

    if (!session || !shopId) {
        return (
            <Panel title={w('member.title', 'حسابات المحل')} sub={w('member.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('member.needsServerNote', 'من غير حساب المحل مفيش أعضاء.')}</p>
            </Panel>
        );
    }

    const roleWord = (value: string) => (value === 'owner' ? w('member.role.owner', 'صاحب المحل') : w('member.role.cashier', 'كاشير'));
    const seen = (at: number | null): string => {
        if (!at) return '—';
        const today = new Date();
        const then = new Date(at);
        if (today.toDateString() === then.toDateString()) return w('member.today', 'النهاردة');
        const yesterday = new Date(today.getTime() - 86400000);
        if (yesterday.toDateString() === then.toDateString()) return w('member.yesterday', 'امبارح');
        return day(at);
    };

    return (
        <Panel title={w('member.title', 'حسابات المحل')} sub={w('member.sub', 'مين بيدخل على المحل ده، وبإيه. الكاشير بيشوف محلّه بس.')}>
            {problem ? <p className="nq-note is-err">{problem}</p> : null}

            <ul className="nq-list">
                {(members || []).map((row) => (
                    <li key={row.id}>
                        <span>
                            {row.displayName || '—'} · {row.email || '—'} · {roleWord(row.role)}
                        </span>
                        <b>
                            {row.joinedAt ? `${w('member.joined', 'من')} ${day(row.joinedAt)}` : '—'}
                            {' · '}
                            {seen(row.lastSeenAt)}
                        </b>
                    </li>
                ))}
            </ul>
            {members && members.length === 0 ? <p className="nq-sub">{w('member.empty', 'مفيش أعضاء على المحل ده لسه.')}</p> : null}

            <div className="nq-quick">
                <p className="nq-label">{w('member.add.title', 'إضافة كاشير')}</p>
                <Field label={w('member.add.name', 'الاسم')} value={name} onChange={setName} placeholder={w('member.add.name_placeholder', 'منى')} />
                <Field label={w('member.add.email', 'الإيميل')} value={email} onChange={setEmail} placeholder="cashier@shop.com" />
                <Field label={w('member.add.phone', 'الموبايل (اختياري)')} value={phone} onChange={setPhone} inputMode="tel" placeholder="01000000002" />
                <div className="nq-chips">
                    {(['cashier', 'owner'] as MemberRole[]).map((id) => (
                        <button key={id} type="button" className={role === id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setRole(id)}>
                            {roleWord(id)}
                        </button>
                    ))}
                </div>
                <div className="nq-act">
                    <Btn onClick={() => void addCashier()} disabled={busy}>{busy ? w('member.add.busy', 'بيعمل الحساب…') : w('member.add.action', 'اعمل الحساب')}</Btn>
                </div>
                <p className="nq-fine">
                    {w('member.add.note', 'الباسورد بيتولّد هنا وبيتعرض مرة واحدة. مفيش إعادة تعيين من عند صاحب المحل: لو الكاشير نسي باسوره، اعمل حساب جديد بإيميل تاني، أو خليه هو يغيّره من حسابه.')}
                </p>
            </div>

            {attempt ? (
                <div className="nq-quick">
                    <p className="nq-label">{w('member.retry.title', 'الإيميل ده بقى متسجل — كمّل الإضافة بنفس الباسورد')}</p>
                    <ul className="nq-list">
                        <li><span>{w('member.add.email', 'الإيميل')}</span><b>{attempt.email}</b></li>
                        <li><span>{w('member.fresh.password', 'الباسورد')}</span><b>{attempt.password}</b></li>
                    </ul>
                    <div className="nq-act nq-act-row">
                        <Btn small onClick={() => void addCashier(attempt)} disabled={busy}>
                            {busy ? w('member.add.busy', 'بيعمل الحساب…') : w('member.retry.action', 'كمّل الإضافة')}
                        </Btn>
                        <Btn
                            small
                            kind="ghost"
                            onClick={() => {
                                void navigator.clipboard.writeText(`${attempt.email} / ${attempt.password}`).catch(() => undefined);
                            }}
                        >
                            {w('member.fresh.copy', 'انسخ الإيميل والباسورد')}
                        </Btn>
                    </div>
                    <p className="nq-fine">
                        {w('member.retry.warn', 'لو قفلت الشاشة، الحساب بيفضل موجود بالإيميل ده — لازم تكمّل بنفس الباسورد اللي فوق، مش بواحد جديد.')}
                    </p>
                </div>
            ) : null}
            {fresh ? (
                <div className="nq-quick">
                    <p className="nq-label">{w('member.fresh.title', 'الباسورد — بيتعرض مرة واحدة بس')}</p>
                    <ul className="nq-list">
                        <li><span>{w('member.add.email', 'الإيميل')}</span><b>{fresh.email}</b></li>
                        <li><span>{w('member.fresh.password', 'الباسورد')}</span><b>{fresh.password}</b></li>
                    </ul>
                    <div className="nq-act nq-act-row">
                        <Btn
                            small
                            kind="ghost"
                            onClick={() => {
                                void navigator.clipboard.writeText(`${fresh.email} / ${fresh.password}`).catch(() => undefined);
                            }}
                        >
                            {w('member.fresh.copy', 'انسخ الإيميل والباسورد')}
                        </Btn>
                        <Btn small kind="ghost" onClick={() => setFresh(null)}>{w('member.fresh.hide', 'شيله من الشاشة')}</Btn>
                    </div>
                    <p className="nq-fine">{w('member.fresh.warn', 'سلّمه للكاشير دلوقتي. بعد ما تقفل الشاشة مش هيتعرض تاني.')}</p>
                </div>
            ) : null}
            <Note result={result} />

            <div className="nq-quick">
                <p className="nq-label">{w('member.password.title', 'غيّر باسوردك')}</p>
                <Field label={w('member.password.current', 'كلمة السر الحالية')} value={currentPassword} onChange={setCurrentPassword} type="password" placeholder="••••••••" autoComplete="current-password" />
                <Field label={w('member.password.new', 'الباسورد الجديد')} value={newPassword} onChange={setNewPassword} type="password" placeholder="••••••••" />
                <div className="nq-act">
                    <Btn kind="ghost" small onClick={() => void changeOwn()} disabled={busy}>{w('member.password.action', 'غيّر الباسورد')}</Btn>
                </div>
            </div>
        </Panel>
    );
}
