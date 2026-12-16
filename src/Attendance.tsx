import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { clock, dayLabel, dayLines, hoursLabel, monthKey, monthLabel, monthTotals, punchOf } from './lib/ops';
import { dayKey } from './lib/model';
import { storeWord } from './i18n/store';
import type { Staff } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { attendanceDoc } from './lib/docs';

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

// The dates follow the page's language and its numerals: formatDay in
// lib/model is Arabic-only.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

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

function TodayCard({ store, member, onResult }: { store: Store; member: Staff; onResult: (result: Result) => void }) {
    const today = dayKey(Date.now());
    const punch = punchOf(store.ops.people, member.id, today);
    const pending = store.pendingPunch(member.id, today);
    const actionPunch = pending || punch;
    const start = member.shiftStart;
    const late = punch && start ? Math.max(0, punch.i - (Number(start.split(':')[0]) * 60 + Number(start.split(':')[1]))) : 0;

    return (
        <div className="nq-attend">
            <div className="nq-attend-top">
                <div>
                    <p className="nq-name">{num(member.name)}</p>
                    <p className="nq-sub">{member.job} · {sw('attendance.shift', 'شيفت')} {clockText(member.shiftStart)}–{clockText(member.shiftEnd)}</p>
                </div>
                <span className={punch && punch.o !== null ? 'nq-flag is-done' : punch ? 'nq-flag is-in' : 'nq-flag'}>{pending ? tr('books.attendance_short_pending', 'مستني الرفع') : punch ? (punch.o !== null ? tr('attendance.flag.done', 'خلص يومه') : tr('attendance.flag.in', 'حاضر')) : tr('attendance.flag.absent', 'لسه مجاش')}</span>
            </div>
            <ul className="nq-list">
                <li>
                    <span>{tr('attendance.row.in', 'حضور')}</span>
                    <b>{punch ? clockText(clock(punch.i)) : '—'}</b>
                </li>
                <li>
                    <span>{tr('attendance.row.out', 'انصراف')}</span>
                    <b>{punch && punch.o !== null ? clockText(clock(punch.o)) : '—'}</b>
                </li>
                <li>
                    <span>{tr('attendance.row.late', 'تأخير')}</span>
                    <b>{punch && start ? hoursText(late) : '—'}</b>
                </li>
            </ul>
            {pending ? <p className="nq-fine">{tr('books.attendance_pending', 'في تسجيل مستني الرفع، مش محسوب في الكشف لحد ما السيرفر يؤكده.')}</p> : null}
            <div className="nq-act nq-act-row">
                {!actionPunch ? (
                    <Btn small onClick={() => onResult(store.punchIn(member.id))}>{tr('attendance.punch.in', 'سجّل حضور دلوقتي')}</Btn>
                ) : actionPunch.o === null ? (
                    <Btn small kind="teal" onClick={() => onResult(store.punchOut(member.id))}>{tr('attendance.punch.out', 'سجّل انصراف دلوقتي')}</Btn>
                ) : (
                    <span className="nq-fine">{tr('attendance.day_closed', 'اليوم مقفول. التعديل من صاحب المحل بس.')}</span>
                )}
            </div>
            <p className="nq-fine">{tr('attendance.device_time', `الوقت اللي بيتسجل هو وقت الجهاز دلوقتي: ${timeText(Date.now())}.`, { time: timeText(Date.now()) })}</p>
        </div>
    );
}

