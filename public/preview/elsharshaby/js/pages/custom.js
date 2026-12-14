/* المقاس الخاص — طلب ← مراجعة ← عرض سعر ← عربون */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, toast, fileToSmallDataUrl, fmtDate } from '../util.js';
import { field, statusPill, emptyState } from '../components.js';
import { reveal } from '../motion.js';

export const title = 'مقاس خاص — الشرشابي للاستالس';

const TYPES = [
  ['dining', 'سفرة'],
  ['table', 'طرابيزة'],
  ['mirror', 'مراية'],
  ['unit', 'وحدة أو رفوف'],
  ['other', 'حاجة تانية'],
];

const FINISHES = [
  ['brushed', 'مصنفر'],
  ['mirror', 'مرآة'],
  ['black', 'أسود مطفي'],
  ['gold', 'ذهبي PVD'],
];

export async function render(params = {}) {
  if (params.sub === 'success') return successView(params);
  const preselect = params.search ? new URLSearchParams(params.search).get('product') : '';
  let prefill = { type: '', name: '' };
  if (preselect) {
    const p = await api.getProduct(preselect);
    if (p) prefill = { type: p.category === 'mirrors' ? 'mirror' : p.category === 'units' ? 'unit' : p.category === 'dining' ? 'dining' : 'table', name: p.name };
  }

  return `<div class="container page custom">
  <header class="page__head">
    <p class="kicker">مسار منفصل</p>
    <h1 class="page__title">مقاس خاص</h1>
    <p class="page__sub">السعر مش معروف قبل ما الورشة تشوف المقاسات. ابعت الأبعاد أو رسمة للمكان، والورشة ترد بعرض سعر — مفيش دفع في الخطوة دي.</p>
  </header>

  <div class="custom__grid">
    <form class="card-panel custom__form" id="customForm" novalidate>
      <h2 class="mini-title">القطعة</h2>
      <div class="opt" data-group="type">
        <span class="opt__label">نوع القطعة</span>
        <div class="opt__vals">
          ${TYPES.map(([v, l]) => `<button type="button" class="optchip ${prefill.type === v ? 'is-on' : ''}" data-val="${v}">${l}</button>`).join('')}
        </div>
      </div>

      <h2 class="mini-title">الأبعاد (سم)</h2>
      <div class="grid3">
        ${field('الطول', 'l', { type: 'number', required: true, placeholder: '180', attrs: 'min="20" max="600" inputmode="numeric"' })}
        ${field('العرض', 'w', { type: 'number', required: true, placeholder: '90', attrs: 'min="20" max="600" inputmode="numeric"' })}
        ${field('الارتفاع', 'h', { type: 'number', required: true, placeholder: '75', attrs: 'min="10" max="300" inputmode="numeric"' })}
      </div>

      <div class="grid2">
        ${field('الاستانلس', 'steel', {
          options: [
            { value: '201', label: 'استانلس 201' },
            { value: '304', label: 'استانلس 304 (ضد الصدأ)' },
          ],
        })}
        <div class="opt" data-group="finish">
          <span class="opt__label">التشطيب</span>
          <div class="opt__vals">
            ${FINISHES.map(([v, l], i) => `<button type="button" class="optchip ${i === 0 ? 'is-on' : ''}" data-val="${v}">${l}</button>`).join('')}
          </div>
        </div>
      </div>

      <label class="field">
        <span class="field__lbl">ملاحظات للورشة</span>
        <textarea name="notes" rows="3" placeholder="مثال: عايز السطح خشب، والأرجل تتثبت في الأرض، وفيه حيطة على اليمين."></textarea>
      </label>

      <label class="field">
        <span class="field__lbl">صورة أو رسمة للمكان (اختياري)</span>
        <input type="file" name="sketch" accept="image/*" id="sketchFile">
        <span class="field__hint">صورة المكان أو رسمة بالمقاسات بتساعد الورشة تسعّر بدقة</span>
      </label>
      <div class="proof__preview" id="sketchPreview" hidden></div>

      <h2 class="mini-title">بيانات التواصل</h2>
      <div class="grid2">
        ${field('الاسم', 'name', { required: true, placeholder: 'اسمك' })}
        ${field('الموبايل', 'phone', { required: true, type: 'tel', placeholder: '01xxxxxxxxx', hint: 'عليه هيوصلك عرض السعر' })}
      </div>

      <div class="custom__submit">
        <button class="btn btn--solid btn--lg" type="submit">ابعت الطلب للورشة</button>
        <p class="muted small">الطلب بيدخل عند الأدمن كـ«طلب مقاس للمراجعة» مش فاتورة. عرض السعر بيرد خلال ${config.customQuoteWindow}، ولو مردتش عليه خلال ${config.customQuoteExpiryDays} أيام الطلب بيتقفل.</p>
      </div>
    </form>

    <aside class="custom__side">
      <div class="sumcard">
        <h2 class="sumcard__title">السعر</h2>
        <div class="price price--big"><span class="price__now">على الطلب</span></div>
        <p class="muted small">السعر بيتحدد بعد ما الورشة تراجع المقاسات والخامة والتشطيب. العرض بيوصلك فيه السعر ومدة التصنيع والعربون المطلوب.</p>
        <div class="custom__live" id="liveDims">
          <span>الأبعاد</span><b>—</b>
        </div>
        <ol class="mini-steps">
          <li><b>1</b> تبعت المقاسات</li>
          <li><b>2</b> الورشة تراجع</li>
          <li><b>3</b> عرض سعر ساري ${config.quoteValidityDays} أيام</li>
          <li><b>4</b> توافق وتعربن</li>
        </ol>
      </div>
    </aside>
  </div>
</div>`;
}

