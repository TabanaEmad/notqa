import React, { useEffect, useMemo, useState } from 'react';
import { useLang } from './lib/lang';
import { num } from './lib/i18n';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { formatDay, formatTime } from './lib/model';
import { NOTE_CAP } from './lib/ops';
import type { Note as NoteRow, NoteTarget } from './lib/ops';
import type { Store } from './store';

// Notes: one place to write something once, and it shows up where the work
// happens. The tab is for writing and reading them all; the strip above the
// screen is for the one that is due right now; the sheet on open is for what
// came due while the app was closed.
//
// What the browser cannot do: wake itself. A note due at 9am shows when the app
// is opened, not at 9am. For anything that must not be missed, the calendar file
// puts the reminder in the phone's own calendar, which does not need a server.

const TARGET_LABEL: Record<NoteTarget, string> = {
    shop: 'المحل',
    customer: 'عميل',
    supplier: 'مورد',
    item: 'صنف',
    staff: 'موظف',
    shift: 'وردية',
    invoice: 'فاتورة',
    campaign: 'حملة',
};

const TARGET_ORDER: NoteTarget[] = ['shop', 'customer', 'supplier', 'item', 'staff', 'shift', 'invoice', 'campaign'];

function dueText(note: NoteRow): string {
    if (!note.due) return 'من غير ميعاد';
    const days = Math.ceil((note.due - Date.now()) / 86400000);
    if (note.due <= Date.now()) return `استحقت ${formatDay(note.due)}`;
    if (days === 0) return 'النهاردة';
    if (days === 1) return 'بكرة';
    return `بعد ${days} يوم · ${formatDay(note.due)}`;
}

// A note that is due: has a day, the day has come, not done, not snoozed.
function isDue(note: NoteRow, now: number): boolean {
    if (note.done || !note.due) return false;
    if (note.snoozeUntil && note.snoozeUntil > now) return false;
    return note.due <= now;
}

// The .ics file: one event per note, all-day on its due day. The phone's
// calendar does the reminding, so nothing here needs a server or a permission.
function icsFor(notes: NoteRow[], shopName: string): string {
    const stamp = (ms: number) => {
        const d = new Date(ms);
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
    };
    const day = (ms: number) => {
        const d = new Date(ms);
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    };
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'PRODID:-//notqa//notes//AR'];
    for (const note of notes) {
        if (!note.due) continue;
        const what = note.refName ? `${TARGET_LABEL[note.target]}: ${note.refName}` : TARGET_LABEL[note.target];
        const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
        lines.push(
            'BEGIN:VEVENT',
            `UID:${note.id}@notqa`,
            `DTSTAMP:${stamp(Date.now())}`,
            // 9am on the due day, in the phone's own local time (no Z, so the
            // calendar does not shift it). The alarm fires at the start of the
            // event: TRIGGER:-PT9H on an all-day event used to mean 3pm the day
            // before, which is not what "remind me that day" means.
            `DTSTART:${day(note.due)}T090000`,
            `DTEND:${day(note.due)}T091500`,
            `SUMMARY:${text(`نقطة · ${shopName}`)}`,
            `DESCRIPTION:${text(`${what} — ${note.text}`)}`,
            'BEGIN:VALARM',
            'TRIGGER:-PT0M',
            'ACTION:DISPLAY',
            `DESCRIPTION:${text(note.text.slice(0, 60))}`,
            'END:VALARM',
            'END:VEVENT',
        );
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
}

