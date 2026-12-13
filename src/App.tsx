import React, { useEffect, useState } from 'react';
import { Callout, Closing, FileCard, Header, useLocalState } from './kit';
import { Login } from './Login';
import { Workspace } from './Workspace';
import { Btn, Panel } from './ui';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64, selfTest as runSelfTest } from './lib/hash';
import type { SelfTest } from './lib/hash';
import { DEMO, KEY, id, seedShopData } from './lib/model';
import type { Account, Session, ShopData } from './lib/model';
import { OPS_KEY, emptyFront, emptyOps, fitCash, seedOps } from './lib/ops';
import type { CashBook, Front, Ops, Partners, People, Stock } from './lib/ops';
import { decodeSnapshot } from './lib/snapshot';
import { CustomerPage } from './Customer';
import type { Result } from './ui';

type Saved = { ready?: boolean; message?: string };

// The card link carries the customer's code, and a snapshot of their status:
// ?c=AB12&k=<payload>. The viewer routes that into the frame as #/?c=AB12&k=…,
// so read both the hash and a plain query, decoded. The same link is scanned by
// the shop's camera at the counter and by the customer on their own phone, and
// which one it is depends on whether this device is signed in to a shop.
export type CardLink = { code: string; payload: string | null };

function readCardLink(): CardLink | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const raw = `${window.location.hash || ''}${window.location.search || ''}`;
    let text = raw;
    try {
        text = decodeURIComponent(raw);
    } catch {
        text = raw;
    }
    const code = /[#&?]c=([A-Za-z0-9]{4})/.exec(text);
    if (!code) return null;
    const payload = /[#&?]k=([A-Za-z0-9_-]+)/.exec(text);
    return { code: code[1].toUpperCase(), payload: payload ? payload[1] : null };
}

export function App() {
    const [accounts, setAccounts, accountsSaved] = useLocalState<Account[]>(KEY.accounts, []);
    const [session, setSession, sessionSaved] = useLocalState<Session>(KEY.session, null);
    const shopId = session && session.shopId ? session.shopId : 'none';

    // One value per slice: the loyalty book, then the four the shop system adds.
    // Each slice fits its own device-store value, so a busy module never pushes
    // another one out.
    const [core, setCore, coreSaved] = useLocalState<ShopData | null>(KEY.shop(shopId), null);
    const [cash, setCash, cashSaved] = useLocalState<CashBook | null>(OPS_KEY.cash(shopId), null);
    const [partners, setPartners, partnersSaved] = useLocalState<Partners | null>(OPS_KEY.partners(shopId), null);
    const [people, setPeople, peopleSaved] = useLocalState<People | null>(OPS_KEY.people(shopId), null);
    const [stock, setStock, stockSaved] = useLocalState<Stock | null>(OPS_KEY.stock(shopId), null);
    const [front, setFront, frontSaved] = useLocalState<Front | null>(OPS_KEY.front(shopId), null);

    const [test, setTest] = useState<SelfTest | null>(null);
    const [seedingAccounts, setSeedingAccounts] = useState(false);
    const [slowStore, setSlowStore] = useState(false);
    const [card, setCard] = useState<CardLink | null>(readCardLink());
    const [shopLogin, setShopLogin] = useState(false);

    useEffect(() => {
        const onHash = () => setCard(readCardLink());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const me = session ? accounts.find((account) => account.id === session.accountId) || null : null;
    // A card link on a device that is not signed in to a shop is the customer's
    // own card, not the shop. Nothing on that page may come from the shop's books.
    const customerView = Boolean(card) && !shopLogin && !me;

    const readyOf = (saved: unknown) => Boolean((saved as Saved | undefined)?.ready);
    const accountsReady = readyOf(accountsSaved);
    const sessionReady = readyOf(sessionSaved);
    const coreReady = readyOf(coreSaved);
    const opsReady = readyOf(cashSaved) && readyOf(partnersSaved) && readyOf(peopleSaved) && readyOf(stockSaved) && readyOf(frontSaved);
    const frontReady = readyOf(frontSaved);

    const storeStatus = (coreSaved as unknown as { status?: string } | undefined)?.status;
    const rawMessage = [(coreSaved as unknown as Saved | undefined)?.message, (accountsSaved as unknown as Saved | undefined)?.message].find((message) => Boolean(message));
    const storeSaved = storeStatus === 'saved';
    const storageMessage = storeSaved
        ? 'البيانات محفوظة على الجهاز ده، وبترجع لما تفتح الصفحة تاني بنفس الحساب.'
        : rawMessage && /[\u0600-\u06FF]/.test(rawMessage)
          ? rawMessage
          : undefined;
    const previewNotice = storeStatus && !storeSaved;

    // If the viewer's device store never answers, the page still works in memory
    // for this visit instead of sitting on a spinner.
    useEffect(() => {
        const timer = window.setTimeout(() => setSlowStore(true), 3000);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        let alive = true;
        void runSelfTest().then((outcome) => {
            if (alive) setTest(outcome);
        });
        return () => {
            alive = false;
        };
    }, []);

    // First open on this device: build the demo shop's two accounts, hashed here.
    useEffect(() => {
        if (customerView) return;
        if (!(accountsReady || slowStore) || accounts.length > 0 || seedingAccounts) return;
        setSeedingAccounts(true);
        void (async () => {
            const ownerSalt = randomSaltB64();
            const cashierSalt = randomSaltB64();
            const ownerHash = await hashPassword(DEMO.owner.password, ownerSalt, PBKDF2_ITERATIONS);
            const cashierHash = await hashPassword(DEMO.cashier.password, cashierSalt, PBKDF2_ITERATIONS);
            const now = Date.now();
            setAccounts([
                { id: 'acc-demo-owner', shopId: 'shop-demo', name: DEMO.owner.name, phone: DEMO.owner.phone, role: 'owner', salt: ownerSalt, iter: PBKDF2_ITERATIONS, hash: ownerHash, createdAt: now },
                { id: 'acc-demo-cashier', shopId: 'shop-demo', name: DEMO.cashier.name, phone: DEMO.cashier.phone, role: 'cashier', salt: cashierSalt, iter: PBKDF2_ITERATIONS, hash: cashierHash, createdAt: now },
            ]);
            setSeedingAccounts(false);
        })();
    }, [accountsReady, slowStore, accounts.length, seedingAccounts, setAccounts, customerView]);

    // A shop with no data on this device yet: the demo shop gets its sample data,
    // a shop created here starts empty. Both get every slice, so no screen opens
    // on a missing value.
    useEffect(() => {
        if (customerView) return;
        if (!(coreReady || slowStore) || !(opsReady || slowStore) || !session || core) return;
        if (!session.create && session.shopId !== 'shop-demo') return;
        const isDemo = session.shopId === 'shop-demo';
        const seed = seedShopData(session.shopId, session.create ? session.create.shopName : DEMO.shopName, session.create ? session.create.area : DEMO.shopArea, DEMO.cashier.name);
        const loyalty = session.create ? { ...seed, customers: [], ledger: [], carry: {} } : seed;
        setCore(loyalty);
        if (isDemo) {
            const visits = seed.ledger
                .filter((entry) => entry.kind === 'earn')
                .map((entry) => ({
                    id: entry.id,
                    at: entry.at,
                    amount: entry.amount || 0,
                    customerId: entry.customerId,
                    customerName: (seed.customers.find((customer) => customer.id === entry.customerId) || { name: 'عميل' }).name,
                }));
            const ops = seedOps(session.shopId, DEMO.cashier.name, visits);
            setCash(ops.cash);
            setPartners(ops.partners);
            setPeople(ops.people);
            setStock(ops.stock);
            setFront(ops.front);
        } else {
            const blank = emptyOps();
            setCash(blank.cash);
            setPartners(blank.partners);
            setPeople(blank.people);
            setStock(blank.stock);
            setFront(blank.front);
        }
    }, [coreReady, opsReady, slowStore, session, core, setCore, setCash, setPartners, setPeople, setStock, setFront, customerView]);

    // A shop saved by the previous version has the cash box but no receipts or
    // shifts yet. It gets the empty counter so every screen opens on a value.
    useEffect(() => {
        if (customerView || !frontReady || !core || front) return;
        setFront(emptyFront());
    }, [customerView, frontReady, core, front, setFront]);

    function handleLogin(account: Account) {
        setSession({ accountId: account.id, shopId: account.shopId, at: Date.now() });
    }

    function handleCreateShop(input: { shopName: string; area: string; ownerName: string; phone: string; password: string; salt: string; iter: number; hash: string }): Result {
        const newShopId = id('shop');
        const account: Account = {
            id: id('acc'),
            shopId: newShopId,
            name: input.ownerName,
            phone: input.phone,
            role: 'owner',
            salt: input.salt,
            iter: input.iter,
            hash: input.hash,
            createdAt: Date.now(),
        };
        setAccounts([...accounts, account]);
        setSession({ accountId: account.id, shopId: newShopId, at: Date.now(), create: { shopName: input.shopName, area: input.area } });
        return { ok: true, text: 'تم. المحل اتعمل وإنت جوّاه دلوقتي.' };
    }

    function handleDeleteShop() {
        if (session) setAccounts(accounts.filter((account) => account.shopId !== session.shopId));
        setCore(null);
        setCash(null);
        setPartners(null);
        setPeople(null);
        setStock(null);
        setFront(null);
        setSession(null);
    }

    const shellReady = ((accountsReady && sessionReady && coreReady && opsReady) || slowStore) && (accountsReady || slowStore);
    const opsReadyNow = cash !== null && partners !== null && people !== null && stock !== null && front !== null;
    const loggedIn = Boolean(me && core && opsReadyNow);
    const ops: Ops | null = opsReadyNow
        ? { cash: cash as CashBook, partners: partners as Partners, people: people as People, stock: stock as Stock, front: front as Front }
        : null;

    function saveOps(patch: Partial<Ops>) {
        if (patch.cash) setCash(fitCash(patch.cash));
        if (patch.partners) setPartners(patch.partners);
        if (patch.people) setPeople(patch.people);
        if (patch.stock) setStock(patch.stock);
        if (patch.front) setFront(patch.front);
    }

    // Opened from a card by someone who is not signed in to a shop: the customer's
    // own page. No login form, no tabs, and no shop numbers.
    if (customerView && sessionReady && accountsReady) {
        return <CustomerPage code={(card as CardLink).code} snap={(card as CardLink).payload ? decodeSnapshot((card as CardLink).payload as string) : null} onShopLogin={() => setShopLogin(true)} />;
    }

    return (
        <FileCard lang="ar" dir="rtl">
            <Header
                title="نقطة"
                fact={loggedIn && me && core ? `${core.shop.name} · ${me.role === 'owner' ? 'صاحب المحل' : 'كاشير'}` : 'النسخة الرابعة · سيستم محل كامل'}
                intro={
                    loggedIn
                        ? undefined
                        : 'برنامج محل: فواتير بتفاصيل الأصناف، وولاء العملاء، وخزينة وورديات، وموردين بديون وآجال، وموظفين ورواتب، وحضور، ومخزون، ورسايل، وتقارير، وصلاحيات. النسخة دي بتشتغل على الجهاز ده، ومحمية بكلمة سر.'
                }
            />

            {previewNotice ? (
                <Callout title="وضع معاينة: مفيش حفظ على الجهاز" tone="warning">
                    كل حاجة في الصفحة شغالة، بس التغييرات مش بتتحفظ على الجهاز في الفتحة دي، وهتضيع لما تقفلها. افتح اللينك من حسابك عشان البيانات تتسجل.
                </Callout>
            ) : null}

            {!shellReady ? (
                <Panel title="بجهّز الصفحة"><p className="nq-sub">لحظة واحدة…</p></Panel>
            ) : !me ? (
                <Login accounts={accounts} ready={accountsReady} onCreateShop={handleCreateShop} onLogin={handleLogin} storageMessage={storageMessage} />
            ) : !core || !ops ? (
                <Panel title="بيانات المحل مش موجودة" sub="الحساب موجود على الجهاز ده، بس بيانات المحل مش موجودة. ده بيحصل لو اتمسحت بيانات المتصفح.">
                    <div className="nq-act">
                        <Btn onClick={() => setSession(null)}>رجوع لشاشة الدخول</Btn>
                        <Btn kind="ghost" onClick={handleDeleteShop}>امسح الحساب وابدأ من الأول</Btn>
                    </div>
                </Panel>
            ) : (
                <Workspace
                    me={me}
                    data={core}
                    ops={ops}
                    accounts={accounts}
                    addAccountRow={(account) => setAccounts([...accounts, account])}
                    selfTest={test}
                    storageMessage={storageMessage}
                    focusCode={card ? card.code : null}
                    onSave={setCore}
                    onSaveOps={saveOps}
                    onLogout={() => { setSession(null); setShopLogin(true); }}
                    onDeleteShop={handleDeleteShop}
                />
            )}

            <Closing>
                النسخة الرابعة: كل فاتورة ليها إيصال بتفاصيل الأصناف وطريقة الدفع، والوردية بتتقفل بالعدّ في الدرج، وكشف العميل بقى ملف كامل — قيمة شرائه وزياراته وأعياد ميلاده وملاحظاته — ورسايل جاهزة للنسخ بسجل تكلفة، وتقارير بالمصروفات وأعمار ديون الموردين. البيانات لسه على الجهاز ده بس، مفيش سيرفر ولا نسخة احتياطية، وصفحة «الحماية» بتقول إيه المحمي وإيه اللي محتاج سيرفر.
            </Closing>
        </FileCard>
    );
}