function successView(params) {
  return `<div class="container page" id="customSuccess" data-code="${esc(params.search ? new URLSearchParams(params.search).get('code') || '' : '')}">
  <div class="thanks" id="thanksBox">
    <p class="kicker">تم</p>
    <h1 class="page__title">طلبك وصل الورشة</h1>
    <p class="muted">بنجهّز التفاصيل…</p>
  </div>
</div>`;
}

export function mount(root, params = {}) {
  if (params.sub === 'success') return mountSuccess(root, params);

  let sketch = null;
  let type = root.querySelector('.opt[data-group="type"] .optchip.is-on')?.dataset.val || '';
  let finish = 'brushed';

  root.querySelectorAll('.opt').forEach((g) => {
    const key = g.dataset.group;
    g.addEventListener('click', (e) => {
      const b = e.target.closest('.optchip');
      if (!b) return;
      g.querySelectorAll('.optchip').forEach((x) => x.classList.toggle('is-on', x === b));
      if (key === 'type') type = b.dataset.val;
      if (key === 'finish') finish = b.dataset.val;
    });
  });

  const dims = () => {
    const f = root.querySelector('#customForm');
    return {
      l: Number(f.querySelector('[name="l"]').value) || 0,
      w: Number(f.querySelector('[name="w"]').value) || 0,
      h: Number(f.querySelector('[name="h"]').value) || 0,
    };
  };
  const live = root.querySelector('#liveDims b');
  root.querySelectorAll('#customForm input[type="number"]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const d = dims();
      live.textContent = d.l && d.w && d.h ? `${d.l} × ${d.w} × ${d.h} سم` : '—';
    })
  );

  const file = root.querySelector('#sketchFile');
  const preview = root.querySelector('#sketchPreview');
  file?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      sketch = await fileToSmallDataUrl(f, 900, 0.7);
      preview.hidden = false;
      preview.innerHTML = `<img src="${sketch}" alt="رسمة المكان" width="140" height="140"><span>تم تجهيز الصورة</span>`;
    } catch {
      toast('مش قادر أقرا الصورة دي', 'warn');
    }
  });

  root.querySelector('#customForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const d = dims();
    const name = f.querySelector('[name="name"]').value.trim();
    const phone = f.querySelector('[name="phone"]').value.replace(/\s/g, '');
    if (!type) return toast('اختار نوع القطعة', 'warn');
    if (!d.l || !d.w || !d.h) return toast('اكتب الأبعاد التلاتة', 'warn');
    if (name.length < 3) return toast('اكتب الاسم', 'warn');
    if (!/^01[0-9]{9}$/.test(phone)) return toast('رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01', 'warn');

    const req = await api.createCustomRequest({
      type,
      typeLabel: TYPES.find(([v]) => v === type)?.[1] || type,
      dims: d,
      steel: f.querySelector('[name="steel"]').value,
      finish,
      notes: f.querySelector('[name="notes"]').value.trim(),
      sketch,
      customer: { name, phone },
    });
    location.hash = `#/custom/success?code=${req.code}`;
  });

  reveal(root);
}

