// المتصفح: التطبيق المبني، والنت مقطوع فعلاً (fetch بيرفض زي الشبكة الميتة)،
// والكاشير بيشتغل. بنتحقق من الشاشات الخمسة اللي كانت بتتقفل، ومن زرار حفظ
// الملاحظة اللي كان بيفقد النص.
import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/index.html`;
const seed = JSON.parse(readFileSync('/tmp/seed.json', 'utf8'));

const results = [];
function check(name, ok, detail = '') {
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', 'dist'], { stdio: 'ignore' });
const profile = '/tmp/chrome-profile-notqa';
const chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9222', `--user-data-dir=${profile}`, '--window-size=1280,1400', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 20000, step = 250) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        try {
            const value = await fn();
            if (value) return value;
        } catch {
            // لسه
        }
        await sleep(step);
    }
    return null;
}

async function main() {
    await waitFor(async () => (await fetch('http://127.0.0.1:9222/json/version')).ok);
    const page = await (await fetch(`http://127.0.0.1:9222/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
        }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const messageId = ++id;
        pending.set(messageId, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
        ws.send(JSON.stringify({ id: messageId, method, params }));
    });

    const evaluate = async (expression) => {
        const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.text + ' ' + JSON.stringify(answer.exceptionDetails.exception?.description || ''));
        return answer.result.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    // النت مقطوع: كل طلب fetch بيرفض زي ما المتصفح بيعمل لما الشبكة تموت.
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
            Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true });
            window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
            window.__blocked = 0;
            const realFetch = window.fetch;
        `,
    });

    const load = async () => {
        await send('Page.navigate', { url: URL });
        await sleep(1200);
    };

    // الحالة بتتكتب على الأصل الأول، وبعدها بنعمل reload عشان التطبيق يقوم بيها.
    await load();
    await evaluate(`(() => {
        const seed = ${JSON.stringify(seed)};
        for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, JSON.stringify(value));
        // صف مرفوض قديم، عشان نتأكد إن العداد بيعرضه وفيه طريقة تمسحه
        const refused = {
            kind: 'invoice_void',
            id: 'test-refused-1',
            shopId: '11111111-1111-4111-8111-111111111111',
            userId: 'user-1',
            at: Date.now() - 3600000,
            state: 'refused',
            error: 'إرجاع الفواتير من صلاحية صاحب المحل بس.',
            void: { localInvoiceId: 'inv-old', serverInvoiceId: '33333333-3333-4333-8333-333333333333', reason: 'قديمة', at: Date.now() - 3600000 },
        };
        localStorage.setItem('notqa.work.v1.invoice_void.test-refused-1', JSON.stringify(refused));
        return Object.keys(seed).length;
    })()`);
    await load();
    await sleep(1500);

    const bodyText = () => evaluate('document.body.innerText');
    const click = (text) => evaluate(`(() => {
        const wanted = ${JSON.stringify(text)};
        const nodes = [...document.querySelectorAll('button, [role="tab"]')];
        const hit = nodes.find((node) => node.textContent.trim() === wanted) || nodes.find((node) => node.textContent.includes(wanted));
        if (!hit) return false;
        hit.click();
        return true;
    })()`);

    console.log('\n=== الشاشة الرئيسية أوفلاين ===\n');
    const home = await bodyText();
    check('التطبيق فتح جوّه المحل (مش شاشة دخول)', home.includes('اللوحة') || home.includes('البيع'), home.slice(0, 80).replace(/\n/g, ' | '));

    console.log('\n=== الشاشات الخمسة اللي كانت بتتقفل ===\n');
    const screens = [
        { name: 'الموردين', steps: ['المال', 'الموردين'], expect: ['مورد الشاشات'] },
        { name: 'الموظفين والرواتب', steps: ['الناس', 'الموظفين والرواتب'], expect: ['كريم'] },
        { name: 'الحضور', steps: ['الناس', 'الحضور'], expect: [] },
        { name: 'الرسايل', steps: ['الرسايل'], expect: [] },
        { name: 'إعدادات المحل', steps: ['الإدارة', 'المحل'], expect: [] },
    ];
    for (const screen of screens) {
        for (const step of screen.steps) {
            const clicked = await click(step);
            if (!clicked) console.log(`   (مش لاقي زر «${step}»)`);
            await sleep(400);
        }
        await sleep(700);
        const text = await bodyText();
        const crashed = text.includes('حصلت مشكلة في الشاشة دي');
        check(`${screen.name}: الشاشة ماشتغلتش حدود الخطأ`, !crashed);
        const blocked = text.includes('مش قادر أوصل للسيرفر') && text.split('\n').filter((line) => line.trim()).length < 25;
        const stale = text.includes('دي آخر سجلات اتقرت من السيرفر');
        const found = screen.expect.every((word) => text.includes(word));
        check(`${screen.name}: الشاشة بتفتح بآخر قراءة`, !blocked && found, blocked ? 'لسه مقفولة' : `اللافتة: ${stale ? 'موجودة' : 'مش موجودة'}`);
        check(`${screen.name}: لافتة «ممكن تكون قديمة»`, stale);
        const withTime = /الساعة\s*[٠-٩0-9]{1,2}[:٫][٠-٩0-9]{2}/.test(text);
        check(`${screen.name}: اللافتة بتقول وقت آخر قراءة`, withTime, text.split('\n').find((line) => line.includes('الساعة')) || 'مفيش وقت');
    }

    console.log('\n=== ملاحظة جديدة والنت مقطوع ===\n');
    await click('الملاحظات');
    await sleep(800);
    const typed = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('احفظ الملاحظة'));
        if (!button) return 'مفيش زرار الحفظ';
        const panel = button.closest('section') || document.body;
        const input = panel.querySelector('textarea, input');
        if (!input) return 'مفيش خانة كتابة';
        const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
        setter.call(input, 'طلب من المورد شحنة شاشات الأسبوع الجاي');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return 'ok';
    })()`);
    check('خانة الملاحظة موجودة والكتابة اتملت', typed === 'ok', typed);
    await sleep(200);
    await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.includes('احفظ الملاحظة'));
        button.click();
        return true;
    })()`);
    await sleep(1200);
    const afterNote = await bodyText();
    check('الرسالة بتقول إنها على الجهاز (مش «اتحفظت» على السيرفر)', afterNote.includes('هتترفع للسيرفر'), afterNote.split('\n').filter((line) => line.includes('هتترفع'))[0] || 'مفيش رسالة');
    const noteQueued = await evaluate(`(() => {
        const keys = Object.keys(localStorage).filter((key) => key.startsWith('notqa.work.v1.note_create.'));
        return keys.map((key) => JSON.parse(localStorage.getItem(key)));
    })()`);
    check('الملاحظة في الطابور على الجهاز', noteQueued.length === 1 && /شاشات الأسبوع/.test(JSON.stringify(noteQueued)), `${noteQueued.length} صف`);
    const deviceNote = await evaluate(`(() => {
        const raw = localStorage.getItem('notqa.front.v4.shop-local');
        const front = raw ? JSON.parse(raw) : {};
        return (front.notes || []).map((note) => note.text);
    })()`);
    check('النص محفوظ في ملاحظات الجهاز', deviceNote.some((text) => /شاشات الأسبوع/.test(text)), JSON.stringify(deviceNote));

    console.log('\n=== صنف جديد والنت مقطوع ===\n');
    await click('المخزون');
    await sleep(900);
    const filled = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'ضيف الصنف');
        if (!button) return 'مفيش زرار ضيف الصنف';
        const panel = button.closest('section') || document.body;
        const inputs = [...panel.querySelectorAll('input')];
        if (inputs.length < 3) return 'خانات ناقصة: ' + inputs.length;
        const set = (input, value) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        set(inputs[0], 'ماوس لاسلكي');
        set(inputs[inputs.length - 2], '350');
        return 'ok ' + inputs.length;
    })()`);
    check('خانات الصنف اتكملت (اسم وسعر)', String(filled).startsWith('ok'), String(filled));
    await sleep(200);
    await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'ضيف الصنف');
        button.click();
        return true;
    })()`);
    await sleep(1200);
    const afterItem = await bodyText();
    check('الصنف: رسالة ظاهرة بتقول إنه على الجهاز', afterItem.includes('هيتضاف للسيرفر'), afterItem.split('\n').filter((line) => line.includes('هيتضاف'))[0] || 'مفيش رسالة');
    const itemQueued = await evaluate(`(() => Object.keys(localStorage).filter((key) => key.startsWith('notqa.work.v1.item_create.')).map((key) => JSON.parse(localStorage.getItem(key))))()`);
    check('الصنف في الطابور على الجهاز', itemQueued.length === 1 && /ماوس/.test(JSON.stringify(itemQueued)), `${itemQueued.length} صف`);
    const deviceItems = await evaluate(`(() => { const raw = localStorage.getItem('notqa.stock.v3.shop-local'); return (raw ? JSON.parse(raw) : {}).items?.map((row) => row.name) || []; })()`);
    check('الصنف في مخزون الجهاز', deviceItems.some((name) => /ماوس/.test(name)), JSON.stringify(deviceItems.slice(0, 3)));

    console.log('\n=== الصف المرفوض في عداد العمليات ===\n');
    for (const step of ['البيع', 'الكاشير']) { await click(step); await sleep(500); }
    await sleep(800);
    // التفاصيل مقفولة في <details>: بنفتحها زي ما صاحب المحل بيعمل
    await evaluate(`(() => { const box = document.querySelector('.nq-note details'); if (box) box.setAttribute('open', ''); return true; })()`);
    await sleep(300);
    const counter = await bodyText();
    check('العداد بيعرض العملية المرفوضة وسببها', counter.includes('عملية مرفوضة') && counter.includes('صلاحية صاحب المحل'), counter.split('\n').find((line) => line.includes('مرفوضة')) || '');
    const buttons = await evaluate(`JSON.stringify([...document.querySelectorAll('button')].map((node) => node.textContent.trim()).filter((text) => text === 'امسح' || text === 'جرّب تاني'))`);
    check('الصف المرفوض فيه زرار مسح وزرار محاولة تانية', JSON.parse(buttons).length >= 2, buttons);
    await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'امسح');
        if (!button) return false;
        button.click();
        return true;
    })()`);
    await sleep(600);
    const left = await evaluate(`Object.keys(localStorage).filter((key) => key.startsWith('notqa.work.v1.invoice_void.test-refused-1')).length`);
    check('المسح شال الصف من الطابور', left === 0, `${left} صف فاضل`);

    console.log('\n=== نفس الشاشة من غير قراءة محفوظة: السلوك القديم ===\n');
    await evaluate(`(() => {
        for (const key of Object.keys(localStorage)) if (key.startsWith('notqa.books.snapshot.v1.')) localStorage.removeItem(key);
        return true;
    })()`);
    await load();
    await sleep(1200);
    for (const step of ['المال', 'الموردين']) { await click(step); await sleep(400); }
    await sleep(700);
    const bare = await bodyText();
    check('من غير قراءة محفوظة، الشاشة بتقول مش قادر أوصل (مفيش حاجة تتعرض)', bare.includes('مش قادر أوصل للسيرفر') || bare.includes('قراءة السيرفر مش متاحة'), '');

    const failed = results.filter((row) => !row.ok);
    console.log(`\n${results.length - failed.length}/${results.length} نجحت`);
    if (failed.length) {
        console.log('فشل:');
        failed.forEach((row) => console.log(`  - ${row.name} ${row.detail}`));
        process.exitCode = 1;
    }
    ws.close();
}

try {
    await main();
} catch (error) {
    console.error('ERR', error && error.message);
    process.exitCode = 1;
} finally {
    chrome.kill();
    server.kill();
    await sleep(300);
}
