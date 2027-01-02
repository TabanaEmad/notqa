// حارس الترجمة — optional tool, NOT part of CI.
//
// القاعدة اللي اتكسرت مرة: شاشة كلمة السر الإجبارية طلعت ١٣ مفتاح جديد،
// وولا واحد منهم كان في en ولا it. يعني أول شاشة بيشوفها أي حساب جديد على
// واجهة إنجليزي أو إيطالي كانت عربي بالكامل.
//
// الملف ده بيمشي على الكود وبيقول أي مفتاح مستخدم ومش موجود في القاموس
// بتاعه: `t(...)` و`say(...)` بيقروا src/i18n/{en,it}.json، و`w(...)` /
// `storeWord(...)` بيقروا src/i18n/store.ts.
//
// التشغيل: node scripts/i18n-guard.mjs
// بيطبع المفاتيح الناقصة، وبيقف بكود ١ لو فيه أي واحد.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const en = JSON.parse(readFileSync(join(ROOT, 'src/i18n/en.json'), 'utf8'));
const it = JSON.parse(readFileSync(join(ROOT, 'src/i18n/it.json'), 'utf8'));
const storeSrc = readFileSync(join(ROOT, 'src/i18n/store.ts'), 'utf8');

// مفاتيح قاموس المتجر: كل اللي بين علامتين في STORE_EN / STORE_IT.
const storeKeys = new Set([...storeSrc.matchAll(/'([\w.\-]+)':\s*'/g)].map((m) => m[1]));

function walk(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) out.push(...walk(p));
        else if (/\.(ts|tsx)$/.test(p)) out.push(p);
    }
    return out;
}

const files = walk(join(ROOT, 'src'));
const missing = [];
for (const file of files) {
    const src = readFileSync(file, 'utf8');
    // t('key', ...) / say('key', ...) / w('key', ...) / storeWord(lang, 'key', ...)
    for (const m of src.matchAll(/\b(t|say|w|storeWord)\(\s*(?:lang\s*,\s*)?'([\w.\-]+)'/g)) {
        const fn = m[1];
        const key = m[2];
        const usesStore = fn === 'w' || fn === 'storeWord';
        const ok = usesStore ? storeKeys.has(key) : key in en && key in it;
        if (!ok) missing.push({ file: file.replace(ROOT, ''), fn, key, store: usesStore });
    }
}

const seen = new Set();
const unique = missing.filter((m) => {
    const id = m.fn + '|' + m.key;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
});

if (unique.length === 0) {
    console.log('0 key(s) missing a translation.');
} else {
    for (const m of unique) console.log(`${m.store ? 'store' : 'app  '}  ${m.key.padEnd(34)} ${m.file} (${m.fn})`);
    console.log(`\n${unique.length} key(s) missing a translation.`);
    process.exit(1);
}
