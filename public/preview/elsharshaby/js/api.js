/* ============================================================
   طبقة البيانات — كل حاجة بتعدي من هنا
   ------------------------------------------------------------
   دلوقتي بتشتغل على localStorage (بيانات تجريبية على الجهاز).
   عشان نربط Supabase بعدين: بنستبدل جسم الدوال دي بنداءات للـ API،
   وكل الصفحات بتفضل زي ما هي لأنها ما بتحسبش سعر ولا بتلمس التخزين.

   قاعدة مهمة من الخطة: السعر بيتحسب في مكان واحد (هنا)، والمتصفح
   بياخد النتيجة جاهزة. في الإنتاج الدالة دي بتتنقل لدالة على قاعدة
   البيانات عشان محدش يقدر يعدّل الرقم قبل الدفع.
   ============================================================ */

import { products as seedProducts, categories, deliveryZones as seedZones } from './data.js';
import { config } from './config.js';
import { store, uid } from './util.js';

const DB_KEY = 'sh_db_v1';
const CART_KEY = 'sh_cart_v1';
const DB_VERSION = 1;

let db = null;


/* طلبات تجريبية عشان لوحة الأدمن تبان شغالة من أول فتحة */
function demoOrders() {
  const now = Date.now();
  const iso = (h) => new Date(now - h * 36e5).toISOString();
  const item = (id, slug, name, image, unit, qty, sel) => ({ productId: id, slug, name, image, selection: sel, qty, unit, lines: [] });
  return [
    {
      code: 'SH-1043',
      createdAt: iso(3),
      customer: { name: 'محمود عبد الرحمن', phone: '01012345678', zoneId: 'cairo', address: '٥٤ شارع عباس العقاد، الدور ٤، مدينة نصر', notes: 'العمارة فيها أصانصير واسع' },
      items: [item('p1', 'sufra-nile', 'سفرة نايل', 'p1-1', 16400, 1, { size: { label: '180 × 90 سم' }, steel: { label: 'استانلس 304' }, finish: { label: 'مصنفر' }, top: { label: 'خشب موسكي' } })],
      subtotal: 16400, delivery: 250, total: 16650, deposit: 6660, paid: 0, method: 'vodafone', zoneId: 'cairo',
      status: 'review',
      payments: [{ id: 'pay1', at: iso(3), amount: 6660, kind: 'deposit', method: 'vodafone', ref: '778812', proof: null, confirmed: false }],
      timeline: [{ status: 'awaiting_deposit', at: iso(3), note: 'الطلب اتسجل' }, { status: 'review', at: iso(2), note: 'إثبات التحويل وصل — مستني تأكيد الأدمن' }],
      adminNotes: [],
    },
    {
      code: 'SH-1042',
      createdAt: iso(30),
      customer: { name: 'نهى مصطفى', phone: '01198765432', zoneId: 'giza', address: 'فيلا ١٢، شارع النخيل، الشيخ زايد', notes: '' },
      items: [item('p7', 'mirror-hala', 'مراية هالة', 'p7-1', 5600, 2, { size: { label: 'قطر 80 سم' }, finish: { label: 'ذهبي PVD' } })],
      subtotal: 11200, delivery: 300, total: 11500, deposit: 4600, paid: 4600, method: 'instapay', zoneId: 'giza',
      status: 'production',
      payments: [{ id: 'pay2', at: iso(28), amount: 4600, kind: 'deposit', method: 'instapay', ref: 'INS-4417', proof: null, confirmed: true }],
      timeline: [{ status: 'awaiting_deposit', at: iso(30), note: 'الطلب اتسجل' }, { status: 'review', at: iso(29), note: 'إثبات التحويل وصل' }, { status: 'production', at: iso(28), note: 'الأدمن أكد العربون — دخل التصنيع' }],
      adminNotes: [],
    },
    {
      code: 'SH-1041',
      createdAt: iso(96),
      customer: { name: 'كريم صابر', phone: '01055512399', zoneId: 'alex', address: '٢٧ شارع سوريا، سموحة، الإسكندرية', notes: 'التسليم بعد العصر' },
      items: [item('p4', 'table-dair', 'طرابيزة قهوة داير', 'p4-1', 5450, 1, { size: { label: 'قطر 80 سم' }, finish: { label: 'مصنفر' }, top: { label: 'رخام' } })],
      subtotal: 5450, delivery: 450, total: 5900, deposit: 2360, paid: 5900, method: 'vodafone', zoneId: 'alex',
      status: 'delivered',
      payments: [
        { id: 'pay3', at: iso(94), amount: 2360, kind: 'deposit', method: 'vodafone', ref: '771002', proof: null, confirmed: true },
        { id: 'pay4', at: iso(20), amount: 3540, kind: 'balance', method: 'vodafone', ref: '771090', proof: null, confirmed: true },
      ],
      timeline: [{ status: 'awaiting_deposit', at: iso(96), note: 'الطلب اتسجل' }, { status: 'production', at: iso(90), note: 'الأدمن أكد العربون' }, { status: 'delivered', at: iso(20), note: 'تم التسليم وتحصيل الباقي' }],
      adminNotes: [],
    },
  ];
}

