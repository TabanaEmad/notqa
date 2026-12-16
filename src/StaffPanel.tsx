import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { advancesInMonth, dayLines, deductionsInMonth, egp, monthKey, monthLabel, monthTotals, netSalary, paidInMonth, staffDocsOf } from './lib/ops';
import { storeWord } from './i18n/store';
import type { Staff, StaffDoc } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { staffDoc } from './lib/docs';
import { NoteLines } from './Notes';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

// The dates follow the page's language and its numerals: formatDay in
// lib/model is Arabic-only.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));

// hoursLabel in lib/ops is Arabic-only, so «٣ ساعات و٢٠ دقيقة» showed in
// English. The dictionary already carries the pieces.
// A shift time is written «10:00» and prints in the page's numerals.
const clockText = (value: string): string => (activeLang() === 'ar' ? value.replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]) : value);

const hoursText = (minutes: number): string => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    const hours = h === 0 ? '' : h === 1 ? tr('labels.hours.hour', 'ساعة') : h === 2 ? tr('labels.hours.two', 'ساعتين') : tr('labels.hours.few', `${num(h)} ساعات`, { hours: num(h) });
    const mins = m === 0 ? '' : m === 1 ? tr('labels.hours.minute', 'دقيقة') : m === 2 ? tr('labels.hours.two_minutes', 'دقيقتين') : tr('labels.hours.minutes', `${num(m)} دقيقة`, { minutes: num(m) });
    if (!hours) return mins || tr('labels.hours.zero', 'صفر');
    if (!mins) return hours;
    return tr('labels.hours.both', `${hours} و${mins}`, { hours, minutes: mins });
};

// A payroll document says which one it is: an advance, a paid salary, or a
// deduction that lowered what the month still owes. Nothing else is guessed.
const moveLabel = (kind: StaffDoc['kind']): string =>
    kind === 'advance' ? tr('staff.moves.advance', 'سلفة')
        : kind === 'deduction' ? tr('staff.moves.deduction', 'خصم')
            : kind === 'salary' ? tr('staff.moves.salary', 'مرتب')
                : tr('staff.moves.other', 'سند');

