import React, { useEffect, useRef, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession, storedSession } from './lib/supabase';
import { flushQueue, linkedShop, newSaleId } from './lib/sync';
import { listShifts, shiftExpected, SHIFT_LIST_LIMIT } from './lib/shiftsApi';
import { affectsDrawer, allWork, belongsToWork, enqueueWork } from './lib/workQueue';
import { useWorkChanges, WorkQueueNotice } from './WorkQueueNotice';
import { NoteLines } from './Notes';
import type { Store } from './store';
import type { ShiftRow } from './lib/shiftsApi';

// الورديات من السيرفر.
//
// الفتح بياخد الفكة بس، والسيرفر بيكتب صف الفكة لوحده. القفل بياخد المعدود بس،
// والمتوقع والفرق بيرجعوا من رد `close_shift` — الشاشة مابتجمعش ولا بتطرح.

// كل «اعرض المزيد» بتزود الدفعة دي من الورديات المقفولة.
const CLOSED_STEP = 20;

export function ServerShifts({ store }: { store: Store }) {
    const { t, lang, num, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const changes = useWorkChanges();
    const shopId = linkedShop() || '';
    const userId = storedSession()?.user.id;
    const scope = `notqa.shift-cache.v1.${shopId}.${userId}`;
    const [snapshot, setSnapshot] = useState<{ scope: string; rows: ShiftRow[] } | null>(null);
    const shifts = snapshot?.scope === scope ? snapshot.rows : null;
    const [problem, setProblem] = useState('');
    const [float, setFloat] = useState('');
    const [counted, setCounted] = useState('');
    const [closeNote, setCloseNote] = useState('');
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    const checkingClose = useRef(false);
    // صف مقفول مفتوح للتفاصيل: الملاحظة مكانها هناك، مش في سطر مضغوط.
    const [openClosed, setOpenClosed] = useState<string | null>(null);
    const [closedShown, setClosedShown] = useState(CLOSED_STEP);

    useEffect(() => {
        if (!userId || !shopId) return;
        let alive = true;
        try {
            const cached: unknown = JSON.parse(window.localStorage.getItem(scope) || 'null');
            if (Array.isArray(cached)) setSnapshot({ scope, rows: cached });
        } catch { /* no cached shifts */ }
        void (async () => {
            const session = await liveSession();
            if (!alive) return;
            const answer = session ? await listShifts(session, shopId, { limit: SHIFT_LIST_LIMIT }) : null;
            if (!alive) return;
            if (!answer || 'error' in answer) {
                setProblem((answer && 'error' in answer ? answer.error : '') || t('work.read_unavailable', 'قراءة السيرفر مش متاحة دلوقتي.'));
                return;
            }
            setProblem('');
            setSnapshot({ scope, rows: answer.shifts });
            try { window.localStorage.setItem(scope, JSON.stringify(answer.shifts)); } catch { /* queue remains separate */ }
        })();
        return () => { alive = false; };
    }, [userId, shopId, scope, changes]);

    const pending = allWork().filter((row) => row.state === 'pending' && belongsToWork(row, shopId, userId));
    const opening = pending.find((row) => row.kind === 'open');
    const closing = pending.filter((row) => row.kind === 'close');
    const visibleServer = (shifts || []).filter((row) => row.status === 'open' && !closing.some((operation) => operation.kind === 'close' && operation.shiftId === row.id));
    const open = opening?.kind === 'open' && !closing.some((operation) => operation.kind === 'close' && operation.shiftId === opening.id)
        ? [{ id: opening.id, openedAt: opening.at, openingFloat: opening.float, local: true }]
        : closing.length > 0 || opening ? [] : visibleServer.map((row) => ({ ...row, local: false }));
    const closedRows = (shifts || []).filter((row) => row.status === 'closed');
    // القايمة بتتقري بنفس حد تاب الملاحظات (SHIFT_LIST_LIMIT)، فاللي يتختار هناك
    // هو اللي ينفتح هنا. العرض بيبدأ بـ٢٠ و«اعرض المزيد» بيفتح الباقي، مش بيخفيه.
    const closedVisible = closedRows.slice(0, closedShown);
    const openClosedRow = closedRows.find((row) => row.id === openClosed) || null;

    function startUpload() { void liveSession().then((session) => session && flushQueue(session)); }

    function doOpen() {
        if (!userId || !shopId || busy || open.length || closing.length || opening) return;
        const value = Number(float.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace('٫', '.').trim() || '0');
        if (!Number.isFinite(value) || value < 0) {
            setResult({ ok: false, text: w('shift.err.float', 'الفكة الافتتاحية مش بالسالب.') });
            return;
        }
        const row = enqueueWork({ kind: 'open', float: value }, newSaleId(), shopId, userId);
        if (!row) {
            setResult({ ok: false, text: t('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') });
            return;
        }
        setFloat('');
        setResult({ ok: true, text: t('work.shift.pending_open', 'فتح الوردية اتحفظ على الجهاز ومستني تأكيد السيرفر.') });
        startUpload();
    }

    async function doClose(shift: { id: string; local: boolean; openedAt: number }) {
        if (!userId || !shopId || checkingClose.current || closing.length) return;
        const typed = counted.replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace('٫', '.').trim();
        const value = Number(typed);
        if (!typed || !Number.isFinite(value) || value < 0) {
            setResult({ ok: false, text: w('shift.needCounted', 'اكتب المبلغ اللي عدّيته.') });
            return;
        }
        const note = closeNote.trim();
        if (!note) {
            const refused = allWork().some((row) => row.shopId === shopId && row.state === 'refused' && affectsDrawer(row) && row.at >= shift.openedAt);
            if (refused) {
                setResult({ ok: false, text: t('work.shift.review_refused', 'في عمليات اترفضت. راجعها واكتب ملاحظة توضح التصفية قبل ما تقفل الوردية.') });
                return;
            }
            checkingClose.current = true;
            setBusy(true);
            const session = !shift.local && pending.length === 0 ? await liveSession() : null;
            const answer = session ? await shiftExpected(session, shift.id) : null;
            checkingClose.current = false;
            setBusy(false);
            if (!answer?.ok) {
                setResult({ ok: false, text: t('work.shift.reason_offline', 'المتوقع لسه مش متاح من السيرفر. اكتب ملاحظة بالقفل وسبب أي فرق قبل الحفظ.') });
                return;
            }
            const diff = Math.round((value - answer.expected) * 100) / 100;
            if (Math.abs(diff) >= 0.01) {
                setResult({ ok: false, text: w('shift.needReason', 'المعدود {counted} والمتوقع {expected}. الفرق {diff}. اكتب سبب الفرق في الملاحظة قبل ما تقفل الوردية.', { counted: money(value), expected: money(answer.expected), diff: money(diff) }) });
                return;
            }
        }
        if (linkedShop() !== shopId || storedSession()?.user.id !== userId) return;
        const dependencies = allWork().filter((row) => row.shopId === shopId && row.state === 'pending' && affectsDrawer(row)).map((row) => row.id);
        const row = enqueueWork({ kind: 'close', shiftId: shift.id, localOpen: shift.local, openedAt: shift.openedAt, dependencies, counted: value, note }, newSaleId(), shopId, userId);
        if (!row) {
            setResult({ ok: false, text: t('work.err.storage', 'الجهاز ماقدرش يحفظ العملية. فضّي مساحة وجرّب تاني.') });
            return;
        }
        setCounted('');
        setCloseNote('');
        setResult({ ok: true, text: t('work.shift.pending_close', 'قفل الوردية اتحفظ على الجهاز وهيترفع بعد الحركات اللي قبله.') });
        startUpload();
    }

    if (!userId || !shopId) {
        return (
            <Panel title={w('shift.title', 'الورديات')} sub={w('shift.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('shift.needsServerNote', 'من غير حساب المحل مفيش ورديات.')}</p>
            </Panel>
        );
    }

    return (
        <Panel title={w('shift.title', 'الورديات')} sub={w('shift.sub', 'الفتح والقفل على السيرفر: الفكة بتتكتب هناك، والمتوقع والفرق من رد السيرفر.')}>
            <WorkQueueNotice />
            {problem && shifts ? <p className="nq-note">{t('work.shift.cached', 'دي آخر ورديات اتقرت من السيرفر، وممكن تكون مش محدثة.')}</p> : null}
            {problem ? <p className="nq-note is-err">{problem}</p> : null}

            {closing.length > 0 && open.length === 0 ? (
                <p className="nq-note">{t('work.shift.pending_close', 'قفل الوردية اتحفظ على الجهاز وهيترفع بعد الحركات اللي قبله.')}</p>
            ) : shifts === null && !problem && !opening ? (
                <p className="nq-sub">{w('shift.loading', 'بجيب الورديات…')}</p>
            ) : open.length === 0 ? (
                <div className="nq-quick">
                    <Field label={w('shift.float', 'فكة أول الوردية (ج.م)')} value={float} onChange={setFloat} inputMode="decimal" placeholder="0" />
                    <div className="nq-act">
                        <Btn onClick={() => void doOpen()} disabled={busy}>{busy ? w('shift.opening', 'بيفتح…') : w('shift.open', 'افتح وردية')}</Btn>
                    </div>
                    <p className="nq-fine">{w('shift.float_note', 'لو الفكة صفر، اكتب صفر — السيرفر مش بيكتب صف فكة ساعتها، وده صح.')}</p>
                </div>
            ) : (
                open.map((shift) => (
                    <div key={shift.id} className="nq-quick">
                        <p className="nq-label">
                            {shift.local ? t('work.shift.pending_open', 'فتح الوردية اتحفظ على الجهاز ومستني تأكيد السيرفر.') : w('shift.open_since', 'وردية مفتوحة من {day} {time}', { day: day(shift.openedAt), time: time(shift.openedAt) })}
                            {!shift.local ? ` · ${w('shift.float_short', 'الفكة {value}', { value: money(shift.openingFloat) })}` : null}
                        </p>
                        <Field label={w('shift.counted', 'المعدود في الدرج (ج.م)')} value={counted} onChange={setCounted} inputMode="decimal" placeholder="0" />
                        <Field label={shift.local || pending.length || problem ? t('work.shift.reason_label', 'ملاحظة القفل (مطلوبة لحد ما المتوقع يتأكد)') : w('shift.note', 'ملاحظة (اختياري)')} value={closeNote} onChange={setCloseNote} placeholder={w('shift.note_placeholder', 'فرق، سبب، إلخ')} />
                        <div className="nq-act">
                            <Btn onClick={() => void doClose(shift)} disabled={busy}>{busy ? w('shift.closing', 'بيقفل…') : w('shift.close', 'اقفل الوردية')}</Btn>
                        </div>
                        {shift.local ? null : <NoteLines store={store} target="shift" ref={shift.id} name={`${day(shift.openedAt)} ${time(shift.openedAt)}`} />}
                    </div>
                ))
            )}
            <Note result={(opening || closing.length > 0) && result?.ok ? null : result} />

            {closedRows.length > 0 ? (
                <>
                    <p className="nq-label">{w('shift.closed_list', 'ورديات مقفولة')}</p>
                    <ul className="nq-list">
                        {closedVisible.map((row) => (
                            <li key={row.id}>
                                <span>
                                    {day(row.openedAt)} {time(row.openedAt)}
                                </span>
                                <b>
                                    {money(row.counted ?? 0)}
                                    {row.difference !== null && Math.abs(row.difference) > 0.009 ? ` · ${w('shift.diff_short', 'فرق {value}', { value: money(row.difference) })}` : ''}
                                    <button type="button" className="nq-notelines-open" onClick={() => setOpenClosed(openClosed === row.id ? null : row.id)}>
                                        {openClosed === row.id ? w('shift.closed.hide', 'اقفل') : w('shift.closed.details', 'ملاحظة')}
                                    </button>
                                </b>
                            </li>
                        ))}
                    </ul>
                    {/* اللي اتجاب كله يتفتح: نفس اللي في تاب الملاحظات، مفيش وردية
                        تتختار هناك ومتقدرش تفتحها هنا. */}
                    {closedRows.length > closedShown ? (
                        <div className="nq-act nq-act-row">
                            <Btn kind="ghost" small onClick={() => setClosedShown((value) => value + CLOSED_STEP)}>
                                {w('shift.closed.more', 'اعرض المزيد ({count})', { count: num(closedRows.length - closedShown) })}
                            </Btn>
                        </div>
                    ) : null}
                    {/* الملاحظة بتتكتب تحت القايمة بالعرض الكامل: جوه سطر مضغوط
                        (يوم في ناحية ومبلغ في ناحية) النص بيتزنق جنب الأرقام. */}
                    {openClosedRow ? (
                        <div className="nq-quick">
                            <p className="nq-label">{day(openClosedRow.openedAt)} {time(openClosedRow.openedAt)}</p>
                            <NoteLines store={store} target="shift" ref={openClosedRow.id} name={`${day(openClosedRow.openedAt)} ${time(openClosedRow.openedAt)}`} />
                        </div>
                    ) : null}
                </>
            ) : null}
        </Panel>
    );
}
