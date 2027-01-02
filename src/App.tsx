import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { readPlayRoute, readQueueRoute, readTrackRoute } from './routes';
import { Callout, Closing, FileCard, Header, useLocalState } from './kit';
import { Login } from './Login';

import { Btn, Panel } from './ui';
import { PBKDF2_ITERATIONS, hashPassword, randomSaltB64, selfTest as runSelfTest } from './lib/hash';
import {ensureLinkedShop} from './lib/sync';
import { resolveShopId } from './serverShop';
import { shopPublic } from './lib/offers';
import type { SelfTest } from './lib/hash';
import { DEMO, KEY, emptyShopData, id, seedShopData, tempPassword } from './lib/model';
import type { Account, Branch, Role, Session, ShopData } from './lib/model';
import { DevConsole } from './DevConsole';
import { Skeleton, Splash, ToastHost } from './motion';
import { ChangePassword } from './ChangePassword';
import { ServerChangePassword } from './ServerChangePassword';
import { OPS_KEY, emptyFront, emptyOps, fitCash, seedOps } from './lib/ops';
import type { CashBook, Front, Ops, Partners, People, Stock } from './lib/ops';
import { recordForCode } from './lib/record';
import { decodeSnapshot } from './lib/snapshot';



import { LangProvider, useLang } from './lib/lang';
import { ScreenBoundary } from './ErrorBoundary';
import { SESSION_EVENT, liveSession, loadProfile } from './lib/supabase';
import { autoOpenedShop, linkedShop, linkShop, markAutoOpened, markSignedOut, signedOutShop } from './lib/sync';
import { refreshServerSeat, useServerSeat } from './serverRole';
import type { Result } from './ui';

type Saved = { ready?: boolean; message?: string };

// كل شاشة كبيرة بتتحمّل لما تفتح بس. اللي بيدوس لينك اللعبة مش محتاج كود
// الخزينة والأقساط، واللي بيفتح شاشة المحل مش محتاج كود صفحة العميل.
const Workspace = lazy(() => import('./Workspace').then((m) => ({ default: m.Workspace })));
const CustomerPage = lazy(() => import('./Customer').then((m) => ({ default: m.CustomerPage })));
const PublicGame = lazy(() => import('./PublicGame').then((m) => ({ default: m.PublicGame })));
const TrackPage = lazy(() => import('./MyOrders').then((m) => ({ default: m.TrackPage })));
const WaitQueue = lazy(() => import('./WaitQueue').then((m) => ({ default: m.WaitQueue })));
// كونسول إدارة المنصة: مسار مخفي، مفيش لينك ليه من أي مكان، والفحص في السيرفر.
const Platform = lazy(() => import('./Platform').then((m) => ({ default: m.Platform })));

const Loading = () => (
    <div className="nq-loading" role="status">
        <span>بيحمّل…</span>
    </div>
);

// The card link carries the customer's code: ?c=AB12. Old links may still carry
// a k= payload from when the card trusted numbers in the address bar; it is read
// so the page opens, and ignored for anything it claims. The same link is
// scanned by the shop's camera at the counter and by the customer on their own
// phone, and which one it is depends on whether this device is signed in.
// lang is read and kept, and deliberately unused: the card stays Arabic today,
// and the parameter is the door for a shop that sells to visitors later.
export type CardLink = { code: string; payload: string | null; lang: string | null; shop: string | null };

