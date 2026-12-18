import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang } from './lib/lang';
import { liveSession } from './lib/supabase';
import {ensureLinkedShop, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { countCustomers, findCustomerByPhone, listCustomers } from './lib/customersApi';
import { shopCustomerSpend, shopLoyaltyTotals } from './lib/deliveryApi';
import type { LoyaltyTotals } from './lib/deliveryApi';
import { useServerPoints } from './serverPoints';
import { ReportBar } from './ReportBar';
import { customersDoc } from './lib/docs';
import type { ReportDoc } from './lib/report';
import { getCustomerDetail } from './lib/customerDetail';
import type { CustomerDetail } from './lib/customerDetail';
import type { CustomerRow } from './lib/customersApi';
import { storeWord } from './i18n/store';
import { birthdayDate, birthdayWord, countWord, tierWord, visitWord } from './i18n/counts';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { CustomerFile } from './CustomerFile';
import { CustomerSheet } from './CustomerSheet';
import { balanceOf, birthdayDays, birthdayLabel, daysSince, findCustomers, lifetimeOf, tagList, tierOf } from './lib/model';
import type { Customer } from './lib/model';
import type { Store } from './store';
import { toast } from './motion';

type Segment = 'all' | 'near' | 'lapsed' | 'birthday' | 'fresh' | 'top';

const SEGMENTS: { id: Segment; arabic: string; rule: string }[] = [
    { id: 'all', arabic: 'الكل', rule: 'كل عميل على الجهاز' },
    { id: 'near', arabic: 'قريب من مكافأة', rule: 'عنده نقاط كفاية لمكافأة، أو فاضل ختم أو اتنين' },
    { id: 'lapsed', arabic: 'غايبين', rule: 'آخر زيارة من {days} يوم أو أكتر' },
    { id: 'birthday', arabic: 'أعياد ميلاد', rule: 'عيد ميلاده خلال {days} يوم' },
    { id: 'fresh', arabic: 'جداد', rule: 'زيارتين أو أقل' },
    { id: 'top', arabic: 'أعلى قيمة', rule: 'أكبر {count} عملاء بقيمة الشراء المسجلة' },
];

// The two rules that carry a number in their sentence.
const RULE_NUMBER: Record<string, number> = { lapsed: 30, birthday: 30, top: 10 };


// حركة الولاء بكلام عربي: الـkind اللي جاي من السيرفر (earn/redeem/undo) عمره ما
// بيتعرض للعميل، والملاحظة اللي جواها اسم حالة إنجليزي (cancelled، delivered…)
// بتتكتب عربي برضه. والإشارة بتتبع المعنى: «إرجاع» معناه نقاط رجعت للعميل.
function loyaltyWord(kind: string, t: (key: string, arabic: string, values?: Record<string, string | number>) => string): string {
    const key = String(kind || '').toLowerCase();
    if (key === 'earn') return t('customers.loyalty.earn', 'كسب نقاط');
    if (key === 'redeem') return t('customers.loyalty.redeem', 'خصم نقاط');
    if (key === 'undo') return t('customers.loyalty.undo', 'إرجاع نقاط');
    return t('customers.loyalty.other', 'حركة نقاط');
}

const STATUS_WORDS: Record<string, string> = {
    cancelled: 'ملغي',
    canceled: 'ملغي',
    pending: 'جديد',
    confirmed: 'متأكد',
    preparing: 'بيتجهز',
    ready: 'جاهز',
    out: 'في الطريق',
    collected: 'اتسلّم',
    delivered: 'اتسلّم',
    rejected: 'مرفوض',
    reversed: 'فاتورة مرتجعة',
    void: 'فاتورة ملغية',
    paid: 'مدفوعة',
    unpaid: 'متسددش',
};

function cleanNote(note: string, t: (key: string, arabic: string, values?: Record<string, string | number>) => string): string {
    return String(note || '')
        // «طلب طلب ملغي» بتيجي لما النص الأصلي فيه كلمة طلب والكود بيتترجم بعده
        .replace(/طلب\s+طلب/g, 'طلب')
        .replace(/\b([a-z_]+)\b/gi, (word) => {
        const arabic = STATUS_WORDS[word.toLowerCase()];
        if (!arabic) return word;
        return t(`customers.status.${word.toLowerCase()}`, arabic);
    });
}

// سطر واحد بس: لو نص الحركة الجاي من السيرفر بيبدأ بنفس كلام العنوان، بنعرض
// النص لوحده — مش عنوان فوق عنوان.
function loyaltyLine(
    kind: string,
    note: string,
    t: (key: string, arabic: string, values?: Record<string, string | number>) => string,
): string {
    const word = loyaltyWord(kind, t);
    const clean = cleanNote(note, t).replace(/\s+/g, ' ').trim();
    if (!clean) return word;
    const head = clean.split(/[·:]/)[0].trim();
    if (head.includes(word) || word.includes(head)) return clean.replace(/\s+/g, ' ');
    return `${word} · ${clean}`;
}

function loyaltyPoints(
    kind: string,
    points: number,
    t: (key: string, arabic: string, values?: Record<string, string | number>) => string,
    num: (value: number) => string,
): string {
    const value = Math.abs(Number(points) || 0);
    if (value === 0) return num(0);
    // «إرجاع نقاط» معناه إن النقاط رجعت للعميل، فالإشارة موجبة دايمًا مهما كان
    // الرقم الخام في الصف.
    const key = String(kind || '').toLowerCase();
    if (key === 'undo' || key === 'earn') return `+${num(value)}`;
    return `-${num(value)}`;
}

export function Customers({ store, openId, onOpen, onStartSale }: { store: Store; openId: string | null; onOpen: (id: string | null) => void; onStartSale: (id: string) => void }) {
    const { t, lang, num, money } = useLang();
    // The words this screen needed that the app's dictionary does not carry yet
    // live in the shop's own file, so they are read through storeWord.
    const w = (key: string, arabic: string, values?: Record<string, string | number>) => storeWord(lang, key, arabic, values);
    const { shop, customers, ledger } = store.data;
    // العملاء من السيرفر لما المحل مربوط بحساب: عميل موجود هناك ومش ظاهر هنا
    // معناه الكاشير بيقول «مش موجود» وهو موجود. دفتر الجهاز بيفضل لللي لسه
    // مارفعش بس، وعليه علامة.
    const [serverRows, setServerRows] = useState<CustomerRow[] | null>(null);
    const [serverCustomerCount, setServerCustomerCount] = useState<number | null>(null);
    // رصيد كل عميل من السيرفر. «—» لحد ما يوصل، مش صفر.
    const seatPoints = useServerPoints();
    const [serverProblem, setServerProblem] = useState('');
    // ملف العميل اللي جاي من السيرفر: بيتفتح من اللستة دي، وبيقرا من السيرفر
    // بس. أي حاجة مش موجودة في الطبقة بتتقال «مش متاح من السيرفر» بدل ما
    // تتقري من دفتر الجهاز.
    const [openRow, setOpenRow] = useState<CustomerRow | null>(null);
    const [detail, setDetail] = useState<CustomerDetail | null>(null);
    const [rowProblem, setRowProblem] = useState('');

    useEffect(() => {
        if (!openRow) return;
        let alive = true;
        setDetail(null);
        setRowProblem('');
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
            const answer = await getCustomerDetail(session, shopId, openRow.id);
            if (!alive) return;
            if ('error' in answer) {
                setRowProblem(answer.error);
                return;
            }
            setDetail(answer.detail);
        })();
        return () => {
            alive = false;
        };
    }, [openRow]);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) {
                if (alive) setServerRows([]);
                return;
            }
            const [answer, customerCount, totals, spend] = await Promise.all([
                listCustomers(session, shopId, { limit: 500 }),
                countCustomers(session, shopId),
                shopLoyaltyTotals(session, shopId),
                shopCustomerSpend(session, shopId),
            ]);
            if (!alive) return;
            setServerCustomerCount(customerCount.ok ? customerCount.count : null);
            // Exact customer count is separate from the bounded row list.
            setServerTotals('ok' in totals && totals.ok ? totals.totals : null);
            setServerSpend(
                'ok' in spend && spend.ok
                    ? Math.round(spend.rows.filter((row) => !row.archived).reduce((sum, row) => sum + row.spend, 0) * 100) / 100
                    : null,
            );
            setCardsMissing(
                ('missing' in totals && totals.missing === true) || ('missing' in spend && spend.missing === true),
            );
            if ('error' in answer) {
                setServerProblem(answer.error);
                setServerRows([]);
                return;
            }
            setServerProblem('');
            setServerRows(answer.customers);
        })();
        return () => {
            alive = false;
        };
    }, []);
    const [query, setQuery] = useState('');
    // أرقام الكروت من السيرفر: العدد والنقاط من دالة واحدة، وقيمة الشراء من
    // دالة تانية. `null` معناها «الدالة مش متاحة على القاعدة»، والشاشة بترجع
    // لسلوكها القديم ومكتوب جنبه إن السيرفر محتاج تحديث صغير.
    const [serverTotals, setServerTotals] = useState<LoyaltyTotals | null>(null);
    const [serverSpend, setServerSpend] = useState<number | null>(null);
    const [cardsMissing, setCardsMissing] = useState(false);
    // What the list actually filters on: the query, 120ms after the last key, so
    // a fast typist is not filtering on every letter.
    const [live, setLive] = useState('');
    const searchRef = useRef<HTMLDivElement | null>(null);
    const [segment, setSegment] = useState<Segment>('all');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [birthday, setBirthday] = useState('');
    const [notes, setNotes] = useState('');
    const [consent, setConsent] = useState(true);
    const storeRef = useRef(store);
    storeRef.current = store;
    const [result, setResult] = useState<Result | null>(null);
    const [sheetId, setSheetId] = useState<string | null>(null);

    useEffect(() => {
        const timer = window.setTimeout(() => setLive(query), 120);
        return () => window.clearTimeout(timer);
    }, [query]);

    const rows = useMemo(
        () =>
            customers.map((customer) => {
                const balance = balanceOf(store.data.carry, ledger, customer.id);
                const life = lifetimeOf(store.data.carry, ledger, customer.id);
                const lastDays = life.lastAt === null ? null : daysSince(life.lastAt);
                const birth = birthdayDays(customer);
                const nearest = store.data.rewards.reduce(
                    (best, reward) =>
                        reward.costPoints > 0 && balance.points < reward.costPoints ? Math.min(best, reward.costPoints - balance.points) : best,
                    Number.POSITIVE_INFINITY,
                );
                return { customer, balance, life, lastDays, birth, nearest, tier: tierOf(life.spend, shop) };
            }),
        [customers, ledger, shop, store.data.carry, store.data.rewards],
    );

    // بحث السيرفر: اسم أو كود أو آخر ٤ أرقام. قبل كده البحث كان بيفلتر القايمة
    // المحلية بس، وقايمة السيرفر كانت بتفضل زي ما هي.
    const serverFiltered = useMemo(() => {
        const rows = serverRows || [];
        const q = live.trim().toLowerCase();
        if (!q) return rows;
        return rows.filter((row) => {
            const phone = String(row.phone || '');
            return (
                row.name.toLowerCase().includes(q) ||
                row.code.toLowerCase().includes(q) ||
                phone.includes(q) ||
                phone.slice(-4).includes(q)
            );
        });
    }, [serverRows, live]);

    // عميل على الجهاز ومالوش مقابل على السيرفر: المقارنة بالكود أو بالموبايل،
    // لأن الكود ممكن يختلف بين الجهاز والسيرفر.
    const localOnly = useMemo(() => {
        const rows = serverRows || [];
        if (rows.length === 0) return [];
        return customers.filter((local) => {
            const phone = String(local.phone || '');
            return !rows.some((row) => row.code === local.code || (phone.length > 0 && String(row.phone || '') === phone));
        });
    }, [serverRows, customers]);

    // ملف/ورقة العملاء: صفوف السيرفر لما القايمة من السيرفر، ودفتر الجهاز لما لأ.
    // نفس الأرقام اللي على الشاشة، مفيش حساب تاني هنا.
    const customersReport: ReportDoc =
        serverRows && serverRows.length > 0
            ? {
                  file: `notqa-customers-${new Date().toISOString().slice(0, 10)}`,
                  title: t('customers.report.title', 'العملاء (من السيرفر)'),
                  meta: [new Date().toLocaleString('ar-EG')],
                  tables: [
                      {
                          title: t('customers.report.table', 'العملاء'),
                          head: ['الاسم', 'الكود', 'الموبايل', 'النقاط', 'الأختام'],
                          rows: serverRows.map((row) => [row.name, row.code, row.phone, row.points, row.stamps]),
                      },
                  ],
                  notes: [t('customers.report.source', 'كل الأرقام من صفوف السيرفر، زي اللي على الشاشة.')],
              }
            : customersDoc(store);

    const list = useMemo(() => {
        const found = findCustomers(customers, live);
        const filtered = rows.filter((row) => {
            if (!found.some((item) => item.id === row.customer.id)) return false;
            if (segment === 'near') return row.nearest <= 50 || row.balance.stamps >= Math.max(1, shop.stampsForFree - 2);
            if (segment === 'lapsed') return row.lastDays !== null && row.lastDays >= 30;
            if (segment === 'birthday') return row.birth !== null && row.birth <= 30;
            if (segment === 'fresh') return row.life.visits <= 2;
            return true;
        });
        if (segment === 'top') return filtered.slice().sort((a, b) => b.life.spend - a.life.spend).slice(0, 10);
        if (segment === 'near') return filtered.slice().sort((a, b) => a.nearest - b.nearest || b.balance.stamps - a.balance.stamps);
        if (segment === 'birthday') return filtered.slice().sort((a, b) => (a.birth || 999) - (b.birth || 999));
        if (segment === 'lapsed') return filtered.slice().sort((a, b) => (b.lastDays || 0) - (a.lastDays || 0));
        return filtered.slice().sort((a, b) => b.customer.createdAt - a.customer.createdAt);
    }, [customers, live, rows, segment, shop.stampsForFree]);

    const current: Customer | null = customers.find((item) => item.id === openId) || null;

    if (current) return <CustomerFile store={store} customer={current} onBack={() => onOpen(null)} />;

    const spendTotal = Math.round(rows.reduce((sum, row) => sum + row.life.spend, 0) * 100) / 100;
    const openPoints = rows.reduce((sum, row) => sum + row.balance.points, 0);
    const ruleOf = (id: Segment) => {
        const item = SEGMENTS.find((row) => row.id === id);
        if (!item) return '';
        const value = RULE_NUMBER[id];
        return value === undefined ? t(`customers.seg.${id}_rule`, item.rule) : t(`customers.seg.${id}_rule`, item.rule, { days: num(value), count: num(value) });
    };

    async function add() {
        // نفس الموبايل على السيرفر = نفس الشخص. التسجيل التاني بيتوقف هنا بدل ما
        // يتعمل كود تاني بصمت لنفس الرقم.
        const live = await liveSession();
        const shop = (live ? await resolveShopId(live) : null) || linkedShop() || '';
        if (live && shop) {
            const found = await findCustomerByPhone(live, shop, phone);
            if ('error' in found) {
                setResult({ ok: false, text: found.error });
                return;
            }
            if (found.customer) {
                const made = store.importCustomer({ serverId: found.customer.id, name: found.customer.name, phone: found.customer.phone, code: found.customer.code });
                setResult({
                    ok: false,
                    text: t(
                        'customers.dup',
                        'فيه عميل بنفس الرقم بالفعل: {name} (كود {code}). نزّلناه على الجهاز — افتحه من القايمة بدل ما تسجّل واحد جديد.',
                        { name: found.customer.name || '—', code: found.customer.code || '—' },
                    ),
                });
                if (made.ok && made.ref) setName('');
                return;
            }
        }
        const outcome = store.addCustomer(name, phone, consent, { birthday, notes });
        setResult(outcome);
        if (outcome.ok) {
            const customerId = outcome.ref;
            toast(outcome.text, {
                action: customerId
                    ? {
                          label: t('customers.undo', 'تراجع'),
                          run: () => {
                              const back = storeRef.current.removeCustomer(customerId);
                              setResult(back);
                              toast(back.text, { tone: back.ok ? 'ok' : 'err' });
                          },
                      }
                    : undefined,
            });
            setName('');
            setPhone('');
            setBirthday('');
            setNotes('');
            setConsent(true);
        }
    }

    return (
        <>
            <ReportBar doc={customersReport} note={serverRows && serverRows.length > 0 ? t('customers.report.note_server', 'من السيرفر') : t('customers.report.note_device', 'من دفتر الجهاز')} />

            <div className="nq-kpis">
                {/* كروت العملاء من الدالتين على السيرفر. اللي السيرفر مابيرجّعهوش
                    (أعياد الميلاد) بيتكتب من الدفتر ومكتوب جنبه «من الجهاز» —
                    «—» للحظة التحميل بس، مش حالة دايمة. */}
                <Kpi
                    value={serverRows && (serverRows.length > 0 || serverCustomerCount !== null) ? (serverCustomerCount === null ? '—' : num(serverCustomerCount)) : num(customers.length)}
                    label={t('customers.kpi.customers', 'عميل مسجل')}
                />
                <Kpi
                    value={num(serverSpend !== null ? serverSpend : spendTotal)}
                    label={
                        serverSpend !== null
                            ? t('customers.kpi.spend', 'قيمة الشراء المسجلة (ج.م)')
                            : serverRows && serverRows.length > 0
                              ? t('customers.kpi.spend_device', 'قيمة الشراء المسجلة (ج.م) · من الجهاز')
                              : t('customers.kpi.spend', 'قيمة الشراء المسجلة (ج.م)')
                    }
                />
                <Kpi
                    value={serverTotals ? num(serverTotals.points) : serverRows && (serverRows.length > 0 || serverCustomerCount !== null) ? '—' : num(openPoints)}
                    label={t('customers.kpi.points', 'نقاط مفتوحة')}
                />
                <Kpi
                    value={num(rows.filter((row) => row.birth !== null && row.birth <= 30).length)}
                    label={serverRows && serverRows.length > 0 ? t('customers.kpi.birthday_device', 'عيد ميلاد قريب · من الجهاز') : t('customers.kpi.birthday', 'عيد ميلاد قريب')}
                />
            </div>

            {cardsMissing ? (
                <p className="nq-fine">{t('customers.cards.needs_update', 'أرقام العملاء محتاجة تحديث صغير على السيرفر. كلم الدعم ينفّذه.')}</p>
            ) : null}

            <Panel
                title={t('customers.title', 'العملاء')}
                sub={
                    serverRows && serverRows.length > 0
                        ? w('customers.sub_server', 'العملاء من السيرفر. أي عميل لسه مارفعش من الجهاز بيظهر تحته بعلامة.')
                        : t('customers.sub', '{count}. كل واحد ليه ملف كامل: قيمة شرائه، زياراته، أعياده، وملاحظاته.', { count: countWord('customers', customers.length, t, num) })
                }
            >
                {serverProblem ? <p className="nq-note is-err">{serverProblem}</p> : null}
                {serverRows && serverRows.length > 0 ? (
                    <ul className="nq-list">
                        {serverFiltered.slice(0, 40).map((row) => (
                            <li key={row.id}>
                                <button type="button" className="nq-pick-row" onClick={() => setOpenRow(row)}>
                                    <span>
                                        {row.name} · {row.code} · {String(row.phone || '').slice(-4)} · {countWord('points', row.points, t, num)}
                                    </span>
                                    <b>{row.lastVisit ? new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(new Date(row.lastVisit)) : w('customers.server.never', 'لسه ما اشتراش')}</b>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : null}
                {serverRows && serverRows.length > 0 && localOnly.length > 0 ? (
                    <p className="nq-fine">
                        {w('customers.server.local_only', 'فيه {count} عميل على الجهاز لسه ما اترفعش للسيرفر — تحت في القايمة المحلية.', {
                            count: num(localOnly.length),
                        })}
                    </p>
                ) : null}
                {serverRows && serverRows.length > 0 && serverFiltered.length === 0 && live.trim() ? (
                    <p className="nq-sub">{w('customers.server.no_match', 'مفيش عميل على السيرفر بالاسم أو الكود ده.')}</p>
                ) : null}
                <div
                    ref={searchRef}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            if (list.length) {
                                setSheetId(list[0].customer.id);
                                setResult(null);
                            }
                        } else if (event.key === 'Escape') {
                            event.preventDefault();
                            setQuery('');
                            setLive('');
                        }
                    }}
                >
                    <Field
                        label={t('customers.search', 'بحث')}
                        value={query}
                        onChange={setQuery}
                        placeholder={t('customers.search_placeholder', 'اسم، آخر {digits} أرقام، أو كود', { digits: num(4) })}
                        hint={query ? t('customers.search_hint_typed', 'Enter يفتح أول نتيجة · Esc يمسح البحث') : t('customers.search_hint_idle', 'بيدوّر لوحده وإنت بتكتب.')}
                    />
                </div>
                <div className="nq-chips" role="tablist" aria-label={t('customers.filter_label', 'تصفية العملاء')}>
                    {SEGMENTS.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={segment === item.id} className={segment === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSegment(item.id)}>
                            {t(`customers.seg.${item.id}`, item.arabic)}
                        </button>
                    ))}
                </div>
                <p className="nq-fine">
                    {serverRows && (serverRows.length > 0 || serverCustomerCount !== null)
                        ? w('customers.server.count_fine', 'إجمالي العملاء على السيرفر: {count}.', { count: serverCustomerCount === null ? '—' : num(serverCustomerCount) })
                        : t('customers.segment_fine', '{rule} — {count} عميل في القايمة دي.', { rule: ruleOf(segment), count: num(list.length) })}
                </p>
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.customer.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setSheetId(row.customer.id); setResult(null); }}>
                                <span>
                                    <b>
                                        {row.customer.name} <em className={`nq-tier is-${row.tier}`}>{tierWord(row.tier, t)}</em>
                                    </b>
                                    <i>
                                        {row.customer.phone.slice(-4)} · {row.customer.code} · {visitWord(row.lastDays, t, num)} · {t('customers.row_visits', '{count} زيارة', { count: num(row.life.visits) })}
                                        {row.birth !== null && row.birth <= 30 ? ` · ${birthdayWord(row.birth, t, num)}` : ''}
                                    </i>
                                </span>
                                <span className="nq-pick-bal">
                                    {(() => {
                                        const keys = { id: row.customer.id, code: row.customer.code, phone: row.customer.phone };
                                        const points = seatPoints.pointsOf(keys);
                                        const stamps = seatPoints.stampsOf(keys);
                                        // قبل ما السيرفر يرد: حالة تحميل، مش رقم من
                                        // دفتر الجهاز ولو لثانية.
                                        if (!seatPoints.ready) return '…';
                                        // عميل على الجهاز ومالوش صف على السيرفر: رقمه من
                                        // الدفتر ومكتوب جنبه مصدره — مش «—» ومش رقم مجهول.
                                        if (points === null) {
                                            return `${countWord('points', row.balance.points, t, num)} · ${countWord('stamps', row.balance.stamps, t, num)} · ${t('customers.from_device', 'من الجهاز')}`;
                                        }
                                        return `${countWord('points', points, t, num)} · ${stamps === null ? '—' : countWord('stamps', stamps, t, num)}`;
                                    })()}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
                {list.length === 0 ? <p className="nq-sub">{t('customers.empty', 'مفيش عميل في القايمة دي.')}</p> : null}
            </Panel>

            <Panel title={t('customers.new.title', 'عميل جديد')} sub={t('customers.new.sub', 'الاسم والموبايل والموافقة. تاريخ الميلاد والملاحظات اختياريين، وبيظهروا في ملف العميل.')}>
                <Field label={w('customers.new.name', 'الاسم')} value={name} onChange={setName} placeholder={t('customers.new.name_placeholder', 'مثال: منى حسن')} />
                <Field label={w('customers.new.phone', 'الموبايل')} value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <Field
                    label={w('customers.new.birthday', 'تاريخ الميلاد (اختياري)')}
                    value={birthday}
                    onChange={setBirthday}
                    placeholder={w('customers.new.birthday_placeholder', '١٤-٠٣')}
                    hint={w('customers.new.birthday_hint', 'يوم-شهر، أو ١٩٩٧-٠٣-١٤ لو عايز السن.')}
                />
                <Field label={t('customers.new.note', 'ملاحظة (اختياري)')} value={notes} onChange={setNotes} placeholder={t('customers.new.note_placeholder', 'بيحب الشاشات الأصلية')} />
                <label className="nq-check">
                    <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                    <span>{t('customers.new.consent', 'العميل موافق إننا نحفظ رقمه ونبعتله رسايل واتساب عن نقاطه ومكافآته، ويقدر يلغي في أي وقت.')}</span>
                </label>
                <div className="nq-act">
                    <Btn onClick={add} disabled={!name.trim() || !phone.trim()}>{t('customers.new.add', 'ضيف العميل')}</Btn>
                </div>
                <Note result={result} />
            </Panel>

            <Panel title={t('customers.birthdays.title', 'أعياد الميلاد القريبة')} sub={t('customers.birthdays.sub', 'اللي عيد ميلاده خلال {days} يوم، من التاريخ المسجل في ملفه.', { days: num(30) })}>
                <ul className="nq-list">
                    {rows
                        .filter((row) => row.birth !== null && row.birth <= 30)
                        .sort((a, b) => (a.birth || 0) - (b.birth || 0))
                        .map((row) => (
                            <li key={row.customer.id}>
                                <span>
                                    {row.customer.name}
                                    <br />
                                    <i>{birthdayDate(birthdayLabel(row.customer), num)} · {birthdayWord(row.birth, t, num)}</i>
                                </span>
                                <b>{(() => {
                                    if (!seatPoints.ready) return '…';
                                    const points = seatPoints.pointsOf({ id: row.customer.id, code: row.customer.code, phone: row.customer.phone });
                                    if (points === null) return `${countWord('points', row.balance.points, t, num)} · ${t('customers.from_device', 'من الجهاز')}`;
                                    return countWord('points', points, t, num);
                                })()}</b>
                            </li>
                        ))}
                </ul>
                {rows.filter((row) => row.birth !== null && row.birth <= 30).length === 0 ? (
                    <p className="nq-sub">{t('customers.birthdays.empty', 'مفيش أعياد ميلاد مسجلة في الشهر الجاي. سجّل تاريخ الميلاد من ملف العميل.')}</p>
                ) : null}
            </Panel>

            <Panel title={t('customers.top.title', 'أعلى {count} عملاء', { count: num(5) })} sub={t('customers.top.sub', 'بقيمة الشراء المسجلة على الجهاز. الرقم ده من الحركات، مش رقم مكتوب.')}>
                <ul className="nq-list">
                    {rows
                        .slice()
                        .sort((a, b) => b.life.spend - a.life.spend)
                        .slice(0, 5)
                        .map((row) => (
                            <li key={row.customer.id}>
                                <span>
                                    {row.customer.name}
                                    <br />
                                    <i>
                                        {t('customers.top.row', '{visits} زيارة · متوسط {average} ج.م · {tags}', {
                                            visits: num(row.life.visits),
                                            average: num(row.life.average),
                                            tags: tagList(row.customer).join(' · ') || t('customers.top.no_tags', 'من غير وسوم'),
                                        })}
                                    </i>
                                </span>
                                <b>{money(row.life.spend)}</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-fine">{t('customers.top.note', 'الوسوم (زي «موبايلات» أو «جملة») بتتكتب في ملف العميل، وبتخليك تلاقي الفئة اللي عايزها بسرعة.')}</p>
            </Panel>
            {sheetId ? (
                <CustomerSheet
                    store={store}
                    customer={customers.find((item) => item.id === sheetId) as Customer}
                    onClose={() => setSheetId(null)}
                    onStartSale={(id) => { setSheetId(null); onStartSale(id); }}
                    onOpenFile={(id) => { setSheetId(null); onOpen(id); }}
                />
            ) : null}
            {openRow ? (
                <Panel
                    title={w('customers.server.file_title', 'ملف {name} — من السيرفر', { name: openRow.name })}
                    sub={w('customers.server.file_sub', 'البيانات دي جاية من السيرفر. اللي مش موجود في الطبقة مكتوب إنه مش متاح، ومش بيتقري من دفتر الجهاز.')}
                >
                    <ul className="nq-list">
                        <li><span>{w('customers.server.code', 'الكود')}</span><b>{openRow.code}</b></li>
                        <li><span>{w('customers.server.phone', 'الموبايل')}</span><b>{openRow.phone || '—'}</b></li>
                        <li><span>{w('customers.server.points', 'النقط')}</span><b>{num(openRow.points)}</b></li>
                        <li><span>{w('customers.server.stamps', 'الأختام')}</span><b>{num(openRow.stamps)}</b></li>
                        <li>
                            <span>{w('customers.server.last', 'آخر زيارة')}</span>
                            <b>{openRow.lastVisit ? new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' }).format(new Date(openRow.lastVisit)) : w('customers.server.never', 'لسه ما اشتراش')}</b>
                        </li>
                        <li><span>{w('customers.server.birthday', 'عيد الميلاد')}</span><b>{w('customers.server.na', 'مش متاح من السيرفر')}</b></li>
                        <li><span>{w('customers.server.notes', 'الملاحظات')}</span><b>{w('customers.server.na', 'مش متاح من السيرفر')}</b></li>
                    </ul>
                    {rowProblem ? <p className="nq-note is-err">{rowProblem}</p> : null}
                    {detail === null && !rowProblem ? <p className="nq-sub">{w('customers.server.loading', 'بجيب ملفه من السيرفر…')}</p> : null}
                    {detail && detail.orders.length > 0 ? (
                        <p className="nq-fine">
                            {w('customers.server.orders', 'عنده {count} طلب على السيرفر.', { count: num(detail.orders.length) })}
                            {' · '}
                            {w('customers.server.plans', 'عقود أقساط: {count}.', { count: num(detail.installments.plans.length) })}
                        </p>
                    ) : null}
                    {detail && detail.loyalty.length > 0 ? (
                        <>
                            <p className="nq-label">{w('customers.server.loyalty', 'آخر حركات ولائه')}</p>
                            <ul className="nq-list">
                                {detail.loyalty.slice(0, 8).map((row) => (
                                    <li key={row.id}>
                                        <span>{loyaltyLine(row.kind, row.note, t)}</span>
                                        <b>{loyaltyPoints(row.kind, row.points, t, num)}</b>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : null}
                    {detail && detail.invoices.length > 0 ? (
                        <>
                            <p className="nq-label">{w('customers.server.invoices', 'فواتيره على السيرفر')}</p>
                            <ul className="nq-list">
                                {detail.invoices.slice(0, 20).map((row) => (
                                    <li key={row.id}>
                                        <span>{row.number} · {new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(new Date(row.issuedAt))}</span>
                                        <b>{money(row.total)}</b>
                                    </li>
                                ))}
                            </ul>
                        </>
                    ) : null}
                    {detail && detail.invoices.length === 0 ? <p className="nq-sub">{w('customers.server.no_invoices', 'مفيش فواتير على السيرفر للعميل ده.')}</p> : null}
                    {customers.some((local) => local.code === openRow.code) ? (
                        <div className="nq-act nq-act-row">
                            <Btn small kind="ghost" onClick={() => { const local = customers.find((item) => item.code === openRow.code); setOpenRow(null); if (local) onOpen(local.id); }}>
                                {w('customers.server.open_local', 'افتح ملفه على الجهاز')}
                            </Btn>
                        </div>
                    ) : (
                        <p className="nq-fine">{w('customers.server.no_local', 'العميل ده مش على الجهاز، فعقد التقسيط لسه محتاج إنه يكون على الجهاز.')}</p>
                    )}
                    <div className="nq-act nq-act-row">
                        <Btn small kind="ghost" onClick={() => setOpenRow(null)}>{w('customers.server.close', 'اقفل')}</Btn>
                    </div>
                </Panel>
            ) : null}
        </>
    );
}
