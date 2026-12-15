import React, { useEffect, useMemo, useState } from 'react';
import { useLang } from './lib/lang';
import { activeLang, num, translate } from './lib/i18n';
import { Btn, Empty, Field, Kpi, Note, Panel, Sheet, Table } from './ui';
import type { Result } from './ui';
import { storeWord } from './i18n/store';
import { NOTE_CAP } from './lib/ops';
import type { Note as NoteRow, NoteTarget } from './lib/ops';
import type { Store } from './store';
import { liveSession } from './lib/supabase';
import { resolveShopId } from './serverShop';
import { listItems } from './lib/inventoryApi';
import { listShifts, SHIFT_LIST_LIMIT } from './lib/shiftsApi';
import { deleteNote, markNoteDone, saveNote, snoozeNote } from './lib/notesSync';
import type { NotesSyncState } from './lib/notesSync';

// Notes: one place to write something once, and it shows up where the work
// happens. The tab is for writing and reading them all; the strip above the
// screen is for the one that is due right now; the sheet on open is for what
// came due while the app was closed.
//
// What the browser cannot do: wake itself. A note due at 9am shows when the app
// is opened, not at 9am. For anything that must not be missed, the calendar file
// puts the reminder in the phone's own calendar, which does not need a server.

// The screen speaks the page's language. The Arabic below is the fallback,
// exactly like t() on the other screens.
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

// The dates follow the page's language and its numerals: formatDay/formatTime
// in lib/model are Arabic-only.
const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const dayText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).format(new Date(at));
const timeText = (at: number) => new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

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

// The target is a key in the record; the label is a word.
const targetText = (target: NoteTarget) => tr(`notes.target.${target}`, TARGET_LABEL[target]);

function dueText(note: NoteRow): string {
    if (!note.due) return tr('notes.due.none', 'من غير ميعاد');
    const days = Math.ceil((note.due - Date.now()) / 86400000);
    if (note.due <= Date.now()) return tr('notes.due.past', `استحقت ${dayText(note.due)}`, { date: dayText(note.due) });
    if (days === 0) return tr('notes.due.today', 'النهاردة');
    if (days === 1) return tr('notes.due.tomorrow', 'بكرة');
    return tr('notes.due.in_days', `بعد ${num(days)} يوم · ${dayText(note.due)}`, { days: num(days), date: dayText(note.due) });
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
        const what = note.refName ? `${targetText(note.target)}: ${note.refName}` : targetText(note.target);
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
            `SUMMARY:${text(tr('notes.ics_summary', `نقطة · ${shopName}`, { shop: shopName }))}`,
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

// The strip: one line, at most one note. It never covers the screen and it
// never opens a dialog.
//
// The owner sees the note that came due. The counter sees that, and also a note
// that has no day at all: a note written for the counter is something to be read
// at the counter, and waiting for a day that was never set meant it was never
// read. The counter's copy carries no تم and no بعدين — the counter reads, the
// owner closes.
export function NoteStrip({ store, sync }: { store: Store; sync?: NotesSyncState }) {
    const [tick, setTick] = useState(0);
    const [hidden, setHidden] = useState<string[]>([]);
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const timer = window.setInterval(() => setTick((value) => value + 1), 60000);
        return () => window.clearInterval(timer);
    }, []);
    const now = Date.now();
    void tick;
    const isOwner = store.role === 'owner';
    const due = useMemo(() => {
        const notes = (store.ops.front.notes || []).filter((note) => !hidden.includes(note.id));
        const visible = notes.filter((note) => (isOwner ? true : note.visibility === 'cashier'));
        // The counter also gets the open notes that carry no day; the owner's own
        // list is long, and a strip for every note without a day would never leave
        // his screen.
        const shown = visible.filter((note) => isDue(note, now) || (!isOwner && !note.done && !note.due));
        // Money first, then the oldest thing that came due, then the oldest note.
        return shown.sort((a, b) => {
            const money = (note: NoteRow) => (note.target === 'supplier' || note.target === 'invoice' ? 0 : 1);
            return money(a) - money(b) || (a.due || a.at) - (b.due || b.at);
        });
    }, [store.ops.front.notes, isOwner, now, hidden]);
    const note = due[0] || null;
    if (!note) return null;
    const stale = sync && sync.status === 'stale';
    return (
        <div className="nq-notestrip">
            <span>
                <b>{targetText(note.target)}</b>
                {note.refName ? ` · ${note.refName}` : ''} — {note.text}
                {stale ? <i className="nq-notestrip-stale">{tr('notes.sync.strip', '· آخر نسخة على الجهاز')}</i> : null}
            </span>
            <div className="nq-notestrip-act">
                <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                        setBusy(true);
                        const next = await markNoteDone(store, note.id, true);
                        setBusy(false);
                        setHidden([...hidden, note.id]);
                        setResult(next);
                    }}
                >
                    {tr('notes.strip.done', 'تم')}
                </button>
                {isOwner ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true);
                            const next = await snoozeNote(store, note.id, 3);
                            setBusy(false);
                            setHidden([...hidden, note.id]);
                            setResult(next);
                        }}
                    >
                        {tr('notes.strip.later', 'بعدين')}
                    </button>
                ) : null}
            </div>
            {result ? <Note result={result} /> : null}
        </div>
    );
}

