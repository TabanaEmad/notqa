/* طلباتي — كل الطلبات المسجلة على الجهاز */

import { api } from '../api.js';
import { esc, money, nf, fmtDate } from '../util.js';
import { statusPill, emptyState } from '../components.js';

export const title = 'طلباتي — الشرشابي للاستالس';

export async function render() {
  const [orders, customs] = await Promise.all([api.listOrders(), api.listCustomRequests()]);
  return `<div class="container page">
  <header class="page__head"><p class="kicker">حسابك</p><h1 class="page__title">طلباتي</h1>
  <p class="page__sub">في النسخة التجريبية دي الطلبات محفوظة على الجهاز اللي بتفتح منه — بعد ربط الحساب هتتزامن مع رقم موبايلك.</p></header>

  <h2 class="mini-title">طلبات شراء</h2>
  ${
    orders.length
      ? `<ul class="orderlist">
    ${orders
      .map(
        (o) => `<li><a href="#/order/${o.code}">
      <span class="orderlist__code">${esc(o.code)}</span>
      <span class="orderlist__items">${nf(o.items.length)} قطعة · ${money(o.total)}</span>
      <span class="orderlist__date">${fmtDate(o.createdAt)}</span>
      ${statusPill(o.status)}
    </a></li>`
      )
      .join('')}
  </ul>`
      : emptyState('مفيش طلبات لسه', 'أول ما تعمل طلب هيظهر هنا بحالته.', '<a class="btn btn--ghost" href="#/shop">المنتجات</a>')
  }

  <h2 class="mini-title" style="margin-top:2.5rem">طلبات مقاس خاص</h2>
  ${
    customs.length
      ? `<ul class="orderlist">
    ${customs
      .map(
        (c) => `<li><a href="#/custom/success?code=${c.code}">
      <span class="orderlist__code">${esc(c.code)}</span>
      <span class="orderlist__items">${esc(c.typeLabel || c.type)} · ${c.dims.l}×${c.dims.w}×${c.dims.h} سم</span>
      <span class="orderlist__date">${fmtDate(c.createdAt)}</span>
      ${statusPill(c.status)}
    </a></li>`
      )
      .join('')}
  </ul>`
      : emptyState('مفيش طلبات مقاس', 'لو عندك مكان مش قياسي، ابعت المقاسات للورشة.', '<a class="btn btn--ghost" href="#/custom">طلب مقاس</a>')
  }
</div>`;
}
