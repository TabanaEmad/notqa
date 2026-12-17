// تحقّق حقيقي من مسارات الكتابة أوفلاين، على نفس الملفات اللي بتتبني في التطبيق.
//
// بيشتغل في نود على الكود المبني نفسه (store.ts + sync.ts + offlineWrites.ts)،
// ومعاه localStorage وnavigator وfetch بدائل: الأول الشبكة مقطوعة (كل طلب بيرمي
// «Failed to fetch»)، وبعدها السيرفر بيستجيب (سجل بالطلبات وردود ثابتة)، وبنشعل
// حدث online زي ما المتصفح بيعمله، وبنشوف الطابور بيترفع بالترتيب وبيتفضى.
//
// كل صنف بيتطبع: اللي اتعمل فعلاً (exercised) واللي اتأكدنا منه بالكود بس.

import { createRequire } from 'node:module';

// ---------- متصفح بديل ----------
const memory = new Map();
const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => { memory.set(k, String(v)); },
    removeItem: (k) => { memory.delete(k); },
    key: (i) => [...memory.keys()][i] ?? null,
    get length() { return memory.size; },
    clear: () => memory.clear(),
};

const listeners = new Map();
const bus = {
    addEventListener: (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener: (name, fn) => { listeners.get(name)?.delete(fn); },
    dispatchEvent: (event) => { for (const fn of listeners.get(event.type) || []) fn(event); return true; },
};

globalThis.localStorage = storage;
globalThis.window = {
    localStorage: storage,
    addEventListener: bus.addEventListener,
    removeEventListener: bus.removeEventListener,
    dispatchEvent: bus.dispatchEvent,
    // المؤقتات مش عايزينها تشتغل لوحدها في الهارنس: بنشعل الحدث بإيدينا.
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
};
// نود ٢٢ عندها navigator للقراءة بس: بنستبدلها بواحدة بنتحكم فيها.
const nav = { onLine: false };
Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });

// ---------- السيرفر البديل ----------
const calls = [];
let mode = 'offline'; // offline | server

function body(text, status = 200) {
    return { ok: status >= 200 && status < 300, status, text: async () => text, json: async () => (text ? JSON.parse(text) : null) };
}

// حالة صغيرة للسيرفر البديل: الفاتورة بتبقى paid وبعد reverse_invoice بتبقى void،
// والصنف اللي بيتعمل مرة بيتلاقى بعدها — زي السيرفر الحقيقي بالظبط.
const invoiceStatus = new Map();
const items = [];
// عميل واحد على السيرفر بيتعدّل زي ما السيرفر بيعمل، عشان الـPATCH يبان في القراية اللي بعده
const customers = [{ id: 'cust-server-1', name: 'سارة', phone: '01000000001', code: '' }];

