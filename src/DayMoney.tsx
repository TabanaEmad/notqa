import React, { useEffect, useState } from 'react';
import { useLang } from './lib/lang';
import { storeWord } from './i18n/store';
import { Panel } from './ui';
import { liveSession } from './lib/supabase';
import type { ServerSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { courierCustody, dayReportCash, shopToday } from './lib/deliveryApi';
import { listInstallments } from './lib/installmentsApi';
import { listCashEntries } from './lib/cashApi';
import type { CashPlaceRow, CustodyRow } from './lib/deliveryApi';

// فلوس النهاردة فين: تلات سطور بدل رقم واحد.
//
// الدرج، والحساب/التحويل، والعهدة اللي مع المندوبين. التاريخ من shop_today على
// السيرفر، مش من ساعة الموبايل: يوم المحل هو اللي بيتحاسب، مش يوم الجهاز اللي
// فتح الصفحة.
//
// ومفيش أصفار كذب: لو القراءة فشلت، الشاشة بتقول إنها مش قادرة وتفضل واقفة على
// آخر رقم معروف، ومابتكتبش صفر كأنه الحقيقة.

// الفلوس بتتنسّق بلغة الشاشة: أرقام عربية و«ج.م» في العربي، وأرقام لاتينية وEGP
// في الإنجليزي والإيطالي. رقم بالعربي في واجهة إنجليزية بيبان زي خطأ.
const localeOf = (lang: string) => (lang === 'en' ? 'en-GB' : lang === 'it' ? 'it-IT' : 'ar-EG');
const CURRENCY: Record<string, string> = { ar: 'ج.م', en: 'EGP', it: 'EGP' };
const money = (value: number, lang: string) =>
    `${new Intl.NumberFormat(localeOf(lang), { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ${CURRENCY[lang] || 'ج.م'}`;
const arNum = (value: number, lang: string) => new Intl.NumberFormat(localeOf(lang)).format(value);
// يوم المحل جاي من السيرفر نص زي 2026-12-14، وده بيتعرض بأرقام عربية زي باقي
// الشاشة بدل ما يفضل لاتيني.
// يوم المحل جاي من السيرفر نص زي 2026-12-14. بيتكتب بتاريخ مقروء بلغة الشاشة
// («الثلاثاء، ١٥ ديسمبر»)، مش بصيغة ٢٠٢٦-١٢-١٥ اللي مالهاش معنى لعين صاحب محل.
const arDay = (text: string, lang: string) => {
    const ms = new Date(`${text}T12:00:00Z`).getTime();
    if (!Number.isFinite(ms)) return text;
    const locale = lang === 'en' ? 'en-GB' : lang === 'it' ? 'it-IT' : 'ar-EG';
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(ms));
};

// The server has exactly three places: drawer, account, custody. Anything else is
// shown under its own name: a line with a strange name is better than money in
// the wrong line.
const DRAWER = 'drawer';
const ACCOUNT = 'account';
const CUSTODY = 'custody';

