import React, { useEffect, useMemo, useRef, useState } from 'react';
import { num } from './lib/i18n';
import { Btn, Field, Kpi, Note, Panel } from './ui';
import type { Result } from './ui';
import { CustomerFile } from './CustomerFile';
import { CustomerSheet } from './CustomerSheet';
import { lastVisitText } from './Card';
import {
    balanceOf,
    birthdayDays,
    birthdayLabel,
    birthdayText,
    customersLabel,
    daysSince,
    findCustomers,
    lifetimeOf,
    pointsLabel,
    stampsLabel,
    tagList,
    tierLabel,
    tierOf,
} from './lib/model';
import type { Customer } from './lib/model';
import type { Store } from './store';
import { toast } from './motion';

type Segment = 'all' | 'near' | 'lapsed' | 'birthday' | 'fresh' | 'top';

const SEGMENTS: { id: Segment; label: string; rule: string }[] = [
    { id: 'all', label: 'الكل', rule: 'كل عميل على الجهاز' },
    { id: 'near', label: 'قريب من مكافأة', rule: 'عنده نقاط كفاية لمكافأة، أو فاضل ختم أو اتنين' },
    { id: 'lapsed', label: 'غايبين', rule: 'آخر زيارة من 30 يوم أو أكتر' },
    { id: 'birthday', label: 'أعياد ميلاد', rule: 'عيد ميلاده خلال 30 يوم' },
    { id: 'fresh', label: 'جداد', rule: 'زيارتين أو أقل' },
    { id: 'top', label: 'أعلى قيمة', rule: 'أكبر 10 عملاء بقيمة الشراء المسجلة' },
];

export function Customers({ store, openId, onOpen, onStartSale }: { store: Store; openId: string | null; onOpen: (id: string | null) => void; onStartSale: (id: string) => void }) {
    const { shop, customers, ledger } = store.data;
    const [query, setQuery] = useState('');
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

    function add() {
        const outcome = store.addCustomer(name, phone, consent, { birthday, notes });
        setResult(outcome);
        if (outcome.ok) {
            const customerId = outcome.ref;
            toast(outcome.text, {
                action: customerId
                    ? {
                          label: 'تراجع',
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
            <div className="nq-kpis">
                <Kpi value={customers.length} label="عميل مسجل" />
                <Kpi value={`${spendTotal}`} label="قيمة الشراء المسجلة (ج.م)" />
                <Kpi value={openPoints} label="نقاط مفتوحة" />
                <Kpi value={rows.filter((row) => row.birth !== null && row.birth <= 30).length} label="عيد ميلاد قريب" />
            </div>

            <Panel title="العملاء" sub={`${customersLabel(customers.length)} على الجهاز ده. كل واحد ليه ملف كامل: قيمة شرائه، زياراته، أعياده، وملاحظاته.`}>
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
                        label="بحث"
                        value={query}
                        onChange={setQuery}
                        placeholder="اسم، آخر 4 أرقام، أو كود"
                        hint={query ? 'Enter يفتح أول نتيجة · Esc يمسح البحث' : 'بيدوّر لوحده وإنت بتكتب.'}
                    />
                </div>
                <div className="nq-chips" role="tablist" aria-label="تصفية العملاء">
                    {SEGMENTS.map((item) => (
                        <button key={item.id} type="button" role="tab" aria-selected={segment === item.id} className={segment === item.id ? 'nq-chip is-on' : 'nq-chip'} onClick={() => setSegment(item.id)}>
                            {item.label}
                        </button>
                    ))}
                </div>
                <p className="nq-fine">{SEGMENTS.find((item) => item.id === segment)?.rule} — {list.length} عميل في القايمة دي.</p>
                <ul className="nq-pick">
                    {list.map((row) => (
                        <li key={row.customer.id}>
                            <button type="button" className="nq-pick-row" onClick={() => { setSheetId(row.customer.id); setResult(null); }}>
                                <span>
                                    <b>
                                        {row.customer.name} <em className={`nq-tier is-${row.tier}`}>{tierLabel(row.tier)}</em>
                                    </b>
                                    <i>
                                        {row.customer.phone.slice(-4)} · {row.customer.code} · {lastVisitText(store, row.customer)} · {row.life.visits} زيارة
                                        {row.birth !== null && row.birth <= 30 ? ` · ${birthdayText(row.birth)}` : ''}
                                    </i>
                                </span>
                                <span className="nq-pick-bal">
                                    {pointsLabel(row.balance.points)} · {stampsLabel(row.balance.stamps)}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
                {list.length === 0 ? <p className="nq-sub">مفيش عميل في القايمة دي.</p> : null}
            </Panel>

            <Panel title="عميل جديد" sub="الاسم والموبايل والموافقة. تاريخ الميلاد والملاحظات اختياريين، وبيظهروا في ملف العميل.">
                <Field label="الاسم" value={name} onChange={setName} placeholder="مثال: منى حسن" />
                <Field label="الموبايل" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="01xxxxxxxxx" />
                <Field label="تاريخ الميلاد (اختياري)" value={birthday} onChange={setBirthday} placeholder="14-03" hint="يوم-شهر، أو 1997-03-14 لو عايز السن." />
                <Field label="ملاحظة (اختياري)" value={notes} onChange={setNotes} placeholder="بيحب الشاشات الأصلية" />
                <label className="nq-check">
                    <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                    <span>العميل موافق إننا نحفظ رقمه ونبعتله رسايل واتساب عن نقاطه ومكافآته، ويقدر يلغي في أي وقت.</span>
                </label>
                <div className="nq-act">
                    <Btn onClick={add} disabled={!name.trim() || !phone.trim()}>ضيف العميل</Btn>
                </div>
                <Note result={result} />
            </Panel>

            <Panel title="أعياد الميلاد القريبة" sub="اللي عيد ميلاده خلال 30 يوم، من التاريخ المسجل في ملفه.">
                <ul className="nq-list">
                    {rows
                        .filter((row) => row.birth !== null && row.birth <= 30)
                        .sort((a, b) => (a.birth || 0) - (b.birth || 0))
                        .map((row) => (
                            <li key={row.customer.id}>
                                <span>
                                    {row.customer.name}
                                    <br />
                                    <i>{birthdayLabel(row.customer)} · {birthdayText(row.birth)}</i>
                                </span>
                                <b>{row.balance.points} نقطة</b>
                            </li>
                        ))}
                </ul>
                {rows.filter((row) => row.birth !== null && row.birth <= 30).length === 0 ? (
                    <p className="nq-sub">مفيش أعياد ميلاد مسجلة في الشهر الجاي. سجّل تاريخ الميلاد من ملف العميل.</p>
                ) : null}
            </Panel>

            <Panel title="أعلى 5 عملاء" sub="بقيمة الشراء المسجلة على الجهاز. الرقم ده من الحركات، مش رقم مكتوب.">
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
                                    <i>{row.life.visits} زيارة · متوسط {row.life.average} ج.م · {tagList(row.customer).join(' · ') || 'من غير وسوم'}</i>
                                </span>
                                <b>{row.life.spend} ج.م</b>
                            </li>
                        ))}
                </ul>
                <p className="nq-fine">الوسوم (زي «موبايلات» أو «جملة») بتتكتب في ملف العميل، وبتخليك تلاقي الفئة اللي عايزها بسرعة.</p>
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
        </>
    );
}
