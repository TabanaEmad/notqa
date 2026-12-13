import React, { useMemo, useState } from 'react';
import { num } from './lib/i18n';
import { Callout, CopyButton } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Stamp, Table } from './ui';
import type { Result } from './ui';
import { CustomerCard, WhatsAppPreview } from './Card';
import {
    ageOf,
    balanceOf,
    birthdayDays,
    birthdayLabel,
    birthdayText,
    daysSince,
    entryText,
    formatDay,
    formatTime,
    lifetimeOf,
    pointsLabel,
    shopInfo,
    stampsLabel,
    tagList,
    tierLabel,
    tierOf,
    tierProgress,
} from './lib/model';
import type { Customer } from './lib/model';
import { PAY_LABEL, egp, invoiceLabel } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { customerDoc } from './lib/docs';
import { NoteLines } from './Notes';

export function CustomerFile({ store, customer, onBack }: { store: Store; customer: Customer; onBack: () => void }) {
    const { shop } = store.data;
    const info = shopInfo(shop);
    const balance = store.balance(customer.id);
    const life = useMemo(() => lifetimeOf(store.data.carry, store.data.ledger, customer.id), [store.data.carry, store.data.ledger, customer.id]);
    const progress = tierProgress(life.spend, shop);
    const tier = tierOf(life.spend, shop);
    const worth = Math.floor(balance.points * shop.pointValueEgp);
    const entries = store.data.ledger.filter((entry) => entry.customerId === customer.id);
    const carried = store.data.carry[customer.id];
    const invoices = store.ops.front.invoices.filter((invoice) => invoice.customerId === customer.id).sort((a, b) => b.at - a.at);
    const birth = birthdayDays(customer);
    const age = ageOf(customer);
    const lastDays = life.lastAt === null ? null : daysSince(life.lastAt);
    const left = Math.max(0, shop.stampsForFree - balance.stamps);

    const [editName, setEditName] = useState(customer.name);
    const [editPhone, setEditPhone] = useState(customer.phone);
    const [editBirthday, setEditBirthday] = useState(customer.birthday || '');
    const [editTags, setEditTags] = useState(tagList(customer).join('، '));
    const [editNotes, setEditNotes] = useState(customer.notes || '');
    const [editAddress, setEditAddress] = useState(customer.address || '');
    const [saved, setSaved] = useState<Result | null>(null);
    const [showSheet, setShowSheet] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleteNote, setDeleteNote] = useState<Result | null>(null);

    function save() {
        setSaved(
            store.setCustomerInfo(customer.id, {
                name: editName,
                phone: editPhone,
                birthday: editBirthday,
                tags: editTags.split(/[،,\n]/),
                notes: editNotes,
                address: editAddress,
            }),
        );
    }

    const statement = [
        `${shop.name} — كشف حساب عميل`,
        `${customer.name} · كود ${customer.code}`,
        `من ${life.firstAt ? formatDay(life.firstAt) : '—'} لحد ${formatDay(Date.now())}`,
        '———————————',
        `قيمة الشراء المسجلة: ${life.spend} ج.م`,
        `عدد الزيارات: ${life.visits}`,
        `متوسط الفاتورة: ${life.average} ج.م`,
        `الرصيد الحالي: ${balance.points} نقطة · ${balance.stamps} ختم`,
        `قيمة النقاط: ${worth} ج.م`,
        `المكافآت المستلمة: ${life.rewards}`,
        '———————————',
        ...entries
            .slice()
            .sort((a, b) => a.at - b.at)
            .map((entry) => `${formatDay(entry.at)} — ${entry.kind === 'earn' ? `فاتورة ${entry.amount} ج.م` : entry.kind === 'redeem' ? `مكافأة: ${entry.reward}` : 'إلغاء'} — ${entryText(entry)}`),
    ].join('\n');

    return (
        <>
            <ReportBar doc={customerDoc(store, customer)} note="كشف حساب العميل كامل، ملف أو ورقة." />
            <div className="nq-bar">
                <div>
                    <p className="nq-name">{num(customer.name)}</p>
                    <p className="nq-sub">
                        {customer.phone} · كود {customer.code} · عضو من {formatDay(customer.createdAt)}
                    </p>
                </div>
                <Btn kind="ghost" small onClick={onBack}>رجوع للعملاء</Btn>
            </div>

            <div className="nq-kpis">
                <Kpi value={`${life.spend}`} label="قيمة الشراء (ج.م)" />
                <Kpi value={life.visits} label="زيارة" />
                <Kpi value={`${life.average}`} label="متوسط الفاتورة" />
                <Kpi value={lastDays === null ? '—' : lastDays === 0 ? 'النهاردة' : `${lastDays} يوم`} label="آخر زيارة" />
                <Kpi value={balance.points} label="نقطة" />
                <Kpi value={balance.stamps} label="ختم" />
            </div>

            <div className={`nq-tiercard is-${tier}`}>
                <div>
                    <p className="nq-tiercard-label">فئة العميل</p>
                    <p className="nq-tiercard-name">{tierLabel(tier)}</p>
                    <p className="nq-fine">
                        {progress.next ? `فاضل ${progress.left} ج.م شراء يوصل لفئة ${tierLabel(progress.next)}` : 'أعلى فئة في المحل'} · الحدود: فضي {info.tierSilver} ج.م، ذهبي {info.tierGold} ج.م
                    </p>
                </div>
                <div className="nq-bar-track" aria-hidden="true">
                    <span style={{ width: `${progress.pct}%` }} />
                </div>
            </div>

            <NoteLines store={store} target="customer" ref={customer.id} name={customer.name} />

            <CustomerCard store={store} customer={customer} />

            <Panel title="ملف العميل" sub="التفاصيل اللي بتخليك تعرف العميل قبل ما يطلب. كلها اختيارية، ومفيش منها حاجة بتظهر على كارت العميل.">
                <Field label="الاسم" value={editName} onChange={setEditName} />
                <Field label="الموبايل" value={editPhone} onChange={setEditPhone} type="tel" inputMode="tel" />
                <Field label="تاريخ الميلاد" value={editBirthday} onChange={setEditBirthday} placeholder="14-03" hint={`مسجل: ${birthdayLabel(customer)}${age !== null ? ` · ${age} سنة` : ''} · ${birthdayText(birth)}`} />
                <Field label="الوسوم" value={editTags} onChange={setEditTags} placeholder="موبايلات، صيانة، جملة" hint="افصل بينهم بفاصلة. بتفيدك في فلترة العملاء." />
                <Field label="ملاحظات" value={editNotes} onChange={setEditNotes} placeholder="بيسأل على شاشات أصلية بس" />
                <Field label="العنوان (اختياري)" value={editAddress} onChange={setEditAddress} placeholder="لو بياخد توصيل" hint="العنوان مش بيظهر على الكارت، ولا في أي رسالة تلقائية." />
                <div className="nq-act">
                    <Btn onClick={save}>احفظ الملف</Btn>
                </div>
                <Note result={saved} />
                <ul className="nq-list">
                    <li><span>الموافقة على الرسايل</span><b>{customer.consent ? 'موافق' : 'مش موافق'}</b></li>
                    <li><span>وسومه</span><b>{tagList(customer).join(' · ') || 'من غير وسوم'}</b></li>
                    <li><span>أول زيارة</span><b>{life.firstAt ? `${formatDay(life.firstAt)}` : 'مفيش'}</b></li>
                    <li><span>أكبر فاتورة</span><b>{life.biggest} ج.م</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <Btn kind={customer.consent ? 'teal' : 'ghost'} small onClick={() => store.setConsent(customer.id, !customer.consent)}>
                        {customer.consent ? 'موافق دلوقتي' : 'مش موافق دلوقتي'}
                    </Btn>
                    <span className="nq-fine">دوس لتغيير الحالة. من غير موافقة مفيش رسالة تسويقية بتتبعت.</span>
                </div>
            </Panel>

            <Panel title="أختامه ومكافآته" sub={left === 0 ? 'كمّل الأختام: عنده مكافأة جاهزة.' : `فاضل ${stampsLabel(left)} وتاخد ${store.data.rewards.find((reward) => reward.costStamps > 0)?.name || 'مكافأة'}.`}>
                <div className="nq-stamprow">
                    {Array.from({ length: shop.stampsForFree }, (_, index) => <Stamp key={index} on={index < Math.min(balance.stamps, shop.stampsForFree)} />)}
                </div>
                <ul className="nq-list">
                    {store.data.rewards.map((reward) => {
                        const byStamps = reward.costStamps > 0;
                        const enough = byStamps ? balance.stamps >= reward.costStamps : balance.points >= reward.costPoints;
                        return (
                            <li key={reward.id}>
                                <span>{num(reward.name)}</span>
                                <b>{enough ? 'جاهزة' : byStamps ? `فاضل ${reward.costStamps - balance.stamps} ختم` : `فاضل ${reward.costPoints - balance.points} نقطة`}</b>
                            </li>
                        );
                    })}
                </ul>
                <p className="nq-fine">
                    استلم {life.rewards} مكافأة من إجمالي {life.stampsEarned} ختم و{life.pointsEarned} نقطة اتحسبوله. النقاط المصروفة: {life.pointsSpent} · الأختام المصروفة: {life.stampsSpent}.
                </p>
            </Panel>

            <Panel title="فواتيره" sub={invoices.length ? `آخر ${Math.min(invoices.length, 8)} فاتورة، بنفس الأرقام اللي في شاشة الفواتير.` : undefined}>
                <ul className="nq-list">
                    {invoices.slice(0, 8).map((invoice) => (
                        <li key={invoice.id}>
                            <span>
                                {invoiceLabel(invoice)} {invoice.voidedAt ? '· ملغية' : ''}
                                <br />
                                <i>
                                    {formatDay(invoice.at)} · {formatTime(invoice.at)} · {PAY_LABEL[invoice.method]} · {invoice.lines.length} بند
                                </i>
                            </span>
                            <b>{egp(invoice.total)} ج.م</b>
                        </li>
                    ))}
                </ul>
                {invoices.length === 0 ? <p className="nq-sub">مفيش فواتير محفوظة للعميل ده على الجهاز. الحركات القديمة بتتشال من القايمة لما العدد يكبر.</p> : null}
            </Panel>

            <Panel title="دفتر النقاط" sub="كل حركة بتتكتب مرة واحدة ومش بتتعدّل. الرصيد اللي فوق هو مجموع الحركات دي.">
                {carried ? (
                    <ul className="nq-list">
                        <li>
                            <span>
                                رصيد مرحّل من حركات أقدم
                                <br />
                                <i>محفوظ في الإجمالي</i>
                            </span>
                            <b>{carried.points} نقطة · {carried.stamps} ختم</b>
                        </li>
                    </ul>
                ) : null}
                <ul className="nq-list">
                    {entries.slice(0, 12).map((entry) => (
                        <li key={entry.id}>
                            <span>
                                {entry.kind === 'earn' ? `فاتورة ${entry.amount} ج.م` : entry.kind === 'undo' ? 'حركة ملغية' : `استبدال: ${entry.reward || 'مكافأة'}`}
                                <br />
                                <i>{formatDay(entry.at)} · {formatTime(entry.at)} · {entry.by}</i>
                            </span>
                            <b>{entryText(entry)}</b>
                        </li>
                    ))}
                </ul>
                {entries.length === 0 && !carried ? <p className="nq-sub">مفيش حركات لسه.</p> : null}
                <p className="nq-fine">المجموع: {pointsLabel(balance.points)} و{stampsLabel(balance.stamps)} · قيمتها {worth} ج.م.</p>
            </Panel>

            <Panel title="كشف حساب العميل" sub="ورقة كاملة للطبع: كل زيارة بتاريخها، والإجمالي، والرصيد.">
                <div className="nq-act nq-act-row">
                    <CopyButton text={statement} label="انسخ الكشف" />
                    <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? 'اقفل الكشف' : 'اعرض الكشف'}</Btn>
                </div>
                <p className="nq-fine">الصفحة ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، والنص بينسخ للواتساب أو للطبع من ملف الـPDF.</p>
            </Panel>

            {showSheet ? (
                <Sheet title="كشف حساب عميل" meta={`${shop.name} · ${customer.name} · كود ${customer.code} · من ${life.firstAt ? formatDay(life.firstAt) : '—'} لحد ${formatDay(Date.now())}`}>
                    <Table
                        head={['التاريخ', 'الحركة', 'قيمة الفاتورة', 'نقاط', 'أختام']}
                        rows={entries
                            .slice()
                            .sort((a, b) => b.at - a.at)
                            .map((entry) => [
                                `${formatDay(entry.at)} ${formatTime(entry.at)}`,
                                entry.kind === 'earn' ? 'فاتورة' : entry.kind === 'undo' ? 'إلغاء' : `مكافأة: ${entry.reward || ''}`,
                                entry.amount ? egp(entry.amount) : '—',
                                entry.points > 0 ? `+${entry.points}` : String(entry.points),
                                entry.stamps > 0 ? `+${entry.stamps}` : String(entry.stamps),
                            ])}
                    />
                    <Table
                        head={['الإجمالي', 'القيمة']}
                        rows={[
                            ['قيمة الشراء المسجلة', `${egp(life.spend)} ج.م`],
                            ['عدد الزيارات', String(life.visits)],
                            ['متوسط الفاتورة', `${egp(life.average)} ج.م`],
                            ['مكافآت استلمها', String(life.rewards)],
                            ['الرصيد الحالي', `${balance.points} نقطة · ${balance.stamps} ختم`],
                            ['قيمة النقاط', `${worth} ج.م`],
                        ]}
                    />
                    <div className="nq-sheet-total">
                        <span>الرصيد الحالي</span>
                        <b>{pointsLabel(balance.points)} و{stampsLabel(balance.stamps)}</b>
                    </div>
                    <p className="nq-sheet-foot">
                        الكشف من حركات البرنامج على جهاز المحل. الحركات القديمة اللي اتشالت من القايمة بتفضل محسوبة في الرصيد المرحّل، لكن سطرها مش مكتوب هنا.
                    </p>
                </Sheet>
            ) : null}

            <WhatsAppPreview store={store} customer={customer} />

            {store.me.role === 'owner' ? (
                <Panel title="حذف بيانات العميل" sub="قانون 151 لسنة 2020 بيدي العميل حق المحو. الحذف بيشيل العميل وكل حركاته من الجهاز.">
                    {confirmDelete ? (
                        <div className="nq-act">
                            <p className="nq-note is-err">متأكد؟ الحذف نهائي على الجهاز ده، وفواتيره بتفضل في سجل الفواتير من غير اسم.</p>
                            <Btn
                                onClick={() => {
                                    const outcome = store.removeCustomer(customer.id);
                                    setDeleteNote(outcome);
                                    setConfirmDelete(false);
                                    if (outcome.ok) onBack();
                                }}
                            >
                                أيوه، امسح
                            </Btn>
                            <Btn kind="ghost" onClick={() => setConfirmDelete(false)}>إلغاء</Btn>
                        </div>
                    ) : (
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={() => setConfirmDelete(true)}>احذف بيانات العميل</Btn>
                        </div>
                    )}
                    <Note result={deleteNote} />
                </Panel>
            ) : null}

            <Callout title="اللي الكارت بيقوله واللي مبيقولوش" tone="note">
                الكارت بيشيل اسم العميل ونقاطه وأختامه ومكافآته وآخر زياراته بس. مش بيشيل رقم موبايل ولا عنوان ولا ملاحظات ولا قيمة شراء، وأي حد معاه اللينك بيقرا اللي جواه.
            </Callout>
        </>
    );
}
