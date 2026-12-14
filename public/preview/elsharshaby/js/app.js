/* الراوتر والهيكل العام */

import * as home from './pages/home.js';
import * as shop from './pages/shop.js';
import * as product from './pages/product.js';
import * as cart from './pages/cart.js';
import * as checkout from './pages/checkout.js';
import * as custom from './pages/custom.js';
import * as order from './pages/order.js';
import * as orders from './pages/orders.js';
import * as admin from './pages/admin.js';
import { api } from './api.js';
import { reveal, scrollProgress, transition } from './motion.js';
import { esc } from './util.js';

const routes = [
  { re: /^\/$/, page: home, nav: 'home' },
  { re: /^\/shop$/, page: shop, nav: 'shop' },
  { re: /^\/p\/([^/]+)$/, page: product, keys: ['slug'], nav: 'shop' },
  { re: /^\/cart$/, page: cart, nav: 'cart' },
  { re: /^\/checkout$/, page: checkout },
  { re: /^\/custom(?:\/(success))?$/, page: custom, keys: ['sub'], nav: 'custom' },
  { re: /^\/orders$/, page: orders },
  { re: /^\/order\/([^/]+)$/, page: order, keys: ['code'] },
  { re: /^\/admin$/, page: admin },
];

const view = document.querySelector('#view');
const hdr = document.querySelector('.hdr');
const badge = document.querySelector('[data-cart-count]');
let current = null;

function parseHash() {
  const raw = location.hash.slice(1) || '/';
  const [path, search = ''] = raw.split('?');
  return { path, search };
}

function setCartBadge() {
  const n = api.cart.count();
  if (badge) {
    badge.textContent = n ? n : '';
    badge.dataset.count = n;
  }
}

function notFound() {
  return `<div class="container page"><div class="empty"><h3>الصفحة مش موجودة</h3>
  <p>الرابط ده مش من المتجر.</p><a class="btn btn--solid" href="#/">الرئيسية</a></div></div>`;
}

async function render() {
  const { path, search } = parseHash();
  let match = null;
  const params = { search, path };

  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      match = r;
      r.keys?.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1] || '')));
      break;
    }
  }

  // روابط داخل الصفحة (#reviews) — من غير إعادة تحميل
  if (!path.startsWith('/')) {
    const el = document.getElementById(path);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
  }

  const page = match ? match.page : null;
  let html = '';
  try {
    html = page ? await page.render(params) : notFound();
  } catch (err) {
    console.error(err);
    html = `<div class="container page"><div class="empty"><h3>حصلت مشكلة</h3><p>${esc(err.message || '')}</p><a class="btn btn--ghost" href="#/">الرئيسية</a></div></div>`;
  }

  const apply = () => {
    view.innerHTML = html;
    document.title = page?.title || 'الشرشابي للاستالس';
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    page?.mount?.(view, params);
    reveal(view);
    hdr.classList.toggle('hdr--hero', path === '/' && window.scrollY < 40);
    hdr.classList.toggle('hdr--solid', !(path === '/' && window.scrollY < 40));
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('is-on', a.dataset.nav === match?.nav));
  };

  if (current === null) apply();
  else transition(apply);
  current = path;
}

/* هيدر: يتحول لخلفية صلبة مع السكرول */
let hdrTick = false;
function onScroll() {
  if (hdrTick) return;
  hdrTick = true;
  requestAnimationFrame(() => {
    const atTop = window.scrollY < 40;
    const isHome = (location.hash.slice(1) || '/').startsWith('/') && (location.hash.slice(1) || '/').split('?')[0] === '/';
    hdr.classList.toggle('hdr--hero', isHome && atTop);
    hdr.classList.toggle('hdr--solid', !(isHome && atTop));
    hdrTick = false;
  });
}

/* قايمة الموبايل */
function initMenu() {
  const menu = document.querySelector('.menu');
  const open = document.querySelector('[data-menu-open]');
  const close = document.querySelector('[data-menu-close]');
  const toggle = (on) => {
    menu.classList.toggle('is-open', on);
    document.body.style.overflow = on ? 'hidden' : '';
    open?.setAttribute('aria-expanded', String(on));
  };
  open?.addEventListener('click', () => toggle(true));
  close?.addEventListener('click', () => toggle(false));
  menu?.addEventListener('click', (e) => {
    if (e.target.closest('a')) toggle(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggle(false);
  });
}

/* التشغيل */
setCartBadge();
initMenu();
scrollProgress();
window.addEventListener('hashchange', render);
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('cart:change', setCartBadge);
render();
