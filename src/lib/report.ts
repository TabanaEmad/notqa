// One report, two ways out of the page: an Excel file the shop can keep and
// send, and a printed sheet on paper. Both are built from the same document, so
// the file and the paper can never disagree.
//
// The document is plain data. Each screen builds it from the rows it already
// counts; nothing here reads the store or does its own arithmetic.

import { activeLang, dirOf, formatDay as langDay, formatTime as langTime } from './i18n';
import { storeWord } from '../i18n/store';
import { xlsxBlob } from './xlsx';
import { LOGO_SVG } from '../Logo';
import type { XCell, XRow, XSheet } from './xlsx';

export type Money = { text: string; num: number };

export type Cell = string | number | Money;

export const money = (value: number): Money => {
    const safe = Number.isFinite(value) ? value : 0;
    return { text: String(Math.round(safe * 100) / 100), num: Math.round(safe * 100) / 100 };
};

export type ReportTable = {
    title?: string;
    head?: string[];
    rows: Cell[][];
    total?: Cell[];
    note?: string;
};

export type ReportDoc = {
    // File name without the extension. Screens pass something stable such as
    // 'notqa-day-2026-12-13' so two downloads never overwrite each other.
    file: string;
    title: string;
    // Lines under the title: the shop, the day, who printed it.
    meta: string[];
    tables: ReportTable[];
    // A summary value is a number (or money) when it is a count or an amount, so
    // the file can add it up. A sentence stays a sentence.
    summary?: { label: string; value: string | number | Money }[];
    notes?: string[];
    foot?: string;
};

const isMoney = (cell: Cell): cell is Money => typeof cell === 'object' && cell !== null && 'num' in cell;

function cellText(cell: Cell): string {
    if (cell === null || cell === undefined) return '';
    if (isMoney(cell)) return cell.text;
    // الأرقام على الورق بأرقام الواجهة: عربي في العربية، لاتيني في غيرها.
    if (typeof cell === 'number') return paperNumber(cell);
    return String(cell);
}

function textWidth(text: string): number {
    let width = 0;
    for (const char of text) {
        // Arabic glyphs are wider than Latin ones at the same point size, and
        // Excel measures column width in characters of the default font.
        width += /[\u0600-\u06FF]/.test(char) ? 1.25 : 1;
    }
    return width;
}

function columnsOf(doc: ReportDoc): number {
    let count = 1;
    for (const table of doc.tables) {
        count = Math.max(count, table.head ? table.head.length : 0);
        for (const row of table.rows) count = Math.max(count, row.length);
        if (table.total) count = Math.max(count, table.total.length);
    }
    return count;
}

function widthsOf(doc: ReportDoc): number[] {
    const columns = columnsOf(doc);
    const widths = new Array(columns).fill(9);
    const measure = (cell: Cell, index: number) => {
        if (index >= columns) return;
        widths[index] = Math.max(widths[index], textWidth(cellText(cell)) + 2);
    };
    for (const table of doc.tables) {
        (table.head || []).forEach(measure);
        table.rows.forEach((row) => row.forEach(measure));
        if (table.total) table.total.forEach(measure);
    }
    for (const line of doc.meta) measure(line, 0);
    return widths.map((width) => Math.min(48, Math.max(8, Math.round(width))));
}

function padRow(cells: XCell[], columns: number): XRow {
    const padded = cells.slice(0, columns);
    while (padded.length < columns) padded.push({ v: '', kind: 'text' });
    return { cells: padded };
}

function docToSheet(doc: ReportDoc, name: string): XSheet {
    const columns = columnsOf(doc);
    const rows: XRow[] = [];
    rows.push(padRow([{ v: doc.title, kind: 'title' }], columns));
    doc.meta.forEach((line) => rows.push(padRow([{ v: line, kind: 'text' }], columns)));
    rows.push(padRow([], columns));

    if (doc.summary && doc.summary.length) {
        doc.summary.forEach((item) => {
            const value: XCell = isMoney(item.value)
                ? { v: item.value.num, kind: 'money' }
                : typeof item.value === 'number'
                  ? { v: item.value, kind: 'money' }
                  : { v: item.value, kind: 'text' };
            rows.push(padRow([{ v: item.label, kind: 'text' }, value], columns));
        });
        rows.push(padRow([], columns));
    }

    doc.tables.forEach((table, index) => {
        if (index > 0) rows.push(padRow([], columns));
        if (table.title) rows.push(padRow([{ v: table.title, kind: 'section' }], columns));
        if (table.head && table.head.length) {
            rows.push(padRow(table.head.map((text) => ({ v: text, kind: 'head' as const })), columns));
        }
        table.rows.forEach((row) => {
            const cells = row.map((cell) => {
                if (isMoney(cell)) return { v: cell.num, kind: 'money' as const };
                if (typeof cell === 'number') return { v: cell, kind: 'int' as const };
                return { v: cellText(cell), kind: 'text' as const };
            });
            rows.push(padRow(cells, columns));
        });
        if (table.total) {
            const cells = table.total.map((cell, cellIndex) => {
                if (isMoney(cell)) return { v: cell.num, kind: 'totalMoney' as const };
                if (typeof cell === 'number') return { v: cell, kind: 'totalMoney' as const };
                return { v: cellText(cell), kind: 'total' as const };
            });
            rows.push(padRow(cells, columns));
        }
        if (table.note) rows.push(padRow([{ v: table.note, kind: 'text' }], columns));
    });

    if (doc.notes && doc.notes.length) {
        rows.push(padRow([], columns));
        doc.notes.forEach((note) => rows.push(padRow([{ v: note, kind: 'text' }], columns)));
    }
    if (doc.foot) {
        rows.push(padRow([], columns));
        rows.push(padRow([{ v: doc.foot, kind: 'text' }], columns));
    }

    return { name, rows, widths: widthsOf(doc) };
}

