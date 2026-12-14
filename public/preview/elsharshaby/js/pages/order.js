/* صفحة الطلب — الحالة والمدفوعات */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf, fmtDate, fmtTime, toast } from '../util.js';
import { picture, statusPill, emptyState, field } from '../components.js';
import { selectionSummary } from '../actions.js';
import { reveal } from '../motion.js';

export const title = 'طلبك — الشرشابي للاستالس';

export async function render(params) {
  const order = await api.getOrder(params.code);
  if (!order) {
    return `<div class="container page">${emptyState('الطلب مش موجود', 'اتأكد من رقم الطلب — بيبدأ بـ SH-.', '<a class="btn btn--ghost" href="#/orders">طلباتي</a>')}</div>`;
  }
  const zones = await api.zones();
  const zone = zones.find((z) => z.id === order.zoneId);
  const flow = config.orderFlow;
  const currentIdx = Math.max(0, flow.findIndex((f) => f.id === order.status));
  const unpaid = order.status === 'awaiting_deposit' || order.status === 'review';
  const methodLabel = order.method === 'vodafone' ? config.payments.vodafone.label : config.payments.instapay.label;

  return `<div class="container page order">
  <header class="page__head">
    <p class="kicker">طلب رقم</p>
    <h1 class="page__title">${esc(order.code)} ${statusPill(order.status)}</h1>
    <p class="page__sub">اتسجل ${fmtDate(order.createdAt)} — ${fmtTime(order.createdAt)}</p>
  </header>

  <div class="order__grid">
    <div class="order__main">
      <section class="card-panel">
        <h2 class="mini-title">مراحل الطلب</h2>
        <ol class="timeline">
          ${flow
            .map(
              (f, i) => `<li class="tl ${i < currentIdx ? 'is-done' : ''} ${i === currentIdx ? 'is-now' : ''}">
<span class="tl__dot"></span>
<span class="tl__lbl">${f.label}</span>
${i === currentIdx ? '<span class="tl__now">دلوقتي</span>' : ''}
</li>`
            )
            .join('')}
        </ol>
        <ul class="timeline-log">
          ${order.timeline
            .slice()
            .reverse()
            .map((t) => `<li><time>${fmtDate(t.at)} · ${fmtTime(t.at)}</time><span>${esc(t.note || '')}</span></li>`)
            .join('')}
        </ul>
      </section>

      <section class="card-panel">
        <h2 class="mini-title">القطع</h2>
        <ul class="mini-items">
          ${order.items
            .map(
              (it) => `<li>
<span class="mini-items__img">${picture(it.image, { sizes: '64px', alt: it.name })}</span>
<span class="mini-items__t"><b><a href="#/p/${it.slug}">${esc(it.name)}</a></b><small>${esc(selectionSummary(it))}</small><small>الكمية: ${it.qty}</small></span>
<span class="mini-items__p">${money(it.unit * it.qty)}</span>
</li>`
            )
            .join('')}
        </ul>
      </section>

      ${
        unpaid
          ? `<section class="card-panel" id="payPanel">
        <h2 class="mini-title">تحويل العربون</h2>
        <p>حوّل <b>${money(order.deposit)}</b> على ${methodLabel}:
          <b class="ltr">${esc(order.method === 'vodafone' ? config.payments.vodafone.value : config.payments.instapay.value)}</b>
          ${(order.method === 'vodafone' ? config.payments.vodafone.provisional : config.payments.instapay.provisional) ? '<em class="muted">(بيانات تجريبية)</em>' : ''}
        </p>
        <p class="muted">بعد التحويل اكتب رقم العملية تحت. الأدمن بيراجع ويأكد، وبعدها الطلب بيدخل التصنيع.</p>
        <form id="payForm" class="payform">
          ${field('رقم عملية التحويل', 'ref', { placeholder: 'الرقم من إيصال التحويل', required: true })}
          <button class="btn btn--solid" type="submit">أنا حوّلت — ابعت للمراجعة</button>
        </form>
      </section>`
          : ''
      }
    </div>

    <aside class="order__sum">
      <div class="sumcard">
        <h2 class="sumcard__title">الحساب</h2>
        <dl class="sumcard__rows">
          <div><dt>الإجمالي قبل التوصيل</dt><dd>${money(order.subtotal)}</dd></div>
          <div><dt>التوصيل${zone ? ` — ${esc(zone.name)}` : ''}</dt><dd>${money(order.delivery)}</dd></div>
          <div class="sumcard__total"><dt>الإجمالي</dt><dd>${money(order.total)}</dd></div>
          <div class="sumcard__dep"><dt>العربون المطلوب</dt><dd>${money(order.deposit)}</dd></div>
          <div><dt>المدفوع</dt><dd>${money(order.paid)}</dd></div>
          <div class="sumcard__total"><dt>الباقي</dt><dd>${money(order.total - order.paid)}</dd></div>
        </dl>
        <h3 class="mini-title">الدفعات</h3>
        <ul class="pays">
          ${
            order.payments.length
              ? order.payments
                  .map(
                    (p) => `<li><span>${esc(p.kind === 'deposit' ? 'عربون' : 'باقي')} · ${p.method === 'vodafone' ? 'فودافون كاش' : 'إنستاباي'}</span><b>${money(p.amount)}</b><em class="${p.confirmed ? 'ok' : 'warn'}">${p.confirmed ? 'مؤكد' : 'مستني تأكيد'}</em></li>`
                  )
                  .join('')
              : '<li class="muted">مفيش دفعات مسجلة لسه</li>'
          }
        </ul>
        <h3 class="mini-title">التسليم</h3>
        <p class="muted small">${esc(order.customer.name)} · ${esc(order.customer.phone)}<br>${esc(order.customer.address)}${zone ? `<br>${esc(zone.name)}` : ''}</p>
      </div>
      <a class="btn btn--ghost btn--block" href="#/orders">كل طلباتي</a>
    </aside>
  </div>
</div>`;
}

export function mount(root, params) {
  const form = root.querySelector('#payForm');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ref = form.querySelector('[name="ref"]').value.trim();
    if (!ref) return toast('اكتب رقم العملية', 'warn');
    const order = await api.getOrder(params.code);
    await api.addPayment(params.code, { amount: 0, kind: 'deposit', method: order.method, ref, confirm: false });
    await api.setOrderStatus(params.code, 'review', 'العميل بعت رقم عملية التحويل');
    toast('وصل — مستني تأكيد الأدمن');
    location.hash = '#/order/' + params.code;
    location.reload();
  });
  reveal(root);
}