export function DayMoney() {
    const { lang } = useLang();
    const t = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);

    const [session, setSession] = useState<ServerSession | null>(null);
    const [shopId, setShopId] = useState('');
    const [places, setPlaces] = useState<CashPlaceRow[] | null>(null);
    const [custody, setCustody] = useState<CustodyRow[]>([]);
    const [day, setDay] = useState('');
    const [problem, setProblem] = useState('');
    // The last numbers we actually saw, so a failed read never prints zeros.
    const [lastGood, setLastGood] = useState<{ drawer: number | null; account: number | null; held: number | null; others: CashPlaceRow[] } | null>(null);
    // الأقساط اللي اتقبضت النهاردة. الدرج بيرجع رقم واحد مخلوط (مبيعات + أقساط)،
    // والتفصيل بيتحسب من هنا عشان الرقم الكبير يفضل هو الدرج ومش يتعرض مرتين.
    const [installmentsToday, setInstallmentsToday] = useState<number | null>(null);
    // المرتجع النهاردة: حركة عكسية على حركة تانية (reversesId). الدرج بيشيلها من
    // رصيده، فلازم تطلع من «مبيعات كاش» كمان، وتتعرض في سطر لوحدها.
    const [reversedToday, setReversedToday] = useState<number | null>(null);

    useEffect(() => {
        let alive = true;
        void (async () => {
            const live = await liveSession();
            const linked = (live ? await resolveShopId(live) : null) || linkedShop() || '';
            if (!alive) return;
            setSession(live);
            setShopId(linked);
        })();
        return () => {
            alive = false;
        };
    }, []);

    useEffect(() => {
        if (!session || !shopId) return;
        let alive = true;
        void (async () => {
            const today = await shopToday(session, shopId);
            if (!alive) return;
            const dayText = 'error' in today ? '' : today.day;
            setDay(dayText);
            const report = await dayReportCash(session, shopId, dayText || undefined);
            const held = await courierCustody(session, shopId);
            if (!alive) return;
            if ('error' in report) {
                setProblem(t('day.err', 'مش قادر أجيب حركة اليوم.'));
                setPlaces(null);
                return;
            }
            setProblem('');
            setPlaces(report.rows);
            // The breakdown only: the custody line itself is the report's own row,
            // never a sum of these.
            setCustody('error' in held ? [] : held.rows);
            const find = (place: string) => report.rows.find((row) => String(row.place || '').trim() === place);
            const drawerRow = find(DRAWER);
            const accountRow = find(ACCOUNT);
            const custodyRow = find(CUSTODY);
            const others = report.rows.filter((row) => ![DRAWER, ACCOUNT, CUSTODY].includes(String(row.place || '').trim()));
            const cash = await listCashEntries(session, shopId, { limit: 500 });
            if (alive) {
                if ('error' in cash) {
                    setReversedToday(null);
                } else {
                    const sameDay = (at: number) => {
                        const a = new Date(at);
                        const b = new Date();
                        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
                    };
                    const back = cash.entries.filter((row) => row.reversesId && sameDay(Number(row.occurredAt) || 0));
                    setReversedToday(Math.round(back.reduce((sum, row) => sum + Math.abs(Number(row.amount) || 0), 0) * 100) / 100);
                }
            }
            const plans = await listInstallments(session, shopId);
            if (alive) {
                if ('error' in plans) {
                    setInstallmentsToday(null);
                } else {
                    const sameDay = (at: number) => {
                        const a = new Date(at);
                        const b = new Date();
                        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
                    };
                    setInstallmentsToday(Math.round(plans.payments.filter((row) => sameDay(Number(row.at) || 0)).reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100);
                }
            }
            setLastGood({
                drawer: drawerRow ? drawerRow.net : null,
                account: accountRow ? accountRow.net : null,
                held: custodyRow ? custodyRow.net : null,
                others,
            });
        })();
        return () => {
            alive = false;
        };
    }, [session, shopId, lang]);

    if (!session || !shopId) {
        return (
            <Panel title={t('day.title', 'فلوس النهاردة')} sub={t('day.needsServer', 'الشاشة دي بتقرا من السيرفر. سجّل دخول من تاب السيرفر الأول.')}>
                <p className="nq-fine">{t('day.needsServerNote', 'من غير حساب المحل مفيش أرقام بتتعرض.')}</p>
            </Panel>
        );
    }

    const drawer = lastGood ? lastGood.drawer : null;
    const account = lastGood ? lastGood.account : null;
    const held = lastGood ? lastGood.held : null;
    const others = lastGood ? lastGood.others : [];
    const nothing = places !== null && places.length === 0 && custody.length === 0;

    return (
        <Panel
            title={t('day.title', 'فلوس النهاردة')}
            sub={day ? t('day.sub', 'يوم {day} على ساعة المحل، من حركة الخزينة. مش من ساعة الموبايل.', { day: arDay(day, lang) }) : t('day.subNoDay', 'من حركة الخزينة على ساعة المحل.')}
        >
            {problem ? <p className="nq-note is-err">{problem}</p> : null}
            {nothing ? <p className="nq-fine">{t('day.empty', 'مفيش حركة النهاردة.')}</p> : null}

            <ul className="nq-daymoney">
                <li>
                    <span>{t('day.drawer', 'الدرج النهاردة')}</span>
                    <b>{drawer === null ? '—' : money(drawer, lang)}</b>
                </li>
                {/* الأقساط والمرتجع بيتعرضوا كل واحد لوحده من حركات السيرفر.
                    مفيش سطر «مبيعات» محسوب بالطرح من الدرج: الطرح ده كان بيسمّي
                    الباقي مبيعات ويخفي المرتجع لما الأقساط تكون صفر. */}
                {reversedToday !== null && reversedToday > 0 ? (
                    <li className="is-sub">
                        <span>{t('day.drawer.reversed', 'منها مرتجع (حركات السيرفر)')}</span>
                        <b>{money(reversedToday, lang)}</b>
                    </li>
                ) : null}
                {installmentsToday !== null && installmentsToday > 0 ? (
                    <li className="is-sub">
                        <span>{t('day.drawer.installments', 'منها أقساط (خطط السيرفر)')}</span>
                        <b>{money(installmentsToday, lang)}</b>
                    </li>
                ) : null}
                <li>
                    <span>{t('day.account', 'حساب / تحويل (النهاردة)')}</span>
                    <b>{account === null ? '—' : money(account, lang)}</b>
                </li>
                {held === null || held > 0 ? (
                    <li>
                        <span>{t('day.held', 'عهدة مع مندوبين (النهاردة)')}</span>
                        <b>{held === null ? '—' : money(held, lang)}</b>
                    </li>
                ) : null}
                {others.map((row, i) => (
                    <li key={`other-${i}`}>
                        <span>{row.place}</span>
                        <b>{money(row.net, lang)}</b>
                    </li>
                ))}
            </ul>

            {/* مفيش طرح بين رقمين من فترتين: عهدة النهاردة من `day_report_cash`،
                واللي مع كل مندوب رصيد قائم من `courier_custody` — رقمين مختلفين
                الفترة، وكل واحد بيتعرض بفترته. */}
            {custody.length > 0 ? (
                <div className="nq-daymoney-each">
                    <p className="nq-label">{t('day.each', 'الرصيد القائم مع كل مندوب (مش بتاع النهاردة)')}</p>
                    <ul>
                        {custody.map((row, i) => (
                            <li key={`${row.staff_id || i}`}>
                                <span>{row.staff_name || ''}</span>
                                <b>{money(Number(row.held) || 0, lang)}</b>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            <p className="nq-fine">{t('day.moved', 'حركة بين الأماكن (مش دخل ولا خرج) مش محسوبة في التلات سطور.')}</p>
        </Panel>
    );
}