// A line the screen says when the list on it is not the server's list: the read
// failed, or this device has no server session at all. Both are worth saying out
// loud, because a note that never reached the server never reaches the counter.
function SyncLine({ sync }: { sync?: NotesSyncState }) {
    if (!sync || sync.status === 'ok' || sync.status === 'idle') return null;
    if (sync.status === 'local') {
        return <p className="nq-note">{tr('notes.sync.local', 'الجهاز ده مش داخل بحساب سيرفر، فالملاحظات على الجهاز بس — مش هتوصل لجهاز الكاشير.')}</p>;
    }
    return (
        <p className="nq-note is-err">
            {tr('notes.sync.stale', 'القراءة من السيرفر فشلت، واللي تحت آخر نسخة على الجهاز — ممكن تكون ناقصة. {error}', { error: sync.error || '' })}
        </p>
    );
}

// readOnly is the cashier's copy: the notes the owner marked «للكاشير كمان»,
// listed to be read at the counter, with no writing, no snoozing and no
// deleting. The owner's own notes never appear here at all.
export function Notes({ store, onGo, readOnly = false, sync }: { store: Store; onGo: (group: string, sub?: string) => void; readOnly?: boolean; sync?: NotesSyncState }) {
    const [text, setText] = useState('');
    const [target, setTarget] = useState<NoteTarget>('shop');
    const [ref, setRef] = useState('');
    const [due, setDue] = useState('');
    const [visibility, setVisibility] = useState<'owner' | 'cashier'>('owner');
    const [result, setResult] = useState<Result | null>(null);
    const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');
    const [busy, setBusy] = useState(false);
    // أصناف وورديات السيرفر للاختيار في نفس المحل. المحل اللي شغال على السيرفر
    // مالوش أصناف ولا ورديات في دفتر الجهاز، فالقايمة كانت فاضية.
    const [serverRefs, setServerRefs] = useState<{ items: { id: string; label: string }[]; shifts: { id: string; label: string }[] }>({ items: [], shifts: [] });

    const notes = store.ops.front.notes || [];
    const now = Date.now();
    const mine = readOnly || store.role !== 'owner' ? notes.filter((note) => note.visibility === 'cashier') : notes;
    const open = mine.filter((note) => !note.done);
    const dueNow = open.filter((note) => isDue(note, now));
    const done = mine.filter((note) => note.done);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            if (!live) return;
            const shopId = (await resolveShopId(live)) || '';
            if (!shopId) return;
            const [items, shifts] = await Promise.all([listItems(live, shopId), listShifts(live, shopId, { limit: SHIFT_LIST_LIMIT })]);
            if (!alive) return;
            setServerRefs({
                // الكود جنب الاسم والتوقيت جنب اليوم: صنفين بنفس الاسم أو ورديتين
                // في نفس اليوم لازم يبانوا مختلفين وانت بتختار.
                items: 'error' in items ? [] : items.items.map((row) => ({ id: row.id, label: row.sku ? `${row.name} · ${row.sku}` : row.name })),
                shifts: 'error' in shifts ? [] : shifts.shifts.map((row) => ({ id: row.id, label: `${dayText(row.openedAt)} ${timeText(row.openedAt)}` })),
            });
        })();
        return () => {
            alive = false;
        };
    }, []);

    const options = useMemo(() => {
        if (target === 'customer') return store.data.customers.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'supplier') return store.ops.partners.suppliers.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'item') {
            const local = store.ops.stock.items.map((row) => ({ id: row.id, label: row.name }));
            const seen = new Set(local.map((row) => row.id));
            return [...local, ...serverRefs.items.filter((row) => !seen.has(row.id))];
        }
        if (target === 'staff') return store.ops.people.staff.map((row) => ({ id: row.id, label: row.name }));
        if (target === 'shift') {
            const local = store.ops.front.shifts.map((row) => ({ id: row.id, label: `${dayText(row.openedAt)} · ${row.openedBy}` }));
            const seen = new Set(local.map((row) => row.id));
            return [...local, ...serverRefs.shifts.filter((row) => !seen.has(row.id))];
        }
        if (target === 'invoice') return store.ops.front.invoices.slice(0, 40).map((row) => ({ id: row.id, label: `${row.number} · ${num(Math.round(row.total))} ${tr('labels.money.unit', 'ج.م')}` }));
        if (target === 'campaign') return [];
        return [];
    }, [target, serverRefs, store.data.customers, store.ops.partners.suppliers, store.ops.stock.items, store.ops.people.staff, store.ops.front.shifts, store.ops.front.invoices]);

    async function save() {
        const picked = options.find((option) => option.id === ref);
        const dueAt = due ? new Date(`${due}T09:00:00`).getTime() : undefined;
        setBusy(true);
        const next = await saveNote(store, {
            text,
            target,
            ref: target === 'shop' ? undefined : ref || undefined,
            refName: target === 'shop' ? undefined : picked?.label,
            due: Number.isFinite(dueAt) ? dueAt : undefined,
            visibility,
        });
        setBusy(false);
        setResult(next);
        if (next.ok) {
            setText('');
            setRef('');
            setDue('');
        }
    }

    const shown = filter === 'open' ? open : filter === 'done' ? done : mine;

    // كل زرار في القايمة بيكتب على السيرفر الأول (أو على الجهاز لو مفيش سيرفر)،
    // والنتيجة بتظهر في نفس مكان رسالة الحفظ.
    async function act(run: () => Promise<Result>) {
        if (busy) return;
        setBusy(true);
        const next = await run();
        setBusy(false);
        setResult(next);
    }

    if (readOnly) {
        return (
            <>
                <SyncLine sync={sync} />
                <Panel title={tr('notes.readonly.title', 'الملاحظات')} sub={tr('notes.readonly.sub', 'الملاحظات اللي صاحب المحل كتبها للكاشير. تقدر تقفل الملاحظة اللي خلصت؛ النص والميعاد والتأجيل والمسح لصاحب المحل.')}>
                    {mine.length === 0 ? (
                        <Empty title={tr('notes.readonly.empty_title', 'مفيش ملاحظات ليك دلوقتي')} sub={tr('notes.readonly.empty_sub', 'لو صاحب المحل كتب ملاحظة عليها «للكاشير كمان»، هتلاقيها هنا.')} />
                    ) : (
                        <ul className="nq-notelist">
                            {mine.map((note) => (
                                <li key={note.id} className={isDue(note, now) ? 'is-due' : ''}>
                                    <div className="nq-note-main">
                                        <b>{num(note.text)}</b>
                                        <i>
                                            {targetText(note.target)}
                                            {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)} · {note.by} · {dayText(note.at)} {timeText(note.at)}
                                            {note.done ? ` · ${tr('notes.readonly.closed', 'اتقفلت')}` : ''}
                                        </i>
                                    </div>
                                    {note.done ? null : (
                                        <div className="nq-note-act">
                                            <button type="button" disabled={busy} onClick={() => act(() => markNoteDone(store, note.id, true))}>{tr('notes.strip.done', 'تم')}</button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                    <Note result={result} />
                </Panel>
            </>
        );
    }

    return (
        <>
            <SyncLine sync={sync} />
            <Panel title={tr('notes.title', 'الملاحظات')} sub={tr('notes.sub', 'اكتب الحاجة مرة واحدة، وهتلاقيها على العميل أو المورد أو الصنف اللي تخصه، وقبل ميعادها لو حطيت ميعاد.')}>
                <Field label={tr('notes.field.text', 'الملاحظة')} value={text} onChange={setText} placeholder={tr('notes.field.text_placeholder', 'مثال: الثلاجة محتاجة صيانة')} />
                <div className="nq-notegrid">
                    <label className="nq-field">
                        <span>{tr('notes.field.target', 'متعلقة بـ')}</span>
                        <select value={target} onChange={(event) => { setTarget(event.target.value as NoteTarget); setRef(''); }}>
                            {TARGET_ORDER.map((id) => <option key={id} value={id}>{targetText(id)}</option>)}
                        </select>
                    </label>
                    {target === 'shop' || target === 'campaign' ? null : (
                        <label className="nq-field">
                            <span>{targetText(target)}</span>
                            <select value={ref} onChange={(event) => setRef(event.target.value)}>
                                <option value="">{tr('notes.field.pick_target', `اختار ${TARGET_LABEL[target]}`, { target: TARGET_LABEL[target] })}</option>
                                {options.map((option) => <option key={option.id} value={option.id}>{num(option.label)}</option>)}
                            </select>
                        </label>
                    )}
                    <label className="nq-field">
                        <span>{tr('notes.field.due', 'تنبّهني يوم (اختياري)')}</span>
                        <span className="nq-datefield">
                            <input
                                type="date"
                                value={due}
                                lang="ar-EG"
                                className={due ? 'is-set' : 'is-empty'}
                                onChange={(event) => setDue(event.target.value)}
                                aria-label={tr('notes.field.due_aria', 'يوم التنبيه')}
                            />
                            {due ? null : <i className="nq-datefield-empty">{tr('notes.field.due_empty', 'يوم / شهر / سنة')}</i>}
                        </span>
                    </label>
                    <label className="nq-field">
                        <span>{tr('notes.field.visibility', 'مين يشوفها')}</span>
                        <select value={visibility} onChange={(event) => setVisibility(event.target.value as 'owner' | 'cashier')}>
                            <option value="owner">{tr('notes.field.visibility_owner', 'صاحب المحل بس')}</option>
                            <option value="cashier">{tr('notes.field.visibility_cashier', 'الكاشير كمان')}</option>
                        </select>
                    </label>
                </div>
                <div className="nq-act nq-act-row">
                    <Btn onClick={save} disabled={busy || text.trim().length < 2}>{tr('notes.save', 'احفظ الملاحظة')}</Btn>
                </div>
                <Note result={result} />
                <p className="nq-fine">
                    {tr('notes.note_body', 'الملاحظة بتتحفظ على السيرفر، فبتوصل لجهاز الكاشير أول ما شاشته تقرا تاني. البرنامج مش بيقدر يصحّي نفسه وهو مقفول، فاللي له ميعاد بيظهر أول ما تفتح الشاشة، وشريط فوق الشاشة بيقولك في اللحظة. للحاجة اللي مينفعش تتفوّت، نزّل ملف التقويم وخلّي الموبايل ينبّهك.')}
                </p>
            </Panel>

            <div className="nq-kpis">
                <Kpi value={num(open.length)} label={tr('notes.kpi.open', 'ملاحظة مفتوحة')} />
                <Kpi value={num(dueNow.length)} label={tr('notes.kpi.due_now', 'استحقت دلوقتي')} />
                <Kpi value={num(open.filter((note) => note.due).length)} label={tr('notes.kpi.has_date', 'لها ميعاد')} />
                <Kpi value={num(done.length)} label={tr('notes.kpi.done', 'اتقفلت')} />
            </div>

            <Panel
                title={tr('notes.list.title', 'قايمة الملاحظات')}
                sub={
                    sync && sync.status === 'ok'
                        ? tr('notes.list.sub_server', `${num(mine.length)} ملاحظة على السيرفر، وآخر نسخة محفوظة على الجهاز.`, { count: num(mine.length) })
                        : tr('notes.list.sub', `${num(mine.length)} من ${num(NOTE_CAP)} ملاحظة على الجهاز.`, { count: num(mine.length), cap: num(NOTE_CAP) })
                }
            >
                <div className="nq-switch nq-switch-three" role="tablist" aria-label={tr('notes.list.filter_label', 'الملاحظات')}>
                    {([['open', 'مفتوحة'], ['done', 'اتقفلت'], ['all', 'الكل']] as const).map(([id, label]) => (
                        <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'is-on' : ''} onClick={() => setFilter(id)}>{tr(`notes.filter.${id}`, label)}</button>
                    ))}
                </div>
                {shown.length === 0 ? (
                    <Empty title={tr('notes.list.empty_title', 'مفيش ملاحظات هنا')} sub={tr('notes.list.empty_sub', 'أول ما تكتب ملاحظة، هتظهر في المكان اللي تخصه.')} />
                ) : (
                    <ul className="nq-notelist">
                        {shown.map((note) => (
                            <li key={note.id} className={isDue(note, now) ? 'is-due' : ''}>
                                <div className="nq-note-main">
                                    <b>{num(note.text)}</b>
                                    <i>
                                        {targetText(note.target)}
                                        {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)} · {note.visibility === 'cashier' ? tr('notes.row.visibility_cashier', 'للكاشير') : tr('notes.row.visibility_owner', 'لصاحب المحل')} · {note.by} · {dayText(note.at)} {timeText(note.at)}
                                    </i>
                                </div>
                                <div className="nq-note-act">
                                    {note.done ? (
                                        <button type="button" disabled={busy} onClick={() => act(() => markNoteDone(store, note.id, false))}>{tr('notes.row.reopen', 'رجّعها')}</button>
                                    ) : (
                                        <>
                                            <button type="button" disabled={busy} onClick={() => act(() => markNoteDone(store, note.id, true))}>{tr('notes.strip.done', 'تم')}</button>
                                            <button type="button" disabled={busy} onClick={() => act(() => snoozeNote(store, note.id, 3))}>{tr('notes.row.snooze', 'بعد ٣ أيام')}</button>
                                        </>
                                    )}
                                    {note.due ? (
                                        <button type="button" onClick={() => downloadIcs(`note-${note.id}`, icsFor([note], store.data.shop.name))}>{tr('notes.row.calendar', 'التقويم')}</button>
                                    ) : null}
                                    <button type="button" className="is-quiet" disabled={busy} onClick={() => act(() => deleteNote(store, note.id))}>{tr('notes.row.delete', 'امسح')}</button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {open.some((note) => note.due) ? (
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => downloadIcs('notqa-notes', icsFor(open.filter((note) => note.due), store.data.shop.name))}>
                            {tr('notes.download_all', 'نزّل كل اللي له ميعاد للتقويم')}
                        </Btn>
                    </div>
                ) : null}
            </Panel>

            <Panel title={tr('notes.where.title', 'فين بتظهر')} sub={tr('notes.where.sub', 'الملاحظة بتظهر في المكان اللي هتحتاجها فيه، مش هنا بس.')}>
                <Table
                    head={[tr('notes.where.head_target', 'بتتعلّق بـ'), tr('notes.where.head_place', 'بتظهر فين')]}
                    rows={[
                        [tr('notes.target.customer', 'عميل'), tr('notes.where.customer', 'كارت العميل وسطر العميل في الفاتورة')],
                        [tr('notes.target.supplier', 'مورد'), tr('notes.where.supplier', 'شاشة المورد جنب الرصيد، وقبل ما تسجل دفعة')],
                        [tr('notes.target.item', 'صنف'), tr('notes.where.item', 'سطر الصنف في المخزون، ولما يتضاف لفاتورة')],
                        [tr('notes.target.staff', 'موظف'), tr('notes.where.staff', 'شاشة الموظف والحضور ومسير المرتب')],
                        [tr('notes.target.shift', 'وردية'), tr('notes.where.shift', 'شاشة الورديات، وعند الفتح والقفل')],
                        [tr('notes.target.invoice', 'فاتورة'), tr('notes.where.invoice', 'الفاتورة نفسها وقايمة الفواتير')],
                        [tr('notes.target.campaign', 'حملة'), tr('notes.where.campaign', 'كارت الحملة في الاستوديو وشاشة النتيجة')],
                        [tr('notes.target.shop', 'المحل'), tr('notes.where.shop', 'اللوحة، للحاجات العامة')],
                    ]}
                />
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => onGo('dashboard')}>{tr('notes.where.dashboard', 'اللوحة')}</Btn>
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
    const [busy, setBusy] = useState(false);
    // A note closed from this sheet leaves it: the sheet is what is waiting, and a
    // note that is done is not waiting for anything.
    const [doneNow, setDoneNow] = useState<string[]>([]);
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
    const waiting = missed.filter((note) => !doneNow.includes(note.id));
    if (closed || waiting.length === 0) return null;
    return (
        <Sheet title={tr('notes.catchup.title', 'اللي فات')} meta={tr('notes.catchup.meta', 'تنبيهات استحقت وإنت مش فاتح البرنامج')}>
            <ul className="nq-notelist">
                {waiting.map((note) => (
                    <li key={note.id} className="is-due">
                        <div className="nq-note-main">
                            <b>{num(note.text)}</b>
                            <i>
                                {targetText(note.target)}
                                {note.refName ? ` · ${note.refName}` : ''} · {dueText(note)}
                            </i>
                        </div>
                        <div className="nq-note-act">
                            <button type="button" disabled={busy} onClick={async () => { setBusy(true); await markNoteDone(store, note.id, true); setBusy(false); setDoneNow([...doneNow, note.id]); }}>{tr('notes.strip.done', 'تم')}</button>
                            {store.role === 'owner' ? (
                                <button type="button" disabled={busy} onClick={async () => { setBusy(true); await snoozeNote(store, note.id, 3); setBusy(false); }}>{tr('notes.strip.later', 'بعدين')}</button>
                            ) : null}
                        </div>
                    </li>
                ))}
            </ul>
            <p className="nq-fine">{tr('notes.catchup.note', 'لو فيه أكتر من كده، الباقي في تبويب الملاحظات. البرنامج مش بيصحّي نفسه وهو مقفول، فالحاجات اللي مينفعش تتفوّت خدها للتقويم.')}</p>
            <div className="nq-act nq-act-row">
                <Btn onClick={() => { markCatchupSeen(); setClosed(true); }}>{tr('notes.catchup.ok', 'تمام')}</Btn>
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
    const [visibility, setVisibility] = useState<'owner' | 'cashier'>('owner');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const notes = store.notesFor(target, recordRef).filter((note) => (store.role === 'owner' ? true : note.visibility === 'cashier'));
    const [open, setOpen] = useState(false);
    const isOwner = store.role === 'owner';

    async function save() {
        setBusy(true);
        const next = await saveNote(store, { text, target, ref: recordRef, refName: name, visibility });
        setBusy(false);
        setResult(next);
        if (next.ok) {
            setText('');
            setOpen(false);
        }
    }

    return (
        <div className="nq-notelines">
            {notes.length > 0 ? (
                <ul className="nq-notelist">
                    {notes.map((note) => (
                        <li key={note.id} className={note.due && note.due <= Date.now() ? 'is-due' : ''}>
                            <div className="nq-note-main">
                                <b>{num(note.text)}</b>
                                <i>
                                    {note.visibility === 'cashier' ? tr('notes.row.visibility_cashier', 'للكاشير') : tr('notes.row.visibility_owner', 'لصاحب المحل')} · {note.by}
                                    {note.due ? ` · ${dueText(note)}` : ''}
                                </i>
                            </div>
                            <div className="nq-note-act">
                                {isOwner ? (
                                    <button type="button" disabled={busy} onClick={async () => { setBusy(true); const next = await markNoteDone(store, note.id, true); setBusy(false); setResult(next); }}>{tr('notes.strip.done', 'تم')}</button>
                                ) : null}
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="nq-fine">{t('notes.empty_on', `مفيش ملاحظات على ${name || targetText(target)}.`, { name: name || targetText(target) })}</p>
            )}
            {open ? (
                <div className="nq-notelines-add">
                    <input value={text} onChange={(event) => setText(event.target.value)} placeholder={sw('notes.lines_placeholder', 'ملاحظة على الحاجة دي')} aria-label={sw('notes.lines_aria', 'ملاحظة جديدة')} />
                    <select
                        value={visibility}
                        onChange={(event) => setVisibility(event.target.value as 'owner' | 'cashier')}
                        aria-label={tr('notes.field.visibility', 'مين يشوفها')}
                    >
                        <option value="owner">{tr('notes.field.visibility_owner', 'صاحب المحل بس')}</option>
                        <option value="cashier">{tr('notes.field.visibility_cashier', 'الكاشير كمان')}</option>
                    </select>
                    <button type="button" disabled={busy || text.trim().length < 2} onClick={save}>
                        {sw('notes.lines_save', 'احفظ')}
                    </button>
                </div>
            ) : isOwner ? (
                <button type="button" className="nq-notelines-open" onClick={() => setOpen(true)}>{t('notes.add', 'ضيف ملاحظة')}</button>
            ) : (
                <p className="nq-fine">{tr('notes.lines.owner_only', 'الملاحظة بتتكتب من حساب صاحب المحل، وبتوصلك هنا لو مكتوب إنها للكاشير.')}</p>
            )}
            {result ? <Note result={result} /> : null}
        </div>
    );
}
