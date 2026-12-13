import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Btn, Field, Note, Panel, Tabs } from './ui';
import type { Result } from './ui';
import type { Store } from './store';

// تقييمات العملاء.
//
// صفحة العميل عربية دايمًا زي باقي الكارت، فقسم التقييمات فيها بأرقام عربي-هندي
// في أي لغة اختارها المحل على شاشته. تاب المراجعة عند صاحب المحل بيتكلم لغة
// الصفحة زي باقي التابات.
//
// القاعدة اللي التصميم بيشدّد عليها: صاحب المحل يوافق أو يشيل بس. مفيش أي مكان
// هنا بيعدّل النجوم أو النص — الشاشة مابتعرضش غير زرارين.

const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);
const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);

// الصفحة العامة عربية في كل الأحوال، فالأرقام بتتحسب بالعربي مهما كانت لغة المحل.
const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
const arRating = (value: number) => new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);

const LEVELS: { stars: number; key: string; ar: string }[] = [
    { stars: 5, key: 'reviews.level.5', ar: 'ممتاز' },
    { stars: 4, key: 'reviews.level.4', ar: 'كويس' },
    { stars: 3, key: 'reviews.level.3', ar: 'مقبول' },
    { stars: 2, key: 'reviews.level.2', ar: 'مش راضي' },
    { stars: 1, key: 'reviews.level.1', ar: 'سيء' },
];

const starsText = (stars: number) => '★'.repeat(Math.max(0, Math.min(5, Math.round(stars)))) + '☆'.repeat(5 - Math.max(0, Math.min(5, Math.round(stars))));

export type PublicReview = {
    id: string;
    stars: number;
    body: string;
    // The short name the server builds: first name plus the first letter of the
    // second. It never carries a phone, a code or a full name.
    alias: string;
    at: string;
    bought: boolean;
};

export type ShopRating = {
    average: number;
    count: number;
    // How many reviews sit on each star, 5 down to 1.
    dist: Record<string, number>;
};

export type OwnerReview = PublicReview & {
    customerName: string;
    state: 'pending' | 'published' | 'removed';
};

// ---------- the public section ----------

export function ReviewsSection({ rating, reviews }: { rating?: ShopRating | null; reviews?: PublicReview[] }) {
    const list = reviews || [];
    // No published review, no section at all: "0 out of 5" makes a new shop
    // look bad when it has simply not been rated yet.
    if (list.length === 0) return null;
    const average = rating && rating.count > 0 ? rating.average : list.reduce((sum, row) => sum + row.stars, 0) / list.length;
    const count = rating && rating.count > 0 ? rating.count : list.length;
    const dist = rating ? rating.dist : {};
    const total = Math.max(1, count);

    return (
        <Panel title="تقييمات العملاء" sub={`${arRating(average)} من ٥ · ${arNum(count)} عميل قيّموا`}>
            <ul className="nq-list">
                {[5, 4, 3, 2, 1].map((stars) => {
                    const many = Number(dist[String(stars)] || 0);
                    return (
                        <li key={stars}>
                            <span>{stars === 1 ? 'نجمة واحدة' : stars === 2 ? 'نجمتين' : `${arNum(stars)} نجوم`}</span>
                            <b>{arNum(many)}</b>
                            <span aria-hidden="true" className="nq-sub">
                                {'▮'.repeat(Math.round((many / total) * 10)).padEnd(10, '▯')}
                            </span>
                        </li>
                    );
                })}
            </ul>
            <ul className="nq-pick">
                {list.map((row) => (
                    <li key={row.id}>
                        <div className="nq-pick-row">
                            <span>
                                <b>
                                    <span aria-hidden="true">{starsText(row.stars)}</span> {row.alias}
                                </b>
                                <i>
                                    {row.at}
                                    {row.bought ? ' · اشترى من المحل' : ''}
                                </i>
                            </span>
                        </div>
                        {row.body ? <p className="nq-sub">{row.body}</p> : null}
                    </li>
                ))}
            </ul>
            <p className="nq-fine">التقييمات بتظهر بعد موافقة المحل، والأسماء مختصرة.</p>
        </Panel>
    );
}

// ---------- the customer's own form ----------