export function docToSheets(doc: ReportDoc): XSheet[] {
    return [docToSheet(doc, doc.title)];
}

export function downloadXlsx(doc: ReportDoc): void {
    const blob = xlsxBlob(docToSheets(doc));
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${doc.file}.xlsx`;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 20000);
}

// ---------- the printed sheet ----------

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// الأرقام على الورق بالأرقام اللي الشاشة بتعرضها: عربي في الواجهة العربية،
// لاتيني في الإنجليزية والإيطالية. الخلايا الرقمية في Excel بتفضل أرقام.
function paperNumber(value: string | number): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    const lang = activeLang();
    return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : undefined, { maximumFractionDigits: 2 }).format(value);
}

export function docToHtml(doc: ReportDoc): string {
    const parts: string[] = [];
    parts.push('<div class="nq-print-doc">');
    parts.push('<div class="nq-print-head">');
    parts.push(`<p class="nq-print-brand">${LOGO_SVG}</p>`);
    parts.push(`<h1 class="nq-print-title">${esc(doc.title)}</h1>`);
    if (doc.meta.length) parts.push(`<p class="nq-print-meta">${doc.meta.map(esc).join(' · ')}</p>`);
    parts.push('</div>');

    if (doc.summary && doc.summary.length) {
        parts.push('<div class="nq-print-summary">');
        for (const item of doc.summary) {
            parts.push(`<div><span>${esc(item.label)}</span><b>${esc(isMoney(item.value) ? item.value.text : paperNumber(item.value))}</b></div>`);
        }
        parts.push('</div>');
    }

    for (const table of doc.tables) {
        if (table.title) parts.push(`<h2 class="nq-print-section">${esc(table.title)}</h2>`);
        if (table.head && table.head.length) {
            parts.push('<table class="nq-print-table"><thead><tr>');
            for (const head of table.head) parts.push(`<th>${esc(head)}</th>`);
            parts.push('</tr></thead><tbody>');
            for (const row of table.rows) {
                parts.push('<tr>');
                for (let index = 0; index < table.head.length; index += 1) {
                    const cell = row[index];
                    const numeric = isMoney(cell) || typeof cell === 'number';
                    parts.push(`<td${numeric ? ' class="num"' : ''}>${esc(cellText(cell))}</td>`);
                }
                parts.push('</tr>');
            }
            parts.push('</tbody>');
            if (table.total) {
                parts.push('<tfoot><tr>');
                for (let index = 0; index < table.head.length; index += 1) {
                    parts.push(`<td>${esc(cellText(table.total[index] ?? ''))}</td>`);
                }
                parts.push('</tr></tfoot>');
            }
            parts.push('</table>');
        } else if (table.rows.length) {
            parts.push('<table class="nq-print-table"><tbody>');
            for (const row of table.rows) {
                parts.push(`<tr>${row.map((cell) => `<td>${esc(cellText(cell))}</td>`).join('')}</tr>`);
            }
            parts.push('</tbody></table>');
        }
        if (table.note) parts.push(`<p class="nq-print-note">${esc(table.note)}</p>`);
    }

    if (doc.notes && doc.notes.length) {
        parts.push('<ul class="nq-print-notes">');
        for (const note of doc.notes) parts.push(`<li>${esc(note)}</li>`);
        parts.push('</ul>');
    }
    if (doc.foot) parts.push(`<p class="nq-print-foot">${esc(doc.foot)}</p>`);
    // The sheet is in the shop's language, so the line at the bottom is too.
    const at = Date.now();
    const stamp = `${langDay(activeLang(), at)} · ${langTime(activeLang(), at)}`;
    parts.push(`<p class="nq-print-foot">${esc(storeWord(activeLang(), 'doc.printed_from', 'اتطبع من نقطة · {stamp}', { stamp }))}</p>`);
    parts.push('</div>');
    return parts.join('');
}

// Printing works by putting the sheet on its own at the top of the body and
// hiding the app with one class, so the browser's own print dialog and the
// phone's "save as PDF" both get a clean page.
export function printReport(doc: ReportDoc): void {
    const node = document.createElement('div');
    node.className = 'nq-print-root';
    node.setAttribute('dir', dirOf(activeLang()));
    node.innerHTML = docToHtml(doc);
    document.body.appendChild(node);
    document.body.classList.add('nq-printing');

    let cleaned = false;
    const clean = () => {
        if (cleaned) return;
        cleaned = true;
        document.body.classList.remove('nq-printing');
        if (node.parentNode) node.parentNode.removeChild(node);
    };

    window.addEventListener('afterprint', clean, { once: true });
    window.setTimeout(() => {
        window.print();
        window.setTimeout(clean, 1500);
    }, 60);
}

// A code the server sent, said in Arabic before it reaches paper or a file.
//
// One door for every code that can land in a printed sheet or an exported cell:
// the map says the word, and a code the map has never seen prints an Arabic
// sentence instead of itself. A raw `installment` in a customer's printed report
// is the bug this exists to stop.
export function codeWord(map: Record<string, string>, value: unknown, fallback: string): string {
    const key = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
    if (!key) return '—';
    return map[key] || fallback;
}
