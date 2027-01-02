// مصفوفة الصلاحيات: نفس النداءات، مرة بحساب الكاشير ومرة بحساب صاحب المحل.
//
// كله قراءة. النداءات اللي بتكتب (create_installment) بتتبعت بمعرّف عميل مش
// موجود، عشان الفرق يبان: لو الحماية موجودة بيرجع 42501 «مش من صلاحيتك»، ولو
// مش موجودة بيرجع خطأ تحقق (العميل مش موجود) — من غير ما يتكتب أي صف.
//
// التشغيل:
//   CASHIER_EMAIL_FILE=... CASHIER_PASSWORD_FILE=... \
//   OWNER_EMAIL_FILE=... OWNER_PASSWORD_FILE=... node matrix.mjs
import { readFileSync } from 'node:fs';

const U = 'https://tgduunwipsiqzkpgiqba.supabase.co';
const K = 'sb_publishable__trNksfS7sHHooCOvpdUgw_lfAFOulO';
const read = (p) => readFileSync(p, 'utf8').trim();

async function signIn(email, password) {
  const r = await fetch(`${U}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: K, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body?.access_token) return { error: `${r.status} ${JSON.stringify(body).slice(0, 120)}` };
  return { token: body.access_token, uid: body.user?.id };
}

const call = async (token, path, init = {}) => {
  const r = await fetch(`${U}${path}`, {
    ...init,
    headers: { apikey: K, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 120) }; }
  return { status: r.status, body };
};

const rows = (b) => (Array.isArray(b) ? b.length : b === null ? 0 : 1);
const code = (b) => (b && b.code) || '';
const msg = (b) => (b && (b.message || b.hint)) || '';

async function probe(label, token, path, init, judge) {
  const r = await call(token, path, init);
  const verdict = judge(r);
  return { label, status: r.status, code: code(r.body), n: rows(r.body), msg: String(msg(r.body)).slice(0, 70), verdict };
}

async function run(who, token, shop) {
  const out = [];
  const sel = 'select=id&limit=3';
  // قراءات مالك-بس حسب سياسات الـRLS: المتوقع صفر صفوف للكاشير.
  out.push(await probe('cash_entries (خزينة)', token, `/rest/v1/cash_entries?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'تسريب: شاف فلوس الخزينة' : `؟ ${r.status}`));
  out.push(await probe('suppliers', token, `/rest/v1/suppliers?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'تسريب: شاف الموردين' : `؟ ${r.status}`));
  out.push(await probe('staff (رواتب)', token, `/rest/v1/staff?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'راجع: شاف الموظفين' : `؟ ${r.status}`));
  out.push(await probe('inventory_item_costs (تكلفة)', token, `/rest/v1/inventory_item_costs?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'تسريب: شاف سعر الشراء' : `؟ ${r.status}`));
  out.push(await probe('installment_plans (تقسيط)', token, `/rest/v1/installment_plans?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'تسريب: شاف خطط التقسيط' : `؟ ${r.status}`));
  out.push(await probe('audit_log', token, `/rest/v1/audit_log?${sel}`, {}, (r) =>
    r.status === 200 && rows(r.body) === 0 ? 'OK مقفول' : rows(r.body) > 0 ? 'تسريب: شاف سجل التدقيق' : `؟ ${r.status}`));
  out.push(await probe('shop_members (كل الفريق)', token, '/rest/v1/shop_members?select=user_id,role', {}, (r) =>
    r.status === 200 && rows(r.body) <= 1 ? 'OK (صفه بس)' : rows(r.body) > 1 ? `راجع: شاف ${rows(r.body)} عضوية` : `؟ ${r.status}`));

  // دوال مالك-بس: المتوقع 42501 «مش من صلاحيتك» أو permission denied.
  const denied = (r) => (r.status === 401 || r.status === 403 || code(r.body) === '42501');
  out.push(await probe('rpc shop_month_report', token, '/rest/v1/rpc/shop_month_report', { method: 'POST', body: JSON.stringify({ p_shop: shop, p_month: null }) }, (r) =>
    denied(r) ? 'OK مرفوض' : r.status === 200 ? 'تسريب: تقرير الشهر رجع' : `؟ ${r.status} ${code(r.body)}`));
  out.push(await probe('rpc installments_due', token, '/rest/v1/rpc/installments_due', { method: 'POST', body: JSON.stringify({ p_shop: shop, p_from: '2026-01-01', p_to: '2026-12-31' }) }, (r) =>
    denied(r) ? 'OK مرفوض' : r.status === 200 ? 'تسريب: قايمة الأقساط رجعت' : `؟ ${r.status} ${code(r.body)}`));
  out.push(await probe('rpc create_installment (بمعرّف وهمي)', token, '/rest/v1/rpc/create_installment', {
    method: 'POST',
    body: JSON.stringify({ p_id: '00000000-0000-0000-0000-000000000000', p_shop: shop, p_customer: '00000000-0000-0000-0000-000000000000', p_total: 1, p_down: 0, p_parts: 2, p_starts_on: '2026-01-01', p_every_months: 1, p_invoice: null, p_note: null, p_local_id: null }),
  }, (r) => denied(r) ? 'OK مرفوض' : r.status === 200 ? 'تسريب: أنشأ خطة تقسيط!' : `راجع: عدّى الحماية (${code(r.body) || r.status})`));
  out.push(await probe('rpc shift_expected (وردية عشوائية)', token, '/rest/v1/rpc/shift_expected', { method: 'POST', body: JSON.stringify({ p_shift: '00000000-0000-0000-0000-000000000000' }) }, (r) =>
    denied(r) ? 'OK مرفوض' : `راجع: ${code(r.body) || r.status}`));

  return out;
}

const cashier = await signIn(read(process.env.CASHIER_EMAIL_FILE), read(process.env.CASHIER_PASSWORD_FILE));
if (cashier.error) { console.log('CASHIER SIGN-IN FAILED:', cashier.error); process.exit(1); }
const me = await call(cashier.token, '/rest/v1/shop_members?select=shop_id,role&user_id=eq.' + cashier.uid);
const shop = Array.isArray(me.body) && me.body[0] ? me.body[0].shop_id : null;
const role = Array.isArray(me.body) && me.body[0] ? me.body[0].role : '?';
console.log(`CASHIER uid=${cashier.uid} shop=${shop} role=${role}`);
const table = await run('cashier', cashier.token, shop);
console.log('\n== CASHIER ==');
for (const r of table) console.log(`${r.verdict.padEnd(34)} ${String(r.status).padEnd(4)} n=${r.n} ${r.code.padEnd(6)} ${r.label}${r.msg ? ' :: ' + r.msg : ''}`);

if (process.env.OWNER_EMAIL_FILE && process.env.OWNER_PASSWORD_FILE) {
  const owner = await signIn(read(process.env.OWNER_EMAIL_FILE), read(process.env.OWNER_PASSWORD_FILE));
  if (owner.error) console.log('\nOWNER SIGN-IN FAILED:', owner.error);
  else {
    console.log(`\nOWNER uid=${owner.uid} (نفس المحل: ${shop})`);
    const t2 = await run('owner', owner.token, shop);
    for (const r of t2) console.log(`${r.verdict.padEnd(34)} ${String(r.status).padEnd(4)} n=${r.n} ${r.code.padEnd(6)} ${r.label}`);
  }
}
