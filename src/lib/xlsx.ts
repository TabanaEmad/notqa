// A small XLSX writer that runs in the page, with no library behind it.
//
// An .xlsx file is a zip of XML parts. This module builds the five parts Excel
// needs (content types, package rels, workbook, workbook rels, styles) and one
// sheet part per table, then zips them with the stored method. Nothing here
// reads a file, so no parser is exposed to anything a customer sends.
//
// The reason it exists: a shopkeeper asked for every report as an Excel file he
// can keep and send, and adding a spreadsheet library to a page that has to
// open on a phone with a slow connection costs more than these two hundred
// lines.

export type XKind = 'text' | 'money' | 'int' | 'title' | 'head' | 'section' | 'total' | 'totalMoney';

export type XCell = { v: string | number; kind?: XKind };

export type XRow = { cells: XCell[]; height?: number };

export type XSheet = { name: string; rows: XRow[]; widths?: number[]; rtl?: boolean };

// ---------- zip ----------

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
        let c = i;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();

type Part = { name: string; bytes: Uint8Array };

function utf8(text: string): Uint8Array {
    return encoder.encode(text);
}

// Every entry is stored uncompressed. Excel, LibreOffice and Sheets all read
// that, and it keeps the writer small enough to audit in one sitting.
function zip(parts: Part[]): Uint8Array {
    let localSize = 0;
    let centralSize = 0;
    for (const part of parts) {
        localSize += 30 + part.name.length + part.bytes.length;
        centralSize += 46 + part.name.length;
    }
    const total = localSize + centralSize + 22;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let offset = 0;
    const offsets: number[] = [];

    for (const part of parts) {
        const name = utf8(part.name);
        const crc = crc32(part.bytes);
        offsets.push(offset);
        view.setUint32(offset, 0x04034b50, true);
        view.setUint16(offset + 4, 20, true);
        view.setUint16(offset + 6, 0, true);
        view.setUint16(offset + 8, 0, true);
        view.setUint16(offset + 10, 0, true);
        view.setUint16(offset + 12, 0x0021, true);
        view.setUint32(offset + 14, crc, true);
        view.setUint32(offset + 18, part.bytes.length, true);
        view.setUint32(offset + 22, part.bytes.length, true);
        view.setUint16(offset + 26, name.length, true);
        view.setUint16(offset + 28, 0, true);
        out.set(name, offset + 30);
        out.set(part.bytes, offset + 30 + name.length);
        offset += 30 + name.length + part.bytes.length;
    }

    const centralStart = offset;
    parts.forEach((part, index) => {
        const name = utf8(part.name);
        const crc = crc32(part.bytes);
        view.setUint32(offset, 0x02014b50, true);
        view.setUint16(offset + 4, 20, true);
        view.setUint16(offset + 6, 20, true);
        view.setUint16(offset + 8, 0, true);
        view.setUint16(offset + 10, 0, true);
        view.setUint16(offset + 12, 0, true);
        view.setUint16(offset + 14, 0x0021, true);
        view.setUint32(offset + 16, crc, true);
        view.setUint32(offset + 20, part.bytes.length, true);
        view.setUint32(offset + 24, part.bytes.length, true);
        view.setUint16(offset + 28, name.length, true);
        view.setUint16(offset + 30, 0, true);
        view.setUint16(offset + 32, 0, true);
        view.setUint16(offset + 34, 0, true);
        view.setUint16(offset + 36, 0, true);
        view.setUint32(offset + 38, 0, true);
        view.setUint32(offset + 42, offsets[index], true);
        out.set(name, offset + 46);
        offset += 46 + name.length;
    });

    view.setUint32(offset, 0x06054b50, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, parts.length, true);
    view.setUint16(offset + 10, parts.length, true);
    view.setUint32(offset + 12, offset - centralStart, true);
    view.setUint32(offset + 16, centralStart, true);
    view.setUint16(offset + 20, 0, true);
    return out;
}

