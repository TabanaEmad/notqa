import React, { useState } from 'react';
import { storeWord } from '../i18n/store';
import type { Lang } from './i18n';

// خطوات التثبيت، مكتوبة في مكان واحد بيقرأ منه تاب الدليل وكارت العميل.
//
// الخطوات دي متأكدين منها من مصادر المتصفحات نفسها (ديسمبر ٢٠٢٦)، مش من الذاكرة:
// - آيفون: دليل الآيفون من آبل «تحويل موقع إلى تطبيق في سفاري» (iOS 27)،
//   ومدونة WebKit «كل موقع يقدر يبقى تطبيق على iOS» (سفاري 26).
// - أندرويد: مساعدة كروم «استخدام تطبيقات الويب» و«إنشاء اختصارات للمواقع».
// - كمبيوتر: مساعدة كروم «استخدام تطبيقات الويب (كمبيوتر)»، ومساعدة Edge
//   «تثبيت التطبيقات أو إدارتها أو إلغاء تثبيتها».
//
// حاجة مهمة: ملف manifest اللي في الصفحة بيخلي كروم على الأندرويد يثبّت
// «تطبيق» بيبدأ من start_url بتاع الملف. عشان كده كارت العميل بيستخدم
// «إنشاء اختصار» مش «تثبيت»: الاختصار بيفتح اللينك اللي العميل واقف عليه،
// والتثبيت بيفتح البرنامج من أوله. على الآيفون الاتنين واحد، لأن سفاري
// بيفتح اللينك اللي إنت عليه ومش بيقرا start_url.

export type DeviceKind = 'ios' | 'android' | 'desktop';
export type BrowserKind = 'safari' | 'chrome' | 'edge' | 'other';
export type PhoneKind = 'ios' | 'android';

export type DeviceInfo = { device: DeviceKind; browser: BrowserKind; installed: boolean };

// الجهاز اللي الصفحة مفتوحة عليه دلوقتي. الآيباد بيعرّف نفسه على إنه ماك بلمس،
// فبنقراه من maxTouchPoints زي ما آبل بتنصح.
export function readDevice(): DeviceInfo {
    const nav = typeof navigator === 'undefined' ? null : navigator;
    const ua = nav ? nav.userAgent : '';
    const touch = nav ? nav.maxTouchPoints : 0;
    const iPad = /Macintosh/.test(ua) && touch > 1;
    const ios = /iPhone|iPad|iPod/.test(ua) || iPad;
    const android = /Android/.test(ua);
    const edge = /Edg\//.test(ua);
    const opera = /OPR\//.test(ua);
    const chrome = !edge && !opera && /Chrome\/|CriOS\//.test(ua);
    const safari = !chrome && !edge && !opera && /Safari\//.test(ua);
    const device: DeviceKind = ios ? 'ios' : android ? 'android' : 'desktop';
    const browser: BrowserKind = edge ? 'edge' : chrome ? 'chrome' : safari ? 'safari' : 'other';
    let installed = false;
    try {
        installed =
            (nav as unknown as { standalone?: boolean }).standalone === true ||
            window.matchMedia('(display-mode: standalone)').matches ||
            window.matchMedia('(display-mode: minimal-ui)').matches;
    } catch {
        installed = false;
    }
    return { device, browser, installed };
}

export function useDevice(): DeviceInfo {
    const [info] = useState(readDevice);
    return info;
}

export const DEVICE_LABEL: Record<DeviceKind, string> = { ios: 'آيفون / آيباد', android: 'أندرويد', desktop: 'كمبيوتر' };
export const BROWSER_LABEL: Record<BrowserKind, string> = { safari: 'سفاري', chrome: 'كروم', edge: 'إيدج', other: 'متصفح' };
export const PHONE_LABEL: Record<PhoneKind, string> = { ios: 'آيفون', android: 'أندرويد' };

// الاسم الإنجليزي جنب العربي: الموبايل ممكن يكون مظبوط على العربي أو الإنجليزي،
// والقارئ بيدوّر على الاسم اللي شايفه قدامه.
export function L({ children }: { children: React.ReactNode }) {
    return <i className="nq-glabel">{children}</i>;
}

// نفس فكرة t() في باقي الشاشات: المفتاح في i18n/store.ts، والعربي هنا هو
// اللي بيظهر لما مفيش ترجمة. الخطوات نفسها بتفضل عربي على كارت العميل،
// لأن الكارت بيتكلم عربي مع عميل المحل في أي لغة — عشان كده الترجمة بتمر
// بالـ lang اللي الشاشة بتطلبه، ومش بتتغيّر من جوه.
const g = (lang: Lang | undefined, key: string, arabic: React.ReactNode): React.ReactNode =>
    lang && lang !== 'ar' ? storeWord(lang, key, '') || arabic : arabic;

