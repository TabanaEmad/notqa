/* إتمام الطلب — عربون + تأكيد أدمن. الكارت معطّل «قريبًا» */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf, toast, fileToSmallDataUrl } from '../util.js';
import { picture, emptyState, field } from '../components.js';
import { selectionSummary } from '../actions.js';

export const title = 'إتمام الطلب — الشرشابي للاستالس';

export async function render() {
  const items = api.cart.read();
  if (!items.length) {
    return `<div class="container page">${emptyState('مفيش حاجة للطلب', 'السلة فاضية — اختار قطعة الأول.', '<a class="btn btn--solid" href="#/shop">المنتجات</a>')}</div>`;
  }
  const zones = await api.zones();
  const zoneId = localStorage.getItem('sh_zone') || zones[0].id;
  const totals = await api.priceCart(items, zoneId);

  return `<div class="container page checkout">
  <header class="page__head"><p class="kicker">آخر خطوة</p><h1 class="page__title">بيانات الطلب</h1></header>
  <form class="checkout__grid" id="checkoutForm" novalidate>
    <div class="checkout__form">
      <fieldset class="card-panel">
        <legend>بيانات التسليم</legend>
        <div class="grid2">
          ${field('الاسم', 'name', { required: true, placeholder: 'اسمك بالكامل' })}
          ${field('الموبايل', 'phone', { required: true, type: 'tel', placeholder: '01xxxxxxxxx', hint: 'رقم مصري — عليه هنكلمك لتأكيد الطلب' })}
        </div>
        ${field('المحافظة', 'zone', { required: true, options: zones.map((z) => ({ value: z.id, label: `${z.name} — ${money(z.fee)}` })), value: zoneId })}
        ${field('العنوان بالتفصيل', 'address', { required: true, placeholder: 'الشارع، رقم العمارة، الدور، علامة مميزة' })}
        ${field('ملاحظات للورشة (اختياري)', 'notes', { placeholder: 'مثال: العمارة فيها أصانصير واسع / الدور أرضي' })}
      </fieldset>

      <fieldset class="card-panel">
        <legend>طريقة دفع العربون</legend>
        <div class="payopts">
          <label class="payopt">
            <input type="radio" name="method" value="vodafone" checked>
            <span class="payopt__body"><b>فودافون كاش</b><small>تحويل من المحفظة على ${config.payments.vodafone.value}</small></span>
          </label>
          <label class="payopt">
            <input type="radio" name="method" value="instapay">
            <span class="payopt__body"><b>إنستاباي</b><small>تحويل لحظي على ${config.payments.instapay.value}</small></span>
          </label>
          <label class="payopt payopt--soon" aria-disabled="true">
            <input type="radio" name="method" value="card" disabled>
            <span class="payopt__body"><b>فيزا / ماستركارد <em class="tag-soon">قريبًا</em></b><small>${config.payments.card.note}</small></span>
          </label>
        </div>
        <p class="paynote">المبلغ المطلوب دلوقتي <b>${money(totals.deposit)}</b> عربون (${Math.round(totals.depositRate * 100)}٪)، والباقي ${money(totals.remaining)} عند التسليم.</p>
        <p class="paynote paynote--warn">بيانات التحويل دي تجريبية في النسخة الحالية — بتتظبط من الإعدادات قبل الإطلاق. متحوّلش فلوس على الأرقام دي.</p>

        <div class="proof" id="proofBox">
          <div class="grid2">
            ${field('رقم عملية التحويل', 'ref', { placeholder: 'الرقم اللي ظهر في إيصال التحويل', hint: 'الرقم ده مقفول على طلب واحد — لو اتستخدم تاني بيتحوّل للمراجعة' })}
            <label class="field">
              <span class="field__lbl">صورة التحويل (اختياري)</span>
              <input type="file" name="proof" accept="image/*" id="proofFile">
              <span class="field__hint">بتتصغّر على الجهاز — مش بتطلع من المتصفح في النسخة دي</span>
            </label>
          </div>
          <div class="proof__preview" id="proofPreview" hidden></div>
        </div>
        <p class="paynote">مش هتعرف تحوّل دلوقتي؟ سجّل الطلب عادي وهيقع في «بانتظار العربون»، وتقدر تكمّل التحويل بعدين من صفحة الطلب.</p>
      </fieldset>
    </div>

    <aside class="checkout__sum">
      <div class="sumcard">
        <h2 class="sumcard__title">الطلب</h2>
        <ul class="mini-items">
          ${items
            .map(
              (it) => `<li>
<span class="mini-items__img">${picture(it.image, { sizes: '64px', alt: it.name })}</span>
<span class="mini-items__t"><b>${esc(it.name)}</b><small>${esc(selectionSummary(it))}</small><small>الكمية: ${it.qty}</small></span>
<span class="mini-items__p">${money(it.unit * it.qty)}</span>
</li>`
            )
            .join('')}
        </ul>
        <dl class="sumcard__rows" id="sumRows">
          <div><dt>الإجمالي قبل التوصيل</dt><dd>${money(totals.subtotal)}</dd></div>
          <div><dt>التوصيل</dt><dd>${money(totals.delivery)}</dd></div>
          <div class="sumcard__total"><dt>الإجمالي</dt><dd>${money(totals.total)}</dd></div>
          <div class="sumcard__dep"><dt>العربون الآن</dt><dd>${money(totals.deposit)}</dd></div>
          <div><dt>الباقي عند التسليم</dt><dd>${money(totals.remaining)}</dd></div>
        </dl>
        <button class="btn btn--solid btn--block" type="submit">تأكيد الطلب</button>
        <p class="sumcard__note">بالضغط على «تأكيد الطلب» بتوافق على سياسة الإرجاع: ${config.returns.readyDays} يوم للجاهز، والمقاس الخاص مش بيرجع بعد بدء التصنيع إلا لو فيه عيب.</p>
      </div>
    </aside>
  </form>
</div>`;
}

