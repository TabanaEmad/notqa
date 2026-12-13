import React, { useState } from 'react';
import { activeLang, num, translate } from './lib/i18n';
import { storeWord } from './i18n/store';
import { Btn, Empty, Field, Kpi, Note, Panel, Tabs } from './ui';
import type { Result } from './ui';
import type { PostState, ShopPost } from './lib/installments';
import type { Store } from './store';

// البوستات: صاحب المحل بس. الكاشير مابيشوفهاش خالص (التاب مش في قايمة الكاشير
// في Workspace)، والموافقة والنشر والرفع كلهم هنا.
//
// البوست بيتكتب وينزل على كارت العميل بعد موافقة صاحب المحل. اللي محتاج واتساب
// API ظاهر ومقفول ومكتوب جنبه ناقص إيه — مش بيتشال.

const tr = (key: string, arabic: string, values?: Record<string, string | number>) => translate(activeLang(), key, arabic, values);
const sw = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(activeLang(), key, arabic, values);

const LOCALE: Record<string, string> = { ar: 'ar-EG', en: 'en-GB', it: 'it-IT' };
const atText = (at: number) =>
    new Intl.DateTimeFormat(LOCALE[activeLang()] || 'ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date(at));

const stateWord = (state: PostState) =>
    state === 'pending'
        ? sw('posts.state.pending', 'مستني موافقة')
        : state === 'published'
          ? sw('posts.state.published', 'منشور')
          : state === 'removed'
            ? sw('posts.state.removed', 'متشال')
            : sw('posts.state.draft', 'مسودة');

export type PostsProps = {
    store: Store;
    posts?: ShopPost[];
    // The server's write functions, once the posts table exists. Without them
    // the buttons stay visible and say what is still missing.
    onApprove?: (post: ShopPost) => Result;
    onReject?: (post: ShopPost, reason: string) => Result;
    onHide?: (post: ShopPost) => Result;
};

export function Posts({ store, posts = [], onApprove, onReject, onHide }: PostsProps) {
    const [tab, setTab] = useState<'pending' | 'published' | 'removed'>('pending');
    const [rejecting, setRejecting] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [result, setResult] = useState<Result | null>(null);

    const pending = posts.filter((post) => post.state === 'pending');
    const published = posts.filter((post) => post.state === 'published');
    const removed = posts.filter((post) => post.state === 'removed' || post.state === 'draft');
    const shown = tab === 'pending' ? pending : tab === 'published' ? published : removed;
    const target = rejecting ? posts.find((post) => post.id === rejecting) || null : null;

    const missing = sw('posts.not_wired', 'النشر على السيرفر لسه مش موصول. الكلام ده بيقفل أول ما جدول البوستات ينزل.');

    function actOne(fn: PostsProps['onApprove'], post: ShopPost) {
        if (!fn) {
            setResult({ ok: false, text: missing });
            return;
        }
        setResult(fn(post));
    }

    function actReject(post: ShopPost) {
        if (!onReject) {
            setResult({ ok: false, text: missing });
            return;
        }
        const out = onReject(post, reason.trim());
        setResult(out);
        if (out.ok) setRejecting(null);
    }

    return (
        <>
            <div className="nq-kpis">
                <Kpi value={pending.length} label={sw('posts.kpi.pending', 'مستني موافقة')} />
                <Kpi value={published.length} label={sw('posts.kpi.published', 'منشور')} />
                <Kpi value={removed.length} label={sw('posts.kpi.removed', 'متشال أو مسودة')} />
            </div>

            <Panel
                title={sw('posts.panel.title', 'بوستات المحل')}
                sub={sw('posts.panel.sub', 'اللي بيتكتب هنا بيظهر على كارت العميل بعد موافقتك. الكاشير مالوش صلاحية على البوستات: يكتب ولا ينشر.')}
            >
                <Tabs
                    label={sw('posts.tabs.label', 'حالة البوستات')}
                    value={tab}
                    onChange={(id) => { setTab(id as typeof tab); setResult(null); setRejecting(null); }}
                    items={[
                        { id: 'pending', label: sw('posts.tab.pending', `مستني موافقة (${num(pending.length)})`, { count: num(pending.length) }) },
                        { id: 'published', label: sw('posts.tab.published', `منشور (${num(published.length)})`, { count: num(published.length) }) },
                        { id: 'removed', label: sw('posts.tab.removed', `متشال (${num(removed.length)})`, { count: num(removed.length) }) },
                    ]}
                />

                {shown.length === 0 ? (
                    <Empty
                        title={tab === 'pending' ? sw('posts.empty.pending', 'مفيش بوست مستني موافقة') : tab === 'published' ? sw('posts.empty.published', 'مفيش بوست منشور') : sw('posts.empty.removed', 'مفيش بوست متشال')}
                        sub={tab === 'pending' ? sw('posts.empty.pending_sub', 'أول ما ييجي بوست جديد، هيقف هنا لحد ما توافق أو ترفض.') : undefined}
                    />
                ) : (
                    <ul className="nq-pick">
                        {shown.map((post) => (
                            <li key={post.id}>
                                <div className="nq-pick-row">
                                    <span>
                                        <b>{post.title}</b>
                                        <i>
                                            {stateWord(post.state)} · {post.createdBy} · {atText(post.createdAt)}
                                        </i>
                                    </span>
                                </div>
                                <p className="nq-sub">{post.body}</p>
                                {post.imagePath ? <p className="nq-fine">{sw('posts.image', 'فيه صورة مع البوست.')}</p> : null}
                                {post.approvedBy ? (
                                    <p className="nq-fine">{sw('posts.approved_by', `وافق عليه ${post.approvedBy}`, { who: post.approvedBy })}</p>
                                ) : null}
                                <div className="nq-row">
                                    {post.state === 'pending' ? (
                                        <>
                                            <Btn small onClick={() => actOne(onApprove, post)}>
                                                {sw('posts.publish', 'انشر')}
                                            </Btn>
                                            <Btn small kind="ghost" onClick={() => { setRejecting(post.id); setReason(''); setResult(null); }}>
                                                {sw('posts.reject', 'ارفض بسبب')}
                                            </Btn>
                                        </>
                                    ) : null}
                                    {post.state === 'published' ? (
                                        <Btn small kind="ghost" onClick={() => actOne(onHide, post)}>
                                            {sw('posts.hide', 'اخفيه')}
                                        </Btn>
                                    ) : null}
                                </div>
                                {rejecting === post.id ? (
                                    <>
                                        <Field label={sw('posts.reject_reason', 'سبب الرفض')} value={reason} onChange={setReason} hint={sw('posts.reject_hint', 'السبب بيتسجل مع البوست، وصاحبه بيشوفه.')} />
                                        <div className="nq-row">
                                            <Btn small onClick={() => actReject(post)} disabled={!reason.trim()}>
                                                {sw('posts.reject_save', 'ارفض')}
                                            </Btn>
                                            <Btn small kind="ghost" onClick={() => setRejecting(null)}>
                                                {sw('inst.cancel', 'إلغاء')}
                                            </Btn>
                                        </div>
                                    </>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
                <Note result={result} />
            </Panel>

            <Panel title={sw('posts.soon.title', 'النشر على واتساب')} sub={sw('posts.soon.sub', 'آخر بوست ينزل ستوري واتساب المحل، والعميل يوصله على واتساب.')}>
                <p className="nq-sub">{sw('posts.soon.missing', 'ناقص: واتساب API مربوط بالمحل. البوست بيتكتب وينشر على كارت العميل عادي، اللي ناقص هو الواتساب بس.')}</p>
                <Btn kind="ghost" disabled>
                    {tr('common.soon', 'قريبًا')}
                </Btn>
            </Panel>
        </>
    );
}
