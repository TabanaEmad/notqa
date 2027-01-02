import React, { useState } from 'react';
import { Callout } from './kit';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { changeServerPassword, liveSession } from './lib/supabase';
import { useLang } from './lib/lang';

// أول دخول بحساب سيرفر عملها حد تاني: الشاشة دي بتمنع أي حاجة تانية لحد ما
// صاحب الحساب يختار كلمة سر بتاعته. الباسورد بيتغيّر على السيرفر نفسه
// (`/auth/v1/user`) والعلم اللي جابه هنا بيرتفع في نفس النداء، فالحساب بيفضل
// بكلمة السر الجديدة على أي جهاز يدخل منه بعد كده.
export function ServerChangePassword({ email, onDone }: { email: string; onDone: () => void }) {
    const { t } = useLang();
    // كلمة السر اللي الحساب شغال بيها دلوقتي — هي اللي حد تاني اختارها له.
    // السيرفر بيتحقق منها، فالشاشة بتطلبها من الأول بدل ما تفاجئه برسالة خطأ.
    const [current, setCurrent] = useState('');
    const [password, setPassword] = useState('');
    const [repeat, setRepeat] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    async function save() {
        if (busy) return;
        if (!current) {
            setResult({ ok: false, text: t('passwd.err.current_empty', 'اكتب كلمة السر الحالية الأول.') });
            return;
        }
        if (password.length < 8) {
            setResult({ ok: false, text: t('passwd.err.short', 'كلمة السر ٨ حروف على الأقل.') });
            return;
        }
        if (password !== repeat) {
            setResult({ ok: false, text: t('passwd.err.repeat', 'الكلمتين مش زي بعض.') });
            return;
        }
        setBusy(true);
        const session = await liveSession();
        if (!session) {
            setBusy(false);
            setResult({ ok: false, text: t('passwd.err.no_session', 'الجلسة خلصت. سجّل دخول تاني.') });
            return;
        }
        const answer = await changeServerPassword(session, current, password);
        setBusy(false);
        if ('error' in answer) {
            setResult({ ok: false, text: answer.error });
            return;
        }
        setResult({ ok: true, text: t('passwd.ok', 'اتغيّرت. الحساب بقى بكلمة السر دي.') });
        window.setTimeout(onDone, 600);
    }

    return (
        <Panel
            title={t('passwd.server.title', 'اختار كلمة سر بتاعتك')}
            sub={t('passwd.server.sub', 'الحساب ده اتعمل بكلمة سر اختارها حد تاني. قبل أي شاشة تانية، اختار واحدة تعرفها إنت بس.')}
        >
            <p className="nq-fine">{email}</p>
            <Field
                label={t('passwd.field.current', 'كلمة السر الحالية')}
                value={current}
                onChange={setCurrent}
                type="password"
                placeholder="••••••••"
                autoComplete="current-password"
            />
            <Field label={t('passwd.field.new', 'كلمة السر الجديدة')} value={password} onChange={setPassword} type="password" placeholder="••••••••" />
            <Field label={t('passwd.field.repeat', 'اكتبها تاني')} value={repeat} onChange={setRepeat} type="password" placeholder="••••••••" />
            <div className="nq-act nq-act-row">
                <Btn onClick={save} disabled={busy}>
                    {busy ? t('passwd.saving', 'بيتحفظ…') : t('passwd.save', 'احفظ وكمّل')}
                </Btn>
            </div>
            <Note result={result} />
            <Callout title={t('passwd.why.title', 'ليه؟')} tone="note">
                <p className="nq-callout-p">
                    {t('passwd.why.body', 'كلمة السر اللي حد تاني يعرفها مش بتحمي فلوس المحل. بعد ما تغيّرها، محدش — ولا اللي عمل الحساب — يقدر يدخل بيه.')}
                </p>
            </Callout>
        </Panel>
    );
}
