import React, { useState } from 'react';
import { num } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { advancesInMonth, dayLines, deductionsInMonth, egp, hoursLabel, monthKey, monthLabel, monthTotals, netSalary, paidInMonth, staffDocsOf } from './lib/ops';
import { formatDay } from './lib/model';
import type { Staff } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { staffDoc } from './lib/docs';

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
    const dueNow = people.staff.reduce((sum, member) => sum + Math.max(0, netSalary(people, member, month)), 0);

    if (staff) {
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
                        <p className="nq-sub">{tr('staff.detail.meta', `${staff.job} · شيفت ${clockText(staff.shiftStart)}–${clockText(staff.shiftEnd)} · مرتب ${egp(staff.salary)} ج.م`, { job: staff.job, from: clockText(staff.shiftStart), to: clockText(staff.shiftEnd), salary: egp(staff.salary) })}</p>
                    </div>
                    <Btn kind="ghost" small onClick={() => { setOpenId(null); setShowSlip(false); setAdvanceResult(null); setPayResult(null); }}>رجوع للقائمة</Btn>
                </div>

                <div className="nq-kpis">
                    <Kpi value={egp(staff.salary)} label="المرتب الشهري" />
                    <Kpi value={egp(advanceSum)} label="سلف الشهر" />
                    <Kpi value={egp(deductionSum)} label="خصومات الشهر" />
                    <Kpi value={egp(paidSum)} label="اتقبض الشهر ده" />
                    <Kpi value={egp(Math.max(0, net))} label="الباقي" />
                </div>

                <Panel title="سلفة" sub={`السلفة بتتخصم من مرتب الشهر ده، وبتخرج من الخزينة في نفس اللحظة.`}>
                    <Field label="مبلغ السلفة (ج.م)" value={advance} onChange={setAdvance} inputMode="decimal" placeholder="1000" />
                    <Field label="ملاحظة" value={advanceNote} onChange={setAdvanceNote} placeholder="سلفة نصف الشهر" onEnter={() => { setAdvanceResult(store.payAdvance(staff.id, Number(advance), advanceNote)); }} />
                    <div className="nq-act">
                        <Btn kind="ghost" onClick={() => { const outcome = store.payAdvance(staff.id, Number(advance), advanceNote); setAdvanceResult(outcome); if (outcome.ok) { setAdvance(''); setAdvanceNote(''); } }} disabled={!advance}>
                            اقبض السلفة
                        </Btn>
                    </div>
                    <Note result={advanceResult} />
                </Panel>

                <Panel title="خصم على الشهر" sub="الخصم بيقلل المتبقي في الشهر، ومش بيطلع فلوس من الخزينة.">
                    <Field label="مبلغ الخصم (ج.م)" value={deduction} onChange={setDeduction} inputMode="decimal" placeholder="200" />
                    <Field label="سبب الخصم" value={deductionNote} onChange={setDeductionNote} placeholder="تأخير ٣ أيام" onEnter={() => { setDeductionResult(store.addDeduction(staff.id, Number(deduction), deductionNote, month)); }} />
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
                            disabled={!deduction}
                        >
                            سجّل الخصم
                        </Btn>
                    </div>
                    <Note result={deductionResult} />
                </Panel>

                <Panel title="قبض المرتب" sub={`الشهر ده ${monthLabel(month)}. المتبقي ${egp(Math.max(0, net))} ج.م بعد السلف والمدفوع.`}>
                    <div className="nq-act">
                        <Btn onClick={() => setPayResult(store.paySalary(staff.id, month))} disabled={net <= 0}>
                            {net <= 0 ? 'مفيش متبقي الشهر ده' : `اقبض ${egp(net)} ج.م من الخزينة`}
                        </Btn>
                    </div>
                    <Note result={payResult} />
                    <p className="nq-fine">القسيمة فيها الأساس والسلف والصافي، مش ضريبة كسب عمل ولا تأمينات. الحسابين دول محتاجين قواعد رسمية ومحاسب، ومتأجلين بصراحة.</p>
                </Panel>

                <Panel title="حركة المرتبات" sub="كل سلفة وكل قبض، بتاريخه واسم اللي قبض.">
                    <ul className="nq-list">
                        {docs.map((doc) => (
                            <li key={doc.id}>
                                <span>
                                    {doc.kind === 'advance' ? 'سلفة' : 'مرتب'}: {doc.note}
                                    <br />
                                    <i>{formatDay(doc.at)} · {monthLabel(doc.month)} · {doc.by}</i>
                                </span>
                                <b>{egp(doc.amount)} ج.م</b>
                            </li>
                        ))}
                    </ul>
                    {docs.length === 0 ? <p className="nq-sub">مفيش حركات لسه.</p> : null}
                </Panel>

                <Panel title="قسيمة راتب للطبع" sub="القسيمة على مقاس ورقة، وبتتسلّم كمان كملف PDF.">
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSlip(!showSlip)}>{showSlip ? 'اقفل القسيمة' : 'اعرض القسيمة'}</Btn>
                    </div>
                    <p className="nq-fine">الصفحة ممنوعة تفتح نافذة طباعة، فالقسيمة بتظهر هنا وبتتطبع من ملف الـPDF.</p>
                </Panel>

                {showSlip ? (
                    <Sheet title="قسيمة راتب" meta={`${store.data.shop.name} · ${staff.name} · ${monthLabel(month)}`}>
                        <Table
                            head={['البند', 'المبلغ (ج.م)']}
                            rows={[
                                ['المرتب الأساسي', egp(staff.salary)],
                                ['سلف الشهر ده', `خصم ${egp(advanceSum)}`],
                                ['خصومات الشهر', `خصم ${egp(deductionSum)}`],
                                ['الصافي المستحق', egp(salaryDue)],
                                ['اتقبض في الشهر ده', `خصم ${egp(paidSum)}`],
                                ['الباقي', egp(Math.max(0, net))],
                            ]}
                        />
                        <div className="nq-sheet-total">
                            <span>الصافي المستحق للشهر</span>
                            <b>{egp(salaryDue)} ج.م</b>
                        </div>
                        <Table
                            head={['الحضور في الشهر', 'القيمة']}
                            rows={[
                                ['أيام مسجلة', String(totals.days)],
                                ['تأخير', hoursLabel(totals.late)],
                                ['وقت إضافي', hoursLabel(totals.overtime)],
                                ['أيام من غير انصراف', String(totals.missingOut)],
                            ]}
                        />
                        <p className="nq-sheet-foot">
                            القسيمة دي بتسجيل البرنامج على الجهاز ده. مفيش فيها ضريبة كسب عمل ولا تأمينات، ومش بديل عن قسيمة المحاسب.
                        </p>
                    </Sheet>
                ) : null}
            </>
        );
    }

    return (
        <>
            <ReportBar doc={staffDoc(store, monthKey(Date.now()))} note="كشف المرتبات والحضور للشهر، ملف أو ورقة." />
            <div className="nq-kpis">
                <Kpi value={people.staff.length} label="موظف" />
                <Kpi value={egp(payroll)} label="إجمالي المرتبات" />
                <Kpi value={egp(dueNow)} label="متبقي الشهر ده" />
                <Kpi value={monthLabel(month)} label="الشهر" />
            </div>

            <Panel title="الموظفين" sub="كل واحد بمرتبه وشيفته. اضغط عليه تشوف سلفه ومرتبه وقسيمته.">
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
                                    <span className="nq-pick-bal">{net > 0 ? `باقي ${egp(net)}` : 'اتقبض'}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                {people.staff.length === 0 ? <p className="nq-sub">مفيش موظفين مسجلين لسه.</p> : null}
            </Panel>

            <Panel title="كشف الرواتب للطبع" sub={`كل الموظفين في ${monthLabel(month)}: الأساس، السلف، الخصومات، المدفوع، والباقي.`}>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => setShowPayroll(!showPayroll)}>{showPayroll ? 'اقفل الكشف' : 'اعرض كشف الرواتب'}</Btn>
                </div>
                <p className="nq-fine">الورقة دي بتتدّي للمحاسب أو تتحفظ في ملف الشهر. مفيش فيها ضريبة ولا تأمينات.</p>
            </Panel>

            {showPayroll ? (
                <Sheet title="كشف رواتب" meta={`${store.data.shop.name} · ${monthLabel(month)} · ${people.staff.length} موظف`}>
                    <Table
                        head={['الموظف', 'الأساس', 'سلف', 'خصم', 'اتقبض', 'الباقي']}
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
                        <span>إجمالي المتبقي في الشهر</span>
                        <b>{egp(people.staff.reduce((sum, member) => sum + Math.max(0, netSalary(people, member, month)), 0))} ج.م</b>
                    </div>
                    <p className="nq-sheet-foot">الكشف من حركات المرتبات المسجلة على الجهاز. مفيش ضريبة كسب عمل ولا تأمينات، ومش بديل عن كشف المحاسب.</p>
                </Sheet>
            ) : null}

            <Panel title="موظف جديد" sub="الاسم والوظيفة والمرتب ووقت الشيفت. الشيفت هو اللي بيتحسب عليه التأخير والإضافي.">
                <Field label="الاسم" value={name} onChange={setName} placeholder="كريم فتحي" />
                <Field label="الموبايل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <Field label="الوظيفة" value={job} onChange={setJob} placeholder="فني صيانة" />
                <Field label="المرتب الشهري (ج.م)" value={salary} onChange={setSalary} inputMode="numeric" placeholder="7500" />
                <Field label="بداية الشيفت" value={shiftStart} onChange={setShiftStart} placeholder="11:00" hint="بالشكل ١١:٠٠" />
                <Field label="نهاية الشيفت" value={shiftEnd} onChange={setShiftEnd} placeholder="20:00" hint="بالشكل ٢٠:٠٠" />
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
                        ضيف الموظف
                    </Btn>
                </div>
                <Note result={addResult} />
            </Panel>
        </>
    );
}
