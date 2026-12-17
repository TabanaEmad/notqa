// أرقام الكروت من الدالة، مش من جمع الجهاز.
//
// بيشتغل على نفس الـbundle المبني، بجلسة سيرفر ومحل مربوط، وبسيرفر بديل بيرد
// على shop_loyalty_totals وshop_customer_spend بأرقام المحل الحقيقية
// (١ عميل، ١٥١ نقطة، ٤ أختام، ٧٥٥ قيمة شراء). الجهاز نفسه فيه ٨ عملاء ودفتر
// ولاء، فلو الكروت طلعت ٨ أو أي رقم من الجهاز يبقى الشاشة لسه بتجمع محليًا.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PORT = 4174;
const URL = `http://127.0.0.1:${PORT}/index.html`;
const seed = JSON.parse(readFileSync('/tmp/seed.json', 'utf8'));
const SERVER_SHOP = '11111111-1111-4111-8111-111111111111';
const USER = 'user-1';

const results = [];
function check(name, ok, detail = '') {
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', 'dist'], { stdio: 'ignore' });
const chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9230', `--user-data-dir=/tmp/chrome-totals`, '--window-size=1280,1600', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// السيرفر البديل: بيقول أرقام المحل اللي على القاعدة الحقيقية، وأي حاجة تانية
// بترجع فاضية زي محل مافيهوش صفوف.
const STUB = `
    window.__asked = [];
    const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });
    const membership = [{ shop_id: '${SERVER_SHOP}', role: 'owner', display_name: 'عماد', phone: '', user_id: '${USER}', shops: { id: '${SERVER_SHOP}', name: 'محل نقطة', area: 'شبين الكوم' } }];
    window.fetch = async (input, init = {}) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const method = (init && init.method) || 'GET';
        window.__asked.push(method + ' ' + url.replace('https://tgduunwipsiqzkpgiqba.supabase.co', ''));
        if (url.includes('/rpc/shop_loyalty_totals')) return ok([{ customers: 1, points: 151, stamps: 4 }]);
        if (url.includes('/rpc/shop_customer_spend')) {
            return ok([
                { customer_id: 'c1', spend: 600, invoices: 2, archived: false },
                { customer_id: 'c2', spend: 155, invoices: 1, archived: false },
                { customer_id: 'c3', spend: 999, invoices: 1, archived: true },
            ]);
        }
        if (url.includes('/rest/v1/shop_members')) return ok(membership);
        // يوم المحل: من غيره اللوحة مابتقراش الأرقام أصلاً (بترجع بدري)
        if (url.includes('/rpc/shop_today')) return ok('2026-12-17');
        if (url.includes('/rpc/shop_month_report')) return ok({ days: [], total: { net: 0 } });
        if (url.includes('/rpc/shop_public')) return ok({ name: 'محل نقطة', area: 'شبين الكوم' });
        return ok([]);
    };
`;

async function main() {
    for (let i = 0; i < 40; i++) {
        try { if ((await fetch('http://127.0.0.1:9230/json/version')).ok) break; } catch { /* لسه */ }
        await sleep(250);
    }
    const page = await (await fetch('http://127.0.0.1:9230/json/new?about:blank', { method: 'PUT' })).json();
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const messageId = ++id;
        pending.set(messageId, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
        ws.send(JSON.stringify({ id: messageId, method, params }));
    });
    const evaluate = async (expression) => {
        const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.text);
        return answer.result.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

    const load = async () => { await send('Page.navigate', { url: URL }); await sleep(1400); };
    await load();
    await evaluate(`(() => { const s = ${JSON.stringify(seed)}; for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); return 1; })()`);
    await load();
    await sleep(2500);

    const kpi = (label) => evaluate(`(() => {
        const box = [...document.querySelectorAll('.nq-kpi')].find((node) => node.textContent.includes(${JSON.stringify(label)}));
        return box ? box.querySelector('b').textContent.trim() : 'مفيش كارت';
    })()`);

    console.log('\n=== اللوحة: كروت العملاء من shop_loyalty_totals ===\n');
    const dashboard = await evaluate('document.body.innerText');
    check('اللوحة اتفتحت', dashboard.includes('اللوحة'), '');
    const customersCard = await kpi('عميل مسجل');
    const pointsCard = await kpi('نقاط مفتوحة');
    const stampsCard = await kpi('أختام مفتوحة');
    check('كارت العملاء = ١ من الدالة (مش ٨ من الجهاز)', customersCard === '١', customersCard);
    check('كارت النقاط = ١٥١ من الدالة', pointsCard === '١٥١', pointsCard);
    check('كارت الأختام = ٤ من الدالة', stampsCard === '٤', stampsCard);
    check('الكروت مش مكتوب عليها «من الجهاز»', !dashboard.includes('عميل مسجل · من الجهاز'), '');
    const asked = await evaluate('JSON.stringify(window.__asked.filter((call) => call.includes("shop_loyalty_totals") || call.includes("shop_customer_spend")))');
    check('اللوحة نادت shop_loyalty_totals فعلاً', /shop_loyalty_totals/.test(asked), asked);

    console.log('\n=== شاشة العملاء: العدد والنقاط من الدالة، والقيمة من shop_customer_spend ===\n');
    await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'البيع');
        if (button) button.click();
        return true;
    })()`);
    await sleep(500);
    await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'العملاء');
        if (button) button.click();
        return true;
    })()`);
    await sleep(2500);
    const customersCount = await kpi('عميل مسجل');
    const spendCard = await kpi('قيمة الشراء المسجلة');
    const pointsCard2 = await kpi('نقاط مفتوحة');
    check('عدد العملاء = ١ من الدالة', customersCount === '١', customersCount);
    check('قيمة الشراء = ٧٥٥ (بدون العميل المؤرشف)', spendCard === '٧٥٥', spendCard);
    check('نقاط مفتوحة = ١٥١ من الدالة', pointsCard2 === '١٥١', pointsCard2);
    const screen = await evaluate('document.body.innerText');
    check('الكروت مش مكتوب عليها «من الجهاز»', !/قيمة الشراء المسجلة[^\n]*من الجهاز/.test(screen), '');

    const failed = results.filter((row) => !row.ok);
    console.log(`\n${results.length - failed.length}/${results.length} نجحت`);
    if (failed.length) { failed.forEach((row) => console.log(`  - ${row.name} ${row.detail}`)); process.exitCode = 1; }
    ws.close();
}

try { await main(); } catch (error) { console.error('ERR', error && error.message); process.exitCode = 1; } finally { chrome.kill(); server.kill(); await sleep(300); }