export type Steps = { lead: React.ReactNode; steps: React.ReactNode[]; fine: React.ReactNode; warn?: React.ReactNode };

export function stepsFor(device: DeviceKind, browser: BrowserKind, lang?: Lang): Steps {
    if (device === 'ios') {
        return {
            lead: g(lang, 'guide.install.ios.lead', 'الإضافة على الآيفون بتتعمل من سفاري.'),
            steps: [
                g(lang, 'guide.install.ios.s1', <>افتح لينك البرنامج في سفاري.</>),
                g(lang, 'guide.install.ios.s2', <>
                    دوس زرار القائمة جنب العنوان <L>(Page Menu)</L>، وبعدين «مشاركة» <L>(Share)</L>. لو التابات تحت، زرار المشاركة هو اللي تحت.
                </>),
                g(lang, 'guide.install.ios.s3', <>
                    انزل لآخر القائمة ودوس «إضافة إلى الشاشة الرئيسية» <L>(Add to Home Screen)</L>. لو مش لاقيها: انزل لآخر القائمة، «تعديل الإجراءات» <L>(Edit Actions)</L>، وضيفها.
                </>),
                g(lang, 'guide.install.ios.s4', <>
                    سيب «فتح كتطبيق ويب» <L>(Open as Web App)</L> شغال.
                </>),
                g(lang, 'guide.install.ios.s5', <>دوس «إضافة» <L>(Add)</L>.</>),
            ],
            fine: g(lang, 'guide.install.ios.fine', 'أيقونة اسمها «نقطة» بتنزل على الشاشة الرئيسية، والبرنامج بيفتح من غير شريط المتصفح.'),
            warn:
                browser === 'safari'
                    ? g(lang, 'guide.install.ios.warn_safari', 'النسخة اللي على الشاشة الرئيسية بذاكرة لوحدها، غير سفاري: اللي مسجّل في سفاري مش بيبان جواها. يعني اختار مكان واحد — يا سفاري، يا الأيقونة — واشتغل منه.')
                    : g(lang, 'guide.install.ios.warn_other', 'إنت فاتح من متصفح تاني. على الآيفون الإضافة بتتعمل من سفاري، فافتح نفس اللينك في سفاري الأول. وخد بالك: النسخة اللي على الشاشة الرئيسية بذاكرة لوحدها، غير سفاري.'),
        };
    }
    if (device === 'android') {
        return {
            lead: g(lang, 'guide.install.android.lead', 'الإضافة على الأندرويد بتتعمل من كروم.'),
            steps: [
                g(lang, 'guide.install.android.s1', <>افتح لينك البرنامج في كروم.</>),
                g(lang, 'guide.install.android.s2', <>دوس ⋮ اللي على يمين شريط العنوان.</>),
                g(lang, 'guide.install.android.s3', <>
                    دوس «تثبيت وإنشاء اختصار» <L>(Install and create shortcut)</L>، وبعدين «تثبيت» <L>(Install)</L>.
                </>),
                g(lang, 'guide.install.android.s4', <>أكّد من الرسالة اللي بتظهر.</>),
            ],
            fine: g(lang, 'guide.install.android.fine', 'الأيقونة بتظهر على الشاشة الرئيسية وفي درج التطبيقات، والبرنامج بيفتح في نافذة لوحده. التطبيق بيستخدم بيانات كروم نفسه، فالمحل اللي على الجهاز بيفضل زي ما هو.'),
        };
    }
    if (browser === 'edge') {
        return {
            lead: g(lang, 'guide.install.desktop_edge.lead', 'التثبيت من إيدج على الكمبيوتر.'),
            steps: [
                g(lang, 'guide.install.desktop_edge.s1', <>افتح لينك البرنامج في إيدج.</>),
                g(lang, 'guide.install.desktop_edge.s2', <>
                    دوس ⋯ «الإعدادات وأكثر» اللي فوق يمين، وبعدين «أدوات إضافية» <L>(More tools)</L> ← «تطبيقات» <L>(Apps)</L> ← «تثبيت هذا الموقع كتطبيق» <L>(Install this site as an app)</L>.
                </>),
                g(lang, 'guide.install.desktop_edge.s3', <>أكّد التثبيت.</>),
            ],
            fine: g(lang, 'guide.install.desktop_edge.fine', 'البرنامج بيتلاقى في edge://apps، وتقدر تعمله Pin على شريط المهام أو اختصار على الديسكتوب.'),
        };
    }
    return {
        lead: g(lang, 'guide.install.desktop_chrome.lead', 'التثبيت من كروم على الكمبيوتر.'),
        steps: [
            g(lang, 'guide.install.desktop_chrome.s1', <>افتح لينك البرنامج في كروم.</>),
            g(lang, 'guide.install.desktop_chrome.s2', <>
                دوس ⋮ «المزيد» اللي فوق يمين، وبعدين «بث وحفظ ومشاركة» <L>(Cast, save, and share)</L> ← «تثبيت الصفحة كتطبيق…» <L>(Install page as app…)</L>.
            </>),
            g(lang, 'guide.install.desktop_chrome.s3', <>أكّد «تثبيت».</>),
        ],
        fine: g(lang, 'guide.install.desktop_chrome.fine', 'على بعض المواقع كروم بيحط أيقونة تثبيت جنب العنوان — لو ظهرت، دوسها وهي نفس الحكاية. البرنامج بيفتح في نافذة لوحده، وتقدر تعمله اختصار على الديسكتوب أو شريط المهام.'),
    };
}

