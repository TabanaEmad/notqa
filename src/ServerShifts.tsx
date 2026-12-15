import React, { useEffect, useState } from 'react';
import { Btn, Field, Note, Panel } from './ui';
import type { Result } from './ui';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { closeShift, listShifts, openShift, shiftExpected, SHIFT_LIST_LIMIT } from './lib/shiftsApi';
import { NoteLines } from './Notes';
import type { Store } from './store';
import type { ClosedShift, ShiftRow } from './lib/shiftsApi';

// الورديات من السيرفر.
//
// الفتح بياخد الفكة بس، والسيرفر بيكتب صف الفكة لوحده. القفل بياخد المعدود بس،
// والمتوقع والفرق بيرجعوا من رد `close_shift` — الشاشة مابتجمعش ولا بتطرح.

// كل «اعرض المزيد» بتزود الدفعة دي من الورديات المقفولة.
const CLOSED_STEP = 20;

export function ServerShifts({ store }: { store: Store }) {
    const { lang, num, money, day, time } = useLang();
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [shifts, setShifts] = useState<ShiftRow[] | null>(null);
    const [problem, setProblem] = useState('');
    const [float, setFloat] = useState('');
    const [counted, setCounted] = useState('');
    const [closeNote, setCloseNote] = useState('');
    const [closed, setClosed] = useState<ClosedShift | null>(null);
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);
    // صف مقفول مفتوح للتفاصيل: الملاحظة مكانها هناك، مش في سطر مضغوط.
    const [openClosed, setOpenClosed] = useState<string | null>(null);
    const [closedShown, setClosedShown] = useState(CLOSED_STEP);
    const [round, setRound] = useState(0);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(linked);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        void (async () => {
            const answer = await listShifts(session, shopId, { limit: SHIFT_LIST_LIMIT });
            if (!alive) return;
            if ('error' in answer) {
                // قراءة فشلت مش «مفيش وردية»: القايمة بتبقى null عشان الشاشة تقول
                // «الورديات مش متاحة» بدل ما تفتح صندوق «افتح وردية» على العمياني.
                setProblem(answer.error);
                setShifts(null);
                return;
            }
            setProblem('');
            setShifts(answer.shifts);
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, round]);

    const open = (shifts || []).filter((row) => row.status === 'open');
    const closedRows = (shifts || []).filter((row) => row.status === 'closed');
    // القايمة بتتقري بنفس حد تاب الملاحظات (SHIFT_LIST_LIMIT)، فاللي يتختار هناك
    // هو اللي ينفتح هنا. العرض بيبدأ بـ٢٠ و«اعرض المزيد» بيفتح الباقي، مش بيخفيه.
    const closedVisible = closedRows.slice(0, closedShown);
    const openClosedRow = closedRows.find((row) => row.id === openClosed) || null;

    async function doOpen() {
        if (!session || !shopId || busy) return;
        const value = Math.abs(Number(float.replace(/[^\d.]/g, '')) || 0);
        setBusy(true);
        const answer = await openShift(session, shopId, value);
        setBusy(false);
        if ('error' in answer) {
            setResult({ ok: false, text: answer.error });
            return;
        }
        setFloat('');
        setResult({ ok: true, text: w('shift.opened', 'الوردية اتفتحت.') });
        setRound((value) => value + 1);
    }

    async function doClose(shift: ShiftRow) {
        if (!session || busy) return;
        const value = Math.abs(Number(counted.replace(/[^\d.]/g, '')) || 0);
        if (!Number.isFinite(value) || value < 0) {
            setResult({ ok: false, text: w('shift.needCounted', 'اكتب المبلغ اللي عدّيته.') });
            return;
        }
        // الفرق لازم يبقى له سبب مكتوب قبل ما الوردية تقفل: الدرج اللي فيه ٥٣٥
        // ومعدود ٠ مش رقم بيتقفل في صمت.
        setBusy(true);
        // نفس رقم القفل بالظبط: من `shift_expected`، مش من `drawer_balance`.
        const answer0 = await shiftExpected(session, shift.id);
        // لو المتوقع مجاش، مش بنقفل على العمياني: القفل من غير الرقم ده معناه
        // وردية بفرق بتتقفل من غير سبب.
        if (!answer0.ok) {
            const missing = 'missing' in answer0 ? answer0.missing === true : false;
            setBusy(false);
            setResult({
                ok: false,
                text: missing
                    ? w('shift.noExpected', 'السيرفر مش بيرجّع المتوقع دلوقتي، فمش هقفل الوردية من غير ما أعرف الفرق. جرّب تاني.')
                    : w('shift.noExpectedNet', 'مش قادر أجيب المتوقع من السيرفر. مش هقفل الوردية من غير ما أعرف الفرق. جرّب تاني.'),
            });
            return;
        }
        const expected = answer0.expected;
        const diff = Math.round((value - expected) * 100) / 100;
        if (Math.abs(diff) >= 0.01 && !closeNote.trim()) {
            setBusy(false);
            setResult({
                ok: false,
                text: w('shift.needReason', 'المعدود {counted} والمتوقع {expected} — فرق {diff}. اكتب سبب الفرق في الملاحظة قبل ما تقفل الوردية.', {
                    counted: money(value),
                    expected: money(expected),
                    diff: money(diff),
                }),
            });
            return;
        }
        const answer = await closeShift(session, shift.id, value, closeNote.trim() || undefined);
        setBusy(false);
        if ('error' in answer) {
            setResult({ ok: false, text: answer.error });
            return;
        }
        // المتوقع والفرق من السيرفر زي ما هما.
        setClosed(answer.closed);
        setCounted('');
        setCloseNote('');
        setResult({ ok: true, text: w('shift.closed', 'الوردية اتقفلت.') });
        setRound((value) => value + 1);
    }

    if (!session || !shopId) {
        return (
            <Panel title={w('shift.title', 'الورديات')} sub={w('shift.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{w('shift.needsServerNote', 'من غير حساب المحل مفيش ورديات.')}</p>
            </Panel>
        );
    }

    return (
        <Panel title={w('shift.title', 'الورديات')} sub={w('shift.sub', 'الفتح والقفل على السيرفر: الفكة بتتكتب هناك، والمتوقع والفرق من رد السيرفر.')}>
            {problem ? <p className="nq-note is-err">{problem}</p> : null}

            {shifts === null && !problem ? (
                <p className="nq-sub">{w('shift.loading', 'بجيب الورديات…')}</p>
            ) : problem && shifts === null ? (
                <div className="nq-quick">
                    <p className="nq-label">{w('shift.unavailable', 'الورديات مش متاحة دلوقتي.')}</p>
                    <p className="nq-fine">{w('shift.unavailable_note', 'السيرفر ماردّش على قراءة الورديات، فمش عارفين فيه وردية مفتوحة ولا لأ. مش بنعرض «افتح وردية» عشان ما تفتحش وردية تانية بالغلط. جرّب تاني.')}</p>
                    <div className="nq-act nq-act-row">
                        <Btn onClick={() => setRound((value) => value + 1)} disabled={busy}>{w('shift.retry', 'جرّب تاني')}</Btn>
                    </div>
                </div>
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
                            {w('shift.open_since', 'وردية مفتوحة من {day} {time}', { day: day(shift.openedAt), time: time(shift.openedAt) })}
                            {' · '}
                            {w('shift.float_short', 'الفكة {value}', { value: money(shift.openingFloat) })}
                        </p>
                        <Field label={w('shift.counted', 'المعدود في الدرج (ج.م)')} value={counted} onChange={setCounted} inputMode="decimal" placeholder="0" />
                        <Field label={w('shift.note', 'ملاحظة (اختياري)')} value={closeNote} onChange={setCloseNote} placeholder={w('shift.note_placeholder', 'فرق، سبب، إلخ')} />
                        <div className="nq-act">
                            <Btn onClick={() => void doClose(shift)} disabled={busy}>{busy ? w('shift.closing', 'بيقفل…') : w('shift.close', 'اقفل الوردية')}</Btn>
                        </div>
                        <NoteLines store={store} target="shift" ref={shift.id} name={`${day(shift.openedAt)} ${time(shift.openedAt)}`} />
                    </div>
                ))
            )}
            <Note result={result} />

            {closed ? (
                <ul className="nq-list">
                    <li><span>{w('shift.expected', 'المتوقع')}</span><b>{money(closed.expected)}</b></li>
                    <li><span>{w('shift.counted_was', 'المعدود')}</span><b>{money(closed.counted)}</b></li>
                    <li><span>{w('shift.difference', 'الفرق')}</span><b>{money(closed.difference)}</b></li>
                </ul>
            ) : null}

            {shifts === null ? <p className="nq-sub">{w('shift.loading', 'بجيب الورديات…')}</p> : null}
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