export type ReviewInput = { stars: number; body: string };

export function ReviewForm({
    onSubmit,
    existing,
    disabled,
}: {
    onSubmit?: (input: ReviewInput) => Promise<Result> | Result;
    // What the customer already wrote, when the server says they have a review.
    existing?: { stars: number; state: 'pending' | 'published' | 'removed' } | null;
    disabled?: boolean;
}) {
    const [stars, setStars] = useState(existing ? existing.stars : 0);
    const [body, setBody] = useState('');
    const [open, setOpen] = useState(!existing);
    const [result, setResult] = useState<Result | null>(null);
    const [busy, setBusy] = useState(false);

    async function send() {
        if (busy) return;
        if (stars < 1) {
            setResult({ ok: false, text: 'اختار من نجمة لخمس نجوم الأول.' });
            return;
        }
        // One or two stars have to say why: a bare star is not something the shop
        // can act on, and the design asks for at least ten letters.
        if (stars <= 2 && body.trim().length < 10) {
            setResult({ ok: false, text: 'اكتب في سطر إيه اللي مش عاجبك (١٠ حروف على الأقل).' });
            return;
        }
        if (!onSubmit) {
            setResult({ ok: false, text: 'الإرسال لسه مش موصول. جرّب تاني بعد شوية.' });
            return;
        }
        setBusy(true);
        const out = await onSubmit({ stars, body: body.trim() });
        setBusy(false);
        setResult(out);
        if (out.ok) setOpen(false);
    }

    if (existing && !open) {
        return (
            <Panel title="تقييمك" sub={`إنت قيّمت المحل بـ${arNum(existing.stars)} نجوم`}>
                <p className="nq-sub">
                    {existing.state === 'pending'
                        ? 'تقييمك مستني موافقة المحل.'
                        : existing.state === 'published'
                          ? 'تقييمك منشور على صفحة المحل.'
                          : 'التقييم ده اتشال من المحل. كلّم صاحب المحل.'}
                </p>
                {existing.state === 'removed' ? null : (
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => { setOpen(true); setResult(null); }}>
                            عدّل
                        </Btn>
                    </div>
                )}
            </Panel>
        );
    }

    return (
        <Panel title={existing ? 'عدّل تقييمك' : 'قيّم المحل'} sub="نجوم من ١ لـ٥، وسطر لو حابب. التقييم بيظهر بعد موافقة المحل.">
            <div className="nq-switch" role="radiogroup" aria-label="نجوم التقييم">
                {LEVELS.map((level) => (
                    <button
                        key={level.stars}
                        type="button"
                        role="radio"
                        aria-checked={stars === level.stars}
                        aria-label={`${arNum(level.stars)} نجوم — ${level.ar}`}
                        className={stars === level.stars ? 'is-on' : ''}
                        onClick={() => setStars(level.stars)}
                        disabled={disabled}
                    >
                        <span aria-hidden="true">{starsText(level.stars)}</span> {level.ar}
                    </button>
                ))}
            </div>
            <Field label={stars <= 2 ? 'إيه اللي مش عاجبك؟ (مطلوب)' : 'حابب تقول حاجة؟ (اختياري)'} value={body} onChange={setBody} />
            <p className="nq-fine">٦٠٠ حرف كفاية. مفيش اسمك الكامل ولا رقمك بيظهر على الصفحة.</p>
            <div className="nq-act nq-act-row">
                <Btn onClick={() => { void send(); }} disabled={busy || disabled}>
                    {busy ? 'بيبعت…' : 'ابعت'}
                </Btn>
                {existing ? (
                    <Btn kind="ghost" onClick={() => { setOpen(false); setResult(null); }}>
                        إلغاء
                    </Btn>
                ) : null}
            </div>
            <Note result={result} />
        </Panel>
    );
}

// ---------- the owner's moderation tab ----------