// خطوات كارت العميل على الموبايل: اللينك نفسه هو اللي بيتحفظ، مش البرنامج.
export function cardStepsFor(device: PhoneKind): Steps {
    if (device === 'ios') {
        return {
            lead: 'على الآيفون، الإضافة بتتعمل من سفاري.',
            steps: [
                <>افتح لينك الكارت في سفاري — اللينك اللي المحل بعتهولك على واتساب.</>,
                <>
                    دوس زرار القائمة جنب العنوان <L>(Page Menu)</L>، وبعدين «مشاركة» <L>(Share)</L>.
                </>,
                <>
                    انزل لآخر القائمة ودوس «إضافة إلى الشاشة الرئيسية» <L>(Add to Home Screen)</L>.
                </>,
                <>
                    دوس «إضافة» <L>(Add)</L>. لو ظهر «فتح كتطبيق ويب» <L>(Open as Web App)</L>، سيبه شغال.
                </>,
            ],
            fine: 'أيقونة الكارت بتنزل على شاشة موبايلك، وبص عليها تفتح على نقاطك وأختامك ومكافآتك على طول.',
        };
    }
    return {
        lead: 'على الأندرويد، الحفظ بيبقى اختصار على الشاشة الرئيسية.',
        steps: [
            <>افتح لينك الكارت في كروم — اللينك اللي المحل بعتهولك على واتساب.</>,
            <>دوس ⋮ اللي على يمين شريط العنوان.</>,
            <>
                دوس «تثبيت وإنشاء اختصار» <L>(Install and create shortcut)</L>، وبعدين «إنشاء اختصار» <L>(Create shortcut)</L> — مش «تثبيت».
            </>,
            <>
                اكتب الاسم اللي يعجبك، زي «كارت المحل» ← «إضافة» <L>(Add)</L>.
            </>,
        ],
        fine: 'الاختصار بيفتح كارتك بالظبط. «تثبيت» بيفتح البرنامج من أوله، وده مش كارتك.',
    };
}

export function StepList({ steps }: { steps: Steps }) {
    return (
        <>
            <ol className="nq-gsteps">
                {steps.steps.map((step, index) => (
                    <li key={index}>{step}</li>
                ))}
            </ol>
            <p className="nq-gfine">{steps.fine}</p>
            {steps.warn ? <p className="nq-gfine is-warn">{steps.warn}</p> : null}
        </>
    );
}

// خطوات جهاز واحد، للبرنامج نفسه.
export function InstallSteps({ device, browser, lang }: { device: DeviceKind; browser: BrowserKind; lang?: Lang }) {
    return <StepList steps={stepsFor(device, browser, lang)} />;
}

export function ChipRow<T extends string>({ items, value, onPick, label }: { items: { id: T; label: string }[]; value: T; onPick: (next: T) => void; label: string }) {
    return (
        <div className="nq-chips" role="tablist" aria-label={label}>
            {items.map((item) => (
                <button key={item.id} type="button" role="tab" aria-selected={value === item.id} className={value === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => onPick(item.id)}>
                    {item.label}
                </button>
            ))}
        </div>
    );
}

export function DeviceChips({ device, onPick }: { device: DeviceKind; onPick: (next: DeviceKind) => void }) {
    const order: DeviceKind[] = ['ios', 'android', 'desktop'];
    return <ChipRow label="الجهاز" value={device} onPick={onPick} items={order.map((kind) => ({ id: kind, label: DEVICE_LABEL[kind] }))} />;
}
