import React, { useEffect, useMemo, useState } from 'react';
import { Callout, CopyButton } from './kit';
import { Btn, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { balanceOf, customersLabel, dayKey, daysSince, entryText, formatDay, formatTime, pointsLabel, stampsLabel, summaryOf, summaryText, todayKey } from './lib/model';
import { PAY_LABEL, agingOf, dayLabel, dayReport, egp, invoiceLabel, lowStock, monthKey, monthReport, openShift, totalOwed } from './lib/ops';
import { SESSION_EVENT, liveSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop, pendingSales} from './lib/sync';
import { dayReportCash, shopLoyaltyTotals, shopMonthReport, shopToday } from './lib/deliveryApi';
import { countInvoices, countReversals, listInvoices, listReversals } from './lib/invoicesApi';
import type { ReversalRow } from './lib/invoicesApi';
import { countCustomers } from './lib/customersApi';
import { useLoyaltyOpening } from './lib/loyaltyOpening';
import { drawerBalance } from './lib/cashApi';
import type { Store } from './store';
import { ReportBar } from './ReportBar';
import { dayDoc, serverDayDoc, serverSummaryText } from './lib/docs';
import { useServerShift } from './serverShift';
import { MethodBars, SalesLine, StampsRing } from './Charts';
import { useLang } from './lib/lang';

const UNDO_WINDOW = 15 * 60 * 1000;

export function Dashboard({ store, onOpen }: { store: Store; onOpen: (group: string, sub: string) => void }) {
    // رقم واحد للفلوس، ومن السيرفر: نفس اللي في «فلوس النهاردة». دفتر الجهاز مش
    // بيتعرض هنا خالص عشان ما يبقاش في رقمين بيتناقضوا على نفس الشاشة.
    const [drawerToday, setDrawerToday] = useState<number | null>(null);
    // المحل مربوط بالسيرفر ولا لأ. لما يبقى مربوط وقراءة أرقامه تفشل، مفيش تصدير
    // من دفتر الجهاز بدل أرقام السيرفر — ده مش وضع «جهاز لوحده»، ده فشل قراءة.
    // مربوط ولا لأ معروف من الجهاز نفسه قبل أي طلب: المحل اللي ليه لينك على
    // السيرفر مابيبدأش الشاشة بدفتر الجهاز. الأول كان `false` لحد ما أول قراءة
    // ترد، فالسطر الأول كان بيعرض أرقام دفتر الجهاز («من الجهاز»، ٥٠ ج الأسبوع)
    // لحظة قبل أرقام السيرفر — نفس اللحظة اللي التستر شافها.
    const [serverLinked, setServerLinked] = useState<boolean>(() => Boolean(linkedShop()));
    // «بيتجاب» حاجة، و«فشل» حاجة تانية، ولكل فشل سببه. الشريط والكروت والحلقة
    // بيقروا من الحالة دي بدل ما يخمّنوا من غياب الأرقام.
    const [dayState, setDayState] = useState<{ kind: 'loading' } | { kind: 'ok' } | { kind: 'failed'; reason: 'bills' | 'day' | 'session' }>({ kind: 'loading' });
    const [waiting, setWaiting] = useState(0);
    useEffect(() => {
        let alive = true;
        setWaiting(pendingSales().length);
        void (async () => {
            const session = await liveSession();
            // ربط المحل هو الفيصل، مش الجلسة: جلسة قديمة على جهاز مش مربوط مالهاش
            // حق تحوّل شاشة الجهاز لشاشة سيرفر. ومفيش `resolveShopId` هنا عشان
            // مايعملش ربط تلقائي لمحل السيرفر على جهاز مش مربوط.
            const shopId = linkedShop() || '';
            if (!alive) return;
            setServerLinked(Boolean(shopId));
            if (!session || !shopId) return;
            // نفس الرقم اللي في «الخزينة» بالظبط: رصيد الدرج من `drawer_balance`،
            // مش صافي حركة اليوم من تقرير تاني. رقمين لنفس الدرج على شاشتين
            // معناهما إن واحد فيهم غلط، والمستخدم مش عنده طريقة يعرف مين.
            const drawer = await drawerBalance(session, shopId);
            if (!alive) return;
            if ('error' in drawer) {
                setDrawerToday(null);
                return;
            }
            setDrawerToday(Number(drawer.balance.drawer) || 0);
        })();
        return () => {
            alive = false;
        };
    }, []);

    // أرقام اليوم والأسبوع من السيرفر، من **مصدر واحد**: فواتير المحل (`list_invoices`)
    // — نفس اللي شاشة الفواتير وكارت «الدفع النهاردة» بيقراها، فمستحيل رقمين
    // لنفس الحاجة يختلفوا. يوم المحل بييجي من `shop_today`، والتجميع على يوم
    // القاهرة مش على UTC، عشان اليوم ما يتقسمش نصين.
    //
    // ولو السيرفر وقع: الرقم اللي اتقرا آخر مرة بيفضل زي ما هو، ومحاولة تانية
    // بتحصل لوحدها أول ما الشبكة ترجع أو الصفحة تبقى نشطة — مش لازم ريلود.
    const [serverDay, setServerDay] = useState<{
        day: string;
        sales: number;
        invoices: number;
        average: number;
        customers: number;
        // null يعني قراءة العملاء فشلت: الشاشة بتكتب «—» مش صفر.
        newCustomers: number | null;
        card: number;
        walkIn: number;
        top: { amount: number; name: string } | null;
        // الرد وصل سقف الجلب: الأرقام عينة مش إجمالي فترة.
        capped: boolean;
        methods: { method: string; total: number; count: number }[];
        week: { day: string; sales: number }[];
        yesterday: number;
    } | null>(null);
    const [serverCards, setServerCards] = useState<{ customers: number; points: number; stamps: number } | null>(null);
    // الدالة اللي بتعدّ العملاء لسه مش مطبَّقة على القاعدة: الشاشة بتقول «محتاجة
    // تحديث صغير على السيرفر» بدل ما تجمع صفوف مسقوفة على الجهاز وتسمّيها رقم السيرفر.
    const [cardsMissing, setCardsMissing] = useState(false);
    // التحميل مش فشل: الشاشة بتقول «بيتجاب» ولا بتقول «مش متاح» إلا لما القراءة تفشل.
    const [peopleState, setPeopleState] = useState<'loading' | 'ok' | 'failed'>('loading');
    // صافي الشهر: من السيرفر لما الدالة تكون مطبَّقة، ودفتر الجهاز (معلَّم «من
    // الجهاز») لما المحل مش مربوط أو الدالة لسه مش موجودة على القاعدة، و«—» لما
    // القراءة نفسها تفشل. ثلاث حالات، وكل واحدة بتقول مصدرها على الشاشة.
    const [monthState, setMonthState] = useState<{ kind: 'loading' } | { kind: 'ok'; net: number; days: number } | { kind: 'failed' } | { kind: 'device' }>({ kind: 'loading' });
    useEffect(() => {
        let alive = true;
        const cairoDay = (ms: number) =>
            new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
        const shift = (day: string, by: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + by * 86400000).toISOString().slice(0, 10);

        const read = async () => {
            const live = await liveSession();
            const shop = linkedShop() || '';
            if (!alive) return;
            setServerLinked(Boolean(shop));
            if (!live || !shop) {
                // محل مربوط من غير جلسة (أو جهاز لوحده): قراءة العملاء مش جاية،
                // والسبب بيتقال: مفيش جلسة، مش «فشلت».
                setPeopleState('failed');
                if (shop) setDayState({ kind: 'failed', reason: 'session' });
                // مفيش جلسة: الشهر بيرجع لدفتر الجهاز، ومكتوب جنبه «من الجهاز».
                setMonthState({ kind: 'device' });
                return;
            }
            // صافي الشهر مستقل عن يوم المحل وعن الفواتير: بيتبعت مع `shop_today` في
            // نفس اللحظة، وحالته بتتحط قبل أي `return` عشان مايفضلش «بيتجاب» للأبد.
            const [today, month] = await Promise.all([shopToday(live, shop), shopMonthReport(live, shop)]);
            if (!alive) return;
            if ('ok' in month && month.ok) {
                setMonthState({ kind: 'ok', net: month.report.total.net, days: month.report.days.length });
            } else if ('missing' in month && month.missing) {
                // الدالة لسه مش مطبَّقة على القاعدة: بديل دفتر الجهاز معلَّم بوضوح.
                setMonthState({ kind: 'device' });
            } else {
                setMonthState({ kind: 'failed' });
            }
            // يوم المحل من السيرفر. لو مجابش، مفيش يوم: مش بنستعمل تاريخ الجهاز،
            // لأن بعد منتصف الليل في القاهرة تاريخ UTC بيبقى إمبارح.
            const day = !('error' in today) && today.day ? today.day : '';
            if (!day) {
                setServerDay(null);
                setPeopleState('failed');
                setDayState({ kind: 'failed', reason: 'day' });
                return;
            }
            const days = [-6, -5, -4, -3, -2, -1, 0].map((by) => shift(day, by));
            const [bills, peopleCount, totals, reversedToday, invoiceCount, reversedInvoiceCount, reversalCount] = await Promise.all([
                listInvoices(live, shop, { from: days[0], to: day, limit: 500 }),
                countCustomers(live, shop, { createdFrom: `${day}T00:00:00+02:00`, createdTo: `${day}T23:59:59.999+02:00` }),
                shopLoyaltyTotals(live, shop),
                listReversals(live, shop, { from: day, to: day }),
                countInvoices(live, shop, { from: day, to: day }),
                countInvoices(live, shop, { from: day, to: day, statuses: ['void'] }),
                countReversals(live, shop, { from: day, to: day }),
            ]);
            if (!alive) return;
            // عدّاد المرتجعات مستقل عن قراءة الفواتير: فشل أحدهما ما بيسيبش
            // التاني على «—» من غير سبب.
            if ('ok' in reversedToday && reversedToday.ok) {
                setReversals({ count: reversalCount.ok ? reversalCount.count : null, last: reversedToday.rows[0] || null });
            } else {
                setReversals({ count: reversalCount.ok ? reversalCount.count : null, last: null, missing: Boolean('missing' in reversedToday && reversedToday.missing) });
            }
            if (!alive) return;
            // أرقام العملاء من الدالة اللي بتعدّهم على القاعدة، مش جمع على الجهاز:
            // قراءة العملاء وسجل الولاء على الجهاز مسقوفتين، فالمجموع كان بيطلع
            // ناقص من غير ما يقول. قراءة العملاء مستقلة عن الفواتير وبتتحسب الأول،
            // عشان فشل الفواتير مايسيبش حلقة الأختام على «بتتجاب» للأبد.
            if ('ok' in totals && totals.ok) {
                setPeopleState('ok');
                setCardsMissing(false);
                setServerCards({ customers: totals.totals.customers, points: totals.totals.points, stamps: totals.totals.stamps });
            } else if ('missing' in totals && totals.missing) {
                // الدالة لسه مش موجودة على القاعدة: مفيش بديل من الجهاز هنا،
                // والشاشة بتقول إن السيرفر محتاج تحديث بدل ما تكتب رقم ناقص.
                setPeopleState('failed');
                setCardsMissing(true);
                setServerCards(null);
            } else {
                setPeopleState('failed');
                setCardsMissing(false);
                setServerCards(null);
            }
            // قراءة فشلت مش صفر: بنسيب اللي على الشاشة زي ما هو بدل ما نكتب رقم غلط.
            if (!('ok' in bills) || !bills.ok || !invoiceCount.ok || !reversedInvoiceCount.ok) {
                setServerDay(null);
                setDayState({ kind: 'failed', reason: 'bills' });
                return;
            }
            // نفس تعريف شاشة «التقارير من السيرفر» بالحرف: فاتورة ملغية أو مرتجعة
            // مش مبيعات، والفلوس مجموع `total` للباقي.
            const reversed = (status: string) => ['void'].includes(String(status || '').toLowerCase());
            const rows = bills.invoices.filter((row) => !reversed(row.status));
            const todayRows = rows.filter((row) => cairoDay(row.issuedAt) === day);
            const methods = new Map<string, { total: number; count: number }>();
            for (const row of todayRows) {
                const key = row.paymentMethod || 'cash';
                const seen = methods.get(key) || { total: 0, count: 0 };
                methods.set(key, { total: seen.total + row.total, count: seen.count + 1 });
            }
            const named = new Set(todayRows.map((row) => row.customerCode || row.customerName).filter(Boolean));
            // New-customer count comes from an exact HEAD count, not the bounded
            // customer detail rows. A failed count remains unavailable, never zero.
            const fresh = peopleCount.ok ? peopleCount.count : null;
            const sales = todayRows.reduce((sum, row) => sum + row.total, 0);
            // الكارت والزائر من نفس صفوف السيرفر اللي المجموع منها: اللي ليه عميل
            // على الفاتورة كارت، والباقي زائر. مش من دفتر الجهاز.
            const card = todayRows.filter((row) => row.customerCode || row.customerName).reduce((sum, row) => sum + row.total, 0);
            const walkIn = sales - card;
            // أعلى فاتورة النهاردة من نفس الصفوف، مش من دفتر الجهاز (اللي بيطلع صفر
            // لما الفواتير تكون على السيرفر بس).
            const topRow = todayRows.reduce<{ amount: number; name: string } | null>((best, row) => {
                const amount = Number(row.total) || 0;
                if (!best || amount > best.amount) return { amount, name: row.customerName || row.customerCode || '' };
                return best;
            }, null);
            const week = days.map((key) => ({
                day: key,
                sales: rows.filter((row) => cairoDay(row.issuedAt) === key).reduce((sum, row) => sum + row.total, 0),
            }));
            setDayState({ kind: 'ok' });
            setServerDay({
                day,
                sales,
                invoices: Math.max(invoiceCount.count - reversedInvoiceCount.count, 0),
                average: invoiceCount.count > reversedInvoiceCount.count ? Math.round(sales / (invoiceCount.count - reversedInvoiceCount.count)) : 0,
                customers: named.size,
                newCustomers: fresh,
                card,
                walkIn,
                top: topRow,
                capped: bills.invoices.length >= 500,
                methods: Array.from(methods, ([method, value]) => ({ method, total: value.total, count: value.count })).sort((a, b) => b.total - a.total),
                week,
                yesterday: week[week.length - 2] ? week[week.length - 2].sales : 0,
            });

        };

        void read();
        // المحاولة التانية: الشبكة رجعت، الصفحة بقت نشطة، الجلسة اتغيرت، أو كل دقيقة.
        const tick = () => {
            void read();
        };
        const onVisible = () => {
            if (document.visibilityState === 'visible') tick();
        };
        window.addEventListener('online', tick);
        window.addEventListener(SESSION_EVENT, tick);
        document.addEventListener('visibilitychange', onVisible);
        const timer = window.setInterval(tick, 60000);
        return () => {
            alive = false;
            window.removeEventListener('online', tick);
            window.removeEventListener(SESSION_EVENT, tick);
            document.removeEventListener('visibilitychange', onVisible);
            window.clearInterval(timer);
        };
    }, []);

    // المرتجعات: عدّاد النهاردة وآخر واحدة، من صف الفواتير نفسه (مين وامتى وليه).
    // في محل على الجهاز (مفيش سيرفر) بيتحسب من فواتير دفتر الجهاز.
    const [reversals, setReversals] = useState<{ count: number | null; last: ReversalRow | null; missing?: boolean } | null>(null);
    const [undoNote, setUndoNote] = useState<Result | null>(null);
    // The screen's words go through the dictionary; the numbers, dates and money
    // follow the same language, so a row never mixes «٢٠٢٦» with «EGP».
    const { t, money, num, lang, day: dayText, time: timeText } = useLang();
    // الأرصدة اللي لسه على الجهاز: بتترفع مرة واحدة أول ما المحل يفتح، والسطر
    // ده بيقول اللي ما اترفعش — من غير ما يدّي إحساس إنه اتحوّل.
    const { state: loyaltyOpening, retry: retryLoyaltyOpening } = useLoyaltyOpening(store);
    const { customers, ledger, shop } = store.data;

    const today = todayKey();
    const summary = useMemo(() => summaryOf(store.data, today), [store.data, today]);
    const opsMonth = useMemo(() => monthReport(store.ops, monthKey(Date.now())), [store.ops]);
    const earn = useMemo(() => ledger.filter((entry) => entry.kind === 'earn'), [ledger]);
    const day = useMemo(() => dayReport(store.ops, earn, today), [store.ops, earn, today]);
    const hereToday = store.ops.people.punches.filter((punch) => punch.d === today).length;
    // الوردية من السيرفر زي شاشة الورديات: نفس المصدر، فمستحيل اللوحة تقول
    // «مفيش وردية» والوردية شغالة. وقراءة فشلت ليها حالتها، مش «مفيش».
    const shiftState = useServerShift();
    const deviceShift = openShift(store.ops.front);
    const shiftOpen: boolean | null =
        shiftState.kind === 'open' ? true : shiftState.kind === 'none' ? false : shiftState.kind === 'device' ? Boolean(deviceShift) : null;

    const numbers = useMemo(() => {
        const todayVisits = earn.filter((entry) => dayKey(entry.at) === today);
        let points = 0;
        let stamps = 0;
        for (const customer of customers) {
            const balance = balanceOf(store.data.carry, ledger, customer.id);
            points += balance.points;
            stamps += balance.stamps;
        }
        const redeems = ledger.filter((entry) => entry.kind === 'redeem').length;
        const average = earn.length ? Math.round(earn.reduce((sum, entry) => sum + (entry.amount || 0), 0) / earn.length) : 0;
        return { todayVisits: todayVisits.length, points, stamps, redeems, average };
    }, [customers, earn, ledger, store.data.carry, today]);

    // The last seven days, counted the same way as the day report, so the bars
    // and the number under them cannot disagree.
    const week = useMemo(() => {
        if (serverDay) {
            const days = serverDay.week.map((row) => ({ day: row.day, sales: row.sales, net: row.sales }));
            const peak = Math.max(1, ...days.map((row) => row.sales));
            return { days, peak, total: days.reduce((sum, row) => sum + row.sales, 0) };
        }
        const days: { day: string; sales: number; net: number }[] = [];
        for (let back = 6; back >= 0; back -= 1) {
            const key = dayKey(Date.now() - back * 86400000);
            const report = dayReport(store.ops, earn, key);
            days.push({ day: key, sales: report.sales, net: report.net });
        }
        const peak = Math.max(1, ...days.map((row) => row.sales));
        return { days, peak, total: days.reduce((sum, row) => sum + row.sales, 0) };
    }, [earn, store.ops, serverDay]);

    const lapsed = useMemo(
        () =>
            customers
                .map((customer) => {
                    const mine = ledger.filter((entry) => entry.customerId === customer.id);
                    return { customer, lastDays: mine.length ? daysSince(mine[0].at) : 999 };
                })
                .filter((row) => row.lastDays >= 30),
        [customers, ledger],
    );

    const alerts = useMemo(() => {
        const rows: { title: string; detail: string; group: string; sub: string; action: string; tone: 'warn' | 'note' }[] = [];
        const low = lowStock(store.ops.stock);
        if (low.length > 0) {
            rows.push({
                title: t('dash.alerts.low_stock', `${num(low.length)} صنف تحت الحد الأدنى`, { count: num(low.length) }),
                detail: low.slice(0, 3).map((item) => t('dash.alerts.item_qty', `${item.name} (${num(item.qty)})`, { name: item.name, qty: num(item.qty) })).join(' · '),
                group: 'stock',
                sub: '',
                action: t('dash.alerts.goto_stock', 'المخزون'),
                tone: 'warn',
            });
        }
        const aging = agingOf(store.ops.partners);
        const overdue = aging.reduce((sum, row) => sum + row.late + row.late30, 0);
        const overdueOld = aging.reduce((sum, row) => sum + row.late, 0);
        if (overdue > 0.01 && !store.books?.stale) {
            rows.push({
                title: t('dash.alerts.supplier_late', `مستحق لموردين متأخر ${money(overdue)}`, { amount: money(overdue) }),
                detail:
                    overdueOld > 0.01
                        ? t('dash.alerts.supplier_late_old', `${aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · ')} — منهم ${money(overdueOld)} فاتوا ${num(30)} يوم`, { names: aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · '), amount: money(overdueOld) })
                        : t('dash.alerts.supplier_late_new', `${aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · ')} — كلهم متأخرين أقل من ${num(30)} يوم`, { names: aging.filter((row) => row.late + row.late30 > 0).map((row) => row.name).join(' · ') }),
                group: 'money',
                sub: 'suppliers',
                action: t('dash.alerts.goto_suppliers', 'الموردين'),
                tone: 'warn',
            });
        }
        if (shiftOpen === false) {
            rows.push({
                title: t('dash.alerts.no_shift', 'مفيش وردية مفتوحة'),
                detail: t('dash.alerts.no_shift_detail', 'فاتورة النهاردة مش هتتحسب على وردية، والفرق في الدرج مش هيبان.'),
                group: 'money',
                sub: 'shifts',
                action: t('dash.alerts.open_shift', 'افتح وردية'),
                tone: 'note',
            });
        }
        const missingOut = store.ops.people.punches.filter((punch) => punch.d === today && punch.o === null).length;
        if (missingOut > 0) {
            rows.push({
                title: t('dash.alerts.missing_out', `${num(missingOut)} موظف مسجل حضور من غير انصراف`, { count: num(missingOut) }),
                detail: t('dash.alerts.missing_out_detail', 'ده بيأثر على كشف الحضور وحساب الإضافي.'),
                group: 'people',
                sub: 'attendance',
                action: t('dash.alerts.goto_attendance', 'الحضور'),
                tone: 'note',
            });
        }
        if (lapsed.length > 0) {
            rows.push({
                title: t('dash.alerts.lapsed', `${customersLabel(lapsed.length, num)} غايبين من ${num(30)} يوم`, { count: num(lapsed.length) }),
                detail: t('dash.alerts.lapsed_detail', 'الرسايل جاهزة للنسخ في تبويب الرسايل.'),
                group: 'marketing',
                sub: '',
                action: t('dash.alerts.goto_messages', 'الرسايل'),
                tone: 'note',
            });
        }
        return rows;
        // The words are part of the result, so a language change has to rebuild
        // them: without t here the alerts kept the language they were built in.
    }, [lapsed.length, shiftOpen, store.ops.people.punches, store.ops.partners, store.ops.stock, today, t, num, money]);

    // الدور والوقت بلغة الشاشة: الاسم بيانات، والدور والوقت بيتنسّقوا زي باقي
    // الشاشة (إنجليزي ٥:٠٥ م، إيطالي ٢٤ ساعة).
    const roleWord = (value: string): string => {
        const key = String(value || '').trim().toLowerCase();
        if (key === 'owner') return t('app.role.owner', 'صاحب المحل');
        if (key === 'developer') return t('app.role.developer', 'مبرمج المشروع');
        if (key === 'cashier') return t('app.role.cashier', 'كاشير');
        return '';
    };
    const whenText = (ms: number): string => {
        if (lang === 'ar') return `${dayText(ms)} ${timeText(ms)}`;
        const date = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short' }).format(new Date(ms));
        const clock = lang === 'en' ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms)) : timeText(ms);
        return `${date} ${clock}`;
    };

    // المرتجعات على اللوحة: عدّاد النهاردة وآخر واحدة باسمها ووقتها وسببها.
    // محل مربوط: من صف الفواتير على السيرفر. محل على الجهاز: من دفتر الجهاز.
    const deviceReversedToday = store.ops.front.invoices.filter((row) => row.voidedAt && dayKey(row.voidedAt) === today);
    const reversalCount = serverLinked ? (reversals?.count ?? null) : deviceReversedToday.length;
    const lastReversal: ReversalRow | null = serverLinked
        ? reversals?.last || null
        : deviceReversedToday[0]
          ? {
                id: deviceReversedToday[0].id,
                number: invoiceLabel(deviceReversedToday[0]),
                total: deviceReversedToday[0].total,
                reversedAt: deviceReversedToday[0].voidedAt || 0,
                reversedByName: deviceReversedToday[0].voidedBy || '',
                reversedByRole: deviceReversedToday[0].voidedRole || '',
                reversalNote: deviceReversedToday[0].voidReason || '',
                customerName: deviceReversedToday[0].customerName || '',
            }
          : null;

    const todayRevenue = serverDay ? serverDay.sales : summary.revenue;
    const yesterdayRevenue = serverDay ? serverDay.yesterday : summary.yesterdayRevenue;
    const change = yesterdayRevenue > 0 ? Math.round(((todayRevenue - yesterdayRevenue) / yesterdayRevenue) * 100) : null;
    // أعلى فاتورة: من صفوف السيرفر لما الشاشة على السيرفر، ومن دفتر الجهاز لما
    // الدفتر هو المصدر. لو السيرفر مردّش صفوف، بنقول «—» مش صفر.
    const topAmount = serverDay ? (serverDay.top ? serverDay.top.amount : null) : summary.top ? summary.top.amount : 0;
    const topName = serverDay ? (serverDay.top ? serverDay.top.name.split(' ')[0] : '—') : summary.top ? summary.top.name.split(' ')[0] : '—';
    const topText = topAmount === null ? '—' : money(topAmount);
    // محل مربوط وأرقامه مش متاحة (تحميل أو فشل): الأرقام اللي مصدرها السيرفر
    // بتتقري «—» بدل ما تتحول لدفتر الجهاز تحت نفس العنوان.
    const serverMissing = serverLinked && !serverDay;
    const dayLoading = serverMissing && dayState.kind === 'loading';
    const serverGap = serverMissing && dayState.kind === 'failed';
    const gapReason = dayState.kind === 'failed' ? dayState.reason : null;
    // جملة الحكم تحت الأرقام: نفس حالة الشاشة، ومفيش فرع بيوصف دفتر الجهاز على
    // محل مربوط — لا أثناء التحميل ولا في أي فشل.
    const verdict = dayLoading
        ? t('dash.verdict.loading', 'أرقام النهاردة بتتجاب من السيرفر…')
        : serverMissing
          ? gapReason === 'day'
              ? t('dash.verdict.no_day', 'أرقام النهاردة مش متاحة دلوقتي — يوم المحل مش متاح من السيرفر.')
              : gapReason === 'session'
                ? t('dash.verdict.no_session', 'أرقام النهاردة مش متاحة دلوقتي — مفيش جلسة سيرفر على الجهاز ده.')
                : t('dash.verdict.unavailable', 'أرقام النهاردة مش متاحة دلوقتي — قراءة فواتير السيرفر فشلت.')
          : (serverDay ? serverDay.invoices : summary.visits) === 0
            ? t('dash.verdict.no_visits', 'مفيش زيارة مسجلة النهاردة لسه.')
            : change === null
              ? t('dash.verdict.no_yesterday', `مفيش مبيعات مسجلة إمبارح، فمفيش مقارنة. أعلى فاتورة النهاردة ${topText} لـ${topName}.`, { top: topText })
              : change === 0
                ? t('dash.verdict.same', `زي إمبارح بالظبط. أعلى فاتورة ${topText}.`, { top: topText })
                : change > 0
                  ? t('dash.verdict.up', `أعلى من إمبارح بـ${num(change)}٪. أعلى فاتورة ${topText}.`, { change: num(change), top: topText })
                  : t('dash.verdict.down', `أقل من إمبارح بـ${num(Math.abs(change))}٪. أعلى فاتورة ${topText}.`, { change: num(Math.abs(change)), top: topText });

    return (
        <>
            {/* الملف والورقة من نفس أرقام الشاشة: لو الشاشة على السيرفر، الورقة من
                فواتير السيرفر؛ ولو قراءة السيرفر فشلت، الشاشة نفسها على دفتر الجهاز
                والتقرير بيقول كده في سطره. */}
            <ReportBar
                doc={serverDay ? serverDayDoc(store, serverDay) : dayDoc(store, todayKey())}
                note={
                    serverDay
                        ? t('dash.reportbar_server', 'تقرير النهاردة من فواتير السيرفر — نفس أرقام الشاشة.')
                        : dayLoading
                          ? t('dash.reportbar_loading', 'بيتجاب من السيرفر… الملف والورقة بيقفلوا لحد ما القراءة تخلص.')
                          : serverLinked
                            ? t('dash.reportbar_device_linked', 'أرقام السيرفر مش متاحة دلوقتي، فمفيش ملف ولا ورقة لحد ما القراءة ترجع.')
                            : t('dash.reportbar_device', 'الشاشة دي على دفتر الجهاز، فالتقرير من دفتر الجهاز زي ما الشاشة بتقول.')
                }
                blocked={
                    dayLoading
                        ? t('dash.reportbar_blocked_loading', 'الملف والورقة مقفولين: أرقام السيرفر لسه بتتجاب. ثانية وجرّب تاني.')
                        : serverLinked && !serverDay
                          ? t('dash.reportbar_blocked', 'الملف والورقة مقفولين: المحل مربوط بالسيرفر وقراءة أرقامه فشلت. مش بنصدّر دفتر الجهاز بدل أرقام السيرفر. جرّب تاني.')
                        : serverDay && serverDay.capped
                          ? t('dash.reportbar_capped', 'الملف والورقة مقفولين: آخر ٧ أيام فيها أكتر من {cap} فاتورة، فاللي على الشاشة عينة مش إجمالي.', { cap: num(500) })
                          : undefined
                }
            />
            <div className="nq-kpis">
                <Kpi
                    value={serverCards ? num(serverCards.customers) : serverLinked ? '—' : num(customers.length)}
                    label={serverCards ? t('dash.kpi.customers', 'عميل مسجل') : serverLinked ? (peopleState === 'loading' && dayLoading ? t('dash.kpi.loading', 'عميل مسجل · بيتجاب…') : t('dash.kpi.customers_unknown', 'عميل مسجل · مش متاح دلوقتي')) : t('dash.kpi.customers_device', 'عميل مسجل · من الجهاز')}
                />
                <Kpi
                    value={serverDay ? num(serverDay.invoices) : serverLinked ? '—' : num(numbers.todayVisits)}
                    label={serverDay ? t('dash.kpi.visits_today', 'زيارة النهاردة') : serverLinked ? (dayLoading ? t('dash.kpi.loading_visits', 'زيارة النهاردة · بتتجاب…') : t('dash.kpi.visits_unknown', 'زيارة النهاردة · مش متاحة دلوقتي')) : t('dash.kpi.visits_today_device', 'زيارة النهاردة · من الجهاز')}
                />
                <Kpi
                    value={serverCards ? num(serverCards.points) : serverLinked ? '—' : num(numbers.points)}
                    label={serverCards ? t('dash.kpi.open_points', 'نقاط مفتوحة') : serverLinked ? t('dash.kpi.open_points_unknown', 'نقاط مفتوحة · مش متاحة دلوقتي') : t('dash.kpi.open_points_device', 'نقاط مفتوحة · من الجهاز')}
                />
                <Kpi
                    value={serverCards ? num(serverCards.stamps) : serverLinked ? '—' : num(numbers.stamps)}
                    label={serverCards ? t('dash.kpi.open_stamps', 'أختام مفتوحة') : serverLinked ? t('dash.kpi.open_stamps_unknown', 'أختام مفتوحة · مش متاحة دلوقتي') : t('dash.kpi.open_stamps_device', 'أختام مفتوحة · من الجهاز')}
                />
            </div>

            {reversalCount !== null && reversalCount > 0 ? (
                <Callout title={t(reversalCount === 1 ? 'dash.reversals.title_one' : 'dash.reversals.title', '{count} فاتورة مرتجعة النهاردة', { count: num(reversalCount) })} tone="warning">
                    {lastReversal ? (
                        <p className="nq-callout-p">
                            {t('dash.reversals.last', 'آخر واحدة: {number} · {amount} · رجّعها {name} · {role} · {when} — {reason}', {
                                number: lastReversal.number || '—',
                                amount: money(lastReversal.total),
                                name: lastReversal.reversedByName || t('dash.reversals.unknown', 'مش مسجّل'),
                                role: roleWord(lastReversal.reversedByRole) || t('dash.reversals.role_unknown', 'الدور مش مسجّل'),
                                when: lastReversal.reversedAt ? whenText(lastReversal.reversedAt) : '—',
                                reason: lastReversal.reversalNote || t('dash.reversals.no_reason', 'من غير سبب مسجّل'),
                            })}
                        </p>
                    ) : null}
                    <p className="nq-callout-p">{t('dash.reversals.note', 'الفاتورة المرتجعة باقية في سجل الفواتير بعلامة «مرتجع»، ومش محسوبة في مبيعات النهاردة.')}</p>
                    <div className="nq-act nq-act-row">
                        <Btn kind="ghost" small onClick={() => onOpen('sales', 'invoices')}>
                            {t('dash.reversals.open', 'افتح الفواتير')}
                        </Btn>
                    </div>
                </Callout>
            ) : null}

            {reversals?.missing ? (
                <p className="nq-fine">{t('dash.reversals.missing', 'عدّاد المرتجعات محتاج تحديث صغير على السيرفر. كلم الدعم ينفّذه.')}</p>
            ) : null}

            {cardsMissing ? (
                <p className="nq-fine">
                    {t('dash.cards.needs_update', 'أرقام العملاء (العدد والنقاط والأختام) محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.')}
                </p>
            ) : null}

            {serverGap ? (
                <p className="nq-note is-err">{t('dash.chart.unavailable', 'رسم مبيعات الأسبوع وطرق الدفع: مش متاحين دلوقتي — أرقام السيرفر ماقرتش، ومش بنعرض أرقام دفتر الجهاز مكانهم.')}</p>
            ) : null}
            <div className="nq-charts">
                {/* محل مربوط وأرقامه مش متاحة: الرسم والدفع مابيتعرضوش خالص بدل ما
                    يتحولوا لأرقام دفتر الجهاز تحت نفس العنوان. */}
                {serverMissing ? null : (
                    <SalesLine
                        title={t('dash.chart.sales_title', `مبيعات آخر ${num(7)} أيام`)}
                        caption={t('dash.chart.sales_caption', `${num(Math.round(week.total))} ج.م في الأسبوع`, { total: num(Math.round(week.total)) })}
                        points={week.days.map((row) => ({ day: row.day, label: dayLabel(row.day, lang), value: row.sales }))}
                    />
                )}
                {serverMissing ? null : (
                    <MethodBars
                        title={t('dash.chart.methods_title', 'الدفع النهاردة (طرق دفع الفواتير)')}
                        rows={(serverDay ? serverDay.methods : day.methods).map((row) => ({ label: t(`labels.pay.${row.method}`, PAY_LABEL[row.method]), value: row.total, count: row.count }))}
                    />
                )}
                {serverLinked && !serverCards ? (
                    // «مش متاح» مش صفر، والسبب بيتقال صح: تحميل ≠ فشل قراءة العملاء ≠
                    // الدالة لسه مش على القاعدة.
                    <p className="nq-fine">
                        {cardsMissing
                            ? t('dash.chart.stamps_needs_update', 'أختام العملاء: محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.')
                            : dayLoading || peopleState === 'loading'
                              ? t('dash.chart.stamps_loading', 'أختام العملاء: بتتجاب من السيرفر…')
                              : gapReason === 'day'
                                ? t('dash.chart.stamps_no_day', 'أختام العملاء: مش متاحة دلوقتي — يوم المحل مش متاح من السيرفر.')
                                : gapReason === 'session'
                                  ? t('dash.chart.stamps_no_session', 'أختام العملاء: مش متاحة دلوقتي — مفيش جلسة سيرفر على الجهاز ده.')
                                  : t('dash.chart.stamps_unavailable_customers', 'أختام العملاء: مش متاحة دلوقتي — قراءة أرقام العملاء من السيرفر ماقرتش.')}
                    </p>
                ) : (
                    <StampsRing
                        title={t('dash.chart.stamps_title', 'أختام قربت من المكافأة')}
                        caption={t('dash.chart.stamps_caption', `${num(serverCards ? serverCards.stamps : numbers.stamps)} ختم مفتوح`, { count: num(serverCards ? serverCards.stamps : numbers.stamps) })}
                        value={serverCards ? serverCards.stamps : numbers.stamps}
                        target={Math.max(1, (serverCards ? serverCards.customers : customers.length) * shop.stampsForFree)}
                    />
                )}
            </div>

            <Panel title={t('dash.alerts.title', 'محتاج انتباهك')} sub={t('dash.alerts.sub', 'الحاجات اللي لو سبتها بتتحول لخسارة: مخزون ناقص، ديون متأخرة، وردية مفتوحة، وناس غايبة.')}>
                {alerts.length === 0 ? (
                    <p className="nq-sub">
                        {shiftOpen === true
                            ? t('dash.alerts.all_clear', 'كل حاجة في مكانها النهاردة: مفيش صنف تحت الحد، ولا دين متأخر، والوردية مفتوحة، ومفيش غايب محتاج متابعة.')
                            : t('dash.alerts.all_clear_shift_unknown', 'مفيش صنف تحت الحد ولا دين متأخر ولا غايب محتاج متابعة. حالة الوردية لسه مش معروفة.')}
                    </p>
                ) : (
                    <ul className="nq-alerts">
                        {alerts.map((alert) => (
                            <li key={alert.title} className={alert.tone === 'warn' ? 'is-warn' : ''}>
                                <div>
                                    <b>{alert.title}</b>
                                    <i>{alert.detail}</i>
                                </div>
                                <Btn kind="ghost" small onClick={() => onOpen(alert.group, alert.sub)}>
                                    {alert.action}
                                </Btn>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>

            <Panel title={t('dash.line.title', 'المحل في سطر')} sub={store.books ? t('books.dashboard_source', 'الموردين والحضور والدرج من السيرفر. المخزون في السطر ده من دفتر الجهاز.') : t('dash.line.sub', 'أرقام الموردين والمخزون والحضور من دفتر الجهاز، والدرج من السيرفر زي «فلوس النهاردة».')}>
                <ul className="nq-list">
                    <li><span>{t('dash.line.drawer_today', 'رصيد الدرج دلوقتي (فكة + مبيعات − مصروفات)')}</span><b>{drawerToday === null ? '—' : money(drawerToday)}</b></li>
                    {waiting > 0 ? <li><span>{t('dash.line.unsynced', 'في حركات لسه مارفعتش للسيرفر')}</span><b>—</b></li> : null}
                    <li><span>{t('dash.line.owed_suppliers', 'مستحق للموردين')}</span><b>{store.books && (!store.books.ready || store.books.stale) ? '—' : money(totalOwed(store.ops.partners))}</b></li>
                    <li><span>{t('dash.line.low_items', 'أصناف تحت الحد الأدنى')}</span><b>{num(lowStock(store.ops.stock).length)} / {num(store.ops.stock.items.length)}</b></li>
                    <li><span>{t('dash.line.present_today', 'حضروا النهاردة')}</span><b>{store.books && (!store.books.ready || store.books.stale) ? '—' : `${num(hereToday)} / ${num(store.ops.people.staff.length)}`}</b></li>
                    <li>
                        <span>
                            {t('dash.line.month_net', 'صافي الشهر')}
                            {` · ${
                                monthState.kind === 'ok'
                                    ? `${t('dash.line.from_server', 'من السيرفر')} · ${t('dash.line.month_period', 'شهر المحل الحالي')}`
                                    : monthState.kind === 'loading'
                                      ? `${t('dash.line.from_server', 'من السيرفر')} · ${t('dash.line.loading', 'بيتجاب…')}`
                                      : monthState.kind === 'failed'
                                        ? `${t('dash.line.from_server', 'من السيرفر')} · ${t('dash.line.unavailable', 'مش متاح دلوقتي')}`
                                        : t('dash.line.from_device', 'من الجهاز')
                            }`}
                        </span>
                        <b className={(monthState.kind === 'ok' ? monthState.net : opsMonth.net) < 0 ? 'is-out' : ''}>
                            {monthState.kind === 'ok' ? money(monthState.net) : monthState.kind === 'device' ? money(opsMonth.net) : '—'}
                        </b>
                    </li>
                </ul>
            </Panel>

            {loyaltyOpening.status !== 'idle' && (loyaltyOpening.left > 0 || loyaltyOpening.mismatched.length > 0) ? (
                <p className={loyaltyOpening.mismatched.length > 0 ? 'nq-note is-err' : 'nq-note'}>
                    {loyaltyOpening.left > 0
                        ? t('dash.loyalty.left', `${num(loyaltyOpening.left)} عميل رصيدهم لسه على الجهاز ومش مرفوع للسيرفر.`, { count: num(loyaltyOpening.left) })
                        : null}
                    {loyaltyOpening.left > 0 && loyaltyOpening.mismatched.length > 0 ? ' ' : null}
                    {loyaltyOpening.mismatched.length > 0
                        ? t('dash.loyalty.mismatch', `${num(loyaltyOpening.mismatched.length)} عميل رصيد السيرفر عندهم مش مطابق للي على الجهاز.`, { count: num(loyaltyOpening.mismatched.length) })
                        : null}
                    {loyaltyOpening.error ? ` ${loyaltyOpening.error}` : null}
                    {loyaltyOpening.left > 0 ? (
                        <Btn
                            kind="ghost"
                            small
                            onClick={retryLoyaltyOpening}
                        >
                            {t('dash.loyalty.retry', 'ارفع الباقي دلوقتي')}
                        </Btn>
                    ) : null}
                </p>
            ) : null}

            <Panel
                title={t('dash.today.title', 'ملخص النهاردة')}
                sub={
                    dayLoading
                        ? t('dash.today.sub_loading', 'الأرقام بتتجاب من السيرفر…')
                        : gapReason === 'day'
                          ? t('dash.today.sub_no_day', 'الأرقام مش متاحة دلوقتي — يوم المحل مش متاح من السيرفر، ومفيش أرقام بديلة من دفتر الجهاز.')
                          : gapReason === 'session'
                            ? t('dash.today.sub_no_session', 'الأرقام مش متاحة دلوقتي — مفيش جلسة سيرفر على الجهاز ده، ومفيش أرقام بديلة من دفتر الجهاز.')
                            : serverGap
                              ? t('dash.today.sub_unavailable', 'الأرقام مش متاحة دلوقتي — قراءة فواتير السيرفر فشلت، ومفيش أرقام بديلة من دفتر الجهاز.')
                        : serverDay
                          ? t('dash.today.sub_server', 'الأرقام من فواتير السيرفر على يوم {day}. اللي مكتوب — معناه القراءة مش متاحة دلوقتي، مش صفر.', { day: dayText(new Date(`${serverDay.day}T12:00:00Z`).getTime()) })
                          : t('dash.today.sub', `كل رقم هنا محسوب من دفتر الحركات، ومقفول على يوم ${dayText(new Date(`${today}T12:00:00Z`).getTime())}.`, { day: dayText(new Date(`${today}T12:00:00Z`).getTime()) })
                }
            >
                <div className="nq-summary">
                    <div className="nq-summary-main">
                        <b>{serverMissing ? '—' : num(serverDay ? serverDay.sales : summary.revenue)}</b>
                        <span>{t('dash.today.revenue_label', 'جنيه مبيعات مسجلة (صافي، بدون الملغية)')}</span>
                    </div>
                    <div className="nq-summary-grid">
                        <div><b>{serverMissing ? '—' : num(serverDay ? serverDay.invoices : summary.visits)}</b><span>{t('dash.today.visits', 'زيارة')}</span></div>
                        <div><b>{serverMissing ? '—' : num(serverDay ? serverDay.customers : summary.customers)}</b><span>{t('dash.today.customers', 'عميل مختلف')}</span></div>
                        <div><b>{serverMissing ? '—' : serverDay ? (serverDay.newCustomers === null ? '—' : num(serverDay.newCustomers)) : num(summary.newCustomers)}</b><span>{t('dash.today.new_customers', 'عميل جديد')}</span></div>
                        <div>
                            <b>{num(summary.rewards)}</b>
                            <span>{t('dash.today.rewards_device', 'مكافأة اتستبدلت · من الجهاز')}</span>
                        </div>
                    </div>
                </div>
                <p className="nq-calc">{verdict}</p>
                {serverDay && serverDay.capped ? (
                    <p className="nq-note is-err">{t('dash.today.capped', 'آخر ٧ أيام فيها أكتر من {cap} فاتورة: الأرقام هنا من أول {cap} فاتورة بس، فمبيعات اليوم ناقصة.', { cap: num(500) })}</p>
                ) : null}
                <ul className="nq-list">
                    <li><span>{t('dash.today.invoices', 'فواتير النهاردة')}</span><b>{serverMissing ? '—' : num(serverDay ? serverDay.invoices : day.invoices)}</b></li>
                    <li><span>{t('dash.today.average', 'متوسط الفاتورة')}</span><b>{serverMissing ? '—' : money(serverDay ? serverDay.average : summary.average)}</b></li>
                    <li><span>{t('dash.today.card_sales', 'مبيعات كارت العميل')}</span><b>{serverMissing ? '—' : money(serverDay ? serverDay.card : day.loyaltySales)}</b></li>
                    <li><span>{t('dash.today.walkin_sales', 'مبيعات زوار من غير كارت')}</span><b>{serverMissing ? '—' : money(serverDay ? serverDay.walkIn : day.walkInSales)}</b></li>
                    {serverMissing ? (
                        <li><span>{t('dash.today.methods_unavailable', 'طرق الدفع')}</span><b>{t('dash.today.unavailable', 'مش متاحة دلوقتي')}</b></li>
                    ) : null}
                    {(serverMissing ? [] : serverDay ? serverDay.methods : day.methods)
                        .filter((row) => row.total > 0)
                        .map((row) => (
                            <li key={row.method}>
                                <span>
                                    {t('dash.today.method_row', `${t(`labels.pay.${row.method}`, PAY_LABEL[row.method])} (${num(row.count)} فاتورة)`, {
                                        method: t(`labels.pay.${row.method}`, PAY_LABEL[row.method]),
                                        count: num(row.count),
                                    })}
                                </span>
                                <b>{money(row.total)}</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-fine">
                    {serverGap
                        ? t('dash.today.fine_unavailable', 'نقاط وأختام النهاردة ومبيعات إمبارح: مش متاحة دلوقتي — أرقام السيرفر ماقرتش.')
                        : t('dash.today.fine', `نقاط اتصرفت النهاردة: ${num(summary.pointsIssued)} · أختام: ${num(summary.stampsIssued)} · إمبارح: ${money(serverDay ? serverDay.yesterday : summary.yesterdayRevenue)}.`, {
                              points: num(summary.pointsIssued),
                              stamps: num(summary.stampsIssued),
                              yesterday: money(serverDay ? serverDay.yesterday : summary.yesterdayRevenue),
                          })}
                </p>
                <div className="nq-act nq-act-row">
                    {serverMissing ? (
                        // محل مربوط وأرقامه مش جاهزة (تحميل أو فشل): مفيش نسخ لأرقام
                        // الجهاز. النسخ بيطلع رسالة، مش ملخص بديل.
                        <CopyButton
                            text={
                                dayLoading
                                    ? t('dash.copy.loading', 'أرقام السيرفر لسه بتتجاب، فمفيش ملخص للنسخ. جرّب بعد شوية.')
                                    : t('dash.copy.unavailable', 'أرقام السيرفر مش متاحة دلوقتي، فمفيش ملخص للنسخ. جرّب تاني بعد شوية.')
                            }
                            label={dayLoading ? t('dash.copy.loading_btn', 'الملخص بيتجاب…') : t('dash.copy.unavailable_btn', 'مفيش ملخص دلوقتي')}
                        />
                    ) : (
                        <CopyButton
                            text={serverDay ? serverSummaryText(serverDay, shop) : summaryText(summary, shop)}
                            label={t('dash.today.copy', 'انسخ ملخص اليوم')}
                        />
                    )}
                </div>
                <p className="nq-fine">{t('dash.today.note', 'الملخص بيتحسب من الحركات، مش من أرقام بتتكتب بإيد، فمش بيختلف مع أرصدة العملاء.')}</p>
            </Panel>

            <Panel title={t('dash.week.title', `آخر ${num(7)} أيام`)} sub={serverMissing
                    ? dayLoading
                        ? t('dash.week.sub_loading', 'مبيعات الأسبوع: بتتجاب من السيرفر…')
                        : t('dash.week.sub_unavailable', 'مبيعات الأسبوع: مش متاحة دلوقتي — أرقام السيرفر ماقرتش.')
                    : serverDay && serverDay.capped
                      ? t('dash.week.sub_sample', 'عينة: الأسبوع فيه أكتر من {cap} فاتورة، فالرقم ده مش إجمالي الأسبوع.', { cap: num(500) })
                      : t('dash.week.sub', `إجمالي الأسبوع ${num(Math.round(week.total))} ج.م من الفواتير المسجلة.`, { total: num(Math.round(week.total)) })}>
                {serverMissing ? null : (
                <div className="nq-bars" role="img" aria-label={t('dash.week.aria', `مبيعات آخر ${num(7)} أيام`)}>
                    {week.days.map((row) => (
                        <div className="nq-bar-col" key={row.day}>
                            <span className="nq-bar-value">{row.sales > 0 ? money(row.sales) : '—'}</span>
                            <div className="nq-bar-fill" style={{ height: `${Math.max(4, Math.round((row.sales / week.peak) * 100))}%` }} />
                            <span className="nq-bar-label">{dayLabel(row.day, lang)}</span>
                        </div>
                    ))}
                </div>
                )}
                <p className="nq-fine">{t('dash.week.note', 'الأعمدة من حركات الخزينة، مش من الفواتير بس: أي إيراد مسجل داخل في اليوم.')}</p>
            </Panel>

            <Panel title={t('dash.quick.title', 'قراءة سريعة')} sub={t('dash.quick.sub', 'كل رقم هنا محسوب من دفتر الحركات، مش رقم مكتوب بإيد.')}>
                <ul className="nq-list">
                    <li><span>{t('dash.quick.avg_all', 'متوسط الفاتورة (كل الفترات)')}</span><b>{money(numbers.average)}</b></li>
                    <li><span>{t('dash.quick.rewards', 'مكافآت اتستبدلت')}</span><b>{num(numbers.redeems)}</b></li>
                    <li><span>{t('dash.quick.entries', 'حركات في الدفتر')}</span><b>{num(ledger.length)}</b></li>
                    <li><span>{t('dash.quick.message_cost', 'تكلفة الرسالة الواحدة')}</span><b>{money(shop.messageCostEgp)}</b></li>
                    <li><span>{t('dash.quick.lapsed', `غايبين ${num(30)} يوم`)}</span><b>{num(lapsed.length)}</b></li>
                </ul>
                <div className="nq-act nq-act-row">
                    <Btn kind="ghost" small onClick={() => onOpen('marketing', '')}>{t('dash.quick.open_messages', 'افتح الرسايل')}</Btn>
                    <Btn kind="ghost" small onClick={() => onOpen('reports', '')}>{t('dash.quick.open_reports', 'افتح التقارير')}</Btn>
                </div>
            </Panel>

            <Panel title={t('dash.last.title', 'آخر الحركة')} sub={t('dash.last.sub', `آخر ${num(6)} حركات على المحل. أي حركة من أقل من ربع ساعة تقدر تلغيها.`)}>
                <ul className="nq-list">
                    {ledger.slice(0, 6).map((entry) => {
                        const customer = customers.find((item) => item.id === entry.customerId);
                        const canUndo = entry.kind !== 'undo' && Date.now() - entry.at < UNDO_WINDOW;
                        return (
                            <li key={entry.id}>
                                <span>
                                    {entry.kind === 'earn'
                                        ? t('dash.last.invoice', `فاتورة ${money(entry.amount)}${customer ? ` — ${customer.name.split(' ')[0]}` : ''}`, { amount: money(entry.amount) })
                                        : entry.kind === 'undo'
                                          ? t('dash.last.undo_entry', 'حركة ملغية')
                                          : t('dash.last.redeem', `استبدال ${entry.reward || ''}`, { reward: entry.reward || '' })}
                                    <br />
                                    <i>{dayText(entry.at)} · {timeText(entry.at)} · {entry.by}</i>
                                </span>
                                <span className="nq-row-end">
                                    <b>{entryText(entry, num)}</b>
                                    {canUndo ? <Btn kind="ghost" small onClick={() => setUndoNote(store.undoEntry(entry.id))}>{t('dash.last.undo', 'تراجع')}</Btn> : null}
                                </span>
                            </li>
                        );
                    })}
                </ul>
                {ledger.length === 0 ? <p className="nq-sub">{t('dash.last.empty', 'مفيش حركات لسه.')}</p> : null}
                <Note result={undoNote} />
                <p className="nq-fine">
                    {t('dash.last.note', `التراجع بيكتب حركة عكسية في الدفتر بدل ما يمسح الأصل، وللفاتورة بيرجّع النقاط والفلوس والبضاعة مع بعض. الرصيد الحالي: ${pointsLabel(numbers.points, num)} و${stampsLabel(numbers.stamps, num)} مفتوحة عند العملاء.`, {
                        points: pointsLabel(numbers.points),
                        stamps: stampsLabel(numbers.stamps),
                    })}
                </p>
            </Panel>
        </>
    );
}