export function Attendance({ store }: { store: Store }) {
    const people = store.ops.people;
    const month = monthKey(Date.now());
    const today = dayKey(Date.now());
    const [result, setResult] = useState<Result | null>(null);
    const [showSheet, setShowSheet] = useState(false);
    const [editId, setEditId] = useState<string | null>(null);
    const [editDay, setEditDay] = useState(today);
    const [editIn, setEditIn] = useState('10:00');
    const [editOut, setEditOut] = useState('19:00');
    const [editResult, setEditResult] = useState<Result | null>(null);

    const isOwner = store.can('attendance.all');
    const mine = people.staff.find((member) => store.books ? member.id === store.books.mineStaffId : member.phone === store.me.phone) || null;
    const visible = isOwner ? people.staff : mine ? [mine] : [];
    const todayPunches = people.punches.filter((punch) => punch.d === today);
    const lateToday = todayPunches.reduce((sum, punch) => {
        const member = people.staff.find((item) => item.id === punch.s);
        if (!member) return sum;
        const start = Number(member.shiftStart.split(':')[0]) * 60 + Number(member.shiftStart.split(':')[1]);
        return sum + Math.max(0, punch.i - start);
    }, 0);

    return (
        <>
            <ReportBar doc={attendanceDoc(store, month)} note={tr('attendance.reportbar', 'كل تسجيلات الشهر، ملف أو ورقة.')} />
            <div className="nq-kpis">
                <Kpi value={num(todayPunches.length)} label={tr('attendance.kpi.today', 'حضروا النهاردة')} />
                <Kpi value={num(people.staff.length)} label={tr('attendance.kpi.count', 'موظفين مسجلين')} />
                <Kpi value={num(todayPunches.filter((punch) => punch.o !== null).length)} label={tr('attendance.kpi.out', 'انصرفوا')} />
                <Kpi value={hoursText(lateToday)} label={tr('attendance.kpi.late', 'تأخير النهاردة')} />
            </div>

            <Panel title={tr('attendance.today.title', `حضور ${dayText(Date.now())}`, { date: dayText(Date.now()) })} sub={tr('attendance.today.sub', 'التسجيل بالوقت الحقيقي للجهاز. التأخير محسوب على بداية الشيفت، والإضافي على نهايته.')}>
                {visible.length === 0 && store.books ? <p className="nq-sub">{tr('books.attendance_no_link', 'مفيش موظف مربوط بالحساب ده على السيرفر. صاحب المحل يراجع الربط.')}</p> : null}
                {visible.length === 0 && !store.books ? <p className="nq-sub">{tr('attendance.today.no_staff', 'مفيش موظف مربوط بالحساب ده. صاحب المحل بيضيف الموظفين من «الناس ← الموظفين».')}</p> : null}
                {visible.map((member) => (
                    <TodayCard key={member.id} store={store} member={member} onResult={setResult} />
                ))}
                <Note result={result} />
            </Panel>

            <Panel title={tr('attendance.month.title', `شهر ${monthLabel(month)}`, { month: monthLabel(month) })} sub={tr('attendance.month.sub', 'مجموع الأيام والتأخير والإضافي لكل موظف، من نفس تسجيلات الحضور.')}>
                <ul className="nq-list">
                    {visible.map((member) => {
                        const totals = monthTotals(dayLines(people, member, month));
                        return (
                            <li key={member.id}>
                                <span>
                                    {member.name}
                                    <br />
                                    <i>{tr('attendance.month.row', `${num(totals.days)} يوم · تأخير ${hoursText(totals.late)} · إضافي ${hoursText(totals.overtime)}`, { days: num(totals.days), late: hoursText(totals.late), overtime: hoursText(totals.overtime) })}</i>
                                </span>
                                <b>{hoursText(totals.worked)}</b>
                            </li>
                        );
                    })}
                </ul>
                {isOwner ? (
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? tr('attendance.sheet.hide', 'اقفل الكشف') : tr('attendance.sheet.show', 'كشف الحضور للطبع')}</Btn>
                    </div>
                ) : null}
                <p className="nq-fine">{tr('attendance.sheet.note', 'الصفحة ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، وبيتسلّم كمان كملف PDF جاهز للطبع.')}</p>
            </Panel>

            {showSheet && isOwner ? (
                <Sheet title={tr('attendance.sheet.title', 'كشف حضور شهري')} meta={tr('attendance.sheet.meta', `${store.data.shop.name} · ${monthLabel(month)} · ${num(visible.length)} موظف`, { shop: store.data.shop.name, month: monthLabel(month), count: num(visible.length) })}>
                    {visible.map((member) => {
                        const lines = dayLines(people, member, month);
                        const totals = monthTotals(lines);
                        return (
                            <div key={member.id} className="nq-sheet-block">
                                <p className="nq-sheet-sub">{tr('attendance.sheet.block', `${member.name} — ${member.job} · شيفت ${clockText(member.shiftStart)}–${clockText(member.shiftEnd)}`, { name: member.name, job: member.job, from: clockText(member.shiftStart), to: clockText(member.shiftEnd) })}</p>
                                <Table
                                    head={[
                                        tr('attendance.sheet.head_day', 'اليوم'),
                                        tr('attendance.sheet.head_in', 'حضور'),
                                        tr('attendance.sheet.head_out', 'انصراف'),
                                        tr('attendance.sheet.head_late', 'تأخير'),
                                        tr('attendance.sheet.head_overtime', 'إضافي'),
                                    ]}
                                    rows={lines.slice(0, 31).map((line) => [
                                        dayLabel(line.day, activeLang()),
                                        clockText(clock(line.inMin)),
                                        line.outMin === null ? tr('attendance.sheet.not_yet', 'لسه') : clockText(clock(line.outMin)),
                                        line.late ? tr('attendance.sheet.minutes', `${num(line.late)} د`, { minutes: num(line.late) }) : '—',
                                        line.overtime ? tr('attendance.sheet.minutes', `${num(line.overtime)} د`, { minutes: num(line.overtime) }) : '—',
                                    ])}
                                />
                                <div className="nq-sheet-total">
                                    <span>{tr('attendance.month.row', `${num(totals.days)} يوم · تأخير ${hoursText(totals.late)} · إضافي ${hoursText(totals.overtime)}`, { days: num(totals.days), late: hoursText(totals.late), overtime: hoursText(totals.overtime) })}</span>
                                    <b>{hoursText(totals.worked)}</b>
                                </div>
                            </div>
                        );
                    })}
                    <p className="nq-sheet-foot">{store.books ? tr('books.attendance_sheet', 'الكشف من تسجيلات الحضور على السيرفر. الأيام اللي ملهاش تسجيل مش محسوبة غياب.') : tr('attendance.sheet.foot', 'الكشف من تسجيلات الحضور والانصراف على جهاز المحل. الأيام اللي ملهاش تسجيل مش مكتوبة، ومش محسوبة غياب.')}</p>
                </Sheet>
            ) : null}

            {isOwner ? (
                <Panel title={tr('attendance.edit.title', 'تعديل حضور')} sub={tr('attendance.edit.sub', 'لو حد نسي يسجل أو الوقت غلط. التعديل بيتكتب باسم اللي عدّل.')}>
                    <div className="nq-pick">
                        <ul className="nq-pick">
                            {people.staff.map((member) => (
                                <li key={member.id}>
                                    <button type="button" className={editId === member.id ? 'nq-pick-row is-on' : 'nq-pick-row'} onClick={() => { setEditId(member.id); const punch = punchOf(people, member.id, editDay); setEditIn(punch ? clock(punch.i) : member.shiftStart); setEditOut(punch && punch.o !== null ? clock(punch.o) : member.shiftEnd); }}>
                                        <span>
                                            <b>{num(member.name)}</b>
                                            <i>{num(member.job)}</i>
                                        </span>
                                        <span className="nq-pick-bal">{editId === member.id ? tr('attendance.edit.chosen', 'مختار') : tr('attendance.edit.choose', 'اختار')}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <Field label={tr('attendance.edit.day', 'اليوم')} value={editDay} onChange={setEditDay} placeholder="2026-12-13" hint={tr('attendance.edit.day_hint', 'بالشكل 2026-12-13')} />
                    <Field label={tr('attendance.edit.in', 'وقت الحضور')} value={editIn} onChange={setEditIn} placeholder="10:15" />
                    <Field label={tr('attendance.edit.out', 'وقت الانصراف')} value={editOut} onChange={setEditOut} placeholder="19:30" hint={tr('attendance.edit.out_hint', 'سيبه فاضي لو لسه ما انصرفش')} />
                    <div className="nq-act">
                        <Btn
                            kind="ghost"
                            disabled={!editId}
                            onClick={() => {
                                if (!editId) return;
                                setEditResult(store.setPunch(editId, editDay, editIn, editOut));
                            }}
                        >
                            {tr('attendance.edit.save', 'احفظ التعديل')}
                        </Btn>
                    </div>
                    <Note result={editResult} />
                </Panel>
            ) : null}
        </>
    );
}