// ---------- xml ----------

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

export function columnName(index: number): string {
    let n = index + 1;
    let name = '';
    while (n > 0) {
        const rest = (n - 1) % 26;
        name = String.fromCharCode(65 + rest) + name;
        n = Math.floor((n - 1) / 26);
    }
    return name;
}

const STYLE: Record<XKind, number> = {
    text: 0,
    money: 3,
    int: 4,
    title: 1,
    head: 2,
    section: 5,
    total: 6,
    totalMoney: 7,
};

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="4">
<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F3A33"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F0"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FFB9C7C1"/></bottom><diagonal/></border>
<border><left/><right/><top style="thin"><color rgb="FF1F3A33"/></top><bottom/><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(sheet: XSheet): string {
    const widths = sheet.widths && sheet.widths.length ? sheet.widths : [];
    const rows: string[] = [];
    let maxCols = 0;

    sheet.rows.forEach((row, rowIndex) => {
        const r = rowIndex + 1;
        const cells: string[] = [];
        row.cells.forEach((cell, cellIndex) => {
            if (cell === undefined || cell === null) return;
            const ref = `${columnName(cellIndex)}${r}`;
            const kind = cell.kind || 'text';
            const style = STYLE[kind];
            const value = cell.v;
            if (typeof value === 'number' && Number.isFinite(value)) {
                cells.push(`<c r="${ref}" s="${style}"><v>${value}</v></c>`);
            } else {
                const text = String(value === undefined || value === null ? '' : value);
                if (!text) {
                    cells.push(`<c r="${ref}" s="${style}"/>`);
                } else {
                    cells.push(`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`);
                }
            }
        });
        if (row.cells.length > maxCols) maxCols = row.cells.length;
        const attrs = row.height ? ` ht="${row.height}" customHeight="1"` : '';
        rows.push(`<row r="${r}"${attrs}>${cells.join('')}</row>`);
    });

    const cols = widths.length
        ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${Math.max(6, Math.min(60, width))}" customWidth="1"/>`).join('')}</cols>`
        : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${columnName(Math.max(0, maxCols - 1))}${Math.max(1, sheet.rows.length)}"/>
<sheetViews><sheetView${sheet.rtl === false ? '' : ' rightToLeft="1"'} tabSelected="1" workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="16"/>
${cols}
<sheetData>${rows.join('')}</sheetData>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

// A sheet name Excel accepts: 31 characters at most, none of : \ / ? * [ ].
function safeSheetName(name: string, index: number): string {
    const cleaned = (name || `ورقة ${index + 1}`)
        .replace(/[:\\/?*[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 31);
    return cleaned || `ورقة ${index + 1}`;
}

export function buildXlsx(sheets: XSheet[]): Uint8Array {
    const list = sheets.length ? sheets : [{ name: 'ورقة', rows: [] }];
    const names = list.map((sheet, index) => safeSheetName(sheet.name, index));
    const parts: Part[] = [];

    parts.push({
        name: '[Content_Types].xml',
        bytes: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${list.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    });

    parts.push({
        name: '_rels/.rels',
        bytes: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    });

    parts.push({
        name: 'xl/workbook.xml',
        bytes: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${names.map((name, index) => `<sheet name="${esc(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>
</workbook>`),
    });

    parts.push({
        name: 'xl/_rels/workbook.xml.rels',
        bytes: utf8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${list.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    });

    parts.push({ name: 'xl/styles.xml', bytes: utf8(STYLES_XML) });

    list.forEach((sheet, index) => {
        parts.push({ name: `xl/worksheets/sheet${index + 1}.xml`, bytes: utf8(sheetXml(sheet)) });
    });

    return zip(parts);
}

export function xlsxBlob(sheets: XSheet[]): Blob {
    const bytes = buildXlsx(sheets);
    return new Blob([bytes as unknown as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