export function StaffPanel({ store }: { store: Store }) {
    const people = store.ops.people;
    const month = monthKey(Date.now());
    const [openId, setOpenId] = useState<string | null>(null);
    const [showSlip, setShowSlip] = useState(false);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [job, setJob] = useState('');
    const [salary, setSalary] = useState('');
    const [shiftStart, setShiftStart] = useState('10:00');
    const [shiftEnd, setShiftEnd] = useState('19:00');
    const [addResult, setAddResult] = useState<Result | null>(null);
    const [advance, setAdvance] = useState('');
    const [advanceNote, setAdvanceNote] = useState('');
    const [advanceResult, setAdvanceResult] = useState<Result | null>(null);
    const [payResult, setPayResult] = useState<Result | null>(null);
    const [deduction, setDeduction] = useState('');
    const [deductionNote, setDeductionNote] = useState('');
    const [deductionResult, setDeductionResult] = useState<Result | null>(null);
    const [showPayroll, setShowPayroll] = useState(false);

    const staff = people.staff.find((item) => item.id === openId) || null;
    const payroll = people.staff.reduce((sum, member) => sum + member.salary, 0);
    const known = people.staff.every((member) => member.salaryKnown !== false);
    const dueNow = people.staff.reduce((sum, member) => sum + Math.max(0, netSalary(people, member, month)), 0);

    if (staff) {
        const hasSalary = staff.salaryKnown !== false;
        const docs = staffDocsOf(people, staff.id);
        const advanceSum = advancesInMonth(people, staff.id, month);
        const deductionSum = deductionsInMonth(people, staff.id, month);
        const paidSum = paidInMonth(people, staff.id, month);
        const net = netSalary(people, staff, month);
        const salaryDue = Math.round((staff.salary - advanceSum - deductionSum) * 100) / 100;
        const lines = dayLines(people, staff, month);
        const totals = monthTotals(lines);

        return (
            <>
                <div className="nq-bar">
                    <div>
                        <p className="nq-name">{num(staff.name)}</p>
                        <p className="nq-sub">{!hasSalary ? tr('books.salary_unknown', 'المرتب الأساسي مش متسجل على الجهاز ده، فالحساب ده مش متاح.') : tr('staff.detail.meta', `${staff.job} · شيفت ${clockText(staff.shiftStart)}–${clockText(staff.shiftEnd)} · مرتب ${egp(staff.salary)} ج.م`, { job: staff.job, from: clockText(staff.shiftStart), to: clockText(staff.shiftEnd), salary: egp(staff.salary) })}</p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSlip(false); setAdvanceResult(null); setPayResult(null); }}>{tr('staff.detail.back', 'رجوع للقائمة')}</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={hasSalary ? egp(staff.salary) : '—'} label={tr('staff.kpi.salary', 'المرتب الشهري')} />
                    <Kpi value={egp(advanceSum)} label={tr('staff.kpi.advances', 'سلف الشهر')} />
                    <Kpi value={egp(deductionSum)} label={tr('staff.kpi.deductions', 'خصومات الشهر')} />
                    <Kpi value={egp(paidSum)} label={tr('staff.kpi.paid', 'اتقبض الشهر ده')} />
                    <Kpi value={hasSalary ? egp(Math.max(0, net)) : '—'} label={tr('staff.kpi.left', 'الباقي')} />
                </div>

                {/* ملاحظة الموظف على شاشته: نفس الجهاز، نفس الدفتر. */}
                <NoteLines store={store} target="staff" ref={staff.id} name={staff.name} />

                <Panel title={tr('staff.advance.title', 'سلفة')} sub={tr('staff.advance.sub', 'السلفة بتتخصم من مرتب الشهر ده، وبتخرج من الخزينة في نفس اللحظة.')}>
                    <Field label={tr('staff.advance.amount', 'مبلغ السلفة (ج.م)')} value={advance} onChange={setAdvance} inputMode="decimal" placeholder="1000" />
                    <Field label={tr('staff.advance.note', 'ملاحظة')} value={advanceNote} onChange={setAdvanceNote} placeholder={tr('staff.advance.note_placeholder', 'سلفة نصف الشهر')} onEnter={() => { setAdvanceResult(store.payAdvance(staff.id, Number(advance), advanceNote)); }} />
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => { const outcome = store.payAdvance(staff.id, Number(advance), advanceNote); setAdvanceResult(outcome); if (outcome.ok) { setAdvance(''); setAdvanceNote(''); } }} disabled={!advance || !hasSalary}>
                            {tr('staff.advance.submit', 'اقبض السلفة')}
                        </Btn>
                    </div>
                    <Note result={advanceResult} />
                </Panel>

                <Panel title={tr('staff.deduction.title', 'خصم على الشهر')} sub={tr('staff.deduction.sub', 'الخصم بيقلل المتبقي في الشهر، ومش بيطلع فلوس من الخزينة.')}>
                    <Field label={tr('staff.deduction.amount', 'مبلغ الخصم (ج.م)')} value={deduction} onChange={setDeduction} inputMode="decimal" placeholder="200" />
                    <Field label={tr('staff.deduction.reason', 'سبب الخصم')} value={deductionNote} onChange={setDeductionNote} placeholder={tr('staff.deduction.reason_placeholder', 'تأخير ٣ أيام')} onEnter={() => { setDeductionResult(store.addDeduction(staff.id, Number(deduction), deductionNote, month)); }} />
                    <div className="nq-act">
                        <Btn
                            kind="ghost"
                            onClick={() => {
                                const outcome = store.addDeduction(staff.id, Number(deduction), deductionNote, month);
                                setDeductionResult(outcome);
                                if (outcome.ok) {
                                    setDeduction('');
                                    setDeductionNote('');
                                }
                            }}
                            disabled={!deduction || !hasSalary}
                        >
                            {tr('staff.deduction.submit', 'سجّل الخصم')}
                        </Btn>
                    </div>
                    <Note result={deductionResult} />
                </Panel>

                <Panel title={tr('staff.pay.title', 'قبض المرتب')} sub={tr('staff.pay.sub', `الشهر ده ${monthLabel(month)}. المتبقي ${egp(Math.max(0, net))} ج.م بعد السلف والمدفوع.`, { month: monthLabel(month), left: egp(Math.max(0, net)) })}>
                    <div className="nq-act">
                        <Btn onClick={() => setPayResult(store.paySalary(staff.id, month))} disabled={net <= 0 || !hasSalary}>
                            {!hasSalary ? '—' : net <= 0 ? tr('staff.pay.nothing', 'مفيش متبقي الشهر ده') : tr('staff.pay.action', `اقبض ${egp(net)} ج.م من الخزينة`, { amount: egp(net) })}
                        </Btn>
                    </div>
                    <Note result={payResult} />
                    <p className="nq-fine">{tr('staff.pay.note', 'القسيمة فيها الأساس والسلف والصافي، مش ضريبة كسب عمل ولا تأمينات. الحسابين دول محتاجين قواعد رسمية ومحاسب، ومتأجلين بصراحة.')}</p>
                </Panel>

                <Panel title={tr('staff.moves.title', 'حركة المرتبات')} sub={tr('staff.moves.sub', 'كل سلفة وكل قبض وكل خصم، بتاريخه واسم اللي عمله.')}>
                    <ul className="nq-list">
                        {docs.map((doc) => (
                            <li key={doc.id}>
                                <span>
                                    {moveLabel(doc.kind)}: {doc.note}
                                    <br />
                                    <i>{dayText(doc.at)} · {monthLabel(doc.month)} · {doc.by}</i>
                                </span>
                                <b>{egp(doc.amount)} {tr('labels.money.unit', 'ج.م')}</b>
                            </li>
                        ))}
                    </ul>
                    {docs.length === 0 ? <p className="nq-sub">{tr('staff.moves.empty', 'مفيش حركات لسه.')}</p> : null}
                </Panel>

                <Panel title={tr('staff.slip.title', 'قسيمة راتب للطبع')} sub={tr('staff.slip.sub', 'القسيمة على مقاس ورقة، وبتتسلّم كمان كملف PDF.')}>
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSlip(!showSlip)}>{showSlip ? tr('staff.slip.hide', 'اقفل القسيمة') : tr('staff.slip.show', 'اعرض القسيمة')}</Btn>
                    </div>
                    <p className="nq-fine">{tr('staff.slip.note', 'الصفحة ممنوعة تفتح نافذة طباعة، فالقسيمة بتظهر هنا وبتتطبع من ملف الـPDF.')}</p>
                </Panel>

                {showSlip ? (
                    <Sheet title={tr('staff.slip.sheet_title', 'قسيمة راتب')} meta={tr('staff.slip.sheet_meta', `${store.data.shop.name} · ${staff.name} · ${monthLabel(month)}`, { shop: store.data.shop.name, name: staff.name, month: monthLabel(month) })}>
                        <Table
                            head={[tr('staff.slip.head_line', 'البند'), tr('staff.slip.head_amount', 'المبلغ (ج.م)')]}
                            rows={[
                                [tr('staff.slip.row_base', 'المرتب الأساسي'), egp(staff.salary)],
                                [tr('staff.slip.row_advances', 'سلف الشهر ده'), tr('staff.slip.deduction_prefix', `خصم ${egp(advanceSum)}`, { amount: egp(advanceSum) })],
                                [tr('staff.slip.row_deductions', 'خصومات الشهر'), tr('staff.slip.deduction_prefix', `خصم ${egp(deductionSum)}`, { amount: egp(deductionSum) })],
                                [tr('staff.slip.row_due', 'الصافي المستحق'), egp(salaryDue)],
                                [tr('staff.slip.row_paid', 'اتقبض في الشهر ده'), tr('staff.slip.deduction_prefix', `خصم ${egp(paidSum)}`, { amount: egp(paidSum) })],
                                [tr('staff.slip.row_left', 'الباقي'), egp(Math.max(0, net))],
                            ]}
                        />
                        <div className="nq-sheet-total">
                            <span>{tr('staff.slip.total', 'الصافي المستحق للشهر')}</span>
                            <b>{egp(salaryDue)} {tr('labels.money.unit', 'ج.م')}</b>
                        </div>
                        <Table
                            head={[tr('staff.slip.head_attendance', 'الحضور في الشهر'), tr('staff.slip.head_value', 'القيمة')]}
                            rows={[
                                [tr('staff.slip.row_days', 'أيام مسجلة'), num(totals.days)],
                                [tr('staff.slip.row_late', 'تأخير'), hoursText(totals.late)],
                                [tr('staff.slip.row_overtime', 'وقت إضافي'), hoursText(totals.overtime)],
                                [tr('staff.slip.row_missing_out', 'أيام من غير انصراف'), num(totals.missingOut)],
                            ]}
                        />
                        <p className="nq-sheet-foot">
                            {tr('staff.slip.foot', 'القسيمة دي بتسجيل البرنامج على الجهاز ده. مفيش فيها ضريبة كسب عمل ولا تأمينات، ومش بديل عن قسيمة المحاسب.')}
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }

    return (
        <>
            <ReportBar doc={staffDoc(store, monthKey(Date.now()))} note={tr('staff.reportbar', 'كشف المرتبات والحضور للشهر، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={num(people.staff.length)} label={tr('staff.kpi.count', 'موظف')} />
                <Kpi value={known ? egp(payroll) : '—'} label={tr('staff.kpi.payroll', 'إجمالي المرتبات')} />
                <Kpi value={known ? egp(dueNow) : '—'} label={tr('staff.kpi.left_month', 'متبقي الشهر ده')} />
                <Kpi value={monthLabel(month)} label={tr('staff.kpi.month', 'الشهر')} />
            </div>

            <Panel title={tr('staff.list.title', 'الموظفين')} sub={tr('staff.list.sub', 'كل واحد بمرتبه وشيفته. اضغط عليه تشوف سلفه ومرتبه وقسيمته.')}>
                <ul className="nq-pick">
                    {people.staff.map((item) => {
                        const net = netSalary(people, item, month);
                        return (
                            <li key={item.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenId(item.id)}>
                                    <span>
                                        <b>{num(item.name)}</b>
                                        <i>{tr('staff.list.row', `${item.job} · شيفت ${clockText(item.shiftStart)}–${clockText(item.shiftEnd)} · ${item.phone || sw('staff.list.no_phone', 'من غير رقم')}`, { job: item.job, from: clockText(item.shiftStart), to: clockText(item.shiftEnd), phone: item.phone || sw('staff.list.no_phone', 'من غير رقم') })}</i>
                                    </span>
                                    <span className="nq-pick-bal">{item.salaryKnown === false ? '—' : net > 0 ? tr('staff.list.left', `باقي ${egp(net)}`, { amount: egp(net) }) : tr('staff.list.paid', 'اتقبض')}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {people.staff.length === 0 ? <p className="nq-sub">{tr('staff.list.empty', 'مفيش موظفين مسجلين لسه.')}</p> : null}
            </Panel>

            <Panel title={tr('staff.payroll.title', 'كشف الرواتب للطبع')} sub={tr('staff.payroll.sub', `كل الموظفين في ${monthLabel(month)}: الأساس، السلف، الخصومات، المدفوع، والباقي.`, { month: monthLabel(month) })}>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => setShowPayroll(!showPayroll)}>{showPayroll ? tr('staff.payroll.hide', 'اقفل الكشف') : tr('staff.payroll.show', 'اعرض كشف الرواتب')}</Btn>
                </div>
                <p className="nq-fine">{tr('staff.payroll.note', 'الورقة دي بتتدّي للمحاسب أو تتحفظ في ملف الشهر. مفيش فيها ضريبة ولا تأمينات.')}</p>
            </Panel>

            {showPayroll ? (
                <Sheet title={tr('staff.payroll.sheet_title', 'كشف رواتب')} meta={tr('staff.payroll.sheet_meta', `${store.data.shop.name} · ${monthLabel(month)} · ${num(people.staff.length)} موظف`, { shop: store.data.shop.name, month: monthLabel(month), count: num(people.staff.length) })}>
                    <Table
                        head={[
                            tr('staff.payroll.head_name', 'الموظف'),
                            tr('staff.payroll.head_base', 'الأساس'),
                            tr('staff.payroll.head_advance', 'سلف'),
                            tr('staff.payroll.head_deduction', 'خصم'),
                            tr('staff.payroll.head_paid', 'اتقبض'),
                            tr('staff.payroll.head_left', 'الباقي'),
                        ]}
                        rows={people.staff.map((member) => [
                            `${member.name} — ${member.job}`,
                            egp(member.salary),
                            egp(advancesInMonth(people, member.id, month)),
                            egp(deductionsInMonth(people, member.id, month)),
                            egp(paidInMonth(people, member.id, month)),
                            egp(Math.max(0, netSalary(people, member, month))),
                        ])}
                    />
                    <div className="nq-sheet-total">
                        <span>{tr('staff.payroll.total', 'إجمالي المتبقي في الشهر')}</span>
                        <b>{egp(people.staff.reduce((sum, member) => sum + Math.max(0, netSalary(people, member, month)), 0))} {tr('labels.money.unit', 'ج.م')}</b>
                    </div>
                    <p className="nq-sheet-foot">{tr('staff.payroll.foot', 'الكشف من حركات المرتبات المسجلة على الجهاز. مفيش ضريبة كسب عمل ولا تأمينات، ومش بديل عن كشف المحاسب.')}</p>
                </Sheet>
            ) : null}

            <Panel title={tr('staff.new.title', 'موظف جديد')} sub={tr('staff.new.sub', 'الاسم والوظيفة والمرتب ووقت الشيفت. الشيفت هو اللي بيتحسب عليه التأخير والإضافي.')}>
                <Field label={tr('staff.new.name', 'الاسم')} value={name} onChange={setName} placeholder={tr('staff.new.name_placeholder', 'كريم فتحي')} />
                <Field label={tr('staff.new.phone', 'الموبايل')} value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <Field label={tr('staff.new.job', 'الوظيفة')} value={job} onChange={setJob} placeholder={tr('staff.new.job_placeholder', 'فني صيانة')} />
                <Field label={tr('staff.new.salary', 'المرتب الشهري (ج.م)')} value={salary} onChange={setSalary} inputMode="numeric" placeholder="7500" />
                <Field label={tr('staff.new.shift_start', 'بداية الشيفت')} value={shiftStart} onChange={setShiftStart} placeholder="11:00" hint={tr('staff.new.shift_start_hint', 'بالشكل ١١:٠٠')} />
                <Field label={tr('staff.new.shift_end', 'نهاية الشيفت')} value={shiftEnd} onChange={setShiftEnd} placeholder="20:00" hint={tr('staff.new.shift_end_hint', 'بالشكل ٢٠:٠٠')} />
                <div className="nq-act">
                    <Btn
                        onClick={() => {
                            const outcome = store.addStaff({ name, phone, job, salary: Number(salary), shiftStart, shiftEnd });
                            setAddResult(outcome);
                            if (outcome.ok) {
                                setName('');
                                setPhone('');
                                setJob('');
                                setSalary('');
                            }
                        }}
                        disabled={!name.trim() || !salary}
                    >
                        {tr('staff.new.submit', 'ضيف الموظف')}
                    </Btn>
                </div>
                <Note result={addResult} />
            </Panel>
        </>
    );
}
