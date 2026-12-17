// بيولّد حالة جهاز كاملة (حساب، فرع، جلسة، دفتر، جلسة سيرفر، ربط محل، وآخر قراءة
// من سجلات المحل) بنفس دوال التطبيق، عشان المتصفح يفتح جوّه محل حقيقي بدل ما
// نكتب الشكل بإيدينا.
import { writeFileSync } from 'node:fs';
import { KEY, seedShopData } from '../src/lib/model.ts';
import { OPS_KEY, seedOps } from '../src/lib/ops.ts';

const SHOP = 'shop-local';
const SERVER_SHOP = '11111111-1111-4111-8111-111111111111';
const USER = 'user-1';

const account = { id: 'acc-1', shopId: SHOP, name: 'عماد', phone: '01000000001', role: 'owner', salt: 'x', iter: 1, hash: 'y', createdAt: Date.now() };
const branch = { id: SHOP, name: 'محل نقطة', area: 'شبين الكوم', createdAt: Date.now(), by: 'عماد', ownerAccountId: account.id };
const data = seedShopData(SHOP, 'محل نقطة', 'شبين الكوم', 'عماد');
const ops = seedOps(SHOP, 'عماد', []);

// آخر قراءة من السيرفر: الموردين والناس والرسايل والإعدادات، عشان الخمس شاشات
// يكون عندها حاجة تعرضها والنت مقطوع.
const snapshot = {
    partners: {
        suppliers: [{ id: 'sup-1', name: 'مورد الشاشات', phone: '01000000009', kind: 'goods', note: '', createdAt: Date.now() - 86400000, open: 0 }],
        docs: [],
    },
    docs: [],
    punches: [],
    messages: [{ id: 'msg-1', at: Date.now() - 3600000, text: 'رسالة من آخر قراءة', label: 'عرض', count: 3, cost: 1.5, by: 'عماد', templateId: 't1', names: ['محمود السيد', 'سارة منير'] }],
    mineStaffId: null,
    staff: [{ id: '22222222-2222-4222-8222-222222222222', name: 'كريم', phone: '01000000003', job: 'كاشير', active: true, shiftStart: '10:00', shiftEnd: '18:00' }],
    settings: {},
};

const seed = {
    [KEY.accounts]: [account],
    [KEY.branches]: [branch],
    [KEY.session]: { accountId: account.id, shopId: SHOP, at: Date.now() },
    [KEY.shop(SHOP)]: data,
    [OPS_KEY.cash(SHOP)]: ops.cash,
    [OPS_KEY.partners(SHOP)]: ops.partners,
    [OPS_KEY.people(SHOP)]: ops.people,
    [OPS_KEY.stock(SHOP)]: ops.stock,
    [OPS_KEY.front(SHOP)]: ops.front,
    'notqa.supa.session.v1': { accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 3600000, user: { id: USER, email: 'owner@shop.eg', confirmedAt: null } },
    'notqa.supa.shop.v1': SERVER_SHOP,
    [`notqa.books.snapshot.v1.${SERVER_SHOP}.${USER}`]: { at: Date.now() - 7200000, data: snapshot },
    'notqa.lang.v1': 'ar',
};

writeFileSync('/tmp/seed.json', JSON.stringify(seed));
console.log('seed written', Object.keys(seed).length, 'keys');
