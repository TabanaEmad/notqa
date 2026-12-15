import React, { useState } from 'react';
import { useLang } from './lib/lang';
import { downloadXlsx, printReport } from './lib/report';
import type { ReportDoc } from './lib/report';

// The two ways a shopkeeper takes a report out of the page: a file for Excel and
// a sheet for the printer. Both read the same document object, so they always
// carry the same numbers.
export function ReportBar({ doc, note, blocked }: { doc: ReportDoc; note?: string; blocked?: string }) {
    const { t } = useLang();
    const [saved, setSaved] = useState(false);

    function save() {
        if (blocked) return;
        downloadXlsx(doc);
        setSaved(true);
        window.setTimeout(() => setSaved(false), 2500);
    }

    return (
        <div className="nq-reportbar">
            <button type="button" className="nq-reportbtn is-excel" onClick={save} disabled={Boolean(blocked)} aria-disabled={Boolean(blocked)}>
                <span className="nq-reportbtn-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 4h11l5 5v11H4z" />
                        <path d="M15 4v5h5" />
                        <path d="M8 12h8M8 16h5" />
                    </svg>
                </span>
                {saved ? t('reportbar.saved', 'اتنزّل') : 'Excel'}
            </button>
            <button type="button" className="nq-reportbtn is-print" onClick={() => { if (!blocked) printReport(doc); }} disabled={Boolean(blocked)} aria-disabled={Boolean(blocked)}>
                <span className="nq-reportbtn-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M7 9V3h10v6" />
                        <path d="M5 9h14a2 2 0 0 1 2 2v5h-4v4H7v-4H3v-5a2 2 0 0 1 2-2z" />
                    </svg>
                </span>
                {t('reportbar.print', 'طباعة')}
            </button>
            {blocked ? <span className="nq-reportbar-note is-err">{blocked}</span> : note ? <span className="nq-reportbar-note">{note}</span> : null}
        </div>
    );
}
