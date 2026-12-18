import { importDeviceBooks, useShopBooks } from './lib/shopBooks';
import { WorkQueueNotice } from './WorkQueueNotice';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Panel } from './ui';
import { liveSession } from './lib/supabase';
import {ensureLinkedShop, flushQueue, linkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { shopPublic } from './lib/offers';
import { countCustomers } from './lib/customersApi';
import { GroupNav } from './Nav';
import { Cashier } from './Cashier';
import { Customers } from './Customers';
import { Dashboard } from './Dashboard';
import { ShopPanel } from './ShopPanel';
import { ScreenBoundary } from './ErrorBoundary';
import { LangSwitch } from './LangSwitch';
import { Security } from './Security';
import { Treasury } from './Treasury';
import { Suppliers } from './Suppliers';
import { StaffPanel } from './StaffPanel';
import { MembersPanel } from './MembersPanel';
import { useServerSeat } from './serverRole';
import { Attendance } from './Attendance';
import { Inventory } from './Inventory';
import { Reports } from './Reports';
import { Assistant } from './Assistant';
import { ASSISTANT_LIVE, ORDERS_LIVE } from './lib/flags';
import { ComingSoon } from './ComingSoon';
import { Learn } from './Learn';
import { Guide } from './Guide';
import { NoteCatchUp, NoteStrip, Notes } from './Notes';
import { useNotesSync } from './lib/notesSync';
import { ServerShop } from './ServerShop';
import { Offers } from './Offers';
import { Products } from './Products';
import { Reservations } from './Reservations';
import { ShopOrders } from './ShopOrders';
import { useLang } from './lib/lang';
import { Ads } from './Ads';
import { Installments } from './Installments';
import { Posts } from './Posts';
import { ReviewsTab } from './Reviews';
import { Queue } from './Queue';
import { storedSession } from './lib/supabase';
import { Permissions } from './Permissions';
import { Invoices } from './Invoices';
import { Shifts } from './Shifts';
import { Messages } from './Messages';
import { Backup } from './Backup';
import { customersLabel } from './lib/model';
import type { Account, Role, ShopData } from './lib/model';
import type { Ops } from './lib/ops';
import { makeStore } from './store';
import { Skeleton } from './motion';
import type { SelfTest } from './lib/hash';

// The break tab is the only screen nobody needs on first load, so it comes in
// its own chunk: the shop's screens never wait for a game they may not open.
const Break = React.lazy(() => import('./Break'));

type Props = {
    me: Account;
    data: ShopData;
    ops: Ops;
    accounts: Account[];
    // Set while the developer is inside a branch to support it. The bar at the
    // top says so, and leaving puts him back on the branch list.
    support?: string | null;
    addAccountRow: (account: Account) => void;
    selfTest: SelfTest | null;
    storageMessage?: string;
    storageSaved?: boolean;
    focusCode?: string | null;
    onSave: (next: ShopData) => void;
    onSaveOps: (patch: Partial<Ops>) => void;
    onChangePassword: () => void;
    onExitSupport: () => void;
    onLogout: () => void;
    onDeleteShop: () => void;
};

type Sub = { id: string; label: string };
type Group = { id: string; label: string; subs: Sub[]; soon?: boolean };

// The shop is read in the order a day runs: the counter, then the money, then
// the people, then the shelf, then what comes back out of all of it.
const OWNER_GROUPS: Group[] = [
    { id: 'dashboard', label: 'اللوحة', subs: [] },
    {
        id: 'sales',
        label: 'البيع',
        subs: [
            { id: 'cashier', label: 'الكاشير' },
            { id: 'invoices', label: 'الفواتير' },
            { id: 'customers', label: 'العملاء' },
            // الطابور جنب الكاشير: نفس اللي واقف على الباب، ونفس اليوم.
            { id: 'queue', label: 'الطابور' },
        ],
    },
    {
        id: 'money',
        label: 'المال',
        subs: [
            { id: 'treasury', label: 'الخزينة' },
            { id: 'shifts', label: 'الورديات' },
            { id: 'suppliers', label: 'الموردين' },
            { id: 'installments', label: 'التقسيط' },
        ],
    },
    {
        id: 'people',
        label: 'الناس',
        subs: [
            { id: 'staff', label: 'الموظفين والرواتب' },
            { id: 'attendance', label: 'الحضور' },
        ],
    },
    { id: 'stock', label: 'المخزون', subs: [] },
    { id: 'marketing', label: 'الرسايل', subs: [] },
    { id: 'offers', label: 'العروض', subs: [] },
    { id: 'ads', label: 'الإعلانات', subs: [] },
    { id: 'posts', label: 'البوستات', subs: [] },
    { id: 'reviews', label: 'التقييمات', subs: [] },
    // The shop's window on the web: what it sells, and the reservations that
    // come in from customer cards. The till's own stock stays in المخزون.
    {
        id: 'store',
        label: 'المتجر',
        subs: [
            { id: 'products', label: 'المنتجات' },
            { id: 'reservations', label: 'الحجوزات' },
            { id: 'orders', label: 'الطلبات' },
        ],
    },
    { id: 'reports', label: 'التقارير', subs: [] },
    { id: 'learn', label: 'تعلّم', subs: [] },
    // الدليل: التثبيت والدخول والخطوات القصيرة لكل دور. في التابات الاتنين،
    // لأن الكاشير محتاج يثبّت البرنامج ويعرف شغله زي صاحب المحل.
    { id: 'guide', label: 'الدليل', subs: [] },
    { id: 'notes', label: 'الملاحظات', subs: [] },
    // The server's copy of the shop. It only appears on a device that holds a
    // server session, so a shopkeeper who never signed in never sees an empty tab.
    ...(storedSession() ? [{ id: 'server', label: 'السيرفر', subs: [] }] : []),
    { id: 'assistant', label: 'المساعد', subs: [], soon: !ASSISTANT_LIVE },
    { id: 'orders', label: 'طلبات الإيميل', subs: [], soon: !ORDERS_LIVE },
    {
        id: 'admin',
        label: 'الإدارة',
        subs: [
            { id: 'perms', label: 'الصلاحيات' },
            { id: 'shop', label: 'المحل' },
            { id: 'security', label: 'الحماية' },
            { id: 'backup', label: 'نسخة احتياطية' },
        ],
    },
    // Not part of the shop's work, so it sits at the very end of the bar, on its
    // own, for the owner and the cashier alike.
    { id: 'break', label: 'استراحة', subs: [] },
];

const CASHIER_GROUPS: Group[] = [
    {
        id: 'sales',
        label: 'البيع',
        subs: [
            { id: 'cashier', label: 'الكاشير' },
            { id: 'invoices', label: 'الفواتير' },
            { id: 'customers', label: 'العملاء' },
            // الطابور جنب الكاشير: نفس اللي واقف على الباب، ونفس اليوم.
            { id: 'queue', label: 'الطابور' },
        ],
    },
    { id: 'people', label: 'حضوري', subs: [{ id: 'attendance', label: 'حضور وانصراف' }] },
    { id: 'stock', label: 'المخزون', subs: [] },
    { id: 'notes', label: 'الملاحظات', subs: [] },
    { id: 'offers', label: 'العروض', subs: [] },
    { id: 'guide', label: 'الدليل', subs: [] },
    { id: 'break', label: 'استراحة', subs: [] },
];

export function Workspace({ me, data, ops, accounts, support, addAccountRow, selfTest, storageMessage, storageSaved, focusCode, onSave, onSaveOps, onChangePassword, onExitSupport, onLogout, onDeleteShop }: Props) {
    // Inside a branch, the developer works with the owner's rights. Outside one
    // he has no shop at all, so this screen never renders for him without it.
    //
    // الدور بييجي من جلسة السيرفر لما يكون فيه جلسة: حساب الجهاز ممكن يكون
    // صاحب المحل والسيرفر داخل بكاشير، والواجهة لازم تتبع السيرفر — اللي
    // بيفتح الشاشات وبعدها كل طلب يترفض أسوأ من إن الشاشة تفضل مقفولة.
    const seat = useServerSeat();
    const serverRole: Role | null = seat.ready && seat.session && seat.answered ? (seat.role === 'owner' ? 'owner' : 'cashier') : null;
    const effectiveRole: Role = me.role === 'developer' ? 'developer' : serverRole || me.role;
    const asMe = effectiveRole === me.role ? me : { ...me, role: effectiveRole };
    const isOwner = effectiveRole === 'owner' || effectiveRole === 'developer';
    const asDeveloper = effectiveRole === 'developer';
    // الاسم من الجلسة الحالية: لو فيه جلسة سيرفر، الاسم هو اسم صاحبها — و«…» لحد
    // ما يوصل، مش اسم الحساب اللي قبله. ولما العضوية تبقى من غير اسم، بيبان بريد
    // الحساب الداخل. اللي مش مسموح: اسم حساب الجهاز يبان مكان شخص تاني داخل.
    const personName = seat.session ? seat.name || seat.email.split('@')[0] || '…' : me.name;
    const groups = isOwner ? OWNER_GROUPS : CASHIER_GROUPS;
    const { t, num, lang, money, time } = useLang();
    const roleText = asDeveloper ? t('app.role.developer', 'مبرمج المشروع') : isOwner ? t('app.role.owner', 'صاحب المحل') : t('app.role.cashier', 'كاشير');
    const [group, setGroup] = useState(isOwner ? 'dashboard' : 'sales');
    const [sub, setSub] = useState<Record<string, string>>({});
    const [focusId, setFocusId] = useState<string | null>(null);
    const [focusMissed, setFocusMissed] = useState<string | null>(null);
    const [customerFile, setCustomerFile] = useState<string | null>(null);
    // What the counter has on it right now, so the sale button can carry the
    // total instead of just opening the screen.
    const [draft, setDraft] = useState<{ count: number; total: number } | null>(null);

    // A card scanned by the shop's camera opens the app with #c=CODE. Land on the
    // cashier screen with that customer already open, so nobody types a code.
    useEffect(() => {
        if (!focusCode) return;
        const wanted = focusCode.toUpperCase();
        const found = data.customers.find((item) => item.code === wanted);
        if (found) {
            setGroup('sales');
            setSub((current) => ({ ...current, sales: 'cashier' }));
            setFocusId(found.id);
            setFocusMissed(null);
        } else if (data.customers.length > 0) {
            setFocusMissed(wanted);
        }
    }, [focusCode, data.customers]);

    const books = useShopBooks(effectiveRole);
    const baseArgs = useMemo(() => ({ me: asMe, data, accounts, selfTest, storage: { ready: true, message: storageMessage }, ops, saveData: onSave, saveOps: onSaveOps, addAccountRow, onLogout, onDeleteShop }),
        [asMe, data, accounts, selfTest, storageMessage, ops, onSave, onSaveOps, addAccountRow, onLogout, onDeleteShop]);
    const deviceStore = useMemo(() => makeStore(baseArgs), [baseArgs]);
    const store = useMemo(() => books.linked ? makeStore({ ...baseArgs, books: books.data, booksStale: Boolean(books.error) }) : deviceStore,
        [baseArgs, deviceStore, books.linked, books.data, books.error]);
    const [importNote, setImportNote] = useState('');
    const imported = useRef('');
    useEffect(() => {
        if (!books.linked || !books.data || books.error || effectiveRole !== 'owner') return;
        const marker = `${linkedShop()}:${data.shop.id}:${seat.session?.user.id}`;
        if (imported.current === marker) return;
        imported.current = marker;
        setImportNote(importDeviceBooks(deviceStore).text);
    }, [books.linked, books.data, books.error, effectiveRole, deviceStore, data.shop.id, seat.session?.user.id]);

    const active = groups.find((item) => item.id === group) || groups[0];

    // الملاحظات بتتقرا من السيرفر أول ما الشاشة تفتح وكل دقيقة: ملاحظة صاحب المحل
    // بتوصل لجهاز الكاشير من غير ما حد يعمل حاجة. من غير جلسة سيرفر بتفضل على
    // الجهاز زي ما كانت، والشاشة بتقول كده.
    const notesSync = useNotesSync(deviceStore);
    const activeSub = active.subs.length ? sub[active.id] || active.subs[0].id : '';
    const isBookScreen = (active.id === 'money' && activeSub === 'suppliers') || active.id === 'people' || active.id === 'marketing' || (active.id === 'admin' && activeSub === 'shop');
    const bookBlocked = Boolean(books.linked && !books.data);


    // الرفع التلقائي: أول ما التطبيق يفتح، أول ما النت يرجع، وكل دقيقة. الفاتورة
    // اللي اتسجلت وانت أوفلاين لازم تلحق ترفع لوحدها من غير ما حد يفتكر.
    useEffect(() => {
        let alive = true;
        const push = async () => {
            const session = await liveSession();
            if (!session || !alive) return;
            try {
                await flushQueue(session);
            } catch (error) {
                console.warn('flush', error);
            }
        };
        void push();
        const timer = window.setInterval(() => { void push(); }, 60000);
        const reconnect = () => { void push(); };
        window.addEventListener('online', reconnect);
        return () => {
            alive = false;
            window.clearInterval(timer);
            window.removeEventListener('online', reconnect);
        };
    }, []);

    // سطر المحل فوق: الاسم وعدد العملاء من السيرفر لما يكون فيه حساب مربوط،
    // عشان اسم اتغيّر هناك ما يفضلش قديم هنا، والعدد يطابق كارت «عميل مسجل».
    const [serverHead, setServerHead] = useState<{ name: string; customers: number | null } | null>(null);
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!session || !shopId) return;
    const [head, people] = await Promise.all([shopPublic(shopId), countCustomers(session, shopId)]);
            if (!alive) return;
            const name = 'error' in head ? '' : head.name;
            const count = people.ok ? people.count : null;
            setServerHead({ name, customers: count });
        })();
        return () => {
            alive = false;
        };
    }, []);

    function openGroup(id: string) {
        setGroup(id);
        setCustomerFile(null);
    }

    return (
        <>
            {support || asDeveloper ? (
                <div className="nq-support">
                    <span>
                        {t('ws.support_banner', `إنت داخل ${data.shop.name} كدعم — أي حركة بتتسجل باسمك (${me.name}).`, { shop: data.shop.name, me: me.name })}
                    </span>
                    <button type="button" onClick={onExitSupport}>
                        {t('ws.exit_support', 'خروج للفروع')}
                    </button>
                </div>
            ) : null}

            <div className="nq-bar nq-bar-top">
                <div>
                    <p className="nq-name">{serverHead && serverHead.name ? serverHead.name : data.shop.name}</p>
                    <p className="nq-sub">
                        {t('app.identity_line', `${personName} · ${roleText}`, { shop: personName, role: roleText })} · {t('ws.customers_count', `${serverHead ? (serverHead.customers === null ? '—' : num(serverHead.customers)) : num(data.customers.length)} عميل`, { count: serverHead ? (serverHead.customers === null ? '—' : num(serverHead.customers)) : num(data.customers.length) })}
                    </p>
                </div>
                <div className="nq-act nq-act-row">
                    <LangSwitch />
                    <Btn kind="ghost" small onClick={onChangePassword}>{t('ws.change_password', 'كلمة السر')}</Btn>
                    <Btn kind="ghost" small onClick={store.logout}>{t('ws.sign_out', 'خروج')}</Btn>
                </div>
            </div>

            <button type="button" className="nq-sale" onClick={() => { openGroup('sales'); setSub((current) => ({ ...current, sales: 'cashier' })); }}>
                <span className="nq-sale-draft">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 5v14M5 12h14" />
                    </svg>
                    {draft && draft.count > 0 ? (
                        <>
                            {t('ws.sale.open_draft', `فاتورة مفتوحة · ${num(draft.count)} صنف · ${money(Math.round(draft.total))}`, { count: num(draft.count), total: num(Math.round(draft.total)) })}
                        </>
                    ) : (
                        t('ws.sale.new', 'بيعة جديدة')
                    )}
                </span>
                <span className="nq-sale-side">
                    {t('ws.sale.side', 'الكاشير')}
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M14 6l-6 6 6 6" />
                    </svg>
                </span>
            </button>

            <GroupNav groups={groups} active={active.id} onPick={openGroup} />

            {active.subs.length > 1 ? (
                <div className={active.subs.length === 3 ? 'nq-switch nq-switch-three' : active.subs.length > 3 ? 'nq-switch nq-switch-four' : 'nq-switch'} role="tablist" aria-label={`أقسام ${active.label}`}>
                    {active.subs.map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            role="tab"
                            aria-selected={activeSub === item.id}
                            className={activeSub === item.id ? 'is-on' : ''}
                            onClick={() => {
                                setSub((current) => ({ ...current, [active.id]: item.id }));
                                setCustomerFile(null);
                            }}
                        >
                            {t(`sub.${item.id}`, item.label)}
                        </button>
                    ))}
                </div>
            ) : null}

            {/* The strip and the catch-up sheet sit directly under the header, above
                whichever screen is open. They used to be rendered after the screen,
                which put a reminder 4700px down the dashboard: a reminder nobody
                sees is not a reminder. */}
            <NoteStrip store={store} sync={notesSync} />
            <NoteCatchUp store={store} />

            {focusMissed ? (
                <p className="nq-note is-err">الكود {focusMissed} مش موجود في المحل ده. اتأكد إن الكارت بتاع نفس المحل، أو دوّر على العميل بالاسم.</p>
            ) : null}

            {active.id === 'dashboard' && isOwner ? <Dashboard store={store} onOpen={(target, which) => { setGroup(target); setSub((current) => ({ ...current, [target]: which })); }} /> : null}
            {active.id === 'sales' && activeSub === 'cashier' ? <><WorkQueueNotice /><Cashier key={focusId || 'none'} store={store} initialId={focusId} onDraft={setDraft} /></> : null}
            {active.id === 'sales' && activeSub === 'invoices' ? <Invoices store={store} /> : null}
            {active.id === 'sales' && activeSub === 'queue' ? <Queue store={store} /> : null}
            {active.id === 'sales' && activeSub === 'customers' ? (
                <Customers
                    store={store}
                    openId={customerFile}
                    onOpen={setCustomerFile}
                    onStartSale={(id) => {
                        setGroup('sales');
                        setSub((current) => ({ ...current, sales: 'cashier' }));
                        setFocusId(id);
                    }}
                />
            ) : null}
            {active.id === 'money' && activeSub === 'treasury' ? <Treasury store={store} /> : null}
            {active.id === 'money' && activeSub === 'shifts' ? <Shifts store={store} /> : null}
            {isBookScreen && books.linked ? (
                <>
                    <WorkQueueNotice />
                    {bookBlocked ? <p className="nq-note" role="status">{books.error || t('books.loading', 'سجلات المحل بتتجاب من السيرفر…')}</p> : null}
                    {books.error && !bookBlocked ? (
                        <p className="nq-note" role="status">
                            {books.at
                                ? t('books.stale_at', 'دي آخر سجلات اتقرت من السيرفر الساعة {time}، وممكن تكون قديمة.', { time: time(books.at) })
                                : t('books.stale', 'دي آخر سجلات اتقرت من السيرفر، وقد تكون قديمة.')}
                        </p>
                    ) : null}
                    {importNote && isOwner ? <p className="nq-note">{importNote}</p> : null}
                </>
            ) : null}
            {!bookBlocked && active.id === 'money' && activeSub === 'suppliers' ? <Suppliers store={store} /> : null}
            {active.id === 'money' && activeSub === 'installments' ? <Installments store={store} /> : null}
            {active.id === 'people' && activeSub === 'staff' ? (
                <>
                    <MembersPanel />
                    {!bookBlocked ? <StaffPanel store={store} /> : null}
                </>
            ) : null}
            {!bookBlocked && active.id === 'people' && activeSub === 'attendance' ? <Attendance store={store} /> : null}
            {active.id === 'stock' ? <Inventory store={store} /> : null}
            {!bookBlocked && active.id === 'marketing' ? <Messages store={store} /> : null}
            {active.id === 'offers' ? <Offers store={store} /> : null}
            {active.id === 'ads' ? <Ads store={store} /> : null}
            {active.id === 'posts' ? <Posts store={store} /> : null}
            {active.id === 'reviews' ? <ReviewsTab /> : null}
            {active.id === 'store' && activeSub === 'products' ? <Products store={store} /> : null}
            {active.id === 'store' && activeSub === 'reservations' ? <Reservations store={store} /> : null}
            {active.id === 'store' && activeSub === 'orders' ? <ShopOrders store={store} /> : null}
            {active.id === 'reports' ? <Reports store={store} /> : null}
            {active.id === 'server' ? <ServerShop store={store} /> : null}
            {active.id === 'notes' ? (
                <Notes
                    readOnly={store.role !== 'owner'}
                    store={store}
                    sync={notesSync}
                    onGo={(group, sub) => {
                        setGroup(group);
                        if (sub) setSub((current) => ({ ...current, [group]: sub }));
                    }}
                />
            ) : null}
            {active.id === 'guide' ? <Guide store={store} /> : null}
            {active.id === 'break' ? (
                <ScreenBoundary>
                    <React.Suspense fallback={<Panel title="استراحة"><Skeleton rows={3} /></Panel>}>
                        <Break store={store} />
                    </React.Suspense>
                </ScreenBoundary>
            ) : null}
            {active.id === 'learn' ? (
                <Learn
                    store={store}
                    onGo={(group, sub) => {
                        setGroup(group);
                        if (sub) setSub((current) => ({ ...current, [group]: sub }));
                    }}
                />
            ) : null}
            {active.id === 'assistant' ? (
                ASSISTANT_LIVE ? (
                    <Assistant store={store} />
                ) : (
                    <ComingSoon
                        title="المساعد"
                        sub="هيسأل في أرقام محلك، ويشرح تقرير، ويكتب رسالة لعميل — من غير ما تسيب البرنامج."
                        points={[
                            { what: 'يسأل في مبيعاتك وعملائك ومخزونك وديونك', how: 'من بيانات المحل' },
                            { what: 'يشرح تقرير بكلام مفهوم', how: 'سطرين تلاتة' },
                            { what: 'يكتب رسالة جاهزة لعميل', how: 'تنسخها بنفسك' },
                        ]}
                    />
                )
            ) : null}
            {active.id === 'orders' ? (
                ORDERS_LIVE ? null : (
                    <ComingSoon
                        title="طلبات الإيميل"
                        sub="لما يوصّل إيميله، أي طلب يجيله يتحوّل لفاتورة جوه البرنامج بدل ما يتكتب بإيد."
                        points={[
                            { what: 'توصيل إيميل المحل', how: 'مرة واحدة' },
                            { what: 'الطلب اللي بيوصل يتحول لأصناف وكميات', how: 'تسجيل بحاجة واحدة' },
                            { what: 'العميل يتسجل بكارت جديد لو مش موجود', how: 'تلقائي' },
                        ]}
                    />
                )
            ) : null}
            {active.id === 'admin' && activeSub === 'perms' ? <Permissions store={store} /> : null}
            {!bookBlocked && active.id === 'admin' && activeSub === 'shop' ? <ShopPanel store={store} /> : null}
            {active.id === 'admin' && activeSub === 'security' ? <Security store={store} /> : null}
            {active.id === 'admin' && activeSub === 'backup' ? <Backup store={store} /> : null}

            {/* The same rule as the login screen: a dictionary key is translated,
                anything else is shown as it arrived. */}
            {storageSaved ? <p className="nq-fine">{t('app.saved', 'اتحفظ')}</p> : storageMessage ? <p className="nq-fine">{storageMessage}</p> : null}
            {!isOwner ? (
                <p className="nq-fine">
                    {t(
                        'app.cashier_scope',
                        'إنت داخل كاشير: عندك البيع والفواتير والعملاء وحضورك ومخزون الأصناف. الخزينة والموردين والرواتب والرسايل والتقارير والصلاحيات لصاحب المحل بس.',
                    )}
                </p>
            ) : null}
        </>
    );
}
