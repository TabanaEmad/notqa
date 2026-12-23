import React, { useEffect, useRef, useState } from 'react';
import { listPublicProducts, productImageUrl } from './lib/storefront';
import { ThemeSwitch } from './ThemeSwitch';
import type { Product } from './lib/storefront';

// واجهة المتجر اللي العميل بيشوفها: بار رفيع ثابت فوق، وتحته ريل بينزل بالمنتج.
//
// الصفحة دي بتتكلم عربي دايمًا (العميل هو اللي بيقرا، والمحل مش عارف لغته)، فكل
// الكلام هنا مكتوب عربي في مكانه زي باقي صفحة الكارت.
//
// مفيش منتج ولا سعر بيتخترع هنا: الريل بيقرا المنتجات المنشورة من السيرفر بنفس
// دالة المتجر (listPublicProducts)، ولو مفيش حاجة منشورة بيعرض شريحة محايدة
// بتقول الحقيقة. الصورة اللي مش موجودة بتتاخد مكانها تدرجة من ألوان الصفحة،
// والمكان نفسه محجوز لأي صورة تيجي من بيانات المنتج بعدين.

type Slide = {
    key: string;
    title: string;
    text: string;
    image: string | null;
    hue: number;
    cta: { label: string; href?: string; scrollTo?: string };
};

const SECTIONS: { id: string; label: string }[] = [
    { id: 'notqa-shelf', label: 'المنتجات' },
    { id: 'notqa-offers', label: 'العروض' },
    { id: 'notqa-installments', label: 'الأقساط' },
    { id: 'notqa-shop', label: 'الفروع' },
];

// حاجة واحدة بس بتتحرك في الوقت: الريل بيتقدم لوحده، وبيوقف أول ما حد يلمسه.
const STEP_MS = 5200;

function shortText(text: string | null | undefined, limit = 90): string {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= limit) return clean;
    return `${clean.slice(0, limit).replace(/[،.\s]+\S*$/, '')}…`;
}

