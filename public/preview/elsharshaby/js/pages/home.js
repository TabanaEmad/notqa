/* الصفحة الرئيسية */

import { api } from '../api.js';
import { config } from '../config.js';
import { esc, money, nf } from '../util.js';
import { picture, productCard, stars, countdownHtml, soonButton } from '../components.js';
import { countdown, parallax, heroIntro } from '../motion.js';

export const title = 'الشرشابي للاستالس — سفرة وطرابيزات ومرايات على المقاس';

export async function render() {
  const [cats, all] = await Promise.all([api.categories(), api.listProducts({ sort: 'featured' })]);
  const featured = all.filter((p) => p.featured).slice(0, 6);
  const showcase = featured.length >= 3 ? featured : all.slice(0, 6);
  const lowest = Math.min(...all.map((p) => (p.inOffer ? p.offerPrice : p.regularPrice)));

  return `
<section class="hero" aria-label="الشرشابي للاستالس">
  <div class="hero__media" data-parallax>
    ${picture('hero-2', { sizes: '100vw', eager: true, alt: 'صالة بمقاس مفتوح وطربيزة سفرة استانلس' })}
  </div>
  <div class="hero__grain" aria-hidden="true"></div>
  <div class="container hero__inner">
    <p class="hero__kicker"><span class="dot"></span> ورشة الشرشابي — تصنيع استانلس على الطلب</p>
    <h1 class="hero__title">
      <span class="line"><span>سفرة وطرابيزات ومرايات</span></span>
      <span class="line"><span>من الاستانلس.</span></span>
      <span class="line line--accent"><span>بمقاس بيتك، مش المخزن.</span></span>
    </h1>
    <p class="hero__sub">بنصنّع القطعة على طلبك في الورشة: تختار المقاس والخامة والتشطيب، والسعر بيتحدد قبل ما تدفع. القطعة اللي هتوصلك مش موجودة في مكان تاني، لأنها مش موجودة غير عندك.</p>
    <div class="hero__cta">
      <a class="btn btn--solid" href="#/shop">اتفرج على المنتجات</a>
      <a class="btn btn--ghost" href="#/custom">اطلب مقاسك</a>
    </div>
    <p class="hero__micro">عربون ${Math.round(config.deposit.ready * 100)}٪ وتأكيد من الأدمن قبل التصنيع · توصيل وتركيب في القاهرة والجيزة · الأسعار تبدأ من ${money(lowest)}</p>
  </div>
  <a class="hero__scroll" href="#/shop" aria-label="انزل للمنتجات"><span></span>انزل تشوف</a>
</section>

<div class="strip" aria-hidden="true">
  <div class="strip__track">
    ${Array(2)
      .fill(
        `<span>استانلس 201 و304</span><i></i><span>تشطيب مصنفر أو مرايا</span><i></i><span>لحام مخفي</span><i></i><span>تفكيك وتركيب</span><i></i><span>ضمان على العيب الصناعي 30 يوم</span><i></i><span>تصنيع في ورشتنا</span><i></i>`
      )
      .join('')}
  </div>
</div>

<section class="section" id="categories">
  <div class="container">
    <header class="sec-head reveal">
      <div>
        <p class="kicker">01 — المجموعات</p>
        <h2 class="sec-title">بتختار من إيه</h2>
      </div>
      <a class="link-arrow" href="#/shop">كل المنتجات</a>
    </header>
    <div class="cats">
      ${cats
        .map(
          (c, i) => `<a class="cat reveal" style="--d:${i * 70}ms" href="#/shop?cat=${c.id}">
<span class="cat__media">${picture(c.image, { sizes: '(max-width:720px) 46vw, 24vw', alt: c.name })}</span>
<span class="cat__body">
  <span class="cat__name">${esc(c.name)}<em>${nf(c.count)}</em></span>
  <span class="cat__blurb">${esc(c.blurb)}</span>
</span>
</a>`
        )
        .join('')}
    </div>
  </div>
</section>

<section class="section section--tight">
  <div class="container">
    <header class="sec-head reveal">
      <div>
        <p class="kicker">02 — مختارات الورشة</p>
        <h2 class="sec-title">قطع شغالة في بيوت ناس</h2>
      </div>
      <a class="link-arrow" href="#/shop">شوف الكل</a>
    </header>
    <div class="grid grid--products">
      ${showcase.map((p, i) => productCard(p, i)).join('')}
    </div>
  </div>
</section>

<section class="offer">
  <div class="container offer__inner">
    <div class="offer__text reveal">
      <p class="kicker kicker--light">03 — عرض الإطلاق</p>
      <h2 class="offer__title">خصم على مجموعة مختارة<br>لحد ${new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' }).format(new Date(config.offer.endsAt))}</h2>
      <p class="offer__sub">السعر العادي مكتوب جنب كل سعر عشان تشوف الفرق بنفسك. العدّاد ده بيقفل على الميعاد الحقيقي، والسعر بيرجع لطبيعته بعده — مفيش عدّاد بيعيد نفسه.</p>
      <a class="btn btn--solid" href="#/shop?offer=1">شوف قطع العرض</a>
    </div>
    <div class="offer__timer reveal" style="--d:120ms">
      <span class="offer__timer-lbl">باقي على نهاية العرض</span>
      ${countdownHtml('cd--big')}
      <span class="offer__timer-note">ينتهي ${new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(config.offer.endsAt))} بتوقيت القاهرة</span>
    </div>
  </div>
</section>

<section class="section" id="process">
  <div class="container">
    <header class="sec-head reveal">
      <div>
        <p class="kicker">04 — من الورقة للورشة</p>
        <h2 class="sec-title">إزاي القطعة بتوصل لبابك</h2>
      </div>
    </header>
    <div class="process">
      <ol class="steps">
        ${[
          ['اختار من الكتالوج أو ابعت مقاسك', 'لو المقاس مش موجود، بتدخل الأبعاد أو ترفع رسمة للمكان، والسعر بيبقى «على الطلب».'],
          ['الورشة تراجع وتبعت عرض', `طلب المقاس بيتحوّل لعرض فيه السعر ومدة التصنيع والعربون المطلوب — خلال ${config.customQuoteWindow}.`],
          ['تعربن وتستلم تأكيد', 'بتدفع العربون بفودافون كاش أو إنستاباي، والأدمن بيتأكد إن الفلوس وصلت قبل ما التصنيع يبدأ.'],
          ['تصنيع وتسليم وتركيب', 'بتتابع المرحلة من صفحة طلبك: داخل التصنيع، جاهز، خرج للتوصيل، تم التسليم.'],
        ]
          .map(
            ([t, d], i) => `<li class="step reveal" style="--d:${i * 80}ms">
<span class="step__num">${String(i + 1).padStart(2, '0')}</span>
<div><h3>${t}</h3><p>${d}</p></div>
</li>`
          )
          .join('')}
      </ol>
      <div class="process__media reveal">
        <figure class="ph ph--tall">${picture('ws-1', { sizes: '(max-width:860px) 90vw, 40vw', alt: 'لحام استانلس في الورشة' })}<figcaption>الورشة — لحام</figcaption></figure>
        <figure class="ph">${picture('ws-3', { sizes: '(max-width:860px) 44vw, 20vw', alt: 'تلميع سطح استانلس' })}<figcaption>تلميع وتشطيب</figcaption></figure>
        <figure class="ph">${picture('ws-4', { sizes: '(max-width:860px) 44vw, 20vw', alt: 'تجهيز القطعة قبل التسليم' })}<figcaption>تجهيز قبل التسليم</figcaption></figure>
      </div>
    </div>
  </div>
</section>

<section class="section section--paper2">
  <div class="container">
    <header class="sec-head reveal">
      <div>
        <p class="kicker">05 — كلام المشترين</p>
        <h2 class="sec-title">اللي استلموا قبل كده</h2>
      </div>
      <p class="sec-note">التقييم بيتفتح بعد التسليم بس، ومن عميل اشترى فعلًا.</p>
    </header>
    <div class="quotes">
      ${[
        ['سفرة نايل', 'محمود ع.', 'مدينة نصر', 5, 'السفرة وصلت زي الصور بالظبط، والخشب تقيل ومحترم. التركيب أخد ربع ساعة.'],
        ['مراية هالة', 'رنا س.', 'القاهرة الجديدة', 5, 'أحلى مراية جبتها. الإطار رفيع وبسيط والزجاج نضيف.'],
        ['سفرة المعادي', 'نهى م.', 'المعادي', 5, 'الوصلة بتفتح بسهولة وبتقفل مخفية تمامًا. استخدمناها في عزومة 10 أفراد.'],
      ]
        .map(
          ([prod, name, city, s, text], i) => `<figure class="quote reveal" style="--d:${i * 70}ms">
${stars(s)}
<blockquote>${text}</blockquote>
<figcaption><strong>${name}</strong><span>${city}</span><em>${prod} · طلب موثّق</em></figcaption>
</figure>`
        )
        .join('')}
    </div>
  </div>
</section>

<section class="section custom-cta">
  <div class="container custom-cta__inner">
    <div class="custom-cta__media reveal">
      ${picture('ws-2', { sizes: '(max-width:860px) 92vw, 45vw', alt: 'قص وتجهيز استانلس في الورشة' })}
    </div>
    <div class="custom-cta__text reveal" style="--d:80ms">
      <p class="kicker">06 — مقاس خاص</p>
      <h2 class="sec-title">عندك مكان مش قياسي؟ ابعت المقاسات.</h2>
      <p>بتدخل الطول والعرض والارتفاع، تختار الخامة والتشطيب، وتقدر ترفع صورة أو رسمة للمكان. الطلب بيدخل عند الورشة كـ«طلب مقاس للمراجعة» مش فاتورة، والسعر بيتبعتلك في عرض ساري ${config.quoteValidityDays} أيام.</p>
      <ul class="ticks">
        <li>مفيش دفع قبل ما تشوف السعر وتوافق</li>
        <li>العرض فيه السعر ومدة التصنيع والعربون</li>
        <li>الطلب بيتقفل بعد ${config.customQuoteExpiryDays} أيام لو مفيش رد</li>
      </ul>
      <a class="btn btn--solid" href="#/custom">ابدأ طلب مقاس</a>
    </div>
  </div>
</section>

<section class="section soon">
  <div class="container soon__inner">
    <div class="reveal">
      <p class="kicker">07 — شغالين عليه</p>
      <h2 class="sec-title">حاجتين لسه مش مفتوحين</h2>
      <p class="soon__sub">الإطلاق الأول بفودافون كاش وإنستاباي بعربون وتأكيد من الأدمن. الزرارين دول معطّلين فعلًا — مش بياخدوا فلوس ومش بيعملوا طلب.</p>
    </div>
    <div class="soon__btns reveal" style="--d:80ms">
      ${soonButton('الدفع بالكارت — Kashier', 'المفاوضات مع البوابة لسه شغالة')}
      ${soonButton(`ربط الدومين ${config.brand.domain}`, 'الدومين متحجز، الربط لسه')}
    </div>
  </div>
</section>
`;
}

export function mount(root) {
  heroIntro(root);
  parallax();
  root.querySelectorAll('[data-countdown]').forEach((el) => countdown(el, el.dataset.countdown));
}