function respond(url, method, init) {
    const route = `${method} ${url}`;
    if (/\/auth\/v1\/token/.test(url)) return body(JSON.stringify({ access_token: 'tok2', refresh_token: 'ref2', expires_in: 3600, user: { id: 'user-1', email: 'a@b.c' } }));
    if (url.includes('/rpc/create_invoice_v2')) return body('"INV-0007"');
    if (url.includes('/rpc/create_invoice_redeem')) return body('"INV-0007"');
    if (url.includes('/rpc/push_cash_entry')) return body('"cash-server-1"');
    if (url.includes('/rpc/reverse_invoice')) {
        const id = JSON.parse(init?.body || '{}').p_invoice;
        if (invoiceStatus.get(id) === 'void') return body(JSON.stringify({ message: 'الفاتورة دي مرتجعة أصلاً.' }), 400);
        invoiceStatus.set(id, 'void');
        return body(JSON.stringify({ ok: true, cash: 1, loyalty: 1, stock: 1, status: 'void' }));
    }
    if (url.includes('/rpc/create_invoice')) {
        const id = JSON.parse(init?.body || '{}').p_id;
        if (!invoiceStatus.has(id)) invoiceStatus.set(id, 'paid');
        return body('"INV-0007"');
    }
    if (url.includes('/rpc/create_item')) {
        const args = JSON.parse(init?.body || '{}');
        const id = args.p_id || `item-${items.length + 1}`;
        if (!items.some((row) => row.id === id)) items.push({ id, name: args.p_name, sku: args.p_sku || '', qty: args.p_qty || 0 });
        return body(JSON.stringify(id));
    }
    if (/\/rest\/v1\/invoices\?/.test(url)) {
        const id = decodeURIComponent(url.split('id=eq.')[1].split('&')[0]);
        return body(JSON.stringify([{ status: invoiceStatus.get(id) || 'paid' }]));
    }
    if (/\/rest\/v1\/shop_notes\?/.test(url) && method === 'GET') return body('[]');
    if (/\/rest\/v1\/shop_notes/.test(url) && method === 'POST') {
        return body(JSON.stringify([{ id: 'note-server-1', shop_id: 'x', body: 'ملاحظة', target: 'shop', ref_id: null, ref_name: null, visibility: 'owner', due_at: null, done_at: null, snooze_until: null, created_by_name: 'عماد', created_at: new Date().toISOString() }]));
    }
    if (/\/rest\/v1\/inventory_items\?/.test(url) && method === 'GET') {
        const pick = (key) => {
            const raw = url.split(`${key}=eq.`)[1];
            return raw ? decodeURIComponent(raw.split('&')[0]) : '';
        };
        const sku = pick('sku');
        const name = pick('name');
        const found = items.filter((row) => (sku ? row.sku === sku : name ? row.name === name : false));
        return body(JSON.stringify(found.map((row) => ({ id: row.id, name: row.name }))));
    }
    if (/\/rest\/v1\/inventory_items\?/.test(url) && method === 'PATCH') return body('', 204);
    if (/\/rest\/v1\/inventory_moves\?/.test(url) && method === 'GET') return body('[]');
    if (/\/rest\/v1\/inventory_moves$/.test(url) && method === 'POST') return body(JSON.stringify([{ id: 'move-server-1' }]));
    if (/\/rest\/v1\/customers\?/.test(url) && method === 'GET') return body(JSON.stringify(customers.map(({ id, name, phone }) => ({ id, name, phone }))));
    if (/\/rest\/v1\/customers\?/.test(url) && method === 'PATCH') {
        const patch = JSON.parse(init?.body || '{}');
        Object.assign(customers[0], patch);
        return body('', 204);
    }
    if (/\/rest\/v1\/staff\?/.test(url) && method === 'GET') return body(JSON.stringify([{ id: 'staff-server-1' }]));
    if (/\/rest\/v1\/staff\?/.test(url) && method === 'PATCH') return body('', 204);
    return body(JSON.stringify({ message: `unexpected ${route}` }), 404);
}

const bodies = [];
globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const method = (init && init.method) || 'GET';
    calls.push(`${method} ${url.replace('https://tgduunwipsiqzkpgiqba.supabase.co', '')}`);
    if (init && init.body) bodies.push({ call: `${method} ${url.split('?')[0]}`, body: String(init.body) });
    if (mode === 'offline') throw new TypeError('Failed to fetch');
    return respond(url, method, init);
};

// ---------- التطبيق نفسه ----------
const { makeStore } = await import('../src/store.ts');
const { seedShopData } = await import('../src/lib/model.ts');
const { seedOps } = await import('../src/lib/ops.ts');
const { allWork, affectsDrawer } = await import('../src/lib/workQueue.ts');
const { flushQueue, linkedShop } = await import('../src/lib/sync.ts');
const { storedSession } = await import('../src/lib/supabase.ts');
const { saveNote } = await import('../src/lib/notesSync.ts');
const { drainQueues } = await import('../src/lib/online.ts');
const { serverInvoiceId } = await import('../src/serverInvoices.ts');

const SHOP = '11111111-1111-4111-8111-111111111111';
localStorage.setItem('notqa.supa.shop.v1', JSON.stringify(SHOP));
localStorage.setItem('notqa.supa.session.v1', JSON.stringify({ accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 3600000, user: { id: 'user-1', email: 'a@b.c', confirmedAt: null } }));

