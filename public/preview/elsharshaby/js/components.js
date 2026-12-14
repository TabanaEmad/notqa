/* مكوّنات الواجهة المشتركة */

import { IMG } from './images.js';
import { esc, money, nf } from './util.js';
import { config } from './config.js';

const BASE = 'assets/img/';

const WIDTHS = { wide: [800, 1600], sq: [400, 800, 1200], portrait: [400, 800] };

/** <picture> بمقاسات AVIF/WebP + أبعاد ثابتة (مفيش انزياح تصميم) */
export function picture(name, { sizes = '100vw', cls = '', eager = false, alt = '', alt2 = null } = {}) {
  const m = IMG[name];
  if (!m) return '';
  const widths = WIDTHS[m.kind] || WIDTHS.sq;
  const set = (ext) => widths.map((w) => `${BASE}${name}-${w}.${ext} ${w}w`).join(', ');
  const fallback = `${BASE}${name}-${widths[Math.min(1, widths.length - 1)]}.webp`;
  return `<picture class="${cls}">
<source type="image/avif" srcset="${set('avif')}" sizes="${sizes}">
<source type="image/webp" srcset="${set('webp')}" sizes="${sizes}">
<img src="${fallback}" alt="${esc(alt)}" width="${m.w}" height="${m.h}"
 ${eager ? 'fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"'}
 style="background:${m.color}">
</picture>`;
}

/** نجوم — نص بدل SVG (أخف) */
export function stars(rating = 0, { count = null, size = 'sm' } = {}) {
  const pctVal = Math.max(0, Math.min(100, (rating / 5) * 100));
  return `<span class="stars stars--${size}" aria-label="التقييم ${rating} من 5">
<span class="stars__row"><span class="stars__bg">★★★★★</span><span class="stars__fg" style="width:${pctVal}%">★★★★★</span></span>
${count !== null ? `<span class="stars__count">${nf(count)} تقييم</span>` : ''}</span>`;
}

/** سعر الكارت — السعر العادي مسجّل جنب سعر العرض */
export function priceHtml(p, { big = false } = {}) {
  const offer = p.inOffer;
  const now = offer ? p.offerPrice : p.regularPrice;
  const was = offer ? p.regularPrice : null;
  const off = offer ? Math.round((1 - p.offerPrice / p.regularPrice) * 100) : 0;
  return `<div class="price ${big ? 'price--big' : ''}">
<span class="price__now">${money(now)}</span>
${was ? `<span class="price__was">${money(was)}</span><span class="price__off">-${off}%</span>` : ''}
</div>`;
}

const CAT_NAME = { dining: 'سفرة', tables: 'طرابيزات', mirrors: 'مرايات', units: 'وحدات ورفوف' };

export function productCard(p, i = 0) {
  return `<article class="card reveal" style="--d:${Math.min(i, 5) * 60}ms">
<a class="card__media" href="#/p/${p.slug}" aria-label="${esc(p.name)}">
${picture(p.images[0], { sizes: '(max-width:720px) 46vw, 30vw', alt: p.name })}
${p.inOffer ? '<span class="card__badge">عرض الإطلاق</span>' : ''}
${p.availability === 'made' ? '<span class="card__made">تصنيع على الطلب</span>' : ''}
</a>
<div class="card__body">
<span class="card__cat">${CAT_NAME[p.category] || ''}</span>
<h3 class="card__title"><a href="#/p/${p.slug}">${esc(p.name)}</a></h3>
<p class="card__tag">${esc(p.tagline)}</p>
<div class="card__meta">${stars(p.rating, { count: p.reviewCount })}</div>
${priceHtml(p)}
</div>
</article>`;
}

/** ماركب العدّاد — بيتحرّك من motion.countdown */
export function countdownHtml(cls = '') {
  const cell = (k, label) => `<div class="cd__cell"><span class="cd__num" data-cd="${k}">00</span><span class="cd__lbl">${label}</span></div>`;
  return `<div class="cd ${cls}" data-countdown="${config.offer.endsAt}">
${cell('d', 'يوم')}${cell('h', 'ساعة')}${cell('m', 'دقيقة')}${cell('s', 'ثانية')}
</div>`;
}

const STATUS_LABEL = {
  awaiting_deposit: 'بانتظار العربون',
  review: 'تحت المراجعة',
  production: 'داخل التصنيع',
  ready: 'جاهز للتسليم',
  shipping: 'خرج للتوصيل',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
  new: 'جديد — مستني مراجعة',
  quoted: 'اتبعثله عرض سعر',
  accepted: 'قبل العرض',
  declined: 'رفض العرض',
  closed: 'مقفول',
};

export const statusLabel = (s) => STATUS_LABEL[s] || s;

export function statusPill(status) {
  const tone =
    { review: 'warn', awaiting_deposit: 'warn', production: 'info', ready: 'info', shipping: 'info', delivered: 'ok', cancelled: 'muted', new: 'warn', quoted: 'info', accepted: 'ok', declined: 'muted', closed: 'muted' }[status] || 'muted';
  return `<span class="pill pill--${tone}">${statusLabel(status)}</span>`;
}

export function emptyState(title, text, cta = '') {
  return `<div class="empty">
<div class="empty__art" aria-hidden="true">
<svg viewBox="0 0 120 90" width="120" height="90" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 34h92v10a46 46 0 0 1-46 46A46 46 0 0 1 14 44V34Z"/><path d="M40 34V22a20 20 0 0 1 40 0v12"/></svg>
</div>
<h3>${esc(title)}</h3><p>${esc(text)}</p>${cta}</div>`;
}

export function qtyStepper(qty, { attrs = '', min = 1, max = 20 } = {}) {
  return `<div class="qty" ${attrs}>
<button type="button" class="qty__btn" data-step="-1" aria-label="تقليل">−</button>
<input class="qty__in" type="number" inputmode="numeric" value="${qty}" min="${min}" max="${max}" aria-label="الكمية">
<button type="button" class="qty__btn" data-step="1" aria-label="زيادة">+</button>
</div>`;
}

export function field(label, name, { type = 'text', value = '', placeholder = '', required = false, hint = '', attrs = '', options = null } = {}) {
  const id = `f-${name}`;
  const control = options
    ? `<select id="${id}" name="${name}" ${attrs}>${options.map((o) => `<option value="${esc(o.value)}" ${o.value === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
    : `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required ? 'required' : ''} ${attrs}>`;
  return `<label class="field" for="${id}"><span class="field__lbl">${esc(label)}${required ? ' <i>*</i>' : ''}</span>${control}${hint ? `<span class="field__hint">${esc(hint)}</span>` : ''}</label>`;
}

export function soonButton(label, note) {
  return `<button type="button" class="btn btn--soon" disabled aria-disabled="true" title="لسه مش متاح">
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>
<span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span>
<span class="btn__soon-tag">قريبًا</span>
</button>`;
}
