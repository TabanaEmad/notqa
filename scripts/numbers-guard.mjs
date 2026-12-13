#!/usr/bin/env node
// Numbers guard — one command, no setup, no dependencies:
//
//     node scripts/numbers-guard.mjs
//
// The Arabic interface must print Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩). This script
// reads the source and fails when a number is written as a Latin digit inside
// Arabic interface text: a JSX text node like «التسجيل بياخد 10 ثواني», or a
// string literal like `تحت الحد (2)`.
//
// It skips comments, and it skips the handful of shapes where a Latin digit is
// data rather than a number the interface prints:
//   - a mobile number, a SKU, a barcode, an email, a URL, a date pattern like
//     1997-03-14 that the reader is meant to type
//   - text that came from the shop's own records (product names, supplier names)
// The ALLOW list below is deliberately short and every entry is named.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const ARABIC = /[\u0600-\u06FF]/;
const LATIN_DIGIT = /[0-9]/;

// Latin digits that are part of something the reader types or reads as data.
const ALLOW = [
    /\b0\d{9,}\b/, // a mobile number
    /\b[A-Z]{1,4}-\d+[A-Z0-9-]*\b/i, // a SKU like GL-9H or PB-10
    /\b\d{4}-\d{2}-\d{2}\b/, // an ISO date the user types
    /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, // an IP address
    /\bname@example\.com\b/,
    /\bhttps?:\/\//,
    /\b\d+[A-Za-z]{2,}\b/, // a model number inside a product name
    /(?:قانون|لسنة|مادة)\s*\d+/, // a legal citation: قانون 151 لسنة 2020، مادة 17
];

// Files another agent owns right now. The guard still reports them, marked, but
// they do not fail this run: it is not this branch's job to edit them.
const OTHER_OWNER = ['src/Reports.tsx', 'src/Customers.tsx', 'src/CustomerFile.tsx', 'src/CustomerSheet.tsx', 'src/Invoices.tsx'];

function walk(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(name)) out.push(full);
    }
    return out;
}

function stripComments(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

// JSX text between > and <, and single/double quoted strings.
const CANDIDATES = [
    { kind: 'jsx', re: />([^<>{}]*[\u0600-\u06FF][^<>{}]*)</g },
    { kind: 'string', re: /'([^'\\\n]*[\u0600-\u06FF][^'\\\n]*)'/g },
    { kind: 'string', re: /"([^"\\\n]*[\u0600-\u06FF][^"\\\n]*)"/g },
];

const hits = [];
for (const file of walk(join(ROOT, 'src'))) {
    const rel = relative(ROOT, file);
    const text = stripComments(readFileSync(file, 'utf8'));
    const lines = text.split('\n');
    for (const { re } of CANDIDATES) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text))) {
            const body = m[1];
            if (!ARABIC.test(body) || !LATIN_DIGIT.test(body)) continue;
            // `>…<` can also span code (a ternary, a comparison). That is not
            // interface text, and it is not what this guard measures.
            if (/[{}]|=>|===|!==|\?\s|\|\||&&/.test(body)) continue;
            // A match that runs over several lines is not one piece of text.
            if (body.includes('\n')) continue;
            if (ALLOW.some((allow) => allow.test(body))) continue;
            const line = text.slice(0, m.index).split('\n').length;
            hits.push({ file: rel, line, text: body.trim().slice(0, 80), lineText: (lines[line - 1] || '').trim().slice(0, 100) });
        }
    }
}

const seen = new Set();
const unique = hits.filter((hit) => {
    const key = `${hit.file}:${hit.line}:${hit.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
});

const mine = unique.filter((hit) => !OTHER_OWNER.includes(hit.file));
const theirs = unique.filter((hit) => OTHER_OWNER.includes(hit.file));

for (const hit of mine) console.log(`${hit.file}:${hit.line}  ${hit.text}`);
for (const hit of theirs) console.log(`(not mine) ${hit.file}:${hit.line}  ${hit.text}`);

console.log(`\n${mine.length} place(s) where the Arabic interface prints a Latin digit.`);
if (theirs.length) console.log(`${theirs.length} more in files another agent owns (reported, not failing).`);
process.exit(mine.length ? 1 : 0);