function scrollToId(id: string): void {
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function StorefrontTop({ shopId, shopName, phone, area, branch }: { shopId: string; shopName?: string; phone?: string; area?: string; branch?: string }) {
    const [products, setProducts] = useState<Product[] | null>(null);
    const [index, setIndex] = useState(0);
    const [paused, setPaused] = useState(false);
    const rail = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const answer = await listPublicProducts(shopId);
            if (!alive) return;
            setProducts(Array.isArray(answer) ? answer : []);
        })();
        return () => {
            alive = false;
        };
    }, [shopId]);

    const slides = React.useMemo<Slide[]>(() => {
        const live = (products || []).filter((product) => product.available).slice(0, 8);
        if (live.length === 0) {
            return [
                {
                    key: 'shelf-empty',
                    title: shopName || 'المتجر',
                    text: 'المنتجات بتظهر هنا أول ما المحل ينشرها. اسأل الكاشير عن المتاح دلوقتي.',
                    image: null,
                    hue: 158,
                    cta: { label: 'شوف العروض', scrollTo: 'notqa-offers' },
                },
                {
                    key: 'shelf-ask',
                    title: 'محتاج حاجة من المحل؟',
                    text: phone ? 'كلّم المحل على الرقم اللي تحت، وقول اسمك.' : 'كلّم المحل من رقمه اللي تحت في قسم المحل.',
                    image: null,
                    hue: 205,
                    cta: phone ? { label: 'اتصل بالمحل', href: `tel:${phone}` } : { label: 'بيانات المحل', scrollTo: 'notqa-shop' },
                },
            ];
        }
        return live.map((product, position) => ({
            key: product.id,
            title: product.title,
            text: shortText(product.description) || (product.stock === 0 ? 'خلص من الرف دلوقتي.' : 'متاح في المتجر.'),
            image: product.image_path ? productImageUrl(product.image_path) : null,
            hue: (position * 47 + 158) % 360,
            cta: { label: 'شوف في المتجر', scrollTo: 'notqa-shelf' },
        }));
    }, [products, phone, shopName]);

    const count = slides.length;

    useEffect(() => {
        if (paused || count < 2) return;
        if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            setIndex((current) => {
                const next = (current + 1) % count;
                const box = rail.current;
                if (box) box.scrollTo({ top: next * box.clientHeight, behavior: 'smooth' });
                return next;
            });
        }, STEP_MS);
        return () => window.clearInterval(timer);
    }, [paused, count]);

    // السحب بيفضل بإيد المستخدم: بنقرا مكان الريل ونحدّث النقط، ومش بنرجّعه
    // لمكانه وهو بيسحب.
    const onScroll = () => {
        const box = rail.current;
        if (!box || box.clientHeight === 0) return;
        const next = Math.round(box.scrollTop / box.clientHeight);
        setIndex((current) => (next === current ? current : Math.max(0, Math.min(count - 1, next))));
    };

    const go = (next: number) => {
        const box = rail.current;
        setIndex(next);
        if (box) box.scrollTo({ top: next * box.clientHeight, behavior: 'smooth' });
    };

    return (
        <div className="nq-sf">
            <nav className="nq-sf-bar" aria-label="أقسام المتجر">
                <span className="nq-sf-brand">{shopName || 'المتجر'}</span>
                {/* صفحة العميل عربي بالتصميم، فالزرار بياخد لغتها هي. */}
                <ThemeSwitch lang="ar" />
                <div className="nq-sf-links">
                    {SECTIONS.map((section) => (
                        <button key={section.id} type="button" className="nq-sf-link" onClick={() => scrollToId(section.id)}>
                            {section.label}
                        </button>
                    ))}
                    {phone ? (
                        <a className="nq-sf-link" href={`tel:${phone}`}>
                            تواصل معنا
                        </a>
                    ) : (
                        <button type="button" className="nq-sf-link" onClick={() => scrollToId('notqa-shop')}>
                            تواصل معنا
                        </button>
                    )}
                </div>
            </nav>

            <div
                className="nq-sf-reel"
                ref={rail}
                onScroll={onScroll}
                onPointerDown={() => setPaused(true)}
                onTouchStart={() => setPaused(true)}
                onWheel={() => setPaused(true)}
                role="region"
                aria-label="منتجات وعروض المحل"
            >
                {slides.map((slide, position) => (
                    <article
                        className={`nq-sf-slide${slide.image ? '' : ' is-plain'}`}
                        key={slide.key}
                        style={{ ['--sf-hue' as string]: String(slide.hue) }}
                        aria-hidden={position === index ? undefined : true}
                    >
                        <div className="nq-sf-media">
                            {slide.image ? <img src={slide.image} alt="" loading="lazy" /> : <span className="nq-sf-mark" aria-hidden="true" />}
                        </div>
                        <div className="nq-sf-body">
                            <b>{slide.title}</b>
                            <p>{slide.text}</p>
                            {slide.cta.href ? (
                                <a className="nq-sf-cta" href={slide.cta.href}>
                                    {slide.cta.label}
                                </a>
                            ) : (
                                <button type="button" className="nq-sf-cta" onClick={() => scrollToId(slide.cta.scrollTo || 'notqa-shelf')}>
                                    {slide.cta.label}
                                </button>
                            )}
                        </div>
                    </article>
                ))}
            </div>

            {count > 1 ? (
                <div className="nq-sf-dots" role="tablist" aria-label="الشرايح">
                    {slides.map((slide, position) => (
                        <button
                            key={slide.key}
                            type="button"
                            role="tab"
                            aria-selected={position === index}
                            aria-label={`الشريحة ${position + 1}`}
                            className={`nq-sf-dot${position === index ? ' is-on' : ''}`}
                            onClick={() => {
                                setPaused(true);
                                go(position);
                            }}
                        />
                    ))}
                </div>
            ) : null}

            <section className="nq-sf-note" id="notqa-installments">
                <b>الأقساط</b>
                عقد التقسيط بيتفتح من فاتورة الشراء في المحل، والأقساط بتتسجل عند الكاشير. لو محتاج تعرف الباقي عليك أو ميعاد القسط الجاي، كلّم المحل وقول كود الكارت.
            </section>

            <section className="nq-sf-note" id="notqa-branches">
                <b>الفروع</b>
                {shopName ? `${shopName}${area ? ` · ${area}` : ''}${branch ? ` · ${branch}` : ''}.` : 'المحل اللي الكارت ده بيتبعه.'} الكارت بيشتغل في الفرع اللي فتحه، ولو المحل فتح فرع تاني قول للكاشير يفتحلك كارت هناك.
            </section>

            <section className="nq-sf-note" id="notqa-contact">
                <b>تواصل معنا</b>
                {phone ? (
                    <>
                        تليفون المحل: <a href={`tel:${phone}`}><bdi>{phone}</bdi></a> — قول كود الكارت لما تتصل.
                    </>
                ) : (
                    'أي سؤال عن رصيدك أو مكافأة: كلّم الكاشير في المحل وقول كود الكارت.'
                )}
            </section>
        </div>
    );
}
