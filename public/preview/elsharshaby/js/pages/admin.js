/* لوحة الأدمن — طلبات، مدفوعات، مقاس خاص، منتجات، توصيل، سجل */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf, fmtDate, fmtTime, toast } from '../util.js';
import { picture, statusPill, statusLabel, emptyState, field, soonButton } from '../components.js';
import { selectionSummary } from '../actions.js';

export const title = 'لوحة الأدمن — الشرشابي للاستالس';

const TABS = [
  ['overview', 'نظرة عامة'],
  ['orders', 'الطلبات'],
  ['custom', 'طلبات المقاس'],
  ['products', 'المنتجات'],
  ['delivery', 'التوصيل'],
  ['log', 'السجل'],
  ['settings', 'إعدادات'],
];

export async function render(params = {}) {
  const tab = (params.search && new URLSearchParams(params.search).get('tab')) || 'overview';
  return `<div class="container page admin">
  <header class="page__head">
    <p class="kicker">لوحة الإدارة</p>
    <h1 class="page__title">الأدمن</h1>
    <p class="page__sub">نسخة تجريبية — اللوحة دي مفتوحة من غير تسجيل دخول، والبيانات على الجهاز. في الإنتاج بتتحمي بحساب الأدمن وصلاحيات على مستوى الصف.</p>
  </header>
  <nav class="tabs" role="tablist">
    ${TABS.map(([id, label]) => `<a class="tab ${tab === id ? 'is-on' : ''}" href="#/admin?tab=${id}" role="tab">${label}</a>`).join('')}
  </nav>
  <div id="adminPanel" data-tab="${tab}"><p class="muted">بتحميل…</p></div>
</div>`;
}

export function mount(root, params = {}) {
  const panel = root.querySelector('#adminPanel');
  const tab = panel.dataset.tab;

  async function draw() {
    panel.innerHTML = await panelHtml(tab);
    bind();
  }

  function bind() {
    panel.addEventListener('click', handleClick);
    panel.addEventListener('submit', handleSubmit);
    panel.addEventListener('change', handleChange);
  }

  async function handleClick(e) {
    const t = e.target;
    const approve = t.closest('[data-approve]');
    const reject = t.closest('[data-reject]');
    const next = t.closest('[data-next]');
    const prodToggle = t.closest('[data-toggle-product]');
    const reset = t.closest('[data-reset]');

    if (approve) {
      const { code, pay } = approve.dataset;
      await api.confirmPayment(code, pay);
      toast(`تم تأكيد دفع الطلب ${code}`);
      await draw();
    } else if (reject) {
      const reason = prompt('سبب الرفض (بيتبعت للعميل)') || '';
      if (!reason.trim()) return;
      await api.rejectPayment(reject.dataset.code, reason.trim());
      toast('الدفع اترفض');
      await draw();
    } else if (next) {
      const { code, status } = next.dataset;
      await api.setOrderStatus(code, status, `الأدمن نقله لـ${statusLabel(status)}`);
      toast('الحالة اتحدثت');
      await draw();
    } else if (prodToggle) {
      await api.toggleProduct(prodToggle.dataset.toggleProduct);
      await draw();
    } else if (reset) {
      if (confirm('ده هيمسح كل الطلبات والمنتجات التجريبية ويرجع البيانات الأصلية. تمام؟')) {
        await api.resetDemo();
        toast('البيانات رجعت للأصل');
        await draw();
      }
    }
  }

  async function handleSubmit(e) {
    const form = e.target;
    e.preventDefault();
    if (form.matches('[data-quote-form]')) {
      const code = form.dataset.quoteForm;
      const price = Number(form.querySelector('[name="price"]').value);
      const days = Number(form.querySelector('[name="days"]').value);
      const dep = Number(form.querySelector('[name="deposit"]').value);
      if (!price || !days) return toast('اكتب السعر ومدة التصنيع', 'warn');
      await api.sendQuote(code, { price, days, deposit: dep || Math.round(price * config.deposit.custom) });
      toast('عرض السعر اتبعت');
      await draw();
    }
    if (form.matches('[data-product-form]')) {
      const id = form.dataset.productForm;
      const fd = new FormData(form);
      await api.saveProduct({
        id: id || undefined,
        name: fd.get('name').toString(),
        tagline: fd.get('tagline').toString(),
        description: fd.get('description').toString(),
        regularPrice: Number(fd.get('regularPrice')),
        offerPrice: Number(fd.get('offerPrice')) || Number(fd.get('regularPrice')),
        inOffer: fd.get('inOffer') === 'on',
        category: fd.get('category').toString(),
      });
      toast('المنتج اتحفظ');
      await draw();
    }
    if (form.matches('[data-order-note]')) {
      const code = form.dataset.orderNote;
      const note = form.querySelector('[name="note"]').value.trim();
      if (!note) return;
      await api.setOrderStatus(code, form.dataset.status, note);
      toast('اتسجل');
      await draw();
    }
  }

  async function handleChange(e) {
    const zoneInput = e.target.closest('[data-zone]');
    if (zoneInput) {
      await api.updateZone(zoneInput.dataset.zone, Number(zoneInput.value));
      toast('سعر التوصيل اتحدث');
      await draw();
    }
  }

  draw();
}