export function mount(root) {
  const form = root.querySelector('#checkoutForm');
  if (!form) return; // السلة فاضية
  const proofFile = root.querySelector('#proofFile');
  const preview = root.querySelector('#proofPreview');
  let proofData = null;

  proofFile?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      proofData = await fileToSmallDataUrl(f, 800, 0.7);
      preview.hidden = false;
      preview.innerHTML = `<img src="${proofData}" alt="صورة التحويل" width="120" height="120"><span>تم تجهيز الصورة</span>`;
    } catch {
      toast('مش قادر أقرا الصورة دي', 'warn');
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const name = (data.get('name') || '').toString().trim();
    const phone = (data.get('phone') || '').toString().replace(/\s/g, '');
    const address = (data.get('address') || '').toString().trim();
    const zoneId = data.get('zone');
    const method = data.get('method');
    const ref = (data.get('ref') || '').toString().trim();

    const errors = [];
    if (name.length < 3) errors.push('اكتب الاسم');
    if (!/^01[0-9]{9}$/.test(phone)) errors.push('رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01');
    if (address.length < 10) errors.push('اكتب العنوان بالتفصيل');
    if (errors.length) {
      toast(errors[0], 'warn');
      return;
    }

    const items = api.cart.read();
    const totals = await api.priceCart(items, zoneId);
    const hasProof = !!(ref || proofData);

    const order = await api.createOrder({
      customer: { name, phone, zoneId, address, notes: (data.get('notes') || '').toString().trim() },
      items: items.map((it) => ({
        productId: it.productId,
        slug: it.slug,
        name: it.name,
        image: it.image,
        selection: it.selection,
        qty: it.qty,
        unit: it.unit,
        lines: it.lines,
      })),
      subtotal: totals.subtotal,
      delivery: totals.delivery,
      total: totals.total,
      deposit: totals.deposit,
      zoneId,
      method,
      payment: hasProof ? { ref, proof: proofData } : null,
    });

    api.cart.clear();
    toast('الطلب اتسجل');
    location.hash = `#/order/${order.code}`;
  });
}
