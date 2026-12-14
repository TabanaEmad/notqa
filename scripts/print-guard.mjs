#!/usr/bin/env node
// أي حرف لاتيني في ورقة مطبوعة أو ملف Excel بيبان للعميل كأنه سطر برمجي.
// السكربت ده بيمسح الورقة والملف المولّدين فعلاً ويفشل لو لقى حرف لاتيني واحد.
//
//   node scripts/print-guard.mjs --paper out/paper.txt --xlsx out/report.xlsx
//   node scripts/print-guard.mjs --self-test
//
// الورقة: نص اللي بيتطبع (document.querySelector('.nq-print-root').innerText).
// الملف: الـxlsx نفسه، بيتفك بالـunzip وبيتقرا نص الخلايا بس (الوسوم بتتشال).
//
// الاستثناء الوحيد: اسم عميل أو محل كتبه حد بنفسه بالإنجليزي — ده مش كود من
// السيرفر. السكربت بيطبع الكلمة اللي لقاها عشان تشوفها بعينك قبل ما تحكم.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : '';
};

// كلمات لاتينية مسموحة: مفيش. أي حرف لاتيني = فشل.
function scan(text, where) {
    const hits = new Map();
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9_]*/g)) {
        const word = m[0];
        hits.set(word, (hits.get(word) || 0) + 1);
    }
    if (hits.size === 0) {
        console.log(`  ok   ${where}: no Latin letters`);
        return true;
    }
    console.log(`  FAIL ${where}: ${hits.size} Latin word(s)`);
    for (const [word, count] of [...hits].sort((a, b) => b[1] - a[1]).slice(0, 40)) {
        console.log(`         ${word} ×${count}`);
    }
    return false;
}

function xlsxText(path) {
    // كل أجزاء الـxml في الملف، والوسوم بتتشال فبيفضل نص الخلايا.
    const raw = execFileSync('unzip', ['-p', path], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
    return raw.replace(/<[^>]+>/g, ' ');
}

if (args.includes('--self-test')) {
    const bad = scan('حركة الخزينة installment قسط ٤٠٠', 'self-test fixture');
    if (bad) {
        console.error('self-test failed: a raw code went through unnoticed');
        process.exit(1);
    }
    console.log('self-test ok: a raw code is caught');
    process.exit(0);
}

const paper = value('--paper');
const xlsx = value('--xlsx');
if (!paper && !xlsx) {
    console.error('usage: print-guard.mjs --paper <file.txt> [--xlsx <file.xlsx>] | --self-test');
    process.exit(2);
}
let ok = true;
if (paper) {
    if (!existsSync(paper)) {
        console.error(`missing paper file: ${paper}`);
        process.exit(2);
    }
    ok = scan(readFileSync(paper, 'utf8'), `paper ${paper}`) && ok;
}
if (xlsx) {
    if (!existsSync(xlsx)) {
        console.error(`missing xlsx file: ${xlsx}`);
        process.exit(2);
    }
    ok = scan(xlsxText(xlsx), `xlsx ${xlsx}`) && ok;
}
console.log(ok ? 'print-guard: clean' : 'print-guard: Latin letters found in a printed/exported value');
process.exit(ok ? 0 : 1);
