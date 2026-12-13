import React, { useState } from 'react';
import { Callout } from './kit';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64, verifyPassword } from './lib/hash';
import { useLang } from './lib/lang';
import { passwordIssue, roleLabel } from './lib/model';
import type { Account } from './lib/model';

type Props = {
    account: Account;
    reason: 'first' | 'reset' | 'manual';
    onDone: (salt: string, iter: number, hash: string) => void;
    onCancel?: () => void;
};

// The screen between a password somebody else chose and the shop. It is shown
// on the first entry after the developer opens a branch or resets an account,
// and it is also where anyone changes their own password later.
//
// The new password is hashed here, in the page. Nothing is sent anywhere, and
// nobody — not the developer, not the owner — can read it back after this.
export function ChangePassword({ account, reason, onDone, onCancel }: Props) {
    const { t } = useLang();
    const [password, setPassword] = useState('');
    const [repeat, setRepeat] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    const title = reason === 'manual' ? t('passwd.title.change', 'تغيير كلمة السر') : t('passwd.title.choose', 'اختار كلمة سر جديدة');
    const sub =
        reason === 'first'
            ? t('passwd.sub.first', 'كلمة السر اللي دخلت بيها عملها لك حد تاني. اختار واحدة تعرفها إنت بس — بعد كده محدش يشوفها، ولا مبرمج المشروع.')
            : reason === 'reset'
              ? t('passwd.sub.reset', 'كلمة السر دي ات عملت من جديد. اختار واحدة بتاعتك إنت قبل ما تكمل.')
              : t('passwd.sub.manual', 'كلمة السر القديمة هتبقى مش شغالة بعد الحفظ.');

    async function save() {
        if (busy) return;
        const issue = passwordIssue(password, repeat);
        if (issue) {
            setResult({ ok: false, text: issue });
            return;
        }
        setBusy(true);
        const same = await verifyPassword(password, account);
        if (same) {
            setBusy(false);
            setResult({ ok: false, text: t('passwd.err.same', 'دي نفس كلمة السر القديمة. اختار واحدة مختلفة.') });
            return;
        }
        const salt = randomSaltB64();
        const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
        setBusy(false);
        onDone(salt, PBKDF2_ITERATIONS, hash);
    }

    return (
        <Panel title={title} sub={sub}>
            <ul className="nq-list">
                <li>
                    <span>{t('passwd.account', 'الحساب')}</span>
                    <b>
                        {account.name} · {roleLabel(account.role)}
                    </b>
                </li>
                <li>
                    <span>{t('passwd.phone', 'الموبايل')}</span>
                    <b>{account.phone}</b>
                </li>
            </ul>

            <Field label={t('passwd.field.new', 'كلمة السر الجديدة')} value={password} onChange={setPassword} type="password" autoComplete="new-password" hint={t('passwd.field.new.hint', '٨ حروف أو أرقام على الأقل، وفيها حرف ورقم.')} />
            <Field label={t('passwd.field.repeat', 'كرر كلمة السر')} value={repeat} onChange={setRepeat} type="password" autoComplete="new-password" onEnter={() => { void save(); }} />

            <div className="nq-act nq-act-row">
                <Btn onClick={() => { void save(); }} disabled={busy}>
                    {busy ? t('passwd.busy', 'بيتحفظ…') : t('passwd.save', 'احفظ وادخل')}
                </Btn>
                {onCancel ? (
                    <Btn kind="ghost" onClick={onCancel}>
                        {t('passwd.exit', 'خروج')}
                    </Btn>
                ) : null}
            </div>
            <Note result={result} />

            <Callout title={t('passwd.why.title', 'ليه ده إجباري')} tone="note">
                <p className="nq-callout-p">{t('passwd.why.p1', 'كلمة السر المبدئية بتبقى معروفة عند اللي عملها. أول ما تغيّرها، تبقى لوحدك — والبرنامج بيحفظها مشفرة، فمحدش يقدر يقراها ولا يبعتلك هي.')}</p>
                <p className="nq-callout-p">{t('passwd.why.p2', 'لو نسيتها، مبرمج المشروع بيعمل ريست لكلمة سر جديدة، وإنت بتغيّرها تاني أول ما تدخل.')}</p>
            </Callout>
        </Panel>
    );
}