export function ReviewsTab({
    reviews = [],
    onModerate,
}: {
    reviews?: OwnerReview[];
    // Approve or remove, with an optional reason. Nothing else can change.
    onModerate?: (review: OwnerReview, action: 'approve' | 'remove' | 'restore', reason: string) => Promise<Result> | Result;
}) {
    const [tab, setTab] = useState<'pending' | 'published' | 'removed'>('pending');
    const [reason, setReason] = useState<Record<string, string>>({});
    const [result, setResult] = useState<Result | null>(null);
    const pending = reviews.filter((row) => row.state === 'pending');
    const published = reviews.filter((row) => row.state === 'published');
    const removed = reviews.filter((row) => row.state === 'removed');
    const shown = tab === 'pending' ? pending : tab === 'published' ? published : removed;

    function act(review: OwnerReview, action: 'approve' | 'remove' | 'restore') {
        if (!onModerate) {
            setResult({ ok: false, text: sw('reviews.not_wired', 'الموافقة على التقييمات لسه مش موصولة بطبقة السيرفر.') });
            return;
        }
        void Promise.resolve(onModerate(review, action, (reason[review.id] || '').trim())).then(setResult);
    }

    return (
        <>
            <Panel
                title={sw('reviews.tab.title', 'تقييمات العملاء')}
                sub={sw('reviews.tab.sub', 'اللي بيوصل من العملاء بيقف هنا لحد ما توافق أو تشيل. النجوم والنص زي ما العميل كتبهم — مفيش تعديل.')}
            >
                <Tabs
                    label={sw('reviews.tab.tabs', 'حالة التقييمات')}
                    value={tab}
                    onChange={(id) => { setTab(id as typeof tab); setResult(null); }}
                    items={[
                        { id: 'pending', label: sw('reviews.tab.pending', `مستني موافقة (${num(pending.length)})`, { count: num(pending.length) }) },
                        { id: 'published', label: sw('reviews.tab.published', `منشور (${num(published.length)})`, { count: num(published.length) }) },
                        { id: 'removed', label: sw('reviews.tab.removed', `مشال (${num(removed.length)})`, { count: num(removed.length) }) },
                    ]}
                />
                {shown.length === 0 ? (
                    <p className="nq-sub">
                        {tab === 'pending'
                            ? sw('reviews.tab.empty_pending', 'مفيش تقييم مستني موافقة.')
                            : tab === 'published'
                              ? sw('reviews.tab.empty_published', 'مفيش تقييم منشور لسه.')
                              : sw('reviews.tab.empty_removed', 'مفيش تقييم اتشال.')}
                    </p>
                ) : (
                    <ul className="nq-pick">
                        {shown.map((review) => (
                            <li key={review.id}>
                                <div className="nq-pick-row">
                                    <span>
                                        <b>
                                            <span aria-hidden="true">{starsText(review.stars)}</span> {review.customerName}
                                        </b>
                                        <i>{review.at}{review.bought ? ` · ${sw('reviews.bought', 'اشترى من المحل')}` : ''}</i>
                                    </span>
                                </div>
                                {review.body ? <p className="nq-sub">{review.body}</p> : null}
                                {review.state === 'pending' ? (
                                    <>
                                        <Field
                                            label={sw('reviews.reason', 'سبب الإزالة (اختياري)')}
                                            value={reason[review.id] || ''}
                                            onChange={(value) => setReason((current) => ({ ...current, [review.id]: value }))}
                                        />
                                        <div className="nq-row">
                                            <Btn small onClick={() => act(review, 'approve')}>{sw('reviews.publish', 'وافق')}</Btn>
                                            <Btn small kind="ghost" onClick={() => act(review, 'remove')}>{sw('reviews.remove', 'شيل')}</Btn>
                                        </div>
                                    </>
                                ) : review.state === 'published' ? (
                                    <>
                                        <Field
                                            label={sw('reviews.reason', 'سبب الإزالة (اختياري)')}
                                            value={reason[review.id] || ''}
                                            onChange={(value) => setReason((current) => ({ ...current, [review.id]: value }))}
                                        />
                                        <div className="nq-row">
                                            <Btn small kind="ghost" onClick={() => act(review, 'remove')}>{sw('reviews.remove', 'شيل')}</Btn>
                                        </div>
                                    </>
                                ) : (
                                    <div className="nq-row">
                                        <Btn small kind="ghost" onClick={() => act(review, 'restore')}>{sw('reviews.restore', 'رجّع')}</Btn>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                <Note result={result} />
            </Panel>
        </>
    );
}