function readPlatformRoute(): boolean {
    if (typeof window === 'undefined' || !window.location) return false;
    return /(?:^|[#&?/])platform(?:[/?#&]|$)/i.test(`${window.location.hash || ''}${window.location.search || ''}`);
}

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
    const lang = /[#&?]lang=([A-Za-z-]{2,5})/.exec(text);
    // s is the shop's id on the server. It rides in the link so the card page can
    // ask the shop's public functions what it sells; a link without it keeps
    // working exactly as it did before, from the numbers in the link only.
    const shop = /[#&?]s=([0-9a-fA-F-]{36})/.exec(text);
    return {
        code: code[1].toUpperCase(),
        payload: payload ? payload[1] : null,
        lang: lang ? lang[1].toLowerCase() : null,
        shop: shop ? shop[1].toLowerCase() : null,
    };
}

// The page's own frame follows the language: direction and the words of the
// header. App itself sits above the language provider, so these two read it.
function Shell({ children }: { children: React.ReactNode }) {
    const { lang, dir } = useLang();
    return (
        <FileCard lang={lang} dir={dir}>
            {children}
        </FileCard>
    );
}

function AppHeader({ me, core, loggedIn }: { me: Account | null; core: ShopData | null; loggedIn: boolean }) {
    const { t, brand } = useLang();
    // مين داخل على المحل على السيرفر: الهيدر بيقول الدور الحقيقي، مش دور حساب
    // الجهاز. الحسابين مش دايمًا نفس الشخص.
    const seat = useServerSeat();
    // اسم المحل من السيرفر لما يكون فيه حساب: صاحب المحل بيغيّر اسمه هناك،
    // والجهاز بيفضل شايل الاسم القديم للأبد لو سيبنا الدفتر هو اللي يكسب.
    const [serverShopName, setServerShopName] = useState('');
    useEffect(() => {
        let alive = true;
        void (async () => {
            const session = await liveSession();
            const shopId = (session ? await resolveShopId(session) : null) || linkedShop() || '';
            if (!shopId) return;
            const head = await shopPublic(shopId);
            if (alive && !('error' in head) && head.name) setServerShopName(head.name);
        })();
        return () => {
            alive = false;
        };
    }, []);
    const shownRole: Role | null = me
        ? me.role === 'developer'
            ? 'developer'
            : seat.ready && seat.session && seat.answered
              ? (seat.role === 'owner' ? 'owner' : 'cashier')
              : me.role
        : null;
    // الدور مايتخترعش: لو السيرفر رد إن مفيش عضوية، الشاشة تقول كده — مش
    // «كاشير» بالافتراض. (حساب مشرف بيقرا كل المحلات، وكان بياخد دور من الهوا.)
    const roleText = shownRole
        ? shownRole === 'owner'
            ? t('app.role.owner', 'صاحب المحل')
            : shownRole === 'developer'
              ? t('app.role.developer', 'مبرمج المشروع')
              : t('app.role.cashier', 'كاشير')
        : seat.ready && seat.session && seat.answered
          ? t('app.role.no_member', 'مش عضو في محل')
          : '';
    return (
        <Header
            title={brand}
            compact={Boolean(me)}
            fact={
                loggedIn && me && core
                    ? t('app.identity_line', `${serverShopName || core.shop.name} · ${roleText}`, { shop: serverShopName || core.shop.name, role: roleText })
                    : me && me.role === 'developer'
                      ? t('app.fact.developer_branches', 'فروع نقطة · مبرمج المشروع')
                      : t('app.fact.full_system', 'سيستم محل كامل')
            }
            intro={me ? undefined : t('app.intro', 'فواتير، ولاء عملاء، خزينة، موردين، ومخزون — على الجهاز ده، ومحمية بكلمة سر.')}
        />
    );
}


// Three small pieces that say the app's own state. They read the language
// themselves so the words follow the switch like everything else.
function PreviewNotice() {
    const { t } = useLang();
    return (
        <Callout title={t('app.preview.title', 'وضع معاينة: مفيش حفظ على الجهاز')} tone="warning">
            {t('app.preview.body', 'كل حاجة في الصفحة شغالة، بس التغييرات مش بتتحفظ على الجهاز في الفتحة دي، وهتضيع لما تقفلها. افتح اللينك من حسابك عشان البيانات تتسجل.')}
        </Callout>
    );
}

function LoadingPanel() {
    const { t } = useLang();
    return (
        <Panel title={t('app.loading.title', 'بجهّز الصفحة')}>
            <Skeleton rows={4} />
        </Panel>
    );
}

function MissingShopPanel({ onBack, onWipe }: { onBack: () => void; onWipe: () => void }) {
    const { t } = useLang();
    return (
        <Panel
            title={t('app.missing_data.title', 'بيانات المحل مش موجودة')}
            sub={t('app.missing_data.sub', 'الحساب موجود على الجهاز ده، بس بيانات المحل مش موجودة. ده بيحصل لو اتمسحت بيانات المتصفح.')}
        >
            <div className="nq-act">
                <Btn onClick={onBack}>{t('app.missing_data.back', 'رجوع لشاشة الدخول')}</Btn>
                <Btn kind="ghost" onClick={onWipe}>{t('app.missing_data.wipe', 'امسح الحساب وابدأ من الأول')}</Btn>
            </div>
        </Panel>
    );
}

export function App() {
    // App sits above the provider, but its own messages are the app's words, so
    // it reads the language the same way the screens do.
    const { t } = useLang();
    const [accounts, setAccounts, accountsSaved] = useLocalState<Account[]>(KEY.accounts, []);
    const [session, setSession, sessionSaved] = useLocalState<Session>(KEY.session, null);
    const [branches, setBranches] = useLocalState<Branch[]>(KEY.branches, []);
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

    // مين داخل على السيرفر (دور + هل الحساب لسه بكلمة سر حد تاني).
    const seat = useServerSeat();
    const [test, setTest] = useState<SelfTest | null>(null);
    const [seedingAccounts, setSeedingAccounts] = useState(false);
    const [slowStore, setSlowStore] = useState(false);
    const [card, setCard] = useState<CardLink | null>(readCardLink());
    // The ad's landing page: #/play?s=<shop>. It opens on the game itself, with
    // no shop sign-in and no card, so a stranger who taps an ad can play.
    const [play, setPlay] = useState<{ shopId: string } | null>(readPlayRoute());
    // A customer's own order, opened from the link they copied from «طلباتي».
    const [track, setTrack] = useState<{ shopId: string; token: string; code: string } | null>(readTrackRoute());
    // طابور الانتظار: #/q?s=<shop>&t=<token>. زي اللعبة، بياخد الأولوية على أي شاشة تانية على الجهاز.
    const [queue, setQueue] = useState<{ shopId: string; token: string } | null>(readQueueRoute());
    const [platformRoute, setPlatformRoute] = useState<boolean>(readPlatformRoute());
    // The developer door: open the page with ?dev=1 to see the developer tab on
    // the sign-in screen. Shopkeepers never see it, so the product does not look
    // half-built; the developer can still reach it from any browser.
    const [devMode] = useState(() => {
        if (typeof window === 'undefined' || !window.location) return false;
        const text = `${window.location.search}${window.location.hash}`;
        return /(?:[?&#]dev=1)(?:[&#]|$)/.test(text);
    });
    const [shopLogin, setShopLogin] = useState(false);
    const [changePass, setChangePass] = useState(false);

    useEffect(() => {
        const onHash = () => {
            setCard(readCardLink());
            setPlay(readPlayRoute());
            setTrack(readTrackRoute());
            setQueue(readQueueRoute());
            setPlatformRoute(readPlatformRoute());
        };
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
    // The saved state is a flag, not a message: a key parked in a message field
    // ends up on the screen as the key itself the first time nobody translates it.
    const storageSaved = storeSaved;
    const storageMessage = !storeSaved && rawMessage && /[\u0600-\u06FF]/.test(rawMessage) ? rawMessage : undefined;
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
        // A developer's own seat has no shop of its own, and a branch he opens
        // is provisioned when it is created, so nothing is seeded for him.
        if (me && me.role === 'developer') return;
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
        setAccounts(accounts.map((item) => (item.id === account.id ? { ...item, lastLoginAt: Date.now() } : item)));
        setSession({ accountId: account.id, shopId: account.shopId, at: Date.now() });
    }

    // Every password is hashed here before it is stored. The page keeps the salt
    // and the hash, never the password itself, so a reset can replace it but
    // nobody can read it back — not the owner, not the developer.
    async function makeCredential(password: string) {
        const salt = randomSaltB64();
        const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
        return { salt, iter: PBKDF2_ITERATIONS, hash };
    }

    function handleSetPassword(accountId: string, salt: string, iter: number, hash: string) {
        setAccounts(accounts.map((item) => (item.id === accountId ? { ...item, salt, iter, hash, mustChange: false, passSetAt: Date.now() } : item)));
        setChangePass(false);
    }

    // A branch is one shop with its own books. Creating one writes an empty shop
    // under its own id, so the developer can step into it immediately and the
    // owner opens a shop that exists instead of one that builds itself.
    async function handleCreateBranch(input: { name: string; area: string; ownerName: string; ownerPhone: string; cashierName: string; cashierPhone: string }) {
        const branchId = id('branch');
        const now = Date.now();
        const ownerPass = tempPassword();
        const ownerCred = await makeCredential(ownerPass);
        const ownerAccount: Account = {
            id: id('acc'),
            shopId: branchId,
            name: input.ownerName.trim(),
            phone: input.ownerPhone.replace(/[^\d]/g, '').replace(/^0020/, '').replace(/^20(?=\d{10}$)/, '0'),
            role: 'owner',
            ...ownerCred,
            createdAt: now,
            mustChange: true,
            createdBy: me ? me.id : '',
        };

        let cashierAccount: Account | null = null;
        let cashierPass = '';
        if (input.cashierName.trim()) {
            cashierPass = tempPassword();
            const cashierCred = await makeCredential(cashierPass);
            cashierAccount = {
                id: id('acc'),
                shopId: branchId,
                name: input.cashierName.trim(),
                phone: input.cashierPhone.replace(/[^\d]/g, '').replace(/^0020/, '').replace(/^20(?=\d{10}$)/, '0'),
                role: 'cashier',
                ...cashierCred,
                createdAt: now,
                mustChange: true,
                createdBy: me ? me.id : '',
            };
        }

        const shop = emptyShopData(branchId, input.name.trim(), input.area.trim() || 'مصر');
        const ops = emptyOps();
        try {
            window.localStorage.setItem(KEY.shop(branchId), JSON.stringify(shop));
            window.localStorage.setItem(OPS_KEY.cash(branchId), JSON.stringify(ops.cash));
            window.localStorage.setItem(OPS_KEY.partners(branchId), JSON.stringify(ops.partners));
            window.localStorage.setItem(OPS_KEY.people(branchId), JSON.stringify(ops.people));
            window.localStorage.setItem(OPS_KEY.stock(branchId), JSON.stringify(ops.stock));
            window.localStorage.setItem(OPS_KEY.front(branchId), JSON.stringify(ops.front));
        } catch {
            return { ok: false, text: t('app.error.branch_save', 'المتصفح رفض يحفظ بيانات الفرع على الجهاز.') };
        }

        const branch: Branch = {
            id: branchId,
            name: input.name.trim(),
            area: input.area.trim(),
            createdAt: now,
            by: me ? me.id : '',
            ownerAccountId: ownerAccount.id,
            cashierAccountId: cashierAccount ? cashierAccount.id : undefined,
        };
        setBranches([...branches, branch]);
        setAccounts([...accounts, ownerAccount, ...(cashierAccount ? [cashierAccount] : [])]);
        return { ok: true, text: t('app.ok.branch', 'الفرع اتعمل. سلّم كلمة السر لصاحب المحل، وهو هيغيّرها أول دخول.'), ownerPassword: ownerPass, cashierPassword: cashierAccount ? cashierPass : undefined };
    }

    async function handleResetPassword(accountId: string) {
        const account = accounts.find((item) => item.id === accountId);
        if (!account) return { ok: false, text: t('app.error.account_missing', 'الحساب مش موجود على الجهاز ده.') };
        const password = tempPassword();
        const cred = await makeCredential(password);
        setAccounts(accounts.map((item) => (item.id === accountId ? { ...item, ...cred, mustChange: true } : item)));
        return { ok: true, text: '', password, account };
    }

    function enterBranch(branchId: string) {
        if (!me) return;
        setSession({ accountId: me.id, shopId: branchId, at: Date.now(), support: branchId });
    }

    function leaveBranch() {
        if (!me) return;
        setSession({ accountId: me.id, shopId: '', at: Date.now() });
    }

    // The first person on a device can take the developer seat by choosing its
    // password. It is a one-time setup on that device, and the screen says so.
    async function handleCreateDeveloper(input: { name: string; phone: string; password: string }) {
        if (accounts.some((item) => item.role === 'developer')) return { ok: false, text: t('app.error.developer_exists', 'فيه حساب مبرمج على الجهاز ده بالفعل.') };
        const cred = await makeCredential(input.password);
        const account: Account = {
            id: id('acc'),
            shopId: '',
            name: input.name.trim(),
            phone: input.phone.replace(/[^\d]/g, ''),
            role: 'developer',
            ...cred,
            createdAt: Date.now(),
            passSetAt: Date.now(),
        };
        setAccounts([...accounts, account]);
        setSession({ accountId: account.id, shopId: '', at: Date.now() });
        return { ok: true, text: t('app.ok.developer', 'تم. إنت دلوقتي مبرمج المشروع على الجهاز ده.') };
    }

    function handleCreateShop(input: { shopName: string; area: string; ownerName: string; phone: string; password: string; salt: string; iter: number; hash: string }): Result & { shopId?: string; accountId?: string } {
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
        return { ok: true, text: t('app.ok.shop', 'تم. المحل اتعمل وإنت جوّاه دلوقتي.'), shopId: newShopId, accountId: account.id };
    }

    // A device that signed in with a server account and has no shop of its own
    // opens on that account's shop instead of stopping at the sign-in screen.
    // The books start empty here and carry the server shop's name, and the link
    // that tells the counter where its sales go is written at the same moment,
    // so the offers, the ads and the customer card know the shop without anyone
    // opening the server tab first. Only an account with a single shop opens this
    // way: with two shops the device cannot know which one, and must not guess.
    const openingRef = useRef(false);
    // The sign-in happens on the screen in front of this one, in the same tab, so
    // the page is told about it rather than polling for it.
    const [serverTick, setServerTick] = useState(0);
    // Signing out of the shop lets the same account come back in, so the guard
    // that stops two opens in the same breath is cleared once a shop is open.
    useEffect(() => {
        if (session) openingRef.current = false;
    }, [session]);
    useEffect(() => {
        const heard = () => setServerTick((tick) => tick + 1);
        window.addEventListener(SESSION_EVENT, heard);
        return () => window.removeEventListener(SESSION_EVENT, heard);
    }, []);
    useEffect(() => {
        if (session || branches.length > 0 || card || openingRef.current) return;
        // A sign-out the person meant stays signed out, even though the server
        // session is still good and this device still remembers the shop.
        if (signedOutShop()) return;
        let alive = true;
        void (async () => {
            const live = await liveSession();
            if (!live) return;
            const profile = await loadProfile(live);
            if ('error' in profile) return;
            // The same shop can come back more than once (a second membership row,
            // a repeated invite). One shop is one door.
            const seenIds = new Set<string>();
            const shops = profile.shops.filter((shop) => shop.id && !seenIds.has(shop.id) && seenIds.add(shop.id));
            if (shops.length === 0) return;
            // Which shop to open: the one this device remembers if the account has
            // it, else the only one. With several and none remembered, the page
            // shows the list and the shopkeeper picks — it must never just stop.
            const wanted = shops.find((shop) => shop.id === linkedShop()) || (shops.length === 1 ? shops[0] : null);
            if (!wanted) return;
            // This device already made a book for this shop: open that one, so a
            // sign-out and a new sign-in never leaves a second empty shop behind.
            const opened = autoOpenedShop();
            if (opened && opened.server === wanted.id) {
                const mine = accounts.find((item) => item.shopId === opened.local);
                if (mine) {
                    setSession({ accountId: mine.id, shopId: mine.shopId, at: Date.now() });
                    return;
                }
                // The server shop is remembered but the device's own book is gone
                // (a wipe, another browser, a cleared storage). Falling through
                // builds it again under the same server shop, so the door opens
                // instead of leaving the shopkeeper outside his own shop.
            }
            const cred = await makeCredential(tempPassword());
            if (!alive || openingRef.current) return;
            openingRef.current = true;
            linkShop(wanted.id);
            const made = handleCreateShop({
                shopName: wanted.name || t('app.shop_word', 'المحل'),
                area: wanted.area || '',
                ownerName: wanted.member || t('app.owner_word', 'صاحب المحل'),
                phone: wanted.phone,
                password: '',
                salt: cred.salt,
                iter: cred.iter,
                hash: cred.hash,
            });
            if (made.shopId) markAutoOpened(wanted.id, made.shopId);
        })();
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, branches.length, card, serverTick, accounts]);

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

    // The public game comes first: whatever else is on this device, a link that
    // says #/play is the customer's game, not the shop's screens.
    if (play) {
        return (
            <Suspense fallback={<Loading />}>
                <PublicGame shopId={play.shopId} />
            </Suspense>
        );
    }

    // المسار المخفي: بيتفتح قبل أي حاجة تانية، ومن غير أي لينك في الموقع.
    // وحساب إدارة عليه علم كلمة السر ما بيفتحش منه حاجة: ده أخطر حساب في
    // النظام، والباب اللي بيتقفل على الشاشات العادية لازم يقفل عليه كمان.
    if (platformRoute) {
        if (seat.session && seat.mustChange === true) {
            return (
                <LangProvider shopId="local">
                    <ServerChangePassword email={seat.session.user.email || ''} onDone={() => refreshServerSeat()} />
                </LangProvider>
            );
        }
        if (seat.session && seat.mustChange === null) {
            return <Loading />;
        }
        return (
            <Suspense fallback={<Loading />}>
                <Platform />
            </Suspense>
        );
    }

    if (track) {
        return (
            <Suspense fallback={<Loading />}>
                <TrackPage shopId={track.shopId} token={track.token} code={track.code} />
            </Suspense>
        );
    }

    // طابور الانتظار: العميل اللي على الباب أو اللي في بيته. مفيش دخول، ومفيش
    // أرقام من دفتر المحل — كل حاجة من دالة الطابور.
    if (queue) {
        return (
            <Suspense fallback={<Loading />}>
                <WaitQueue shopId={queue.shopId} token={queue.token} />
            </Suspense>
        );
    }

    // Opened from a card by someone who is not signed in to a shop: the customer's
    // own page. No login form, no tabs, and no shop numbers.
    // A card link opened while this device is signed in to a shop: if the card
    // belongs to another shop, the customer page opens for that shop and a bar
    // offers the way back. A card for the signed-in shop keeps the old behaviour
    // (the workspace, with the code looked up there).
    const cardShopId = card ? (card as CardLink).shop : null;
    const myShopId = session && session.shopId ? session.shopId : '';
    // الشريط بيتحدد من اللينك نفسه: المحل اللي في `s=` مش محل الجهاز ده، يبقى
    // العميل بيشوف كارت محل تاني — من غير ما نستنى جلسة السيرفر.
    const deviceShopId = linkedShop() || '';
    const otherShopCard = Boolean(card) && Boolean(cardShopId) && (me ? cardShopId !== myShopId : Boolean(deviceShopId) && cardShopId !== deviceShopId);

    if ((customerView || otherShopCard) && sessionReady && accountsReady) {
        const code = (card as CardLink).code;
        const payload = (card as CardLink).payload;
        return (
            <Suspense fallback={<Loading />}>
            <CustomerPage
                code={code}
                shopId={(card as CardLink).shop}
                record={recordForCode(code)}
                link={payload ? decodeSnapshot(payload) : null}
                onShopLogin={() => setShopLogin(true)}
                viewingFromShop={otherShopCard}
            />
            </Suspense>
        );
    }

    return (
        <LangProvider shopId={session?.shopId || me?.shopId || 'local'}>
        <Splash />
        <Shell>
            <ScreenBoundary>
            <AppHeader me={me} core={core} loggedIn={loggedIn} />

            {previewNotice ? <PreviewNotice /> : null}

            {!shellReady ? (
                <LoadingPanel />
            ) : seat.session && seat.mustChange === true ? (
                // حساب سيرفر جديد بكلمة سر اختارها حد تاني: الشاشة دي قبل أي حاجة،
                // حتى قبل شاشة الدخول — مفيش شاشة تانية بتتفتح لحد ما الباسورد يتغيّر.
                <ServerChangePassword email={seat.session.user.email || ''} onDone={() => refreshServerSeat()} />
            ) : seat.session && seat.mustChange === null ? (
                // الجلسة موجودة والسؤال لسه في الطريق: منعرضش شاشة دخول قبل ما
                // نعرف إذا كان الحساب لسه بكلمة سر حد تاني. لو السيرفر ما جاوبش
                // (الشبكة قطعت) العلم بيرجع false وبنكمّل عادي.
                <LoadingPanel />
            ) : !me ? (
                <Login
                    accounts={accounts}
                    ready={accountsReady}
                    onCreateShop={handleCreateShop}
                    onCreateDeveloper={handleCreateDeveloper}
                    onLogin={handleLogin}
                    storageMessage={storageMessage}
                    storageSaved={storageSaved}
                    devMode={devMode}
                />
            ) : me.mustChange ? (
                <ChangePassword account={me} reason="first" onDone={(salt, iter, hash) => handleSetPassword(me.id, salt, iter, hash)} onCancel={() => setSession(null)} />
            ) : changePass ? (
                <ChangePassword account={me} reason="manual" onDone={(salt, iter, hash) => handleSetPassword(me.id, salt, iter, hash)} onCancel={() => setChangePass(false)} />
            ) : me.role === 'developer' && !(session && session.support) ? (
                <DevConsole
                    me={me}
                    accounts={accounts}
                    branches={branches}
                    onCreate={handleCreateBranch}
                    onReset={handleResetPassword}
                    onEnter={enterBranch}
                    onLogout={() => setSession(null)}
                />
            ) : !core || !ops ? (
                <MissingShopPanel onBack={() => setSession(null)} onWipe={handleDeleteShop} />
            ) : (
                <Suspense fallback={<LoadingPanel />}>
                <Workspace
                    me={me}
                    data={core}
                    ops={ops}
                    accounts={accounts}
                    support={session && session.support ? session.support : null}
                    addAccountRow={(account) => setAccounts([...accounts, account])}
                    selfTest={test}
                    storageMessage={storageMessage}
                    storageSaved={storageSaved}
                    focusCode={card ? card.code : null}
                    onSave={setCore}
                    onSaveOps={saveOps}
                    onChangePassword={() => setChangePass(true)}
                    onExitSupport={leaveBranch}
                    onLogout={() => {
                        // Out means out: the shop is forgotten as an automatic door
                        // until somebody signs in to the server again on purpose.
                        const open = linkedShop();
                        if (open) markSignedOut(open);
                        setSession(null);
                        setShopLogin(true);
                    }}
                    onDeleteShop={handleDeleteShop}
                />
                </Suspense>
            )}

            <Closing />
            <ToastHost />
            </ScreenBoundary>
        </Shell>
        </LangProvider>
    );
}
