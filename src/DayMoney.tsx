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

const money = (value: number) => `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Math.round(value * 100) / 100)} ج.م`;
const arNum = (value: number) => new Intl.NumberFormat('ar-EG').format(value);
// يوم المحل جاي من السيرفر نص زي 2026-12-14، وده بيتعرض بأرقام عربية زي باقي
// الشاشة بدل ما يفضل لاتيني.
const arDay = (text: string) => text.replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);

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
            sub={day ? t('day.sub', 'يوم {day} على ساعة المحل، من حركة الخزينة. مش من ساعة الموبايل.', { day: arDay(day) }) : t('day.subNoDay', 'من حركة الخزينة على ساعة المحل.')}
        >
            {problem ? <p className="nq-note is-err">{problem}</p> : null}
            {nothing ? <p className="nq-fine">{t('day.empty', 'مفيش حركة النهاردة.')}</p> : null}

            <ul className="nq-daymoney">
                <li>
                    <span>{t('day.drawer', 'الدرج النهاردة')}</span>
                    <b>{drawer === null ? '—' : money(drawer)}</b>
                </li>
                {drawer !== null && installmentsToday !== null && installmentsToday > 0 ? (
                    <>
                        <li className="is-sub">
                            <span>{t('day.drawer.sales', 'منها مبيعات كاش')}</span>
                            <b>{money(Math.round((drawer - installmentsToday - (reversedToday || 0)) * 100) / 100)}</b>
                        </li>
                        {reversedToday && reversedToday > 0 ? (
                            <li className="is-sub">
                                <span>{t('day.drawer.reversed', 'منها مرتجع')}</span>
                                <b>{money(reversedToday)}</b>
                            </li>
                        ) : null}
                        <li className="is-sub">
                            <span>{t('day.drawer.installments', 'منها أقساط')}</span>
                            <b>{money(installmentsToday)}</b>
                        </li>
                    </>
                ) : null}
                <li>
                    <span>{t('day.account', 'حساب / تحويل (النهاردة)')}</span>
                    <b>{account === null ? '—' : money(account)}</b>
                </li>
                {held === null || held > 0 ? (
                    <li>
                        <span>{t('day.held', 'عهدة مع مندوبين')}</span>
                        <b>{held === null ? '—' : money(held)}</b>
                    </li>
                ) : null}
                {others.map((row, i) => (
                    <li key={`other-${i}`}>
                        <span>{row.place}</span>
                        <b>{money(row.net)}</b>
                    </li>
                ))}
            </ul>

            {held !== null && held > 0 && Math.round((held - custody.reduce((sum, row) => sum + (Number(row.held) || 0), 0)) * 100) / 100 > 0 ? (
                <p className="nq-fine">
                    {t('day.held.unassigned', 'غير منسوب لمندوب: {amount}', {
                        amount: money(Math.round((held - custody.reduce((sum, row) => sum + (Number(row.held) || 0), 0)) * 100) / 100),
                    })}
                </p>
            ) : null}
            {custody.length > 0 ? (
                <div className="nq-daymoney-each">
                    <p className="nq-label">{t('day.each', 'مع كل مندوب')}</p>
                    <ul>
                        {custody.map((row, i) => (
                            <li key={`${row.staff_id || i}`}>
                                <span>{row.staff_name || ''}</span>
                                <b>{money(Number(row.held) || 0)}</b>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            <p className="nq-fine">{t('day.moved', 'حركة بين الأماكن (مش دخل ولا خرج) مش محسوبة في التلات سطور.')}</p>
        </Panel>
    );
}
