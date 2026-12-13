import React, { useMemo, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { activeLang, num, translate } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { ReportBar } from './ReportBar';
import { branchesDoc } from './lib/docs';
import { normalizePhone, roleLabel, validPhone, waLink } from './lib/model';
import type { Account, Branch } from './lib/model';

export const APP_URL = 'https://tabanaemad.github.io/notqa/';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(at));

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
                    owner: row.owner ? `${row.owner.name} · ${row.owner.phone}` : tr('dev.branch.none', 'مفيش'),
                    phone: row.owner ? row.owner.phone : '',
                    cashier: row.cashier ? `${row.cashier.name} · ${row.cashier.phone}` : tr('dev.branch.none', 'مفيش'),
                    state: row.owner ? (row.owner.mustChange ? tr('dev.branch.still_initial', 'باسورد مبدئي') : tr('dev.branch.changed_own', 'باسورد شخصي')) : '—',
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
        if (!source.name.trim()) next.name = tr('dev.error.branch_name', 'اكتب اسم الفرع.');
        if (!source.ownerName.trim()) next.ownerName = tr('dev.error.owner_name', 'اكتب اسم صاحب المحل.');
        if (source.ownerPhone && !validPhone(source.ownerPhone)) next.ownerPhone = tr('dev.error.phone', 'رقم مصري صح، زي 01012345678.');
        else if (validPhone(source.ownerPhone) && accounts.some((account) => account.phone === normalizePhone(source.ownerPhone))) next.ownerPhone = tr('dev.error.phone_taken', 'الرقم ده متسجل على حساب تاني.');
        if (source.cashierName.trim() && source.cashierPhone && !validPhone(source.cashierPhone)) next.cashierPhone = tr('dev.error.cashier_phone', 'رقم الكاشير مش مظبوط.');
        else if (source.cashierName.trim() && validPhone(source.cashierPhone) && accounts.some((account) => account.phone === normalizePhone(source.cashierPhone))) {
            next.cashierPhone = tr('dev.error.cashier_taken', 'رقم الكاشير متسجل على حساب تاني.');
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
            if (done.ownerPassword) fresh.push({ branch: form.name.trim(), name: form.ownerName.trim(), phone: normalizePhone(form.ownerPhone), password: done.ownerPassword, role: tr('dev.branch.owner', 'صاحب المحل') });
            if (done.cashierPassword && form.cashierName.trim()) {
                fresh.push({ branch: form.name.trim(), name: form.cashierName.trim(), phone: normalizePhone(form.cashierPhone), password: done.cashierPassword, role: tr('dev.branch.cashier', 'كاشير') });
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
            setHanded([{ branch: branchName, name: account.name, phone: account.phone, password: done.password, role: account.role === 'owner' ? tr('dev.branch.owner', 'صاحب المحل') : account.role === 'cashier' ? tr('dev.branch.cashier', 'كاشير') : roleLabel(account.role) }]);
        }
    }

    function messageFor(item: Handed): string {
        return [
            tr('dev.hand.greeting', `أهلاً ${item.name}، حسابك في نقطة — فرع ${item.branch} جاهز.`, { name: item.name, branch: item.branch }),
            tr('dev.hand.sign_in_at', `ادخل من ${APP_URL}`, { url: APP_URL }),
            tr('dev.hand.phone_line', `الموبايل: ${item.phone}`, { phone: item.phone }),
            tr('dev.hand.password_line', `كلمة السر: ${item.password}`, { password: item.password }),
            tr('dev.hand.first_time', 'أول ما تدخل هتختار كلمة سر جديدة بتاعتك، ومحدش هيشوفها بعد كده.'),
        ].join('\n');
    }

    return (
        <>
            <div className="nq-bar nq-bar-top">
                <div>
                    <p className="nq-name">{tr('dev.title', 'فروع نقطة')}</p>
                    <p className="nq-sub">
                        {me.name} · {roleLabel(me.role)}
                    </p>
                </div>
                <Btn kind="ghost" small onClick={onLogout}>
                    {tr('dev.sign_out', 'خروج')}
                </Btn>
            </div>

            <div className="nq-kpis">
                <Kpi value={branches.length} label={tr('dev.kpi.branch', 'فرع')} />
                <Kpi value={rows.filter((row) => row.owner).length} label={tr('dev.kpi.has_owner', 'فيه صاحب محل')} />
                <Kpi value={rows.filter((row) => row.cashier).length} label={tr('dev.kpi.has_cashier', 'فيه كاشير')} />
                <Kpi value={waiting} label={tr('dev.kpi.waiting_password', 'مستني تغيير باسورد')} />
            </div>

            <ReportBar doc={doc} note={tr('dev.reportbar', 'قايمة الفروع والأرقام، ملف Excel أو ورقة.')} />

            <div className="nq-switch" role="tablist" aria-label={tr('dev.tabs.label', 'الفروع')}>
                <button type="button" role="tab" aria-selected={tab === 'branches'} className={tab === 'branches' ? 'is-on' : ''} onClick={() => setTab('branches')}>
                    {tr('dev.tab.branches', 'الفروع')}
                </button>
                <button type="button" role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'is-on' : ''} onClick={() => setTab('new')}>
                    {tr('dev.tab.new', 'فرع جديد')}
                </button>
            </div>

            {handed.length ? (
                <Panel title={tr('dev.handed.title', 'كلمات السر اللي هتتسلم')} sub={tr('dev.handed.sub', 'بتظهر هنا مرة واحدة. ابعتها لصاحبها، أو انسخها. البرنامج مش بيقدر يعرضها تاني — اللي بيحفظه نسخة مشفرة.')}>
                    {handed.map((item) => (
                        <div className="nq-hand" key={`${item.phone}-${item.password}`}>
                            <p className="nq-hand-top">
                                <b>{item.name}</b> · {item.role} · {item.branch}
                            </p>
                            <p className="nq-hand-line">
                                {tr('dev.handed.line', `الموبايل ${item.phone} — كلمة السر ${item.password}`, { phone: item.phone, password: item.password })}
                            </p>
                            <div className="nq-act nq-act-row">
                                <CopyButton text={tr('dev.handed.copy_text', `الموبايل: ${item.phone}\nكلمة السر: ${item.password}\n${APP_URL}`, { phone: item.phone, password: item.password, url: APP_URL })} label={tr('dev.handed.copy', 'انسخ')} />
                                <a className="nq-btn is-ghost is-small" href={waLink(item.phone, messageFor(item))} target="_blank" rel="noreferrer">
                                    {tr('dev.handed.whatsapp', 'ابعت على واتساب')}
                                </a>
                            </div>
                        </div>
                    ))}
                    <Callout title={tr('dev.handed.callout_title', 'مفيش رسايل تلقائية')} tone="warning">
                        <p className="nq-callout-p">{tr('dev.handed.callout_body', 'المشروع مش موصول ببوابة SMS، فمفيش رسالة بتروح لوحدها. الرقم بيظهر هنا، وإنت اللي بتبعته على واتساب أو بتقوله في التليفون.')}</p>
                    </Callout>
                    <div className="nq-act">
                        <Btn kind="ghost" small onClick={() => setHanded([])}>
                            {tr('dev.handed.done', 'تمام، شفتهم')}
                        </Btn>
                    </div>
                </Panel>
            ) : null}

            <Note result={result} />

            {tab === 'new' ? (
                <Panel title={tr('dev.new.title', 'فرع جديد')} sub={tr('dev.new.sub', 'الفرع بيبدأ ببيانات فاضية، بيه صاحب محل وكاشير (لو عايز). كلمات السر بتتولد هنا وبتتسلم إنت.')}>
                    <Field label={tr('dev.new.name', 'اسم الفرع / المحل')} value={form.name} onChange={(value) => set('name', value)} placeholder={tr('dev.new.name_placeholder', 'مثال: موبايلات النخلة — فرع طنطا')} error={errors.name} />
                    <Field label={tr('dev.new.area', 'المنطقة')} value={form.area} onChange={(value) => set('area', value)} placeholder={tr('dev.new.area_placeholder', 'مثال: طنطا، الغربية')} />
                    <Field label={tr('dev.new.owner_name', 'اسم صاحب المحل')} value={form.ownerName} onChange={(value) => set('ownerName', value)} placeholder={tr('dev.new.owner_name_placeholder', 'اسمه زي ما هيظهر في البرنامج')} error={errors.ownerName} />
                    <Field label={tr('dev.new.owner_phone', 'موبايل صاحب المحل')} value={form.ownerPhone} onChange={(value) => set('ownerPhone', value)} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" hint={tr('dev.new.owner_phone_hint', 'هو اللي هيدخل بيه، ورقمه اللي هيوصله الريست.')} error={errors.ownerPhone} />
                    <Field label={tr('dev.new.cashier_name', 'اسم الكاشير (اختياري)')} value={form.cashierName} onChange={(value) => set('cashierName', value)} placeholder={tr('dev.new.cashier_placeholder', 'سيبه فاضي لو لسه')} />
                    <Field label={tr('dev.new.cashier_phone', 'موبايل الكاشير')} value={form.cashierPhone} onChange={(value) => set('cashierPhone', value)} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" error={errors.cashierPhone} />
                    <div className="nq-act">
                        <Btn onClick={() => { void create(); }} disabled={busy || !formReady}>
                            {busy ? tr('dev.new.creating', 'بيعمل الفرع…') : tr('dev.new.create', 'اعمل الفرع وطلّع كلمات السر')}
                        </Btn>
                    </div>
                </Panel>
            ) : null}

            {tab === 'branches' ? (
                rows.length === 0 ? (
                    <Panel title={tr('dev.empty.title', 'مفيش فروع لسه')} sub={tr('dev.empty.sub', 'اعمل أول فرع من تاب «فرع جديد».')}>
                        <div className="nq-act">
                            <Btn onClick={() => setTab('new')}>{tr('dev.empty.action', 'اعمل فرع')}</Btn>
                        </div>
                    </Panel>
                ) : (
                    rows.map((row) => (
                        <Panel key={row.branch.id} title={row.branch.name} sub={tr('dev.branch.made_on', `${row.branch.area || 'من غير منطقة'} · اتعمل ${dayText(row.branch.createdAt)}`, { area: row.branch.area || tr('dev.branch.no_area', 'من غير منطقة'), date: dayText(row.branch.createdAt) })}>
                            <ul className="nq-list">
                                <li>
                                    <span>{tr('dev.branch.owner', 'صاحب المحل')}</span>
                                    <b>{row.owner ? `${row.owner.name} · ${row.owner.phone}` : tr('dev.branch.no_account', 'مفيش حساب')}</b>
                                </li>
                                <li>
                                    <span>{tr('dev.branch.password_state', 'حالة كلمة السر')}</span>
                                    <b className={row.owner && row.owner.mustChange ? 'is-out' : ''}>
                                        {row.owner ? (row.owner.mustChange ? tr('dev.branch.still_initial', 'لسه الباسورد المبدئي') : tr('dev.branch.changed_own', 'غيّرها بنفسه')) : '—'}
                                    </b>
                                </li>
                                <li>
                                    <span>{tr('dev.branch.cashier', 'الكاشير')}</span>
                                    <b>{row.cashier ? `${row.cashier.name} · ${row.cashier.phone}` : tr('dev.branch.none', 'مفيش')}</b>
                                </li>
                            </ul>

                            <div className="nq-act nq-act-row">
                                <Btn onClick={() => onEnter(row.branch.id)}>{tr('dev.branch.enter', 'ادخل الفرع (دعم)')}</Btn>
                                {row.owner ? (
                                    confirmReset === row.owner.id ? (
                                        <>
                                            <Btn kind="ghost" onClick={() => { void reset(row.owner as Account, row.branch.name); }} disabled={busy}>
                                                {tr('dev.branch.confirm_owner', 'أيوه، اعمل ريست')}
                                            </Btn>
                                            <Btn kind="ghost" onClick={() => setConfirmReset(null)}>
                                                {tr('dev.branch.cancel', 'إلغاء')}
                                            </Btn>
                                        </>
                                    ) : (
                                        <Btn kind="ghost" onClick={() => setConfirmReset(row.owner.id)}>
                                            {tr('dev.branch.reset_owner', 'ريست لباسورد صاحب المحل')}
                                        </Btn>
                                    )
                                ) : null}
                                {row.cashier ? (
                                    confirmReset === row.cashier.id ? (
                                        <>
                                            <Btn kind="ghost" onClick={() => { void reset(row.cashier as Account, row.branch.name); }} disabled={busy}>
                                                {tr('dev.branch.confirm_cashier', 'أيوه، اعمل ريست للكاشير')}
                                            </Btn>
                                            <Btn kind="ghost" onClick={() => setConfirmReset(null)}>
                                                {tr('dev.branch.cancel', 'إلغاء')}
                                            </Btn>
                                        </>
                                    ) : (
                                        <Btn kind="ghost" onClick={() => setConfirmReset(row.cashier.id)}>
                                            {tr('dev.branch.reset_cashier', 'ريست لباسورد الكاشير')}
                                        </Btn>
                                    )
                                ) : null}
                            </div>
                            {confirmReset === (row.owner ? row.owner.id : '') || (row.cashier && confirmReset === row.cashier.id) ? (
                                <p className="nq-fine">
                                    {tr('dev.branch.reset_note', 'الريست بيعمل كلمة سر جديدة ويظهرها لك مرة واحدة. صاحبها بيغيّرها أول ما يدخل، وإنت مش بتشوف اللي بيختارها هو.')}
                                </p>
                            ) : null}
                        </Panel>
                    ))
                )
            ) : null}

            <Panel title={tr('dev.status.title', 'اللي بيشتغل على الجهاز، واللي محتاج سيرفر')} sub={tr('dev.status.sub', 'مكتوب صريح، عشان محدش يبني على حاجة مش موجودة.')}>
                <ul className="nq-list">
                    <li>
                        <span>{tr('dev.status.row1', 'الفروع والحسابات والأدوار على الجهاز ده')}</span>
                        <b>{tr('dev.status.works', 'شغال')}</b>
                    </li>
                    <li>
                        <span>{tr('dev.status.row2', 'كلمة السر مشفرة ومحدش يقراها')}</span>
                        <b>{tr('dev.status.works', 'شغال')}</b>
                    </li>
                    <li>
                        <span>{tr('dev.status.row3', 'كل فرع ببياناته لوحده، ومحدش يشوف فرع التاني')}</span>
                        <b>{tr('dev.status.works_here', 'شغال على الجهاز ده')}</b>
                    </li>
                    <li>
                        <span>{tr('dev.status.row4', 'صاحب محل على موبايله هو، بتفاصيله')}</span>
                        <b>{tr('dev.status.needs_server', 'محتاج سيرفر')}</b>
                    </li>
                    <li>
                        <span>{tr('dev.status.row5', 'إنك تفتح فرع من جهازك وتشوف حركته النهاردة')}</span>
                        <b>{tr('dev.status.needs_server', 'محتاج سيرفر')}</b>
                    </li>
                </ul>
                <p className="nq-fine">
                    {tr('dev.status.note', 'الحسابات بتتخزن في المتصفح اللي بيفتح الصفحة. يعني الفروع اللي بتعملها هنا بتشتغل على الجهاز ده؛ لو صاحب المحل فتح اللينك على موبايله، مش هيلاقي حسابه. الخطوة اللي بعدها هي Supabase: الحسابات والبيانات على السيرفر، وكل محل مقفول على أصحابه.')}
                </p>
            </Panel>
        </>
    );
}