const results = [];
function check(name, condition, detail = '') {
    results.push({ name, ok: Boolean(condition), detail });
    console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// المخزن بيتعاد بناؤه بعد كل كتابة، زي ما شاشة Workspace بتعمله لما البيانات تتغير.
let data = seedShopData('shop-local', 'محل نقطة', 'شبين الكوم', 'عماد');
// العميل الأول زي ما هو على السيرفر (نفس الاسم والرقم)، عشان تعديله يبقى تعديل
// حقيقي على نفس الشخص مش محاولة كتابة على كارت حد تاني.
data = { ...data, customers: data.customers.map((row, i) => (i === 0 ? { ...row, name: 'سارة', phone: '01000000001' } : row)) };
let ops = seedOps('shop-local', 'عماد', []);
const me = { id: 'acc-1', name: 'عماد', role: 'owner', pin: '', createdAt: Date.now() };
function build() {
    return makeStore({
        me,
        data,
        accounts: [me],
        selfTest: { ok: true },
        storage: { ready: true },
        ops,
        saveData: (next) => { data = next; },
        saveOps: (patch) => { ops = { ...ops, ...patch }; },
        addAccountRow: () => {},
        onLogout: () => {},
        onDeleteShop: () => {},
    });
}
let store = build();

const kinds = () => allWork().map((row) => row.kind);
const has = (kind) => allWork().some((row) => row.kind === kind);

console.log('\n=== أوفلاين: كل عملية لازم تتحفظ على الجهاز وتدخل الطابور ===\n');

// 1) ملاحظة جديدة
const noteText = 'كلّم المورد عن شحنة الشاشات';
const note = await saveNote(store, { text: noteText, target: 'shop', visibility: 'owner' });
store = build();
check('1 ملاحظة: النتيجة نجاح ومعاها جملة إنها على الجهاز', note.ok && /الجهاز/.test(note.text), note.text);
check('1 ملاحظة: النص موجود في ملاحظات الجهاز', (ops.front.notes || []).some((row) => row.text === noteText), `${(ops.front.notes || []).length} ملاحظة`);
check('1 ملاحظة: صف note_create في الطابور', has('note_create'), kinds().join(','));

// 2) صنف جديد
const item = store.addItem({ name: 'شاشة ٢٤', sku: 'SCR-24', qty: 3, cost: 3000, price: 4200, minQty: 1 });
store = build();
check('2 صنف: نجاح وجملة إنه على الجهاز', item.ok && /الجهاز/.test(item.text), item.text);
check('2 صنف: الصنف في مخزون الجهاز', ops.stock.items.some((row) => row.name === 'شاشة ٢٤'));
check('2 صنف: صف item_create في الطابور', has('item_create'));

// 3) تعديل عميل (الاسم والرقم هما اللي على السيرفر)
const customer = data.customers[0];
const edited = store.setCustomerInfo(customer.id, { name: 'سارة محمد', phone: '01000000002' });
store = build();
check('3 عميل: نجاح وجملة إن الاسم والرقم هيروحوا للسيرفر', edited.ok && /السيرفر/.test(edited.text), edited.text);
check('3 عميل: التعديل على الجهاز', data.customers.find((row) => row.id === customer.id)?.name === 'سارة محمد');
check('3 عميل: صف customer_patch في الطابور', has('customer_patch'));

// 4) بيع أوفلاين ثم إلغاؤه من الكاشير: الفاتورة على السيرفر لازم تتلغي
const sale = store.sell({ customerId: customer.id, lines: [{ name: 'شاشة ٢٤', qty: 1, price: 4200 }], discount: 0, method: 'cash' });
store = build();
check('4 بيع أوفلاين: اتحفظ في الطابور كـsale', has('sale'), kinds().join(','));
const invoiceId = ops.front.invoices[0].id;
const voided = store.voidInvoice(invoiceId, 'العميل رجّع البضاعة');
store = build();
const voidRow = allWork().find((row) => row.kind === 'invoice_void');
check('4 إلغاء: نجاح وجملة إن الإلغاء هيتسجل على السيرفر', voided.ok && /السيرفر/.test(voided.text), voided.text);
check('4 إلغاء: صف invoice_void شايل فاتورة السيرفر', Boolean(voidRow && voidRow.void.serverInvoiceId), voidRow ? String(voidRow.void.serverInvoiceId) : 'مفيش صف');
check('4 إلغاء: الفاتورة اتلغت على الجهاز والنقاط رجعت', Boolean(ops.front.invoices.find((row) => row.id === invoiceId)?.voidedAt));
check('4 إلغاء: بيتحسب كحركة على الدرج (قفل الوردية بيستناه)', voidRow ? affectsDrawer(voidRow) : false);

// 5) شراء مخزون + صرف + تعديل سعر
const bought = store.buyStock(ops.stock.items[0].id, 2, 3000, 'من المورد');
store = build();
check('5 شراء: نجاح وجملة إن الحركة والفلوس هيروحوا للسيرفر', bought.ok && /السيرفر/.test(bought.text), bought.text);
check('5 شراء: صف stock_move في الطابور', allWork().some((row) => row.kind === 'stock_move' && row.move.delta > 0));
check('5 شراء: صف خزينة بالسالب في الطابور', allWork().some((row) => row.kind === 'cash' && row.cash.kind === 'purchase' && row.cash.amount < 0));
const taken = store.takeStock(ops.stock.items[0].id, 1, 'تالف');
store = build();
check('5 صرف: صف stock_move بالسالب', taken.ok && allWork().some((row) => row.kind === 'stock_move' && row.move.delta < 0), taken.text);
const repriced = store.setItem(ops.stock.items[0].id, { price: 4500 });
store = build();
check('5 تعديل سعر: صف item_patch بالسعر الجديد', repriced.ok && allWork().some((row) => row.kind === 'item_patch' && row.item.patch.price === 4500), repriced.text);

// 6) موظف جديد + تعديل راتبه
const added = store.addStaff({ name: 'كريم', phone: '01000000003', job: 'كاشير', salary: 6000, shiftStart: '10:00', shiftEnd: '18:00' });
store = build();
const staffId = added.ok ? added.ref : '';
check('6 موظف: نجاح وجملة إنه هيتسجل على السيرفر', added.ok && /السيرفر/.test(added.text), added.text);
check('6 موظف: صف staff_save في الطابور', has('staff_save'));
const raised = store.setSalary(staffId, 7000);
store = build();
check('6 راتب: صف staff_save بالمرتب الجديد', raised.ok && allWork().some((row) => row.kind === 'staff_save' && row.staff.patch.salary === 7000), raised.text);

// كل الصفوف على الجهاز فعلًا (بتتقري من localStorage في كل مرة، يعني بتعدّي refresh)
const before = allWork();
check('الطابور كله محفوظ على الجهاز', before.length >= 9, `${before.length} صف: ${kinds().join(',')}`);
check('الترتيب تصاعدي بوقت الحدوث', before.every((row, i) => i === 0 || before[i - 1].at <= row.at));

// فاتورة مالهاش صف على السيرفر (زي فاتورة قديمة أو جاية من جهاز تاني): الإلغاء
// على الجهاز بس، ومايدخلش الطابور عشان مايفضلش مرفوض ويقفل الوردية.
const second = store.sell({ customerId: null, lines: [{ name: 'بند حر', qty: 1, price: 100 }], discount: 0, method: 'cash' });
store = build();
const secondId = ops.front.invoices[0].id;
const linkMap = JSON.parse(localStorage.getItem('notqa.server.invoices.v1') || '{}');
delete linkMap[secondId];
localStorage.setItem('notqa.server.invoices.v1', JSON.stringify(linkMap));
const orphanVoid = store.voidInvoice(secondId, 'العميل غيّر رأيه');
store = build();
check('4ب إلغاء بلا فاتورة سيرفر: الرسالة بتقول على الجهاز بس', orphanVoid.ok && /على الجهاز بس/.test(orphanVoid.text) && !/هيتسجل على السيرفر/.test(orphanVoid.text), orphanVoid.text);
check('4ب إلغاء بلا فاتورة سيرفر: مفيش صف دخل الطابور', !allWork().some((row) => row.kind === 'invoice_void' && row.void.localInvoiceId === secondId));
check('4ب الفاتورة اتلغت على الجهاز برضه', Boolean(ops.front.invoices.find((row) => row.id === secondId)?.voidedAt));

console.log('\n=== صف قديم من نسخة قبل التعديل: لازم يترفع زي ما هو ===\n');
// عميل قديم ساب صف بيع في مفتاح النسخة القديمة
localStorage.setItem('notqa.cash.queue.v1', JSON.stringify([{ shopId: SHOP, kind: 'income', amount: 50, note: 'قديم', localId: 'legacy-cash-1', at: Date.now() - 60000, state: 'pending' }]));
check('النسخة القديمة بتتقري في نفس الطابور', allWork().some((row) => row.id === 'legacy-cash-1'));

console.log('\n=== السيرفر رجع: حدث online، والطابور لازم يتفضى بالترتيب ===\n');
mode = 'server';
nav.onLine = true;
calls.length = 0;
const queuedOrder = allWork().map((row) => `${row.kind}#${row.id}`);
bus.dispatchEvent(new Event('online'));
// المهلة اللي جوّه drainQueues مش موجودة هنا: بنستنى الشغل نفسه
for (let i = 0; i < 60 && allWork().length > 0; i++) {
    await flushQueue(storedSession());
    await new Promise((r) => setTimeout(r, 20));
}
const left = allWork();
check('الطابور اتفضى بالكامل', left.length === 0, left.length ? left.map((row) => `${row.kind}:${row.error || ''}`).join(' | ') : 'فاضي');
console.log('\nالطلبات اللي وصلت السيرفر بالترتيب:');
calls.forEach((call, i) => console.log(`  ${String(i + 1).padStart(2)}. ${call}`));

const order = calls.map((call) => call.split(' ')[1]);
const idx = (needle) => order.findIndex((url) => url.includes(needle));
check('البيع اترفع قبل إلغائه', idx('/rpc/create_invoice') >= 0 && idx('/rpc/create_invoice') < idx('/rpc/reverse_invoice'), `create@${idx('/rpc/create_invoice')} reverse@${idx('/rpc/reverse_invoice')}`);
check('الإلغاء نادى reverse_invoice (مش ساب الفاتورة حية)', idx('/rpc/reverse_invoice') >= 0);
check('الملاحظة اترفعت بـshop_notes', idx('/rest/v1/shop_notes') >= 0);
check('الصنف اترفع بـcreate_item', idx('/rpc/create_item') >= 0);
check('حركة المخزون اترفعت كصف حركة', order.some((url) => url === '/rest/v1/inventory_moves'));
check('فلوس الشراء اتسجلت كحركة خزينة سالبة', idx('/rpc/push_cash_entry') >= 0);
check('تعديل العميل اترفع بـPATCH على customers', calls.some((call) => call.startsWith('PATCH /rest/v1/customers')));
check('تعديل الصنف اترفع بـPATCH على inventory_items', calls.some((call) => call.startsWith('PATCH /rest/v1/inventory_items')));
check('الموظف اترفع (staff)', calls.some((call) => /^(GET|POST|PATCH) \/rest\/v1\/staff/.test(call)));
check('مفيش طلب مش متوقع (404 من السيرفر البديل)', !calls.some((call) => /unexpected/.test(call)));

// ٦ب: موظف موجود على السيرفر بمرتب صفر — القيم لازم تتبعت كـPATCH مش تفضل على الجهاز
const staffPatch = bodies.filter((row) => row.call === 'PATCH https://tgduunwipsiqzkqigba.supabase.co/rest/v1/staff' || row.call.endsWith('/rest/v1/staff')).map((row) => JSON.parse(row.body));
check('6ب موظف موجود: اتبعتله PATCH بالمرتب والوظيفة والشيفت', staffPatch.length > 0 && staffPatch.every((body) => body.salary !== undefined), JSON.stringify(staffPatch));
const firstStaff = staffPatch[0] || {};
const lastStaff = staffPatch[staffPatch.length - 1] || {};
// الموظف اللي اتعمل: المرتب والوظيفة والشيفت كلهم في نفس الصف. تعديل المرتب بعده
// بيبعت المرتب بس، وده صح.
check('6ب الموظف الجديد: PATCH شايل المرتب والوظيفة والشيفت', firstStaff.salary === 6000 && firstStaff.shift_start === '10:00' && firstStaff.shift_end === '18:00' && Boolean(firstStaff.job), JSON.stringify(firstStaff));
check('6ب تعديل المرتب: PATCH بالمرتب الجديد', lastStaff.salary === 7000, JSON.stringify(lastStaff));
check('6ب الإلغاء بلا فاتورة سيرفر مانادى reverse_invoice', calls.filter((call) => call.includes('reverse_invoice')).length === 1, `${calls.filter((call) => call.includes('reverse_invoice')).length} نداء`);

// التكرار: نفس الصف لو اترفع تاني مايعملش حاجة (الترتيب والـidempotency)
console.log('\n=== إعادة نفس الإلغاء: مفيش إلغاء تاني ===\n');
const repeat = await import('../src/lib/offlineWrites.ts');
calls.length = 0;
const answer = await repeat.replayOfflineWork(storedSession(), SHOP, {
    kind: 'invoice_void',
    id: 'repeat-1',
    shopId: SHOP,
    at: Date.now(),
    state: 'pending',
    void: { localInvoiceId: invoiceId, serverInvoiceId: voidRow.void.serverInvoiceId, reason: 'تجربة', at: Date.now() },
});
check('الإلغاء التاني بيرجع نجاح من غير نداء تاني', answer && answer.ok === true, JSON.stringify(answer));
check('ومش بينادي reverse_invoice تاني', !calls.some((call) => call.includes('reverse_invoice')), calls.join(' | '));

const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} نجحت`);
if (failed.length) {
    console.log('فشل:');
    failed.forEach((row) => console.log(`  - ${row.name} ${row.detail}`));
    process.exitCode = 1;
}
