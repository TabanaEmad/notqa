/* صفحة المنتج — زي أمازون بس أخف */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf, fmtDate } from '../util.js';
import { picture, stars, priceHtml, productCard, countdownHtml, emptyState } from '../components.js';
import { countdown, reveal, reduced } from '../motion.js';
import { addToCart } from '../actions.js';

const CAT_NAME = { dining: 'سفرة', tables: 'طرابيزات', mirrors: 'مرايات', units: 'وحدات ورفوف' };

function defaults(product) {
  const sel = {};
  product.options.forEach((g) => {
    const v = g.values.find((x) => !x.disabled);
    if (v) sel[g.key] = v.id;
  });
  return sel;
}

function priceMarkup(q) {
  if (q.priceOnRequest) {
    return `<div class="price price--big"><span class="price__now">السعر على الطلب</span></div>
<p class="price__note">المقاس الخاص بيتسعّر بعد مراجعة الورشة. ابعت الأبعاد وهتستلم عرض سعر خلال ${config.customQuoteWindow}.</p>`;
  }
  return `<div class="price price--big">
<span class="price__now">${money(q.unit)}</span>
${q.compareAt ? `<span class="price__was">${money(q.compareAt)}</span><span class="price__off">-${q.discountPct}%</span>` : ''}
</div>
${q.lines.length ? `<ul class="price__lines">${q.lines.map((l) => `<li><span>${esc(l.label)}</span><b>+${money(l.amount)}</b></li>`).join('')}</ul>` : ''}
${q.offerActive ? `<p class="price__offer">سعر العرض ساري لحد ${new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' }).format(new Date(config.offer.endsAt))} — وبعده بيرجع ${money(q.regularBase + q.deltaTotal)}.</p>` : ''}`;
}

export async function render(params) {
  const p = await api.getProduct(params.slug);
  if (!p) {
    return `<div class="container page">${emptyState('القطعة مش موجودة', 'يمكن الرابط قديم أو المنتج اتشال من الكتالوج.', '<a class="btn btn--ghost" href="#/shop">رجوع للمنتجات</a>')}</div>`;
  }
  const sel = defaults(p);
  const [quote, zones, reviews, related] = await Promise.all([
    api.quote(p.id, sel),
    api.zones(),
    api.reviews(p.id),
    api.listProducts({ category: p.category }),
  ]);
  const rel = related.filter((x) => x.id !== p.id).slice(0, 4);
  const visibleReviews = reviews.filter((r) => !r.hidden);
  const lead = p.leadDays;
  const zone0 = zones[0];

  return `
<div class="container page product">
  <nav class="crumbs" aria-label="مسار">
    <a href="#/">الرئيسية</a><span>/</span><a href="#/shop">المنتجات</a><span>/</span><a href="#/shop?cat=${p.category}">${CAT_NAME[p.category] || ''}</a><span>/</span><b>${esc(p.name)}</b>
  </nav>

  <div class="pdp">
    <div class="pdp__media">
      <div class="gallery">
        <div class="gallery__main" id="gMain">
          ${picture(p.images[0], { sizes: '(max-width:900px) 100vw, 46vw', eager: true, alt: p.name })}
          <span class="gallery__hint">حرّك الماوس للتكبير · اضغط للعرض الكامل</span>
          <div class="gallery__zoom" data-zoom aria-hidden="true"></div>
        </div>
        <div class="gallery__thumbs" role="tablist" aria-label="صور المنتج">
          ${p.images
            .map(
              (im, i) => `<button class="thumb ${i === 0 ? 'is-on' : ''}" data-img="${im}" role="tab" aria-selected="${i === 0}" aria-label="صورة ${i + 1}">
${picture(im, { sizes: '90px', alt: `${p.name} ${i + 1}` })}
</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="pdp__facts">
        <h2 class="mini-title">المواصفات</h2>
        <dl class="specs">
          ${p.specs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
        </dl>
      </div>
    </div>

    <div class="pdp__buy" id="buybox">
      <div class="buybox">
        <p class="kicker">${CAT_NAME[p.category] || ''} · ${p.availability === 'ready' ? 'جاهز للتسليم' : 'تصنيع على الطلب'}</p>
        <h1 class="pdp__title">${esc(p.name)}</h1>
        <p class="pdp__tag">${esc(p.tagline)}</p>
        <div class="pdp__rating">
          ${stars(p.rating, { count: p.reviewCount })}
          <button type="button" class="link-arrow link-arrow--sm" data-scroll="reviews">شوف التقييمات</button>
        </div>

        <div id="priceBox" class="pdp__price">${priceMarkup(quote)}</div>

        <div class="opts" id="opts">
          ${p.options
            .map((g) => {
              const avail = g.values.filter((v) => !v.disabled);
              if (!avail.length) return '';
              return `<div class="opt" data-group="${g.key}">
<span class="opt__label">${esc(g.label)}<b data-val="${g.key}">${esc(avail[0].label)}</b></span>
<div class="opt__vals">
${avail
  .map(
    (v) => `<button type="button" class="optchip ${v.id === sel[g.key] ? 'is-on' : ''} ${v.custom ? 'optchip--custom' : ''}" data-group="${g.key}" data-val="${v.id}">${esc(v.label)}</button>`
  )
  .join('')}
</div>
</div>`;
            })
            .join('')}
        </div>

        <div class="pdp__row">
          <div class="qty-wrap">
            <span class="opt__label">الكمية</span>
            <div class="qty" data-qty>
              <button type="button" class="qty__btn" data-step="-1" aria-label="تقليل">−</button>
              <input class="qty__in" type="number" value="1" min="1" max="20" aria-label="الكمية">
              <button type="button" class="qty__btn" data-step="1" aria-label="زيادة">+</button>
            </div>
          </div>
          <div class="avail">
            <span class="opt__label">التوفر</span>
            <span class="avail__val ${p.availability === 'ready' ? 'is-ready' : ''}">${p.availability === 'ready' ? 'متوفر في المخزن' : 'بيتصنع على الطلب'}</span>
            <span class="avail__lead">${p.availability === 'ready' ? 'التسليم خلال' : 'مدة التصنيع'} ${nf(lead[0])}–${nf(lead[1])} يوم</span>
          </div>
          <label class="zone-wrap">
            <span class="opt__label">التوصيل</span>
            <select id="zone">
              ${zones.map((z, i) => `<option value="${z.id}" ${i === 0 ? 'selected' : ''}>${esc(z.name)} — ${money(z.fee)}</option>`).join('')}
            </select>
          </label>
        </div>
        <p class="delivery__est" id="deliveryEst">${zone0 ? `التوصيل ${money(zone0.fee)} · ${zone0.install ? 'التركيب متاح' : 'التركيب مش متاح في المنطقة دي'}` : ''}</p>

        <div class="pdp__cta">
          <button class="btn btn--solid btn--lg" id="addBtn" data-add>
            <span>${quote.priceOnRequest ? 'اطلب مقاسك' : 'ضيف للسلة'}</span>
          </button>
          <a class="btn btn--ghost btn--lg" href="#/custom?product=${encodeURIComponent(p.slug)}">مقاس خاص</a>
        </div>

        <p class="microtrust">
          <span>عربون ${Math.round(config.deposit.ready * 100)}٪ والباقي عند التسليم</span>
          <span>الأدمن يأكد الدفع قبل التصنيع</span>
          <span>${p.availability === 'ready' ? `إرجاع ${config.returns.readyDays} يوم` : 'المقاس الخاص مش بيرجع'}</span>
          <button type="button" class="linkbtn" data-scroll="policy">سياسة الإرجاع</button>
        </p>
      </div>
    </div>
  </div>

  <section class="pdp__desc reveal">
    <h2 class="mini-title">عن القطعة</h2>
    <p>${esc(p.description)}</p>
  </section>

  <section class="pdp__reviews" id="reviews">
    <header class="sec-head">
      <div>
        <p class="kicker">التقييمات</p>
        <h2 class="sec-title">${p.rating} من 5 <span class="muted">(${nf(p.reviewCount)} تقييم)</span></h2>
      </div>
      <p class="sec-note">التقييم بيتفتح بعد التسليم بس — مفيش تقييم من غير طلب مكتمل.</p>
    </header>
    <div class="reviews">
      <aside class="reviews__sum">
        ${[5, 4, 3, 2, 1]
          .map((s) => {
            const c = visibleReviews.filter((r) => r.stars === s).length;
            const w = visibleReviews.length ? Math.round((c / visibleReviews.length) * 100) : 0;
            return `<div class="bar"><span>${s} ★</span><i><b style="width:${w}%"></b></i><em>${c}</em></div>`;
          })
          .join('')}
      </aside>
      <div class="reviews__list">
        ${
          visibleReviews.length
            ? visibleReviews
                .map(
                  (r) => `<article class="review">
<div class="review__head">${stars(r.stars)}<strong>${esc(r.name)}</strong><span>${esc(r.city)}</span><time>${fmtDate(r.date)}</time><em class="review__badge">طلب موثّق</em></div>
<p>${esc(r.text)}</p>
</article>`
                )
                .join('')
            : '<p class="muted">لسه مفيش تقييمات على القطعة دي.</p>'
        }
      </div>
    </div>
  </section>

  <section class="pdp__policy" id="policy">
    <h2 class="mini-title">الإرجاع والعيوب</h2>
    <ul class="ticks ticks--sm">
      <li><b>المنتجات الجاهزة:</b> استرجاع كامل خلال ${config.returns.readyDays} يوم لو مااتستخدمتش.</li>
      <li><b>المقاس الخاص:</b> مفيش رجوع بعد بدء التصنيع، إلا لو فيه عيب — لأن القطعة بتتصنع بمواصفاتك إنت (استثناء صريح في قانون حماية المستهلك 181 لسنة 2018).</li>
      <li><b>العيب الصناعي:</b> إصلاح أو استبدال خلال ${config.returns.defectDays} يوم من الاستلام، وإحنا اللي نتكلف النقل.</li>
      <li><b>العربون:</b> بيرجع كامل لو إحنا اللي اتأخرنا أو ألغينا.</li>
    </ul>
  </section>

  ${
    rel.length
      ? `<section class="pdp__related">
    <header class="sec-head"><div><p class="kicker">مشابهات</p><h2 class="sec-title">قطع تانية من نفس المجموعة</h2></div><a class="link-arrow" href="#/shop?cat=${p.category}">شوف الكل</a></header>
    <div class="rail">${rel.map((x, i) => productCard(x, i)).join('')}</div>
  </section>`
      : ''
  }
</div>

<div class="sticky-buy" id="stickyBuy">
  <div class="sticky-buy__price"><b id="stickyPrice">${quote.priceOnRequest ? 'على الطلب' : money(quote.unit)}</b><span>${esc(p.name)}</span></div>
  <button class="btn btn--solid" id="stickyAdd">${quote.priceOnRequest ? 'اطلب مقاسك' : 'ضيف للسلة'}</button>
</div>

<div class="lightbox" id="lightbox" hidden>
  <button class="lightbox__close" aria-label="قفل">✕</button>
  <div class="lightbox__img" id="lightboxImg"></div>
</div>
`;
}

export function mount(root, params) {
  api.getProduct(params.slug).then((p) => {
    if (p) document.title = `${p.name} — الشرشابي للاستالس`;
  });
  const state = { sel: null, qty: 1, images: [] };
  const addBtn = root.querySelector('#addBtn');
  const priceBox = root.querySelector('#priceBox');
  const stickyPrice = root.querySelector('#stickyPrice');
  const stickyBuy = root.querySelector('#stickyBuy');
  const stickyAdd = root.querySelector('#stickyAdd');
  const gallery = root.querySelector('.gallery__main');
  const zoom = root.querySelector('[data-zoom]');

  root.querySelectorAll('.opt').forEach((g) => {
    const key = g.dataset.group;
    if (!state.sel) state.sel = {};
    state.sel[key] = g.querySelector('.optchip.is-on')?.dataset.val;
  });

  const apiProduct = () => api.getProduct(params.slug);

  async function update() {
    const p = await apiProduct();
    const q = await api.quote(p.id, state.sel);
    priceBox.innerHTML = priceMarkup(q);
    stickyPrice.textContent = q.priceOnRequest ? 'على الطلب' : money(q.unit);
    addBtn.querySelector('span').textContent = q.priceOnRequest ? 'اطلب مقاسك' : 'ضيف للسلة';
    stickyAdd.textContent = q.priceOnRequest ? 'اطلب مقاسك' : 'ضيف للسلة';
    root.querySelectorAll('.opt').forEach((g) => {
      const chosen = g.querySelector('.optchip.is-on');
      const label = g.querySelector(`[data-val="${g.dataset.group}"]`);
      if (chosen && label) label.textContent = chosen.textContent;
    });
    return q;
  }

  root.querySelectorAll('.optchip').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const { group, val } = btn.dataset;
      root.querySelectorAll(`.optchip[data-group="${group}"]`).forEach((b) => b.classList.toggle('is-on', b === btn));
      state.sel[group] = val;
      await update();
    })
  );

  // الكمية
  const qtyBox = root.querySelector('[data-qty]');
  qtyBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const input = qtyBox.querySelector('.qty__in');
    input.value = Math.max(1, Math.min(20, Number(input.value) + Number(b.dataset.step)));
    state.qty = Number(input.value);
  });
  qtyBox.querySelector('.qty__in').addEventListener('change', (e) => {
    e.target.value = Math.max(1, Math.min(20, Number(e.target.value) || 1));
    state.qty = Number(e.target.value);
  });

  // التوصيل
  const zoneSel = root.querySelector('#zone');
  const est = root.querySelector('#deliveryEst');
  zoneSel?.addEventListener('change', async () => {
    const zones = await api.zones();
    const z = zones.find((x) => x.id === zoneSel.value);
    if (z) est.textContent = `التوصيل ${money(z.fee)} · ${z.install ? 'التركيب متاح' : 'التركيب مش متاح في المنطقة دي'}`;
  });

  // الإضافة
  const doAdd = async (el) => {
    const q = await api.quote((await apiProduct()).id, state.sel);
    if (q.priceOnRequest) {
      location.hash = `#/custom?product=${encodeURIComponent(params.slug)}`;
      return;
    }
    await addToCart(q.productId, state.sel, state.qty, el);
  };
  addBtn.addEventListener('click', () => doAdd(addBtn));
  stickyAdd.addEventListener('click', () => doAdd(stickyAdd));

  // المعرض
  const setMain = (name) => {
    const p = { images: [name] };
    gallery.querySelector('picture')?.remove();
    gallery.insertAdjacentHTML('afterbegin', picture(name, { sizes: '(max-width:900px) 100vw, 46vw', eager: true, alt: name }));
    zoom.style.backgroundImage = `url(assets/img/${name}-1200.webp)`;
  };
  root.querySelectorAll('.thumb').forEach((t) =>
    t.addEventListener('click', () => {
      root.querySelectorAll('.thumb').forEach((x) => {
        x.classList.remove('is-on');
        x.setAttribute('aria-selected', 'false');
      });
      t.classList.add('is-on');
      t.setAttribute('aria-selected', 'true');
      setMain(t.dataset.img);
    })
  );

  const first = root.querySelector('.thumb')?.dataset.img;
  if (first) zoom.style.backgroundImage = `url(assets/img/${first}-1200.webp)`;

  if (!reduced() && window.matchMedia('(hover:hover)').matches) {
    gallery.addEventListener('mousemove', (e) => {
      const r = gallery.getBoundingClientRect();
      zoom.style.backgroundPosition = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
      zoom.classList.add('is-on');
    });
    gallery.addEventListener('mouseleave', () => zoom.classList.remove('is-on'));
  }

  // العرض الكامل
  const lb = root.querySelector('#lightbox');
  const lbImg = root.querySelector('#lightboxImg');
  gallery.addEventListener('click', () => {
    const on = root.querySelector('.thumb.is-on')?.dataset.img || first;
    if (!on) return;
    lbImg.innerHTML = picture(on, { sizes: '100vw', eager: true, alt: 'صورة المنتج' });
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
  });
  const closeLb = () => {
    lb.hidden = true;
    document.body.style.overflow = '';
  };
  lb.querySelector('.lightbox__close').addEventListener('click', closeLb);
  lb.addEventListener('click', (e) => {
    if (e.target === lb || e.target.closest('.lightbox__img picture')) closeLb();
  });
  document.addEventListener('keydown', function escClose(e) {
    if (e.key === 'Escape' && !lb.hidden) closeLb();
  });

  // شريط الإضافة الثابت في الموبايل — يظهر بعد ما صندوق الشراء يطلع من الشاشة
  if (stickyBuy) {
    const buy = root.querySelector('#buybox');
    let ticking = false;
    const sync = () => {
      const r = buy.getBoundingClientRect();
      stickyBuy.classList.toggle('is-shown', r.bottom < 60);
      ticking = false;
    };
    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(sync);
        }
      },
      { passive: true }
    );
    sync();
  }

  // روابط داخل الصفحة
  root.querySelectorAll('[data-scroll]').forEach((b) =>
    b.addEventListener('click', () => {
      root.querySelector('#' + b.dataset.scroll)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    })
  );

  countdown(root.querySelector('[data-countdown]'), config.offer.endsAt);
  reveal(root);
}
