/* صفحة المنتجات — بحث وفلترة وترتيب */

import { api } from '../api.js';
import { esc, nf } from '../util.js';
import { productCard, emptyState } from '../components.js';
import { reveal } from '../motion.js';

export const title = 'المنتجات — الشرشابي للاستالس';

const FINISHES = [
  ['', 'كل التشطيبات'],
  ['brushed', 'مصنفر'],
  ['mirror', 'مرآة'],
  ['black', 'أسود مطفي'],
  ['gold', 'ذهبي PVD'],
];

export function parseParams(search) {
  const q = new URLSearchParams(search);
  return {
    q: q.get('q') || '',
    cat: q.get('cat') || '',
    finish: q.get('finish') || '',
    steel: q.get('steel') || '',
    sort: q.get('sort') || 'featured',
    offer: q.get('offer') === '1',
  };
}

export async function render(params = {}) {
  const f = parseParams(params.search || '');
  const [cats, list] = await Promise.all([api.categories(), api.listProducts(f)]);
  return `
<div class="container page">
  <header class="page__head">
    <p class="kicker">الكتالوج</p>
    <h1 class="page__title">${f.cat ? esc(cats.find((c) => c.id === f.cat)?.name || 'المنتجات') : f.offer ? 'قطع عرض الإطلاق' : 'كل المنتجات'}</h1>
    <p class="page__sub">كل قطعة بتتصنع بمقاس وخامة وتشطيب. الخيارات اللي مش متاحة في الوقت الحالي مش بتظهر أصلًا.</p>
  </header>

  <div class="filters">
    <div class="filters__search">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
      <input id="q" type="search" placeholder="دوّر باسم القطعة أو الخامة…" value="${esc(f.q)}" aria-label="بحث">
    </div>
    <div class="filters__chips" role="tablist" aria-label="التصنيفات">
      <a class="chip ${!f.cat ? 'is-on' : ''}" href="#/shop${f.offer ? '?offer=1' : ''}">الكل</a>
      ${cats.map((c) => `<a class="chip ${f.cat === c.id ? 'is-on' : ''}" href="#/shop?cat=${c.id}${f.offer ? '&offer=1' : ''}">${esc(c.name)}</a>`).join('')}
    </div>
    <div class="filters__row">
      <label class="sel">
        <span>التشطيب</span>
        <select id="finish">
          ${FINISHES.map(([v, l]) => `<option value="${v}" ${f.finish === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </label>
      <label class="sel">
        <span>الاستانلس</span>
        <select id="steel">
          <option value="">الكل</option>
          <option value="201" ${f.steel === '201' ? 'selected' : ''}>201</option>
          <option value="304" ${f.steel === '304' ? 'selected' : ''}>304</option>
        </select>
      </label>
      <label class="sel">
        <span>الترتيب</span>
        <select id="sort">
          <option value="featured" ${f.sort === 'featured' ? 'selected' : ''}>المختار</option>
          <option value="price-asc" ${f.sort === 'price-asc' ? 'selected' : ''}>الأرخص</option>
          <option value="price-desc" ${f.sort === 'price-desc' ? 'selected' : ''}>الأغلى</option>
          <option value="rating" ${f.sort === 'rating' ? 'selected' : ''}>الأعلى تقييم</option>
        </select>
      </label>
      <label class="switch">
        <input type="checkbox" id="offer" ${f.offer ? 'checked' : ''}>
        <span>عرض الإطلاق بس</span>
      </label>
    </div>
  </div>

  <p class="result-count" id="count">${nf(list.length)} قطعة</p>
  <div class="grid grid--products" id="grid">
    ${list.length ? list.map((p, i) => productCard(p, i)).join('') : emptyState('مفيش نتائج مطابقة', 'جرّب تشيل فلتر أو تدوّر باسم تاني.', '<a class="btn btn--ghost" href="#/shop">امسح الفلاتر</a>')}
  </div>
</div>`;
}

export function mount(root, params = {}) {
  const state = parseParams(params.search || '');
  const grid = root.querySelector('#grid');
  const count = root.querySelector('#count');
  let timer = null;

  async function refresh(patch = {}) {
    Object.assign(state, patch);
    const list = await api.listProducts(state);
    grid.innerHTML = list.length
      ? list.map((p, i) => productCard(p, i)).join('')
      : emptyState('مفيش نتائج مطابقة', 'جرّب تشيل فلتر أو تدوّر باسم تاني.', '<a class="btn btn--ghost" href="#/shop">امسح الفلاتر</a>');
    count.textContent = `${nf(list.length)} قطعة`;
    reveal(grid);
    // تحديث الرابط من غير ما نعيد تحميل الصفحة
    const qs = new URLSearchParams();
    Object.entries(state).forEach(([k, v]) => {
      if (v && !(k === 'sort' && v === 'featured')) qs.set(k, k === 'offer' ? '1' : v);
    });
    history.replaceState(null, '', `#/shop${qs.toString() ? '?' + qs : ''}`);
  }

  root.querySelector('#q')?.addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh({ q: e.target.value }), 220);
  });
  ['finish', 'steel', 'sort'].forEach((id) =>
    root.querySelector(`#${id}`)?.addEventListener('change', (e) => refresh({ [id]: e.target.value }))
  );
  root.querySelector('#offer')?.addEventListener('change', (e) => refresh({ offer: e.target.checked }));
}
