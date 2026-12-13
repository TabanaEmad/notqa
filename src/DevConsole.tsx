import React, { useMemo, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { ReportBar } from './ReportBar';
import { branchesDoc } from './lib/docs';
import { normalizePhone, roleLabel, validPhone, waLink } from './lib/model';
import type { Account, Branch } from './lib/model';

export const APP_URL = 'https://tabanaemad.github.io/notqa/';

type NewBranch = { name: string; area: string; ownerName: string; ownerPhone: string; cashierName: string; cashierPhone: string };

type Props = {
    me: Account;
    accounts: Account[];
    branches: Branch[];
    onCreate: (input: NewBranch) => Promise<{ ok: boolean; text: string; ownerPassword?: string; cashierPassword?: string }>;
    onReset: (accountId: string) => Promise<{ ok: boolean; text: string; password?: string; account?: Account }>;
    onEnter: (branchId: string) => void;
    onLogout: () => void;
};

type Handed = { branch: string; name: string; phone: string; password: string; role: string };

// The developer's own screen. It is not a shop: it is the list of shops he runs,
// the accounts inside each one, and the two things only he can do — open a branch
// with its first passwords, and reset one when an owner forgets it.
export function DevConsole({ me, accounts, branches, onCreate, onReset, onEnter, onLogout }: Props) {
    const [tab, setTab] = useState<'branches' | 'new'>('branches');
    const [form, setForm] = useState<NewBranch>({ name: '', area: '', ownerName: '', ownerPhone: '', cashierName: '', cashierPhone: '' });
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);
    const [handed, setHanded] = useState<Handed[]>([]);
    const [confirmReset, setConfirmReset] = useState<string | null>(null);
    const [errors, setErrors] = useState<Record<string, string>>({});

    const rows = useMemo(
        () =>
            branches.map((branch) => {
                const owner = accounts.find((account) => account.shopId === branch.id && account.role === 'owner');
                const cashier = accounts.find((account) => account.shopId === branch.id && account.role === 'cashier');
                return { branch, owner, cashier };
            }),
        [branches, accounts],
    );

    const waiting = accounts.filter((account) => account.mustChange).length;

    const doc = useMemo(
        () =>
            branchesDoc(
                rows.map((row) => ({
                    name: row.branch.name,
                    area: row.branch.area,
                    owner: row.owner ? `${row.owner.name} · ${row.owner.phone}` : 'مفيش',
                    phone: row.owner ? row.owner.phone : '',
                    cashier: row.cashier ? `${row.cashier.name} · ${row.cashier.phone}` : 'مفيش',
                    state: row.owner ? (row.owner.mustChange ? 'باسورد مبدئي' : 'باسورد شخصي') : '—',
                })),
            ),
        [rows, branches],
    );

    function set<K extends keyof NewBranch>(key: K, value: string) {
        const next = { ...form, [key]: value };
        setForm(next);
        // The message appears as soon as what was typed is wrong, not only when
        // the button is pressed.
        const found = check(next);
        setErrors((current) => {
            const copy = { ...current };
            if (found[key]) copy[key] = found[key];
            else delete copy[key];
            return copy;
        });
    }

    // Every field says what is wrong under itself, and the button stays disabled
    // until the required ones are filled. No alert boxes.
    function check(source: NewBranch): Record<string, string> {
        const next: Record<string, string> = {};
        if (!source.name.trim()) next.name = 'اكتب اسم الفرع.';
        if (!source.ownerName.trim()) next.ownerName = 'اكتب اسم صاحب المحل.';
        if (source.ownerPhone && !validPhone(source.ownerPhone)) next.ownerPhone = 'رقم مصري صح، زي 01012345678.';
        else if (validPhone(source.ownerPhone) && accounts.some((account) => account.phone === normalizePhone(source.ownerPhone))) next.ownerPhone = 'الرقم ده متسجل على حساب تاني.';
        if (source.cashierName.trim() && source.cashierPhone && !validPhone(source.cashierPhone)) next.cashierPhone = 'رقم الكاشير مش مظبوط.';
        else if (source.cashierName.trim() && validPhone(source.cashierPhone) && accounts.some((account) => account.phone === normalizePhone(source.cashierPhone))) {
            next.cashierPhone = 'رقم الكاشير متسجل على حساب تاني.';
        }
        return next;
    }

    const formReady = Boolean(form.name.trim() && form.ownerName.trim() && validPhone(form.ownerPhone) && (!form.cashierName.trim() || validPhone(form.cashierPhone)));

    async function create() {
        if (busy) return;
        const found = check(form);
        setErrors(found);
        if (Object.keys(found).length) return;
        setBusy(true);
        const done = await onCreate(form);
        setBusy(false);
        setResult(done);
        if (done.ok) {
            const fresh: Handed[] = [];
            if (done.ownerPassword) fresh.push({ branch: form.name.trim(), name: form.ownerName.trim(), phone: normalizePhone(form.ownerPhone), password: done.ownerPassword, role: 'صاحب المحل' });
            if (done.cashierPassword && form.cashierName.trim()) {
                fresh.push({ branch: form.name.trim(), name: form.cashierName.trim(), phone: normalizePhone(form.cashierPhone), password: done.cashierPassword, role: 'كاشير' });
            }
            setHanded(fresh);
            setForm({ name: '', area: '', ownerName: '', ownerPhone: '', cashierName: '', cashierPhone: '' });
            setTab('branches');
        }
    }

    async function reset(account: Account, branchName: string) {
        setBusy(true);
        const done = await onReset(account.id);
        setBusy(false);
        setConfirmReset(null);
        setResult(done.ok ? null : done);
        if (done.ok && done.password) {
            setHanded([{ branch: branchName, name: account.name, phone: account.phone, password: done.password, role: roleLabel(account.role) }]);
        }
    }

    function messageFor(item: Handed): string {
        return [
            `أهلاً ${item.name}، حسابك في نقطة — فرع ${item.branch} جاهز.`,
            `ادخل من ${APP_URL}`,
            `الموبايل: ${item.phone}`,
            `كلمة السر: ${item.password}`,
            'أول ما تدخل هتختار كلمة سر جديدة بتاعتك، ومحدش هيشوفها بعد كده.',
        ].join('\n');
    }

    return (
        <>
            <div className="nq-bar nq-bar-top">
                <div>
                    <p className="nq-name">فروع نقطة</p>
                    <p className="nq-sub">
                        {me.name} · {roleLabel(me.role)}
                    </p>
                </div>
                <Btn kind="ghost" small onClick={onLogout}>
                    خروج
                </Btn>
            </div>

            <div className="nq-kpis">
                <Kpi value={branches.length} label="فرع" />
                <Kpi value={rows.filter((row) => row.owner).length} label="فيه صاحب محل" />
                <Kpi value={rows.filter((row) => row.cashier).length} label="فيه كاشير" />
                <Kpi value={waiting} label="مستني تغيير باسورد" />
            </div>

            <ReportBar doc={doc} note="قايمة الفروع والأرقام، ملف Excel أو ورقة." />

            <div className="nq-switch" role="tablist" aria-label="الفروع">
                <button type="button" role="tab" aria-selected={tab === 'branches'} className={tab === 'branches' ? 'is-on' : ''} onClick={() => setTab('branches')}>
                    الفروع
                </button>
                <button type="button" role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'is-on' : ''} onClick={() => setTab('new')}>
                    فرع جديد
                </button>
            </div>

            {handed.length ? (
                <Panel title="كلمات السر اللي هتتسلم" sub="بتظهر هنا مرة واحدة. ابعتها لصاحبها، أو انسخها. البرنامج مش بيقدر يعرضها تاني — اللي بيحفظه نسخة مشفرة.">
                    {handed.map((item) => (
                        <div className="nq-hand" key={`${item.phone}-${item.password}`}>
                            <p className="nq-hand-top">
                                <b>{item.name}</b> · {item.role} · {item.branch}
                            </p>
                            <p className="nq-hand-line">
                                الموبايل <bdi>{item.phone}</bdi> — كلمة السر <bdi className="nq-hand-pass">{item.password}</bdi>
                            </p>
                            <div className="nq-act nq-act-row">
                                <CopyButton text={`الموبايل: ${item.phone}\nكلمة السر: ${item.password}\n${APP_URL}`} label="انسخ" />
                                <a className="nq-btn is-ghost is-small" href={waLink(item.phone, messageFor(item))} target="_blank" rel="noreferrer">
                                    ابعت على واتساب
                                </a>
                            </div>
                        </div>
                    ))}
                    <Callout title="مفيش رسايل تلقائية" tone="warning">
                        <p className="nq-callout-p">المشروع مش موصول ببوابة SMS، فمفيش رسالة بتروح لوحدها. الرقم بيظهر هنا، وإنت اللي بتبعته على واتساب أو بتقوله في التليفون.</p>
                    </Callout>
                    <div className="nq-act">
                        <Btn kind="ghost" small onClick={() => setHanded([])}>
                            تمام، شفتهم
                        </Btn>
                    </div>
                </Panel>
            ) : null}

            <Note result={result} />

            {tab === 'new' ? (
                <Panel title="فرع جديد" sub="الفرع بيبدأ ببيانات فاضية، بيه صاحب محل وكاشير (لو عايز). كلمات السر بتتولد هنا وبتتسلم إنت.">
                    <Field label="اسم الفرع / المحل" value={form.name} onChange={(value) => set('name', value)} placeholder="مثال: موبايلات النخلة — فرع طنطا" error={errors.name} />
                    <Field label="المنطقة" value={form.area} onChange={(value) => set('area', value)} placeholder="مثال: طنطا، الغربية" />
                    <Field label="اسم صاحب المحل" value={form.ownerName} onChange={(value) => set('ownerName', value)} placeholder="اسمه زي ما هيظهر في البرنامج" error={errors.ownerName} />
                    <Field label="موبايل صاحب المحل" value={form.ownerPhone} onChange={(value) => set('ownerPhone', value)} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" hint="هو اللي هيدخل بيه، ورقمه اللي هيوصله الريست." error={errors.ownerPhone} />
                    <Field label="اسم الكاشير (اختياري)" value={form.cashierName} onChange={(value) => set('cashierName', value)} placeholder="سيبه فاضي لو لسه" />
                    <Field label="موبايل الكاشير" value={form.cashierPhone} onChange={(value) => set('cashierPhone', value)} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" error={errors.cashierPhone} />
                    <div className="nq-act">
                        <Btn onClick={() => { void create(); }} disabled={busy || !formReady}>
                            {busy ? 'بيعمل الفرع…' : 'اعمل الفرع وطلّع كلمات السر'}
                        </Btn>
                    </div>
                </Panel>
            ) : null}

            {tab === 'branches' ? (
                rows.length === 0 ? (
                    <Panel title="مفيش فروع لسه" sub="اعمل أول فرع من تاب «فرع جديد».">
                        <div className="nq-act">
                            <Btn onClick={() => setTab('new')}>اعمل فرع</Btn>
                        </div>
                    </Panel>
                ) : (
                    rows.map((row) => (
                        <Panel key={row.branch.id} title={row.branch.name} sub={`${row.branch.area || 'من غير منطقة'} · اتعمل ${new Date(row.branch.createdAt).toLocaleDateString('ar-EG-u-nu-latn')}`}>
                            <ul className="nq-list">
                                <li>
                                    <span>صاحب المحل</span>
                                    <b>{row.owner ? `${row.owner.name} · ${row.owner.phone}` : 'مفيش حساب'}</b>
                                </li>
                                <li>
                                    <span>حالة كلمة السر</span>
                                    <b className={row.owner && row.owner.mustChange ? 'is-out' : ''}>
                                        {row.owner ? (row.owner.mustChange ? 'لسه الباسورد المبدئي' : 'غيّرها بنفسه') : '—'}
                                    </b>
                                </li>
                                <li>
                                    <span>الكاشير</span>
                                    <b>{row.cashier ? `${row.cashier.name} · ${row.cashier.phone}` : 'مفيش'}</b>
                                </li>
                            </ul>

                            <div className="nq-act nq-act-row">
                                <Btn onClick={() => onEnter(row.branch.id)}>ادخل الفرع (دعم)</Btn>
                                {row.owner ? (
                                    confirmReset === row.owner.id ? (
                                        <>
                                            <Btn kind="ghost" onClick={() => { void reset(row.owner as Account, row.branch.name); }} disabled={busy}>
                                                أيوه، اعمل ريست
                                            </Btn>
                                            <Btn kind="ghost" onClick={() => setConfirmReset(null)}>
                                                إلغاء
                                            </Btn>
                                        </>
                                    ) : (
                                        <Btn kind="ghost" onClick={() => setConfirmReset(row.owner.id)}>
                                            ريست لباسورد صاحب المحل
                                        </Btn>
                                    )
                                ) : null}
                                {row.cashier ? (
                                    confirmReset === row.cashier.id ? (
                                        <>
                                            <Btn kind="ghost" onClick={() => { void reset(row.cashier as Account, row.branch.name); }} disabled={busy}>
                                                أيوه، اعمل ريست للكاشير
                                            </Btn>
                                            <Btn kind="ghost" onClick={() => setConfirmReset(null)}>
                                                إلغاء
                                            </Btn>
                                        </>
                                    ) : (
                                        <Btn kind="ghost" onClick={() => setConfirmReset(row.cashier.id)}>
                                            ريست لباسورد الكاشير
                                        </Btn>
                                    )
                                ) : null}
                            </div>
                            {confirmReset === (row.owner ? row.owner.id : '') || (row.cashier && confirmReset === row.cashier.id) ? (
                                <p className="nq-fine">
                                    الريست بيعمل كلمة سر جديدة ويظهرها لك مرة واحدة. صاحبها بيغيّرها أول ما يدخل، وإنت مش بتشوف اللي بيختارها هو.
                                </p>
                            ) : null}
                        </Panel>
                    ))
                )
            ) : null}

            <Panel title="اللي بيشتغل على الجهاز، واللي محتاج سيرفر" sub="مكتوب صريح، عشان محدش يبني على حاجة مش موجودة.">
                <ul className="nq-list">
                    <li>
                        <span>الفروع والحسابات والأدوار على الجهاز ده</span>
                        <b>شغال</b>
                    </li>
                    <li>
                        <span>كلمة السر مشفرة ومحدش يقراها</span>
                        <b>شغال</b>
                    </li>
                    <li>
                        <span>كل فرع ببياناته لوحده، ومحدش يشوف فرع التاني</span>
                        <b>شغال على الجهاز ده</b>
                    </li>
                    <li>
                        <span>صاحب محل على موبايله هو، بتفاصيله</span>
                        <b>محتاج سيرفر</b>
                    </li>
                    <li>
                        <span>إنك تفتح فرع من جهازك وتشوف حركته النهاردة</span>
                        <b>محتاج سيرفر</b>
                    </li>
                </ul>
                <p className="nq-fine">
                    الحسابات بتتخزن في المتصفح اللي بيفتح الصفحة. يعني الفروع اللي بتعملها هنا بتشتغل على الجهاز ده؛ لو صاحب المحل فتح اللينك على موبايله، مش هيلاقي حسابه. الخطوة اللي بعدها هي Supabase: الحسابات والبيانات على السيرفر، وكل محل مقفول على أصحابه.
                </p>
            </Panel>
        </>
    );
}