function downloadIcs(name: string, body: string) {
    const blob = new Blob([body], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}.ics`;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 20000);
}

// The strip: one line, at most one note, with تم and بعدين. It never covers the
// screen and it never opens a dialog.
export function NoteStrip({ store }: { store: Store }) {
    const [tick, setTick] = useState(0);
    const [hidden, setHidden] = useState<string[]>([]);
    const [result, setResult] = useState<Result | null>(null);
    useEffect(() => {
        const timer = window.setInterval(() => setTick((value) => value + 1), 60000);
        return () => window.clearInterval(timer);
    }, []);
    const now = Date.now();
    void tick;
    const due = useMemo(() => {
        const notes = (store.ops.front.notes || []).filter((note) => isDue(note, now) && !hidden.includes(note.id));
        const visible = store.role === 'owner' ? notes : notes.filter((note) => note.visibility === 'cashier');
        // Money first, then the oldest thing that came due.
        return visible.sort((a, b) => {
            const money = (note: NoteRow) => (note.target === 'supplier' || note.target === 'invoice' ? 0 : 1);
            return money(a) - money(b) || a.due! - b.due!;
        });
    }, [store.ops.front.notes, store.role, now, hidden]);
    const note = due[0] || null;
    if (!note) return null;
    return (
        <div className="nq-notestrip">
            <span>
                <b>{TARGET_LABEL[note.target]}</b>
                {note.refName ? ` · ${note.refName}` : ''} — {note.text}
            </span>
            <div className="nq-notestrip-act">
                <button type="button" onClick={() => { store.setNoteDone(note.id, true); setHidden([...hidden, note.id]); setResult(null); }}>تم</button>
                <button type="button" onClick={() => { store.snoozeNote(note.id, 3); setHidden([...hidden, note.id]); setResult(null); }}>بعدين</button>
            </div>
            {result ? <Note result={result} /> : null}
        </div>
    );
}

// readOnly is the cashier's copy: the notes the owner marked «للكاشير كمان»,
// listed to be read at the counter, with no writing, no snoozing and no
// deleting. The owner's own notes never appear here at all.
export function Notes({ store, onGo, readOnly = false }: { store: Store; onGo: (group: string, sub?: string) => void; readOnly?: boolean }) {
    const [text, setText] = useState('');
    const [target, setTarget] = useState<NoteTarget>('shop');
    const [ref, setRef] = useState('');
    const [due, setDue] = useState('');
    const [visibility, setVisibility] = useState<'owner' | 'cashier'>('owner');
    const [result, setResult] = useState<Result | null>(null);
    const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');

    const notes = store.ops.front.notes || [];
    const now = Date.now();
    const mine = readOnly || store.role !== 'owner' ? notes.filter((note) => note.visibility === 'cashier') : notes;
    const open = mine.filter((note) => !note.done);
    const dueNow = open.filter((note) => isDue(note, now));
    const done = mine.filter((note) => note.done);

    const options = useMemo(() => {
        if (target === 'customer') return store.data.customers.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'supplier') return store.ops.partners.suppliers.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'item') return store.ops.stock.items.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'staff') return store.ops.people.staff.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'shift') return store.ops.front.shifts.map((row) => ({ id: row.id, label: `${formatDay(row.openedAt)} · ${row.openedBy}` }));
        if (target === 'invoice') return store.ops.front.invoices.slice(0, 40).map((row) => ({ id: row.id, label: `${row.number} · ${Math.round(row.total)} ج.م` }));
        if (target === 'campaign') return [];
        return [];
    }, [target, store.data.customers, store.ops.partners.suppliers, store.ops.stock.items, store.ops.people.staff, store.ops.front.shifts, store.ops.front.invoices]);

    function save() {
        const picked = options.find((option) => option.id === ref);
        const dueAt = due ? new Date(`${due}T09:00:00`).getTime() : undefined;
        const next = store.addNote({
            text,
            target,
            ref: target === 'shop' ? undefined : ref || undefined,
            refName: target === 'shop' ? undefined : picked?.label,
            due: Number.isFinite(dueAt) ? dueAt : undefined,
            visibility,
        });
        setResult(next);
        if (next.ok) {
            setText('');
            setRef('');
            setDue('');
        }
    }

    const shown = filter === 'open' ? open : filter === 'done' ? done : mine;

    if (readOnly) {
        return (
            <>
                <Panel title="الملاحظات" sub="الملاحظات اللي صاحب المحل كتبها للكاشير. للقراءة بس: مفيش كتابة ولا تعديل من هنا.">
                    {mine.length === 0 ? (
                        <Empty title="مفيش ملاحظات ليك دلوقتي" sub="لو صاحب المحل كتب ملاحظة عليها «للكاشير كمان»، هتلاقيها هنا." />
                    ) : (
                        <ul className="nq-notelist">
                            {mine.map((note) => (
                                <li key={note.id} className={isDue(note, now) ? 'is-due' : ''}>
                                    <div className="nq-note-main">
                                        <b>{num(note.text)}</b>
                                        <i>
                                            {TARGET_LABEL[note.target]}
                                            {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)} · {note.by} · {formatDay(note.at)} {formatTime(note.at)}
                                        </i>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </>
        );
    }

    return (
        <>
            <Panel title="الملاحظات" sub="اكتب الحاجة مرة واحدة، وهتلاقيها على العميل أو المورد أو الصنف اللي تخصه، وقبل ميعادها لو حطيت ميعاد.">
                <Field label="الملاحظة" value={text} onChange={setText} placeholder="مثال: الثلاجة محتاجة صيانة" />
                <div className="nq-notegrid">
                    <label className="nq-field">
                        <span>متعلقة بـ</span>
                        <select value={target} onChange={(event) => { setTarget(event.target.value as NoteTarget); setRef(''); }}>
                            {TARGET_ORDER.map((id) => <option key={id} value={id}>{TARGET_LABEL[id]}</option>)}
                        </select>
                    </label>
                    {target === 'shop' || target === 'campaign' ? null : (
                        <label className="nq-field">
                            <span>{TARGET_LABEL[target]}</span>
                            <select value={ref} onChange={(event) => setRef(event.target.value)}>
                                <option value="">اختار {TARGET_LABEL[target]}</option>
                                {options.map((option) => <option key={option.id} value={option.id}>{num(option.label)}</option>)}
                            </select>
                        </label>
                    )}
                    <label className="nq-field">
                        <span>تنبّهني يوم (اختياري)</span>
                        <span className="nq-datefield">
                            <input
                                type="date"
                                value={due}
                                lang="ar-EG"
                                className={due ? 'is-set' : 'is-empty'}
                                onChange={(event) => setDue(event.target.value)}
                                aria-label="يوم التنبيه"
                            />
                            {due ? null : <i className="nq-datefield-empty">يوم / شهر / سنة</i>}
                        </span>
                    </label>
                    <label className="nq-field">
                        <span>مين يشوفها</span>
                        <select value={visibility} onChange={(event) => setVisibility(event.target.value as 'owner' | 'cashier')}>
                            <option value="owner">صاحب المحل بس</option>
                            <option value="cashier">الكاشير كمان</option>
                        </select>
                    </label>
                </div>
                <div className="nq-act nq-act-row">
                    <Btn onClick={save} disabled={text.trim().length < 2}>احفظ الملاحظة</Btn>
                </div>
                <Note result={result} />
                <p className="nq-fine">
                    الملاحظة بتتخزن على الجهاز ده. البرنامج مش بيقدر يصحّي نفسه وهو مقفول، فاللي له ميعاد بيظهر أول ما تفتح الشاشة، وشريط فوق الشاشة بيقولك
                    في اللحظة. للحاجة اللي مينفعش تتفوّت، نزّل ملف التقويم وخلّي الموبايل ينبّهك.
                </p>
            </Panel>

            <div className="nq-kpis">
                <Kpi value={num(open.length)} label="ملاحظة مفتوحة" />
                <Kpi value={num(dueNow.length)} label="استحقت دلوقتي" />
                <Kpi value={num(open.filter((note) => note.due).length)} label="لها ميعاد" />
                <Kpi value={num(done.length)} label="اتقفلت" />
            </div>

            <Panel
                title="قايمة الملاحظات"
                sub={`${num(mine.length)} من ${num(NOTE_CAP)} ملاحظة على الجهاز.`}
            >
                <div className="nq-switch nq-switch-three" role="tablist" aria-label="الملاحظات">
                    {([['open', 'مفتوحة'], ['done', 'اتقفلت'], ['all', 'الكل']] as const).map(([id, label]) => (
                        <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'is-on' : ''} onClick={() => setFilter(id)}>{num(label)}</button>
                    ))}
                </div>
                {shown.length === 0 ? (
                    <Empty title="مفيش ملاحظات هنا" sub="أول ما تكتب ملاحظة، هتظهر في المكان اللي تخصه." />
                ) : (
                    <ul className="nq-notelist">
                        {shown.map((note) => (
                            <li key={note.id} className={isDue(note, now) ? 'is-due' : ''}>
                                <div className="nq-note-main">
                                    <b>{num(note.text)}</b>
                                    <i>
                                        {TARGET_LABEL[note.target]}
                                        {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)} · {note.visibility === 'cashier' ? 'للكاشير' : 'لصاحب المحل'} · {note.by} · {formatDay(note.at)} {formatTime(note.at)}
                                    </i>
                                </div>
                                <div className="nq-note-act">
                                    {note.done ? (
                                        <button type="button" onClick={() => store.setNoteDone(note.id, false)}>رجّعها</button>
                                    ) : (
                                        <>
                                            <button type="button" onClick={() => store.setNoteDone(note.id, true)}>تم</button>
                                            <button type="button" onClick={() => store.snoozeNote(note.id, 3)}>بعد ٣ أيام</button>
                                        </>
                                    )}
                                    {note.due ? (
                                        <button type="button" onClick={() => downloadIcs(`note-${note.id}`, icsFor([note], store.data.shop.name))}>التقويم</button>
                                    ) : null}
                                    <button type="button" className="is-quiet" onClick={() => store.deleteNote(note.id)}>امسح</button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {open.some((note) => note.due) ? (
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => downloadIcs('notqa-notes', icsFor(open.filter((note) => note.due), store.data.shop.name))}>
                            نزّل كل اللي له ميعاد للتقويم
                        </Btn>
                    </div>
                ) : null}
            </Panel>

            <Panel title="فين بتظهر" sub="الملاحظة بتظهر في المكان اللي هتحتاجها فيه، مش هنا بس.">
                <Table
                    head={['بتتعلّق بـ', 'بتظهر فين']}
                    rows={[
                        ['عميل', 'كارت العميل وسطر العميل في الفاتورة'],
                        ['مورد', 'شاشة المورد جنب الرصيد، وقبل ما تسجل دفعة'],
                        ['صنف', 'سطر الصنف في المخزون، ولما يتضاف لفاتورة'],
                        ['موظف', 'شاشة الموظف والحضور ومسير المرتب'],
                        ['وردية', 'شاشة الورديات، وعند الفتح والقفل'],
                        ['فاتورة', 'الفاتورة نفسها وقايمة الفواتير'],
                        ['حملة', 'كارت الحملة في الاستوديو وشاشة النتيجة'],
                        ['المحل', 'اللوحة، للحاجات العامة'],
                    ]}
                />
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => onGo('dashboard')}>اللوحة</Btn>
                </div>
            </Panel>
        </>
    );
}

// The sheet that opens once when the app opens: what came due while it was
// closed, three at most, oldest first. The rest wait in the tab.
// Once per browser session: the sheet belongs to opening the app, not to every
// save. Without this it reappeared the moment a note with a date was saved, on
// top of the form that was being filled.
const CATCHUP_KEY = 'notqa.catchup.v1';

function catchupSeen(): boolean {
    try {
        return window.sessionStorage.getItem(CATCHUP_KEY) === '1';
    } catch {
        return false;
    }
}

function markCatchupSeen() {
    try {
        window.sessionStorage.setItem(CATCHUP_KEY, '1');
    } catch {
        // storage blocked: it may show again this visit
    }
}

export function NoteCatchUp({ store }: { store: Store }) {
    const [closed, setClosed] = useState(() => catchupSeen());
    // The list is read once, when the app opens: this sheet is «what came due
    // while you were away». A note saved five minutes ago is not that, and used
    // to pop this open on top of the form that had just been filled.
    const [missed] = useState(() => {
        const now = Date.now();
        return (store.ops.front.notes || [])
            .filter((note) => isDue(note, now))
            .filter((note) => (store.role === 'owner' ? true : note.visibility === 'cashier'))
            .sort((a, b) => a.due! - b.due!)
            .slice(0, 3);
    });
    if (closed || missed.length === 0) return null;
    return (
        <Sheet title="اللي فات" meta="تنبيهات استحقت وإنت مش فاتح البرنامج">
            <ul className="nq-notelist">
                {missed.map((note) => (
                    <li key={note.id} className="is-due">
                        <div className="nq-note-main">
                            <b>{num(note.text)}</b>
                            <i>
                                {TARGET_LABEL[note.target]}
                                {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)}
                            </i>
                        </div>
                        <div className="nq-note-act">
                            <button type="button" onClick={() => store.setNoteDone(note.id, true)}>تم</button>
                            <button type="button" onClick={() => store.snoozeNote(note.id, 3)}>بعدين</button>
                        </div>
                    </li>
                ))}
            </ul>
            <p className="nq-fine">لو فيه أكتر من كده، الباقي في تبويب الملاحظات. البرنامج مش بيصحّي نفسه وهو مقفول، فالحاجات اللي مينفعش تتفوّت خدها للتقويم.</p>
            <div className="nq-act nq-act-row">
                <Btn onClick={() => { markCatchupSeen(); setClosed(true); }}>تمام</Btn>
            </div>
        </Sheet>
    );
}

// The notes that belong to one record, shown where that record is used. This is
// the half of the notes feature that makes them worth writing: the note about a
// supplier appears on the supplier, not in a list three tabs away.
export function NoteLines({ store, target, ref: recordRef, name }: { store: Store; target: NoteTarget; ref?: string; name?: string }) {
    const { t } = useLang();
    const [text, setText] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const notes = store.notesFor(target, recordRef).filter((note) => (store.role === 'owner' ? true : note.visibility === 'cashier'));
    const [open, setOpen] = useState(false);

    return (
        <div className="nq-notelines">
            {notes.length > 0 ? (
                <ul className="nq-notelist">
                    {notes.map((note) => (
                        <li key={note.id} className={note.due && note.due <= Date.now() ? 'is-due' : ''}>
                            <div className="nq-note-main">
                                <b>{num(note.text)}</b>
                                <i>
                                    {note.visibility === 'cashier' ? 'للكاشير' : 'لصاحب المحل'} · {note.by}
                                    {note.due ? ` · ${dueText(note)}` : ''}
                                </i>
                            </div>
                            <div className="nq-note-act">
                                <button type="button" onClick={() => store.setNoteDone(note.id, true)}>تم</button>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="nq-fine">{t('notes.empty_on', `مفيش ملاحظات على ${name || TARGET_LABEL[target]}.`, { name: name || TARGET_LABEL[target] })}</p>
            )}
            {open ? (
                <div className="nq-notelines-add">
                    <input value={text} onChange={(event) => setText(event.target.value)} placeholder="ملاحظة على الحاجة دي" aria-label="ملاحظة جديدة" />
                    <button
                        type="button"
                        onClick={() => {
                            const next = store.addNote({ text, target, ref: recordRef, refName: name, visibility: 'owner' });
                            setResult(next);
                            if (next.ok) {
                                setText('');
                                setOpen(false);
                            }
                        }}
                    >
                        احفظ
                    </button>
                </div>
            ) : (
                <button type="button" className="nq-notelines-open" onClick={() => setOpen(true)}>{t('notes.add', 'ضيف ملاحظة')}</button>
            )}
            {result ? <Note result={result} /> : null}
        </div>
    );
}
