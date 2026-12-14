import React, { useMemo, useState } from 'react';
import { useLang } from './lib/lang';
import { birthdayDate, birthdayWord, countWord, entryWord, tierWord } from './i18n/counts';
import { storeWord } from './i18n/store';
import { Callout, CopyButton } from './kit';
import { Btn, Field, Kpi, Note, Panel, Sheet, Stamp, Table } from './ui';
import type { Result } from './ui';
import { CustomerCard, WhatsAppPreview, cardLink } from './Card';
import { downloadCardPicture, whatsappShareLink } from './cardImage';
import { InstallmentsSection, PlanForm } from './Installments';
import { useServerPoints } from './serverPoints';
import { ageOf, balanceOf, birthdayDays, birthdayLabel, daysSince, lifetimeOf, shopInfo, tagList, tierOf, tierProgress } from './lib/model';
import type { Customer } from './lib/model';
import { PAY_LABEL, invoiceLabel } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { customerDoc } from './lib/docs';
import { NoteLines } from './Notes';

export function CustomerFile({ store, customer, onBack }: { store: Store; customer: Customer; onBack: () => void }) {
    const { t, lang, num, money, day, time } = useLang();
    // The few words this screen needed that the app's dictionary does not carry
    // yet live in the shop's own file, so they are read through storeWord.
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);
    const { shop } = store.data;
    const info = shopInfo(shop);
    const balance = store.balance(customer.id);
    const life = useMemo(() => lifetimeOf(store.data.carry, store.data.ledger, customer.id), [store.data.carry, store.data.ledger, customer.id]);
    const progress = tierProgress(life.spend, shop);
    const tier = tierOf(life.spend, shop);
    // النقاط من السيرفر. قبل ما يرد: «…» مش رقم دفتر الجهاز — الرقم المحلي
    // بيظهر معلّم «من الجهاز» بس لو العميل مش على السيرفر خالص.
    const seatPoints = useServerPoints();
    const livePoints = seatPoints.ready ? seatPoints.pointsOf({ id: customer.id, code: customer.code, phone: customer.phone }) : undefined;
    const pointsLabelNow = !seatPoints.ready ? '…' : livePoints === null ? `${num(balance.points)} · من الجهاز` : num(livePoints);
    const worth = Math.floor((livePoints || 0) * shop.pointValueEgp);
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
    const [cardResult, setCardResult] = useState<Result | null>(null);
    const [newPlan, setNewPlan] = useState(false);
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

    const from = life.firstAt ? day(life.firstAt) : '—';
    const to = day(Date.now());
    const balanceWords = () => w('customerFile.sheet.balance_value', '{points} نقطة · {stamps} ختم', { points: num(balance.points), stamps: num(balance.stamps) });
    const statement = [
        `${shop.name} — ${t('customerFile.sheet.title', 'كشف حساب عميل')}`,
        `${customer.name} · ${w('customerFile.sheet.code', 'كود {code}', { code: customer.code })}`,
        w('customerFile.sheet.range', 'من {from} لحد {to}', { from, to }),
        '———————————',
        `${t('customerFile.sheet.row_spend', 'قيمة الشراء المسجلة')}: ${money(life.spend)}`,
        `${t('customerFile.sheet.row_visits', 'عدد الزيارات')}: ${num(life.visits)}`,
        `${t('customerFile.sheet.row_average', 'متوسط الفاتورة')}: ${money(life.average)}`,
        `${t('customerFile.sheet.row_balance', 'الرصيد الحالي')}: ${balanceWords()}`,
        `${t('customerFile.sheet.row_points_value', 'قيمة النقاط')}: ${money(worth)}`,
        `${t('customerFile.sheet.row_rewards', 'مكافآت استلمها')}: ${num(life.rewards)}`,
        '———————————',
        ...entries
            .slice()
            .sort((a, b) => a.at - b.at)
            .map(
                (entry) =>
                    `${day(entry.at)} — ${
                        entry.kind === 'earn'
                            ? t('customerFile.book.entry_invoice', 'فاتورة {amount} ج.م', { amount: num(entry.amount || 0) })
                            : entry.kind === 'redeem'
                              ? t('customerFile.book.entry_redeem', 'استبدال: {reward}', { reward: entry.reward || t('customerFile.book.reward_default', 'مكافأة') })
                              : t('customerFile.sheet.move_undo', 'إلغاء')
                    } — ${entryWord(entry, t, num)}`,
            ),
    ].join('\n');

    return (
        <>
            <ReportBar doc={customerDoc(store, customer)} note={t('customerFile.reportbar', 'كشف حساب العميل كامل، ملف أو ورقة.')} />
            <div className="nq-bar">
                <div>
                    <p className="nq-name">{customer.name}</p>
                    <p className="nq-sub">{t('customerFile.header_meta', '{phone} · كود {code} · عضو من {date}', { phone: customer.phone, code: customer.code, date: day(customer.createdAt) })}</p>
                </div>
                <Btn kind="ghost" small onClick={onBack}>{t('customerFile.back', 'رجوع للعملاء')}</Btn>
            </div>

            <div className="nq-kpis">
                <Kpi value={num(life.spend)} label={t('customerFile.kpi.spend', 'قيمة الشراء (ج.م)')} />
                <Kpi value={num(life.visits)} label={t('customerFile.kpi.visits', 'زيارة')} />
                <Kpi value={num(life.average)} label={t('customerFile.kpi.average', 'متوسط الفاتورة')} />
                <Kpi
                    value={lastDays === null ? '—' : lastDays === 0 ? t('customerFile.kpi.today', 'النهاردة') : t('customerFile.kpi.days', '{days} يوم', { days: num(lastDays) })}
                    label={t('customerFile.kpi.last_visit', 'آخر زيارة')}
                />
                <Kpi value={pointsLabelNow} label={t('customerFile.kpi.points', 'نقطة')} />
                <Kpi value={num(balance.stamps)} label={t('customerFile.kpi.stamps', 'ختم')} />
            </div>

            <div className={`nq-tiercard is-${tier}`}>
                <div>
                    <p className="nq-tiercard-label">{t('customerFile.tier.label', 'فئة العميل')}</p>
                    <p className="nq-tiercard-name">{tierWord(tier, t)}</p>
                    <p className="nq-fine">
                        {progress.next
                            ? t('customerFile.tier.next', 'فاضل {left} ج.م شراء يوصل لفئة {tier}', { left: num(progress.left), tier: tierWord(progress.next, t) })
                            : t('customerFile.tier.top', 'أعلى فئة في المحل')}{' '}
                        · {t('customerFile.tier.thresholds', 'الحدود: فضي {silver} ج.م، ذهبي {gold} ج.م', { silver: num(info.tierSilver), gold: num(info.tierGold) })}
                    </p>
                </div>
                <div className="nq-bar-track" aria-hidden="true">
                    <span style={{ width: `${progress.pct}%` }} />
                </div>
            </div>

            <NoteLines store={store} target="customer" ref={customer.id} name={customer.name} />

            <CustomerCard store={store} customer={customer} />

            <Panel title={t('customerFile.file.title', 'ملف العميل')} sub={t('customerFile.file.sub', 'التفاصيل اللي بتخليك تعرف العميل قبل ما يطلب. كلها اختيارية، ومفيش منها حاجة بتظهر على كارت العميل.')}>
                <Field label={t('customerFile.field.name', 'الاسم')} value={editName} onChange={setEditName} />
                <Field label={t('customerFile.field.phone', 'الموبايل')} value={editPhone} onChange={setEditPhone} type="tel" inputMode="tel" />
                <Field
                    label={t('customerFile.field.birthday', 'تاريخ الميلاد')}
                    value={editBirthday}
                    onChange={setEditBirthday}
                    placeholder={w('customerFile.birthday_placeholder', '١٤-٠٣')}
                    hint={`${w('customerFile.field.birthday_recorded', 'مسجل: {date}', { date: birthdayDate(birthdayLabel(customer), num) })}${age !== null ? ` · ${w('customerFile.age_years', '{age} سنة', { age: num(age) })}` : ''} · ${birthdayWord(birth, t, num)}`}
                />
                <Field
                    label={t('customerFile.field.tags', 'الوسوم')}
                    value={editTags}
                    onChange={setEditTags}
                    placeholder={t('customerFile.field.tags_placeholder', 'موبايلات، صيانة، جملة')}
                    hint={t('customerFile.field.tags_hint', 'افصل بينهم بفاصلة. بتفيدك في فلترة العملاء.')}
                />
                <Field label={t('customerFile.field.notes', 'ملاحظات')} value={editNotes} onChange={setEditNotes} placeholder={t('customerFile.field.notes_placeholder', 'بيسأل على شاشات أصلية بس')} />
                <Field
                    label={t('customerFile.field.address', 'العنوان (اختياري)')}
                    value={editAddress}
                    onChange={setEditAddress}
                    placeholder={t('customerFile.field.address_placeholder', 'لو بياخد توصيل')}
                    hint={t('customerFile.field.address_hint', 'العنوان مش بيظهر على الكارت، ولا في أي رسالة تلقائية.')}
                />
                <div className="nq-act">
                    <Btn onClick={save}>{t('customerFile.save', 'احفظ الملف')}</Btn>
                </div>
                <Note result={saved} />
                <ul className="nq-list">
                    <li><span>{t('customerFile.consent.label', 'الموافقة على الرسايل')}</span><b>{customer.consent ? t('customerFile.consent.yes', 'موافق') : t('customerFile.consent.no', 'مش موافق')}</b></li>
                    <li><span>{t('customerFile.tags_summary', 'وسومه')}</span><b>{tagList(customer).join(' · ') || t('customers.top.no_tags', 'من غير وسوم')}</b></li>
                    <li><span>{t('customerFile.first_visit', 'أول زيارة')}</span><b>{life.firstAt ? from : t('customerFile.no_first_visit', 'مفيش')}</b></li>
                    <li><span>{t('customerFile.biggest', 'أكبر فاتورة')}</span><b>{money(life.biggest)}</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <Btn kind={customer.consent ? 'teal' : 'ghost'} small onClick={() => store.setConsent(customer.id, !customer.consent)}>
                        {customer.consent ? t('customerFile.consent.toggle_yes', 'موافق دلوقتي') : t('customerFile.consent.toggle_no', 'مش موافق دلوقتي')}
                    </Btn>
                    <span className="nq-fine">{t('customerFile.consent.toggle_hint', 'دوس لتغيير الحالة. من غير موافقة مفيش رسالة تسويقية بتتبعت.')}</span>
                </div>
            </Panel>

            <Panel
                title={t('customerFile.stamps.title', 'أختامه ومكافآته')}
                sub={
                    left === 0
                        ? t('customerFile.stamps.complete', 'كمّل الأختام: عنده مكافأة جاهزة.')
                        : t('customerFile.stamps.left', 'فاضل {stamps} وتاخد {reward}.', {
                              stamps: countWord('stamps', left, t, num),
                              reward: store.data.rewards.find((reward) => reward.costStamps > 0)?.name || t('customerFile.book.reward_default', 'مكافأة'),
                          })
                }
            >
                <div className="nq-stamprow">
                    {Array.from({ length: shop.stampsForFree }, (_, index) => <Stamp key={index} on={index < Math.min(balance.stamps, shop.stampsForFree)} />)}
                </div>
                <ul className="nq-list">
                    {store.data.rewards.map((reward) => {
                        const byStamps = reward.costStamps > 0;
                        const enough = byStamps ? balance.stamps >= reward.costStamps : balance.points >= reward.costPoints;
                        return (
                            <li key={reward.id}>
                                <span>{reward.name}</span>
                                <b>
                                    {enough
                                        ? t('customerFile.reward.ready', 'جاهزة')
                                        : byStamps
                                          ? t('customerFile.reward.need_stamps', 'فاضل {count} ختم', { count: num(reward.costStamps - balance.stamps) })
                                          : t('customerFile.reward.need_points', 'فاضل {count} نقطة', { count: num(reward.costPoints - balance.points) })}
                                </b>
                            </li>
                        );
                    })}
                </ul>
                <p className="nq-fine">
                    {t('customerFile.stamps.note', 'استلم {rewards} مكافأة من إجمالي {stamps} ختم و{points} نقطة اتحسبوله. النقاط المصروفة: {pointsSpent} · الأختام المصروفة: {stampsSpent}.', {
                        rewards: num(life.rewards),
                        stamps: num(life.stampsEarned),
                        points: num(life.pointsEarned),
                        pointsSpent: num(life.pointsSpent),
                        stampsSpent: num(life.stampsSpent),
                    })}
                </p>
            </Panel>

            <Panel title={w('card.send.title', 'كارت العميل')} sub={w('card.send.sub', 'نزّل صورة الكارت، أو ابعتها للعميل على واتساب.')}>
                <div className="nq-row">
                    <Btn
                        onClick={() => {
                            void downloadCardPicture({ shopName: shop.name, customerName: customer.name, code: customer.code, link: cardLink(customer.code) }).then((ok) =>
                                setCardResult(
                                    ok
                                        ? { ok: true, text: w('card.send.downloaded', 'الصورة نزلت على الجهاز.') }
                                        : { ok: false, text: w('card.send.failed', 'الصورة مطلعتش. جرّب تاني.') },
                                ),
                            );
                        }}
                    >
                        {w('card.send.download', 'نزّل الكارت')}
                    </Btn>
                    <Btn
                        kind="ghost"
                        onClick={() => {
                            const link = whatsappShareLink(customer.phone);
                            if (!link) {
                                setCardResult({ ok: false, text: w('card.send.bad_phone', 'رقم العميل مش مظبوط، فمش هينفع أفتح محادثة. صحّح الرقم من ملفه الأول.') });
                                return;
                            }
                            window.open(link, '_blank', 'noopener');
                        }}
                    >
                        {w('card.send.whatsapp', 'افتح واتساب العميل')}
                    </Btn>
                </div>
                <p className="nq-fine">{w('card.send.soon', 'الإرسال التلقائي على واتساب محتاج واتساب API مربوط بالمحل — قريبًا. دلوقتي الصورة بتنزل على جهازك، وإنت بترفقها في المحادثة.')}</p>
                <Note result={cardResult} />
            </Panel>

            <Panel title={t('customerFile.invoices.title', 'فواتيره')} sub={invoices.length ? t('customerFile.invoices.sub', 'آخر {shown} فاتورة، بنفس الأرقام اللي في شاشة الفواتير.', { shown: num(Math.min(invoices.length, 8)) }) : undefined}>
                <ul className="nq-list">
                    {invoices.slice(0, 8).map((invoice) => (
                        <li key={invoice.id}>
                            <span>
                                {invoiceLabel(invoice)} {invoice.voidedAt ? `· ${w('customerFile.invoice_voided', 'ملغية')}` : ''}
                                <br />
                                <i>
                                    {day(invoice.at)} · {time(invoice.at)} · {t(`labels.pay.${invoice.method}`, PAY_LABEL[invoice.method])} ·{' '}
                                    {t('customerFile.invoices.lines', '{count} بند', { count: num(invoice.lines.length) })}
                                </i>
                            </span>
                            <b>{money(invoice.total)}</b>
                        </li>
                    ))}
                </ul>
                {invoices.length === 0 ? <p className="nq-sub">{t('customerFile.invoices.empty', 'مفيش فواتير محفوظة للعميل ده على الجهاز. الحركات القديمة بتتشال من القايمة لما العدد يكبر.')}</p> : null}
            </Panel>

            <InstallmentsSection customerId={customer.id} />
            <div className="nq-act nq-act-row">
                <Btn kind="ghost" onClick={() => setNewPlan(true)}>{w('inst.new.open_for_customer', 'افتح عقد تقسيط')}</Btn>
            </div>
            {newPlan ? <PlanForm key={customer.id} store={store} customer={{ id: customer.id, name: customer.name }} onCancel={() => setNewPlan(false)} /> : null}

            <Panel title={t('customerFile.book.title', 'دفتر النقاط')} sub={t('customerFile.book.sub', 'كل حركة بتتكتب مرة واحدة ومش بتتعدّل. الرصيد اللي فوق هو مجموع الحركات دي.')}>
                {carried ? (
                    <ul className="nq-list">
                        <li>
                            <span>
                                {t('customerFile.book.carried', 'رصيد مرحّل من حركات أقدم')}
                                <br />
                                <i>{t('customerFile.book.carried_note', 'محفوظ في الإجمالي')}</i>
                            </span>
                            <b>{t('customerFile.book.carried_value', '{points} نقطة · {stamps} ختم', { points: num(carried.points), stamps: num(carried.stamps) })}</b>
                        </li>
                    </ul>
                ) : null}
                <ul className="nq-list">
                    {entries.slice(0, 12).map((entry) => (
                        <li key={entry.id}>
                            <span>
                                {entry.kind === 'earn'
                                    ? t('customerFile.book.entry_invoice', 'فاتورة {amount} ج.م', { amount: num(entry.amount || 0) })
                                    : entry.kind === 'undo'
                                      ? t('customerFile.book.entry_undo', 'حركة ملغية')
                                      : t('customerFile.book.entry_redeem', 'استبدال: {reward}', { reward: entry.reward || t('customerFile.book.reward_default', 'مكافأة') })}
                                <br />
                                <i>{day(entry.at)} · {time(entry.at)} · {entry.by}</i>
                            </span>
                            <b>{entryWord(entry, t, num)}</b>
                        </li>
                    ))}
                </ul>
                {entries.length === 0 && !carried ? <p className="nq-sub">{t('customerFile.book.empty', 'مفيش حركات لسه.')}</p> : null}
                <p className="nq-fine">
                    {t('customerFile.book.total', 'المجموع: {points} و{stamps} · قيمتها {worth} ج.م.', {
                        points: countWord('points', balance.points, t, num),
                        stamps: countWord('stamps', balance.stamps, t, num),
                        worth: num(worth),
                    })}
                </p>
            </Panel>

            <Panel title={t('customerFile.statement.title', 'كشف حساب العميل')} sub={t('customerFile.statement.sub', 'ورقة كاملة للطبع: كل زيارة بتاريخها، والإجمالي، والرصيد.')}>
                <div className="nq-act nq-act-row">
                    <CopyButton text={statement} label={t('customerFile.statement.copy', 'انسخ الكشف')} />
                    <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? t('customerFile.statement.hide', 'اقفل الكشف') : t('customerFile.statement.show', 'اعرض الكشف')}</Btn>
                </div>
                <p className="nq-fine">{t('customerFile.statement.note', 'الصفحة ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، والنص بينسخ للواتساب أو للطبع من ملف الـPDF.')}</p>
            </Panel>

            {showSheet ? (
                <Sheet
                    title={t('customerFile.sheet.title', 'كشف حساب عميل')}
                    meta={`${shop.name} · ${customer.name} · ${w('customerFile.sheet.code', 'كود {code}', { code: customer.code })} · ${w('customerFile.sheet.range', 'من {from} لحد {to}', { from, to })}`}
                >
                    <Table
                        head={[
                            t('customerFile.sheet.head_date', 'التاريخ'),
                            t('customerFile.sheet.head_move', 'الحركة'),
                            t('customerFile.sheet.head_amount', 'قيمة الفاتورة'),
                            t('customerFile.sheet.head_points', 'نقاط'),
                            t('customerFile.sheet.head_stamps', 'أختام'),
                        ]}
                        rows={entries
                            .slice()
                            .sort((a, b) => b.at - a.at)
                            .map((entry) => [
                                `${day(entry.at)} ${time(entry.at)}`,
                                entry.kind === 'earn'
                                    ? t('customerFile.sheet.move_invoice', 'فاتورة')
                                    : entry.kind === 'undo'
                                      ? t('customerFile.sheet.move_undo', 'إلغاء')
                                      : t('customerFile.sheet.move_reward', 'مكافأة: {reward}', { reward: entry.reward || '' }),
                                entry.amount ? money(entry.amount) : '—',
                                entry.points > 0 ? `+${num(entry.points)}` : num(entry.points),
                                entry.stamps > 0 ? `+${num(entry.stamps)}` : num(entry.stamps),
                            ])}
                    />
                    <Table
                        head={[t('customerFile.sheet.head_total', 'الإجمالي'), t('customerFile.sheet.head_value', 'القيمة')]}
                        rows={[
                            [t('customerFile.sheet.row_spend', 'قيمة الشراء المسجلة'), money(life.spend)],
                            [t('customerFile.sheet.row_visits', 'عدد الزيارات'), num(life.visits)],
                            [t('customerFile.sheet.row_average', 'متوسط الفاتورة'), money(life.average)],
                            [t('customerFile.sheet.row_rewards', 'مكافآت استلمها'), num(life.rewards)],
                            [t('customerFile.sheet.row_balance', 'الرصيد الحالي'), balanceWords()],
                            [t('customerFile.sheet.row_points_value', 'قيمة النقاط'), money(worth)],
                        ]}
                    />
                    <div className="nq-sheet-total">
                        <span>{t('customerFile.sheet.row_balance', 'الرصيد الحالي')}</span>
                        <b>{t('customerFile.sheet.total_line', '{points} و{stamps}', { points: countWord('points', balance.points, t, num), stamps: countWord('stamps', balance.stamps, t, num) })}</b>
                    </div>
                    <p className="nq-sheet-foot">
                        {t('customerFile.sheet.foot', 'الكشف من حركات البرنامج على جهاز المحل. الحركات القديمة اللي اتشالت من القايمة بتفضل محسوبة في الرصيد المرحّل، لكن سطرها مش مكتوب هنا.')}
                    </p>
                </Sheet>
            ) : null}

            <WhatsAppPreview store={store} customer={customer} />

            {store.me.role === 'owner' ? (
                <Panel title={t('customerFile.delete.title', 'حذف بيانات العميل')} sub={t('customerFile.delete.sub', 'قانون {law} لسنة {year} بيدي العميل حق المحو. الحذف بيشيل العميل وكل حركاته من الجهاز.', { law: num(151), year: num(2020) })}>
                    {confirmDelete ? (
                        <div className="nq-act">
                            <p className="nq-note is-err">{t('customerFile.delete.confirm', 'متأكد؟ الحذف نهائي على الجهاز ده، وفواتيره بتفضل في سجل الفواتير من غير اسم.')}</p>
                            <Btn
                                onClick={() => {
                                    const outcome = store.removeCustomer(customer.id);
                                    setDeleteNote(outcome);
                                    setConfirmDelete(false);
                                    if (outcome.ok) onBack();
                                }}
                            >
                                {t('customerFile.delete.yes', 'أيوه، امسح')}
                            </Btn>
                            <Btn kind="ghost" onClick={() => setConfirmDelete(false)}>{t('customerFile.delete.cancel', 'إلغاء')}</Btn>
                        </div>
                    ) : (
                        <div className="nq-act">
                            <Btn kind="ghost" onClick={() => setConfirmDelete(true)}>{t('customerFile.delete.action', 'احذف بيانات العميل')}</Btn>
                        </div>
                    )}
                    <Note result={deleteNote} />
                </Panel>
            ) : null}

            <Callout title={t('customerFile.card_callout_title', 'اللي الكارت بيقوله واللي مبيقولوش')} tone="note">
                {t('customerFile.card_callout_body', 'الكارت بيشيل اسم العميل ونقاطه وأختامه ومكافآته وآخر زياراته بس. مش بيشيل رقم موبايل ولا عنوان ولا ملاحظات ولا قيمة شراء، وأي حد معاه اللينك بيقرا اللي جواه.')}
            </Callout>
        </>
    );
}
