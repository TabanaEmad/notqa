/* السلة — محفوظة على الجهاز */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf } from '../util.js';
import { picture, emptyState } from '../components.js';
import { selectionSummary } from '../actions.js';
import { reveal } from '../motion.js';

export const title = 'السلة — الشرشابي للاستالس';

export async function render() {
  const items = api.cart.read();
  if (!items.length) {
    return `<div class="container page">${emptyState('السلة فاضية', 'اختار قطعة من الكتالوج أو ابعت مقاسك للورشة.', '<a class="btn btn--solid" href="#/shop">اتفرج على المنتجات</a>')}</div>`;
  }
  const zones = await api.zones();
  const savedZone = localStorage.getItem('sh_zone') || zones[0]?.id || '';
  const totals = await api.priceCart(items, savedZone);

  return `<div class="container page cart">
  <header class="page__head"><p class="kicker">السلة</p><h1 class="page__title">${nf(totals.itemCount)} قطع</h1></header>
  <div class="cart__grid">
    <div class="cart__items" id="cartItems">
      ${items.map(cartLine).join('')}
    </div>
    <aside class="cart__sum" id="cartSum">
      ${summaryMarkup(totals, zones, savedZone)}
    </aside>
  </div>
</div>`;
}

function cartLine(it) {
  return `<article class="cartline" data-id="${it.id}">
  <a class="cartline__img" href="#/p/${it.slug}">${picture(it.image, { sizes: '120px', alt: it.name })}</a>
  <div class="cartline__main">
    <h3><a href="#/p/${it.slug}">${esc(it.name)}</a></h3>
    <p class="cartline__opts">${esc(selectionSummary(it))}</p>
    <div class="cartline__ctrl">
      <div class="qty qty--sm" data-qty>
        <button type="button" class="qty__btn" data-step="-1" aria-label="تقليل">−</button>
        <input class="qty__in" type="number" value="${it.qty}" min="1" max="20" aria-label="الكمية">
        <button type="button" class="qty__btn" data-step="1" aria-label="زيادة">+</button>
      </div>
      <button type="button" class="linkbtn" data-remove>شيل</button>
    </div>
  </div>
  <div class="cartline__price">${money(it.unit * it.qty)}<small>${money(it.unit)} للقطعة</small></div>
</article>`;
}

function summaryMarkup(totals, zones, zoneId) {
  return `<div class="sumcard">
  <h2 class="sumcard__title">ملخص الطلب</h2>
  <label class="delivery delivery--sum">
    <span class="opt__label">التوصيل لمحافظة</span>
    <select id="cartZone">
      ${zones.map((z) => `<option value="${z.id}" ${z.id === zoneId ? 'selected' : ''}>${esc(z.name)} — ${money(z.fee)}</option>`).join('')}
    </select>
    <span class="delivery__est">${totals.zone ? `${totals.zone.install ? 'التركيب متاح في المنطقة دي' : 'التركيب مش متاح — التوصيل بس'} · التوصيل تقديري وبيتأكد قبل التصنيع للقطع الكبيرة` : ''}</span>
  </label>
  <dl class="sumcard__rows">
    <div><dt>الإجمالي قبل التوصيل</dt><dd>${money(totals.subtotal)}</dd></div>
    <div><dt>التوصيل</dt><dd>${money(totals.delivery)}</dd></div>
    <div class="sumcard__total"><dt>الإجمالي</dt><dd>${money(totals.total)}</dd></div>
    <div class="sumcard__dep"><dt>العربون الآن (${Math.round(totals.depositRate * 100)}٪)</dt><dd>${money(totals.deposit)}</dd></div>
    <div><dt>الباقي عند التسليم</dt><dd>${money(totals.remaining)}</dd></div>
  </dl>
  <a class="btn btn--solid btn--block" href="#/checkout">كمّل الطلب</a>
  <p class="sumcard__note">مفيش دفع أونلاين هنا. بتحوّل العربون بفودافون كاش أو إنستاباي، والأدمن بيتأكد إن الفلوس وصلت قبل التصنيع.</p>
</div>`;
}

export function mount(root) {
  const itemsBox = root.querySelector('#cartItems');
  const sumBox = root.querySelector('#cartSum');
  if (!itemsBox || !sumBox) return; // السلة فاضية

  async function refresh() {
    const items = api.cart.read();
    if (!items.length) {
      location.hash = '#/cart';
      location.reload();
      return;
    }
    const zones = await api.zones();
    const zoneId = root.querySelector('#cartZone')?.value || zones[0].id;
    localStorage.setItem('sh_zone', zoneId);
    const totals = await api.priceCart(items, zoneId);
    itemsBox.innerHTML = items.map(cartLine).join('');
    sumBox.innerHTML = summaryMarkup(totals, zones, zoneId);
  }

  itemsBox.addEventListener('click', (e) => {
    const line = e.target.closest('.cartline');
    if (!line) return;
    const id = line.dataset.id;
    const step = e.target.closest('[data-step]');
    if (step) {
      const input = line.querySelector('.qty__in');
      const next = Math.max(1, Math.min(20, Number(input.value) + Number(step.dataset.step)));
      api.cart.setQty(id, next);
      refresh();
      return;
    }
    if (e.target.closest('[data-remove]')) {
      api.cart.remove(id);
      refresh();
    }
  });

  itemsBox.addEventListener('change', (e) => {
    const line = e.target.closest('.cartline');
    if (!line || !e.target.classList.contains('qty__in')) return;
    api.cart.setQty(line.dataset.id, Number(e.target.value) || 1);
    refresh();
  });

  root.addEventListener('change', (e) => {
    if (e.target.id === 'cartZone') refresh();
  });

  reveal(root);
}