function demoCustom() {
  const now = Date.now();
  const iso = (h) => new Date(now - h * 36e5).toISOString();
  return [
    {
      code: 'SH-C-1002',
      createdAt: iso(6),
      status: 'new',
      type: 'dining',
      typeLabel: 'سفرة',
      dims: { l: 220, w: 100, h: 75 },
      steel: '304',
      finish: 'brushed',
      notes: 'عايز السطح خشب، والأرجل تتثبت في الأرض، وفيه حيطة على اليمين.',
      sketch: null,
      customer: { name: 'سارة حسن', phone: '01099887766' },
      timeline: [{ status: 'new', at: iso(6), note: 'طلب مقاس جديد' }],
    },
    {
      code: 'SH-C-1001',
      createdAt: iso(50),
      status: 'quoted',
      type: 'mirror',
      typeLabel: 'مراية',
      dims: { l: 90, w: 180, h: 3 },
      steel: '201',
      finish: 'gold',
      notes: 'مراية للمدخل، عايزة إطار ذهبي رفيع.',
      sketch: null,
      customer: { name: 'عمرو زكي', phone: '01277665544' },
      quote: { price: 7400, days: 12, deposit: 3700, at: iso(30), validUntil: iso(-140) },
      timeline: [{ status: 'new', at: iso(50), note: 'طلب مقاس جديد' }, { status: 'quoted', at: iso(30), note: 'عرض سعر: 7400 ج.م' }],
    },
  ];
}

function seed() {
  return {
    version: DB_VERSION,
    products: JSON.parse(JSON.stringify(seedProducts)),
    zones: JSON.parse(JSON.stringify(seedZones)),
    orders: demoOrders(),
    customRequests: demoCustom(),
    hiddenReviews: [],
    audit: [
      { id: 'a1', at: new Date(Date.now() - 2 * 36e5).toISOString(), actor: 'الأدمن', action: 'تأكيد دفع', detail: 'الطلب SH-1042: تم تأكيد 4,600 ج.م', before: null, after: null },
      { id: 'a2', at: new Date(Date.now() - 30 * 36e5).toISOString(), actor: 'الأدمن', action: 'إرسال عرض سعر', detail: 'طلب المقاس SH-C-1001: 7,400 ج.م', before: null, after: null },
    ],
    counter: { order: 1043, custom: 1002 },
  };
}

function load() {
  if (db) return db;
  const saved = store.get(DB_KEY);
  if (saved && saved.version === DB_VERSION) db = saved;
  else {
    db = seed();
    store.set(DB_KEY, db);
  }
  return db;
}

