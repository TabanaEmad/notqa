import React, { useState } from 'react';
import { num } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { clock, dayLabel, dayLines, hoursLabel, monthKey, monthLabel, monthTotals, punchOf } from './lib/ops';
import { dayKey, formatDay, formatTime } from './lib/model';
import type { Staff } from './lib/ops';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { attendanceDoc } from './lib/docs';

function TodayCard({ store, member, onResult }: { store: Store; member: Staff; onResult: (result: Result) => void }) {
    const today = dayKey(Date.now());
    const punch = punchOf(store.ops.people, member.id, today);
    const start = member.shiftStart;
    const late = punch ? Math.max(0, punch.i - (Number(start.split(':')[0]) * 60 + Number(start.split(':')[1]))) : 0;

    return (
        <div className="nq-attend">
            <div className="nq-attend-top">
                <div>
                    <p className="nq-name">{num(member.name)}</p>
                    <p className="nq-sub">{member.job} · شيفت {member.shiftStart}–{member.shiftEnd}</p>
                </div>
                <span className={punch && punch.o !== null ? 'nq-flag is-done' : punch ? 'nq-flag is-in' : 'nq-flag'}>{punch ? (punch.o !== null ? 'خلص يومه' : 'حاضر') : 'لسه مجاش'}</span>
            </div>
            <ul className="nq-list">
                <li>
                    <span>حضور</span>
                    <b>{punch ? clock(punch.i) : '—'}</b>
                </li>
                <li>
                    <span>انصراف</span>
                    <b>{punch && punch.o !== null ? clock(punch.o) : '—'}</b>
                </li>
                <li>
                    <span>تأخير</span>
                    <b>{punch ? hoursLabel(late) : '—'}</b>
                </li>
            </ul>
            <div className="nq-act nq-act-row">
                {!punch ? (
                    <Btn small onClick={() => onResult(store.punchIn(member.id))}>سجّل حضور دلوقتي</Btn>
                ) : punch.o === null ? (
                    <Btn small kind="teal" onClick={() => onResult(store.punchOut(member.id))}>سجّل انصراف دلوقتي</Btn>
                ) : (
                    <span className="nq-fine">اليوم مقفول. التعديل من صاحب المحل بس.</span>
                )}
            </div>
            <p className="nq-fine">الوقت اللي بيتسجل هو وقت الجهاز دلوقتي: {formatTime(Date.now())}.</p>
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
    const mine = people.staff.find((member) => member.phone === store.me.phone) || null;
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
            <ReportBar doc={attendanceDoc(store, month)} note="كل تسجيلات الشهر، ملف أو ورقة." />
            <div className="nq-kpis">
                <Kpi value={todayPunches.length} label="حضروا النهاردة" />
                <Kpi value={people.staff.length} label="موظفين مسجلين" />
                <Kpi value={todayPunches.filter((punch) => punch.o !== null).length} label="انصرفوا" />
                <Kpi value={hoursLabel(lateToday)} label="تأخير النهاردة" />
            </div>

            <Panel title={`حضور ${formatDay(Date.now())}`} sub="التسجيل بالوقت الحقيقي للجهاز. التأخير محسوب على بداية الشيفت، والإضافي على نهايته.">
                {visible.length === 0 ? <p className="nq-sub">مفيش موظف مربوط بالحساب ده. صاحب المحل بيضيف الموظفين من «الناس ← الموظفين».</p> : null}
                {visible.map((member) => (
                    <TodayCard key={member.id} store={store} member={member} onResult={setResult} />
                ))}
                <Note result={result} />
            </Panel>

            <Panel title={`شهر ${monthLabel(month)}`} sub="مجموع الأيام والتأخير والإضافي لكل موظف، من نفس تسجيلات الحضور.">
                <ul className="nq-list">
                    {visible.map((member) => {
                        const totals = monthTotals(dayLines(people, member, month));
                        return (
                            <li key={member.id}>
                                <span>
                                    {member.name}
                                    <br />
                                    <i>{totals.days} يوم · تأخير {hoursLabel(totals.late)} · إضافي {hoursLabel(totals.overtime)}</i>
                                </span>
                                <b>{hoursLabel(totals.worked)}</b>
                            </li>
                        );
                    })}
                </ul>
                {isOwner ? (
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => setShowSheet(!showSheet)}>{showSheet ? 'اقفل الكشف' : 'كشف الحضور للطبع'}</Btn>
                    </div>
                ) : null}
                <p className="nq-fine">الصفحة ممنوعة تفتح نافذة طباعة، فالكشف بيظهر هنا على مقاس ورقة، وبيتسلّم كمان كملف PDF جاهز للطبع.</p>
            </Panel>

            {showSheet && isOwner ? (
                <Sheet title="كشف حضور شهري" meta={`${store.data.shop.name} · ${monthLabel(month)} · ${visible.length} موظف`}>
                    {visible.map((member) => {
                        const lines = dayLines(people, member, month);
                        const totals = monthTotals(lines);
                        return (
                            <div key={member.id} className="nq-sheet-block">
                                <p className="nq-sheet-sub">{member.name} — {member.job} · شيفت {member.shiftStart}–{member.shiftEnd}</p>
                                <Table
                                    head={['اليوم', 'حضور', 'انصراف', 'تأخير', 'إضافي']}
                                    rows={lines.slice(0, 31).map((line) => [
                                        dayLabel(line.day),
                                        clock(line.inMin),
                                        line.outMin === null ? 'لسه' : clock(line.outMin),
                                        line.late ? `${line.late} د` : '—',
                                        line.overtime ? `${line.overtime} د` : '—',
                                    ])}
                                />
                                <div className="nq-sheet-total">
                                    <span>{totals.days} يوم · تأخير {hoursLabel(totals.late)} · إضافي {hoursLabel(totals.overtime)}</span>
                                    <b>{hoursLabel(totals.worked)}</b>
                                </div>
                            </div>
                        );
                    })}
                    <p className="nq-sheet-foot">الكشف من تسجيلات الحضور والانصراف على جهاز المحل. الأيام اللي ملهاش تسجيل مش مكتوبة، ومش محسوبة غياب.</p>
                </Sheet>
            ) : null}

            {isOwner ? (
                <Panel title="تعديل حضور" sub="لو حد نسي يسجل أو الوقت غلط. التعديل بيتكتب باسم اللي عدّل.">
                    <div className="nq-pick">
                        <ul className="nq-pick">
                            {people.staff.map((member) => (
                                <li key={member.id}>
                                    <button type="button" className={editId === member.id ? 'nq-pick-row is-on' : 'nq-pick-row'} onClick={() => { setEditId(member.id); const punch = punchOf(people, member.id, editDay); setEditIn(punch ? clock(punch.i) : member.shiftStart); setEditOut(punch && punch.o !== null ? clock(punch.o) : member.shiftEnd); }}>
                                        <span>
                                            <b>{num(member.name)}</b>
                                            <i>{num(member.job)}</i>
                                        </span>
                                        <span className="nq-pick-bal">{editId === member.id ? 'مختار' : 'اختار'}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <Field label="اليوم" value={editDay} onChange={setEditDay} placeholder="2026-12-13" hint="بالشكل 2026-12-13" />
                    <Field label="وقت الحضور" value={editIn} onChange={setEditIn} placeholder="10:15" />
                    <Field label="وقت الانصراف" value={editOut} onChange={setEditOut} placeholder="19:30" hint="سيبه فاضي لو لسه ما انصرفش" />
                    <div className="nq-act">
                        <Btn
                            kind="ghost"
                            disabled={!editId}
                            onClick={() => {
                                if (!editId) return;
                                setEditResult(store.setPunch(editId, editDay, editIn, editOut));
                            }}
                        >
                            احفظ التعديل
                        </Btn>
                    </div>
                    <Note result={editResult} />
                </Panel>
            ) : null}
        </>
    );
}
