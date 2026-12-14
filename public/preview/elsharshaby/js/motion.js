/* الحركة — قليلة وقوية، وبتحترم إعداد «تقليل الحركة» */

const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');

export const reduced = () => REDUCED.matches;

let io = null;

/** ظهور الأقسام مع السكرول — IntersectionObserver واحد لكل الصفحة */
export function reveal(root = document) {
  const items = root.querySelectorAll('.reveal:not(.is-visible)');
  if (!items.length) return;
  if (reduced()) {
    items.forEach((el) => el.classList.add('is-visible'));
    return;
  }
  if (!io) {
    io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            io.unobserve(e.target);
          }
        });
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.08 }
    );
  }
  items.forEach((el) => io.observe(el));
}

/** بارالاكس خفيف لصورة الهيرو — transform بس، مش layout */
let ticking = false;
export function parallax() {
  const media = document.querySelector('[data-parallax]');
  if (!media || reduced()) return;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = Math.min(window.scrollY, window.innerHeight);
      media.style.transform = `translate3d(0, ${y * 0.16}px, 0) scale(1.04)`;
      ticking = false;
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

/** شريط تقدّم السكرول في الهيدر */
export function scrollProgress() {
  const bar = document.querySelector('[data-progress]');
  if (!bar) return;
  let t = false;
  const upd = () => {
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, h.scrollTop / max) : 0})`;
    t = false;
  };
  window.addEventListener(
    'scroll',
    () => {
      if (!t) {
        t = true;
        requestAnimationFrame(upd);
      }
    },
    { passive: true }
  );
  upd();
}

/** عدّاد تنازلي حقيقي لتاريخ ثابت */
export function countdown(el, endsAt, onDone) {
  if (!el) return () => {};
  const end = new Date(endsAt).getTime();
  let timer = null;
  const set = (node, val) => {
    const txt = String(val).padStart(2, '0');
    if (node.textContent !== txt) {
      node.textContent = txt;
      if (!reduced()) {
        node.classList.remove('tick');
        void node.offsetWidth;
        node.classList.add('tick');
      }
    }
  };
  const parts = {
    d: el.querySelector('[data-cd="d"]'),
    h: el.querySelector('[data-cd="h"]'),
    m: el.querySelector('[data-cd="m"]'),
    s: el.querySelector('[data-cd="s"]'),
  };
  const step = () => {
    const left = end - Date.now();
    if (left <= 0) {
      el.classList.add('is-over');
      clearInterval(timer);
      onDone?.();
      return;
    }
    const d = Math.floor(left / 864e5);
    const h = Math.floor((left / 36e5) % 24);
    const m = Math.floor((left / 6e4) % 60);
    const s = Math.floor((left / 1e3) % 60);
    if (parts.d) set(parts.d, d);
    if (parts.h) set(parts.h, h);
    if (parts.m) set(parts.m, m);
    if (parts.s) set(parts.s, s);
  };
  step();
  timer = setInterval(step, 1000);
  return () => clearInterval(timer);
}

/** منتج بيطير للسلة */
export function flyToCart(fromEl) {
  const target = document.querySelector('[data-cart-btn]');
  if (!target || !fromEl || reduced()) return;
  const a = fromEl.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const dot = document.createElement('span');
  dot.className = 'fly-dot';
  dot.style.cssText = `left:${a.left + a.width / 2}px;top:${a.top + a.height / 2}px`;
  document.body.appendChild(dot);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  dot
    .animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 90}px) scale(.9)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(.25)`, opacity: 0.2 },
      ],
      { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)' }
    )
    .onfinish = () => dot.remove();
}

export function bumpCart() {
  const btn = document.querySelector('[data-cart-btn]');
  if (!btn || reduced()) return;
  btn.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }],
    { duration: 340, easing: 'ease-out' }
  );
}

/** انتقال بين الصفحات — View Transitions لو متاحة */
export function transition(fn) {
  if (document.startViewTransition && !reduced()) {
    try {
      const vt = document.startViewTransition(fn);
      vt?.finished?.catch(() => {});
      vt?.updateCallbackDone?.catch(() => {});
    } catch {
      fn();
    }
  } else {
    fn();
    const view = document.querySelector('#view');
    if (view && !reduced()) {
      view.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], {
        duration: 320,
        easing: 'cubic-bezier(.2,.7,.2,1)',
      });
    }
  }
}

/** حركة دخول الهيرو — مرة واحدة عند التحميل */
export function heroIntro(root = document) {
  const hero = root.querySelector('.hero');
  if (!hero) return;
  requestAnimationFrame(() => requestAnimationFrame(() => hero.classList.add('is-in')));
}