function save() {
  store.set(DB_KEY, db);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function logAudit(action, detail, before = null, after = null) {
  load().audit.unshift({
    id: uid('a'),
    at: new Date().toISOString(),
    actor: 'الأدمن',
    action,
    detail,
    before,
    after,
  });
  db.audit = db.audit.slice(0, 200);
}

/* ------------------------------ أسعار ------------------------------ */

/** السعر بيتحسب هنا بس — الواجهة بتستقبل النتيجة جاهزة */
function computeQuote(product, selection = {}) {
  const chosen = {};
  const lines = [];
  let deltaTotal = 0;
  let hasCustomSize = false;

  for (const group of product.options) {
    const pick =
      group.values.find((v) => v.id === selection[group.key] && !v.disabled) ||
      group.values.find((v) => !v.disabled);
    if (!pick) continue;
    chosen[group.key] = { id: pick.id, label: pick.label, delta: pick.delta || 0, custom: !!pick.custom };
    if (pick.custom) hasCustomSize = true;
    if (pick.delta) {
      lines.push({ label: `${group.label}: ${pick.label}`, amount: pick.delta });
      deltaTotal += pick.delta;
    }
  }

  const offerActive = !!product.inOffer && new Date(config.offer.endsAt).getTime() > Date.now();
  const base = offerActive ? product.offerPrice : product.regularPrice;
  const unit = base + deltaTotal;

  return {
    productId: product.id,
    slug: product.slug,
    base,
    regularBase: product.regularPrice,
    offerActive,
    offerEndsAt: config.offer.endsAt,
    lines,
    deltaTotal,
    unit,
    compareAt: offerActive ? product.regularPrice + deltaTotal : null,
    discountPct: offerActive ? Math.round((1 - product.offerPrice / product.regularPrice) * 100) : 0,
    selected: chosen,
    hasCustomSize,
    priceOnRequest: hasCustomSize,
  };
}

/* ------------------------------ الكتالوج ------------------------------ */

export const api = {
  async categories() {
    await tick();
    return categories.map((c) => ({
      ...c,
      count: load().products.filter((p) => p.category === c.id && p.active !== false).length,
    }));
  },

  async listProducts(opts = {}) {
    await tick();
    const { q = '', category = '', finish = '', steel = '', offer = false, sort = 'featured', maxPrice = 0 } = opts;
    const term = q.trim().toLowerCase();
    let list = load().products.filter((p) => p.active !== false);

    if (category) list = list.filter((p) => p.category === category);
    if (offer) list = list.filter((p) => p.inOffer);
    if (finish)
      list = list.filter((p) =>
        p.options.some((g) => g.key === 'finish' && g.values.some((v) => v.id === finish && !v.disabled))
      );
    if (steel)
      list = list.filter((p) =>
        p.options.some((g) => g.key === 'steel' && g.values.some((v) => v.id === steel && !v.disabled))
      );
    if (term)
      list = list.filter((p) =>
        [p.name, p.tagline, p.description, ...(p.specs || []).flat()].join(' ').toLowerCase().includes(term)
      );
    if (maxPrice) list = list.filter((p) => (p.offerPrice || p.regularPrice) <= maxPrice);

    const priceOf = (p) => (p.inOffer ? p.offerPrice : p.regularPrice);
    if (sort === 'price-asc') list.sort((a, b) => priceOf(a) - priceOf(b));
    else if (sort === 'price-desc') list.sort((a, b) => priceOf(b) - priceOf(a));
    else if (sort === 'rating') list.sort((a, b) => b.rating - a.rating);
    else list.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || b.reviewCount - a.reviewCount);

    return list.map(publicProduct);
  },

  async getProduct(slug) {
    await tick();
    const p = load().products.find((x) => x.slug === slug && x.active !== false);
    return p ? publicProduct(p) : null;
  },

  async getProductById(id) {
    await tick();
    const p = load().products.find((x) => x.id === id);
    return p ? publicProduct(p) : null;
  },

  /** السعر النهائي لاختيار معيّن */
  async quote(productId, selection) {
    await tick();
    const p = load().products.find((x) => x.id === productId);
    if (!p) throw new Error('المنتج مش موجود');
    return computeQuote(p, selection);
  },

  /** إجمالي السلة — التوصيل والعربون والمتبقي */
  async priceCart(items, zoneId = '') {
    await tick();
    const zones = load().zones;
    const zone = zones.find((z) => z.id === zoneId) || null;
    const subtotal = items.reduce((s, it) => s + it.unit * it.qty, 0);
    const delivery = zone ? zone.fee : 0;
    const total = subtotal + delivery;
    const rate = items.some((it) => it.hasCustomSize) ? config.deposit.custom : config.deposit.ready;
    const deposit = Math.round(total * rate);
    return {
      itemCount: items.reduce((s, it) => s + it.qty, 0),
      subtotal,
      delivery,
      zone,
      total,
      depositRate: rate,
      deposit,
      remaining: total - deposit,
    };
  },

  async zones() {
    await tick();
    return load().zones.slice();
  },

  /* ------------------------------ الطلبات ------------------------------ */

  async createOrder(payload) {
    await tick();
    const d = load();
    const code = `SH-${++d.counter.order}`;
    const now = new Date().toISOString();
    const order = {
      code,
      createdAt: now,
      customer: payload.customer,
      items: payload.items,
      subtotal: payload.subtotal,
      delivery: payload.delivery,
      total: payload.total,
      deposit: payload.deposit,
      paid: payload.payment ? payload.deposit : 0,
      method: payload.method,
      zoneId: payload.zoneId,
      status: payload.payment ? 'review' : 'awaiting_deposit',
      payments: payload.payment
        ? [{ id: uid('pay'), at: now, amount: payload.deposit, kind: 'deposit', method: payload.method, ref: payload.payment.ref || '', proof: payload.payment.proof || null, confirmed: false }]
        : [],
      timeline: [
        { status: 'awaiting_deposit', at: now, note: 'الطلب اتسجل' },
        ...(payload.payment ? [{ status: 'review', at: now, note: 'إثبات التحويل وصل — مستني تأكيد الأدمن' }] : []),
      ],
      adminNotes: [],
    };
    d.orders.unshift(order);
    save();
    return order;
  },

  async listOrders(filter = {}) {
    await tick();
    let list = load().orders.slice();
    if (filter.status) list = list.filter((o) => o.status === filter.status);
    if (filter.q) {
      const t = filter.q.toLowerCase();
      list = list.filter(
        (o) =>
          o.code.toLowerCase().includes(t) ||
          (o.customer?.name || '').toLowerCase().includes(t) ||
          (o.customer?.phone || '').includes(t) ||
          o.payments.some((p) => (p.ref || '').includes(t))
      );
    }
    return list;
  },

  async getOrder(code) {
    await tick();
    return load().orders.find((o) => o.code === code) || null;
  },

  async addPayment(code, payment) {
    await tick();
    const o = load().orders.find((x) => x.code === code);
    if (!o) throw new Error('الطلب مش موجود');
    o.payments.push({ id: uid('pay'), at: new Date().toISOString(), confirmed: true, ...payment });
    if (payment.confirm) o.paid += payment.amount;
    if (o.paid >= o.total) o.status = o.status === 'delivered' ? 'delivered' : o.status;
    logAudit('تسجيل دفعة', `الطلب ${code}: ${payment.amount} ج.م (${payment.kind})`);
    save();
    return o;
  },

  async confirmPayment(code, paymentId, amount) {
    await tick();
    const o = load().orders.find((x) => x.code === code);
    if (!o) throw new Error('الطلب مش موجود');
    const p = o.payments.find((x) => x.id === paymentId);
    if (!p) throw new Error('الدفعة مش موجودة');
    p.confirmed = true;
    o.paid += amount ?? p.amount;
    if (o.status === 'review' || o.status === 'awaiting_deposit') {
      o.status = 'production';
      o.timeline.push({ status: 'production', at: new Date().toISOString(), note: 'الأدمن أكد العربون — دخل التصنيع' });
    }
    logAudit('تأكيد دفع', `الطلب ${code}: تم تأكيد ${amount ?? p.amount} ج.م`);
    save();
    return o;
  },

  async rejectPayment(code, reason) {
    await tick();
    const o = load().orders.find((x) => x.code === code);
    if (!o) throw new Error('الطلب مش موجود');
    o.status = 'awaiting_deposit';
    o.adminNotes.push({ at: new Date().toISOString(), note: `الدفع اترفض: ${reason}` });
    o.timeline.push({ status: 'awaiting_deposit', at: new Date().toISOString(), note: `الدفع اترفض — ${reason}` });
    logAudit('رفض دفع', `الطلب ${code}: ${reason}`);
    save();
    return o;
  },

  async setOrderStatus(code, status, note = '') {
    await tick();
    const o = load().orders.find((x) => x.code === code);
    if (!o) throw new Error('الطلب مش موجود');
    const before = o.status;
    o.status = status;
    o.timeline.push({ status, at: new Date().toISOString(), note });
    logAudit('تغيير حالة طلب', `الطلب ${code}: ${before} → ${status}`, before, status);
    save();
    return o;
  },

  async setOrderDelivery(code, fee) {
    await tick();
    const o = load().orders.find((x) => x.code === code);
    if (!o) throw new Error('الطلب مش موجود');
    const before = o.delivery;
    o.delivery = Number(fee);
    o.total = o.subtotal + o.delivery;
    o.deposit = Math.round(o.total * (o.deposit / (o.subtotal + before || 1)));
    logAudit('تعديل التوصيل', `الطلب ${code}: ${before} → ${fee} ج.م`, before, fee);
    save();
    return o;
  },

  /* --------------------------- المقاس الخاص --------------------------- */

  async createCustomRequest(payload) {
    await tick();
    const d = load();
    const code = `SH-C-${++d.counter.custom}`;
    const req = {
      code,
      createdAt: new Date().toISOString(),
      status: 'new',
      ...payload,
      timeline: [{ status: 'new', at: new Date().toISOString(), note: 'طلب مقاس جديد — مستني مراجعة الورشة' }],
    };
    d.customRequests.unshift(req);
    save();
    return req;
  },

  async listCustomRequests() {
    await tick();
    return load().customRequests.slice();
  },

  async getCustomRequest(code) {
    await tick();
    return load().customRequests.find((r) => r.code === code) || null;
  },

  async sendQuote(code, quote) {
    await tick();
    const r = load().customRequests.find((x) => x.code === code);
    if (!r) throw new Error('الطلب مش موجود');
    r.quote = { ...quote, at: new Date().toISOString(), validUntil: new Date(Date.now() + config.quoteValidityDays * 864e5).toISOString() };
    r.status = 'quoted';
    r.timeline.push({ status: 'quoted', at: new Date().toISOString(), note: `عرض سعر: ${quote.price} ج.م` });
    logAudit('إرسال عرض سعر', `طلب المقاس ${code}: ${quote.price} ج.م`);
    save();
    return r;
  },

  async setCustomStatus(code, status, note = '') {
    await tick();
    const r = load().customRequests.find((x) => x.code === code);
    if (!r) throw new Error('الطلب مش موجود');
    r.status = status;
    r.timeline.push({ status, at: new Date().toISOString(), note });
    logAudit('تغيير حالة طلب مقاس', `${code}: ${status}`);
    save();
    return r;
  },

  /* ------------------------------ التقييمات ------------------------------ */

  async reviews(productId) {
    await tick();
    const p = load().products.find((x) => x.id === productId);
    if (!p) return [];
    const hidden = load().hiddenReviews;
    return (p.reviews || []).map((r, i) => ({ ...r, idx: i, hidden: hidden.includes(`${productId}:${i}`) }));
  },

  async toggleReview(productId, idx) {
    await tick();
    const key = `${productId}:${idx}`;
    const hidden = load().hiddenReviews;
    const at = hidden.indexOf(key);
    if (at >= 0) hidden.splice(at, 1);
    else hidden.push(key);
    logAudit(at >= 0 ? 'إظهار تقييم' : 'إخفاء تقييم', `منتج ${productId} — تقييم ${idx + 1}`);
    save();
  },

  /* ------------------------------ الأدمن ------------------------------ */

  async stats() {
    await tick();
    const d = load();
    const paid = d.orders.filter((o) => ['production', 'ready', 'shipping', 'delivered'].includes(o.status));
    return {
      needsReview: d.orders.filter((o) => o.status === 'review').length,
      awaitingDeposit: d.orders.filter((o) => o.status === 'awaiting_deposit').length,
      inProduction: d.orders.filter((o) => o.status === 'production').length,
      customNew: d.customRequests.filter((r) => r.status === 'new').length,
      revenue: paid.reduce((s, o) => s + o.paid, 0),
      orders: d.orders.length,
      activeProducts: d.products.filter((p) => p.active !== false).length,
    };
  },

  async adminProducts() {
    await tick();
    return load().products.map((p) => ({ ...p }));
  },

  async saveProduct(patch) {
    await tick();
    const d = load();
    if (patch.id) {
      const i = d.products.findIndex((p) => p.id === patch.id);
      if (i < 0) throw new Error('المنتج مش موجود');
      const before = { name: d.products[i].name, regularPrice: d.products[i].regularPrice, offerPrice: d.products[i].offerPrice };
      d.products[i] = { ...d.products[i], ...patch };
      logAudit('تعديل منتج', `${d.products[i].name}`, before, { name: patch.name, regularPrice: patch.regularPrice, offerPrice: patch.offerPrice });
    } else {
      const id = `p${Date.now().toString(36)}`;
      d.products.push({
        ...patch,
        id,
        slug: patch.slug || id,
        rating: 0,
        reviewCount: 0,
        reviews: [],
        images: patch.images || ['p1-1'],
        options: patch.options || [],
        specs: patch.specs || [],
      });
      logAudit('إضافة منتج', patch.name);
    }
    save();
    return true;
  },

  async toggleProduct(id) {
    await tick();
    const p = load().products.find((x) => x.id === id);
    if (!p) throw new Error('المنتج مش موجود');
    p.active = p.active === false;
    logAudit(p.active === false ? 'تعطيل منتج' : 'تفعيل منتج', p.name);
    save();
    return p;
  },

  async updateZone(id, fee) {
    await tick();
    const z = load().zones.find((x) => x.id === id);
    if (!z) throw new Error('المنطقة مش موجودة');
    const before = z.fee;
    z.fee = Number(fee);
    logAudit('تعديل سعر توصيل', `${z.name}: ${before} → ${fee} ج.م`, before, fee);
    save();
    return z;
  },

  async audit() {
    await tick();
    return load().audit.slice(0, 60);
  },

  async resetDemo() {
    db = seed();
    save();
    store.del(CART_KEY);
    return true;
  },

  /* ------------------------------ السلة (على الجهاز) ------------------------------ */

  cart: {
    read() {
      return store.get(CART_KEY, []);
    },
    write(items) {
      store.set(CART_KEY, items);
      window.dispatchEvent(new CustomEvent('cart:change', { detail: items }));
      return items;
    },
    add(item) {
      const items = api.cart.read();
      const key = `${item.productId}|${JSON.stringify(item.selection)}`;
      const found = items.find((x) => `${x.productId}|${JSON.stringify(x.selection)}` === key);
      if (found) found.qty += item.qty;
      else items.push({ ...item, id: uid('ci'), addedAt: new Date().toISOString() });
      return api.cart.write(items);
    },
    setQty(id, qty) {
      const items = api.cart.read();
      const it = items.find((x) => x.id === id);
      if (it) it.qty = Math.max(1, Math.min(20, qty));
      return api.cart.write(items);
    },
    remove(id) {
      return api.cart.write(api.cart.read().filter((x) => x.id !== id));
    },
    clear() {
      return api.cart.write([]);
    },
    count() {
      return api.cart.read().reduce((s, it) => s + it.qty, 0);
    },
  },
};

/** شكل المنتج اللي بيطلع للواجهة — من غير بيانات داخلية */
function publicProduct(p) {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    category: p.category,
    tagline: p.tagline,
    description: p.description,
    regularPrice: p.regularPrice,
    offerPrice: p.offerPrice,
    inOffer: p.inOffer,
    availability: p.availability,
    leadDays: p.leadDays,
    rating: p.rating,
    reviewCount: p.reviewCount,
    featured: !!p.featured,
    images: p.images,
    options: p.options,
    specs: p.specs,
    active: p.active !== false,
  };
}

export const helpers = { computeQuote };