/* ------------------------------ المحتوى ------------------------------ */

async function panelHtml(tab) {
  if (tab === 'overview') {
    const s = await api.stats();
    const cards = [
      ['مستني تأكيد دفع', s.needsReview, 'orders'],
      ['بانتظار العربون', s.awaitingDeposit, 'orders'],
      ['داخل التصنيع', s.inProduction, 'orders'],
      ['طلبات مقاس جديدة', s.customNew, 'custom'],
      ['محصّل مؤكد', money(s.revenue), 'orders'],
      ['منتجات شغالة', s.activeProducts, 'products'],
    ];
    return `<div class="stats">
      ${cards
        .map(
          ([label, val, go]) => `<a class="stat" href="#/admin?tab=${go}"><span class="stat__val">${typeof val === 'number' ? nf(val) : val}</span><span class="stat__lbl">${label}</span></a>`
        )
        .join('')}
    </div>
    <div class="card-panel">
      <h2 class="mini-title">محتاج انتباهك</h2>
      ${s.needsReview ? `<p>فيه <b>${s.needsReview}</b> طلب مستني تأكيد دفع. راجع رقم العملية أو صورة التحويل قبل التأكيد.</p>` : '<p class="muted">مفيش دفعات مستنية تأكيد.</p>'}
      ${s.customNew ? `<p>فيه <b>${s.customNew}</b> طلب مقاس جديد مستني عرض سعر.</p>` : ''}
      <a class="btn btn--ghost" href="#/admin?tab=orders">افتح طابور المدفوعات</a>
    </div>
    <div class="card-panel card-panel--soon">
      <h2 class="mini-title">قريبًا</h2>
      <p class="muted">الكارت وربط الدومين ظاهرين هنا كأزرار معطّلة زي ما اتفقنا — مش شغالين ومش بياخدوا فلوس.</p>
      <div class="soon__btns">${soonButton('بوابة Kashier', 'لسه بتتراجع')}${soonButton(`ربط ${config.brand.domain}`, 'الدومين متحجز')}</div>
    </div>`;
  }

  if (tab === 'orders') {
    const orders = await api.listOrders();
    if (!orders.length) return emptyState('مفيش طلبات', 'أول ما حد يطلب من المتجر هيظهر هنا.');
    const flow = config.orderFlow.map((f) => f.id);
    return `<div class="admin__list">
      ${orders
        .map((o) => {
          const pending = o.payments.find((p) => !p.confirmed);
          const idx = flow.indexOf(o.status);
          const nextId = flow[idx + 1];
          return `<details class="admin-order">
        <summary>
          <span class="admin-order__code">${esc(o.code)}</span>
          <span>${esc(o.customer.name)} · <span class="ltr">${esc(o.customer.phone)}</span></span>
          <span>${money(o.total)}</span>
          ${statusPill(o.status)}
          <time>${fmtDate(o.createdAt)}</time>
        </summary>
        <div class="admin-order__body">
          <div class="admin-order__col">
            <h3 class="mini-title">القطع</h3>
            <ul class="mini-items">
              ${o.items
                .map(
                  (it) => `<li><span class="mini-items__img">${picture(it.image, { sizes: '56px', alt: it.name })}</span>
                <span class="mini-items__t"><b>${esc(it.name)}</b><small>${esc(selectionSummary(it))}</small><small>الكمية: ${it.qty}</small></span>
                <span class="mini-items__p">${money(it.unit * it.qty)}</span></li>`
                )
                .join('')}
            </ul>
            <h3 class="mini-title">التسليم</h3>
            <p class="muted small">${esc(o.customer.address)}<br>${esc(o.customer.notes || '')}</p>
          </div>
          <div class="admin-order__col">
            <h3 class="mini-title">الدفع</h3>
            <dl class="sumcard__rows">
              <div><dt>الإجمالي</dt><dd>${money(o.total)}</dd></div>
              <div><dt>العربون</dt><dd>${money(o.deposit)}</dd></div>
              <div><dt>المدفوع المؤكد</dt><dd>${money(o.paid)}</dd></div>
            </dl>
            ${
              o.payments.length
                ? `<ul class="pays">${o.payments
                    .map(
                      (p) => `<li><span>${p.kind === 'deposit' ? 'عربون' : 'باقي'} · ${p.method === 'vodafone' ? 'فودافون كاش' : 'إنستاباي'} ${p.ref ? `· رقم ${esc(p.ref)}` : ''}</span><b>${money(p.amount)}</b><em class="${p.confirmed ? 'ok' : 'warn'}">${p.confirmed ? 'مؤكد' : 'مستني'}</em></li>`
                    )
                    .join('')}</ul>`
                : '<p class="muted small">مفيش دفعات.</p>'
            }
            ${o.payments.some((p) => p.proof) ? `<p class="muted small">فيه صورة تحويل مرفوعة مع الطلب.</p>` : ''}
            <div class="admin__actions">
              ${pending ? `<button class="btn btn--sm btn--solid" data-approve data-code="${o.code}" data-pay="${pending.id}">تأكيد الدفع</button>` : ''}
              ${pending ? `<button class="btn btn--sm btn--ghost" data-reject data-code="${o.code}">رفض</button>` : ''}
              ${nextId && o.paid > 0 ? `<button class="btn btn--sm btn--ghost" data-next data-code="${o.code}" data-status="${nextId}">انقله لـ ${statusLabel(nextId)}</button>` : ''}
            </div>
            <form class="admin__note" data-order-note="${o.code}" data-status="${o.status}">
              <input name="note" placeholder="ملاحظة على الطلب (بتتسجل في السجل)">
              <button class="btn btn--sm btn--ghost">سجّل</button>
            </form>
          </div>
        </div>
      </details>`;
        })
        .join('')}
    </div>`;
  }

  if (tab === 'custom') {
    const reqs = await api.listCustomRequests();
    if (!reqs.length) return emptyState('مفيش طلبات مقاس', 'الطلبات اللي بتيجي من صفحة «مقاس خاص» بتظهر هنا.');
    return `<div class="admin__list">
      ${reqs
        .map(
          (r) => `<article class="admin-req">
        <header>
          <b>${esc(r.code)}</b>${statusPill(r.status)}
          <span>${esc(r.typeLabel || r.type)} · ${r.dims.l}×${r.dims.w}×${r.dims.h} سم · ${esc(r.steel)}</span>
          <time>${fmtDate(r.createdAt)}</time>
        </header>
        <div class="admin-req__body">
          <div>
            <p class="muted small">${esc(r.notes || 'مفيش ملاحظات')}</p>
            <p class="small">${esc(r.customer.name)} · <span class="ltr">${esc(r.customer.phone)}</span></p>
            ${r.sketch ? `<img class="admin-req__sketch" src="${r.sketch}" alt="رسمة العميل">` : ''}
          </div>
          <div>
            ${
              r.quote
                ? `<div class="quote-box"><p>عرض مرسل: <b>${money(r.quote.price)}</b> · ${r.quote.days} يوم · عربون ${money(r.quote.deposit)}</p></div>`
                : `<form class="admin__quote" data-quote-form="${r.code}">
              <div class="grid3">
                <label class="field"><span class="field__lbl">السعر</span><input name="price" type="number" min="1" required></label>
                <label class="field"><span class="field__lbl">مدة التصنيع (يوم)</span><input name="days" type="number" min="1" required></label>
                <label class="field"><span class="field__lbl">العربون</span><input name="deposit" type="number" min="0" placeholder="تلقائي"></label>
              </div>
              <button class="btn btn--sm btn--solid">ابعت عرض السعر</button>
            </form>`
            }
          </div>
        </div>
      </article>`
        )
        .join('')}
    </div>`;
  }

  if (tab === 'products') {
    const prods = await api.adminProducts();
    return `<div class="admin__list">
      <details class="admin-product admin-product--new">
        <summary><b>+ أضف منتج جديد</b></summary>
        ${productForm(null)}
      </details>
      ${prods
        .map(
          (p) => `<details class="admin-product">
        <summary>
          <span class="admin-product__img">${picture(p.images[0], { sizes: '48px', alt: p.name })}</span>
          <b>${esc(p.name)}</b>
          <span>${money(p.inOffer ? p.offerPrice : p.regularPrice)}</span>
          <span class="pill ${p.active === false ? 'pill--muted' : 'pill--ok'}">${p.active === false ? 'معطّل' : 'شغال'}</span>
          <button class="btn btn--xs btn--ghost" data-toggle-product="${p.id}">${p.active === false ? 'فعّل' : 'عطّل'}</button>
        </summary>
        ${productForm(p)}
      </details>`
        )
        .join('')}
    </div>`;
  }

  if (tab === 'delivery') {
    const zones = await api.zones();
    return `<div class="card-panel">
      <h2 class="mini-title">أسعار التوصيل لكل منطقة</h2>
      <p class="muted small">الأسعار دي مؤقتة — قرار عماد لسه مفتوح. الأدمن بيقدر يعدّل سعر التوصيل لكل طلب كمان من صفحة الطلب.</p>
      <table class="table">
        <thead><tr><th>المنطقة</th><th>السعر (ج.م)</th><th>التركيب</th></tr></thead>
        <tbody>
          ${zones
            .map(
              (z) => `<tr><td>${esc(z.name)}</td><td><input class="table__in" type="number" value="${z.fee}" data-zone="${z.id}" min="0"></td><td>${z.install ? 'متاح' : '—'}</td></tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`;
  }

  if (tab === 'log') {
    const log = await api.audit();
    if (!log.length) return emptyState('السجل فاضي', 'أي تأكيد أو تعديل بيتسجل هنا باسم صاحبه ووقته.');
    return `<div class="card-panel">
      <h2 class="mini-title">آخر ${nf(log.length)} حركة</h2>
      <ul class="audit">
        ${log
          .map(
            (l) => `<li><time>${fmtDate(l.at)} · ${fmtTime(l.at)}</time><b>${esc(l.action)}</b><span>${esc(l.detail)}</span><em>${esc(l.actor)}</em></li>`
          )
          .join('')}
      </ul>
    </div>`;
  }

  return `<div class="card-panel">
    <h2 class="mini-title">إعدادات المتجر</h2>
    <dl class="specs">
      <div><dt>البراند</dt><dd>${esc(config.brand.name)}</dd></div>
      <div><dt>الدومين المستهدف</dt><dd class="ltr">${esc(config.brand.domain)}</dd></div>
      <div><dt>نهاية عرض الإطلاق</dt><dd>${fmtDate(config.offer.endsAt)} <span class="pill pill--warn">مؤقت</span></dd></div>
      <div><dt>العربون</dt><dd>${Math.round(config.deposit.ready * 100)}٪ جاهز · ${Math.round(config.deposit.custom * 100)}٪ مقاس خاص <span class="pill pill--warn">مؤقت</span></dd></div>
      <div><dt>فودافون كاش</dt><dd class="ltr">${esc(config.payments.vodafone.value)} <span class="pill pill--warn">مؤقت</span></dd></div>
      <div><dt>إنستاباي</dt><dd class="ltr">${esc(config.payments.instapay.value)} <span class="pill pill--warn">مؤقت</span></dd></div>
    </dl>
    <h3 class="mini-title">مفتوح قريبًا</h3>
    <div class="soon__btns">${soonButton('بوابة Kashier', 'الويب هوك جاهز في البنية ومش متشغّل')}${soonButton(`ربط ${config.brand.domain}`, 'لسه')}</div>
    <h3 class="mini-title">أدوات التجربة</h3>
    <p class="muted small">ده بيصفّر البيانات التجريبية (طلبات، مقاس، تعديلات) ويرجعها لأصلها.</p>
    <button class="btn btn--ghost" data-reset>إعادة ضبط البيانات التجريبية</button>
  </div>`;
}

function productForm(p) {
  return `<form class="admin-form" data-product-form="${p?.id || ''}">
    <div class="grid2">
      ${field('الاسم', 'name', { value: p?.name || '', required: true })}
      ${field('السطر التعريفي', 'tagline', { value: p?.tagline || '' })}
    </div>
    <div class="grid2">
      ${field('السعر العادي', 'regularPrice', { type: 'number', value: p?.regularPrice ?? '', required: true })}
      ${field('سعر العرض', 'offerPrice', { type: 'number', value: p?.offerPrice ?? '' })}
    </div>
    <div class="grid2">
      ${field('التصنيف', 'category', {
        value: p?.category || 'dining',
        options: [
          { value: 'dining', label: 'سفرة' },
          { value: 'tables', label: 'طرابيزات' },
          { value: 'mirrors', label: 'مرايات' },
          { value: 'units', label: 'وحدات ورفوف' },
        ],
      })}
      <label class="field"><span class="field__lbl">داخل عرض الإطلاق</span>
        <label class="switch"><input type="checkbox" name="inOffer" ${p?.inOffer ? 'checked' : ''}><span>مفعّل</span></label>
      </label>
    </div>
    <label class="field"><span class="field__lbl">الوصف</span><textarea name="description" rows="3">${esc(p?.description || '')}</textarea></label>
    <button class="btn btn--sm btn--solid">احفظ</button>
    ${p ? `<p class="muted small">الصور والخيارات بتتدار من نفس السجل في الإنتاج — هنا بنعدّل الأساسيات.</p>` : ''}
  </form>`;
}