async function mountSuccess(root, params) {
  const code = params.search ? new URLSearchParams(params.search).get('code') : '';
  const box = root.querySelector('#thanksBox');
  const req = code ? await api.getCustomRequest(code) : null;
  if (!req) {
    box.innerHTML = emptyState('الطلب مش موجود', 'اتأكد من الكود.', '<a class="btn btn--ghost" href="#/custom">طلب جديد</a>');
    return;
  }
  box.innerHTML = `
<p class="kicker">تم الإرسال</p>
<h1 class="page__title">طلبك رقم ${esc(req.code)} وصل الورشة</h1>
<p class="page__sub">حالته دلوقتي: ${statusPill(req.status)}</p>
<div class="thanks__grid">
  <div class="card-panel">
    <h2 class="mini-title">إيه اللي جاي</h2>
    <ol class="steps steps--compact">
      <li class="step"><span class="step__num">01</span><div><h3>الورشة بتراجع المقاسات</h3><p>بنتأكد إن الأبعاد ممكنة والخامة مناسبة للمكان.</p></div></li>
      <li class="step"><span class="step__num">02</span><div><h3>عرض سعر على موبايلك</h3><p>خلال ${config.customQuoteWindow}: السعر ومدة التصنيع والعربون. العرض ساري ${config.quoteValidityDays} أيام.</p></div></li>
      <li class="step"><span class="step__num">03</span><div><h3>لو وافقت، تعربن</h3><p>بفودافون كاش أو إنستاباي، والأدمن يأكد قبل التصنيع.</p></div></li>
    </ol>
    ${req.quote ? `<div class="quote-box"><p>عرض السعر: <b>${money(req.quote.price)}</b> · مدة التصنيع ${req.quote.days} يوم · العربون ${money(req.quote.deposit)}</p><button class="btn btn--solid" id="acceptQuote">أوافق على العرض</button></div>` : ''}
  </div>
  <div class="card-panel">
    <h2 class="mini-title">ملخص الطلب</h2>
    <dl class="specs">
      <div><dt>النوع</dt><dd>${esc(req.typeLabel || req.type)}</dd></div>
      <div><dt>الأبعاد</dt><dd>${req.dims.l} × ${req.dims.w} × ${req.dims.h} سم</dd></div>
      <div><dt>الاستانلس</dt><dd>${esc(req.steel)}</dd></div>
      <div><dt>التشطيب</dt><dd>${esc(FINISHES.find(([v]) => v === req.finish)?.[1] || req.finish)}</dd></div>
      <div><dt>الموبايل</dt><dd class="ltr">${esc(req.customer.phone)}</dd></div>
      <div><dt>التاريخ</dt><dd>${fmtDate(req.createdAt)}</dd></div>
    </dl>
    ${req.notes ? `<p class="muted small">ملاحظاتك: ${esc(req.notes)}</p>` : ''}
    ${req.sketch ? `<img class="thanks__sketch" src="${req.sketch}" alt="رسمة المكان">` : ''}
  </div>
</div>
<p class="muted small">احتفظ بالكود ${esc(req.code)} — تقدر تتابع بيه من «طلباتي».</p>`;

  root.querySelector('#acceptQuote')?.addEventListener('click', async () => {
    await api.setCustomStatus(req.code, 'accepted', 'العميل وافق على عرض السعر');
    toast('تم — الورشة هتتواصل معاك للعربون');
    location.reload();
  });
}
