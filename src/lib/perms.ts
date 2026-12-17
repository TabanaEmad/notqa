// One list of what each role may do, used by the navigation, by every store
// action, and by the permissions page. The page prints this same table, so the
// document cannot drift from what the code enforces.
//
// This is screen organisation, not security: the page runs in the browser, and
// anyone who can open the source can bypass it. The permissions page says that
// in plain words.

import type { Role } from './model';

export type Action =
    | 'loyalty.cashier'
    | 'loyalty.customers'
    | 'loyalty.settings'
    | 'loyalty.team'
    | 'cash.view'
    | 'cash.add'
    | 'cash.undo'
    | 'invoice.reverse'
    | 'suppliers.view'
    | 'suppliers.manage'
    | 'staff.view'
    | 'staff.manage'
    | 'payroll.pay'
    | 'attendance.self'
    | 'attendance.all'
    | 'attendance.manage'
    | 'stock.view'
    | 'stock.cost'
    | 'stock.manage'
    | 'reports.view'
    | 'perms.view'
    | 'shop.delete'
    | 'dev.branches'
    | 'dev.support'
    | 'dev.reset';

const OWNER: Action[] = [
    'loyalty.cashier',
    'loyalty.customers',
    'loyalty.settings',
    'loyalty.team',
    'cash.view',
    'cash.add',
    'cash.undo',
    'invoice.reverse',
    'suppliers.view',
    'suppliers.manage',
    'staff.view',
    'staff.manage',
    'payroll.pay',
    'attendance.self',
    'attendance.all',
    'attendance.manage',
    'stock.view',
    'stock.cost',
    'stock.manage',
    'reports.view',
    'perms.view',
    'shop.delete',
];

const CASHIER: Action[] = ['loyalty.cashier', 'loyalty.customers', 'invoice.reverse', 'attendance.self', 'stock.view'];

// The developer is the project owner: he keeps every owner right inside a
// branch he is supporting, plus the three that only exist outside a shop.
const DEVELOPER: Action[] = [...OWNER, 'dev.branches', 'dev.support', 'dev.reset'];

export const GRANTS: Record<Role, Action[]> = { developer: DEVELOPER, owner: OWNER, cashier: CASHIER };

export function can(role: Role, action: Action): boolean {
    return GRANTS[role].includes(action);
}

export type PermissionRow = { label: string; action: Action; why: string };

// The developer's three, kept apart from the shop table: they are not shop work,
// they are the work of running the product.
export const DEVELOPER_ROWS: PermissionRow[] = [
    { label: 'يعمل فرع جديد ويطلع أول كلمة سر', action: 'dev.branches', why: 'الفروع بتتعمل من عند مبرمج المشروع' },
    { label: 'يدخل أي فرع للدعم والمراجعة', action: 'dev.support', why: 'الدعم محتاج يشوف المشكلة بعينه' },
    { label: 'يعمل ريست لكلمة سر', action: 'dev.reset', why: 'لما صاحب المحل ينسى كلمته، ومش بيشوف اللي بعدها' },
];

// The table on the permissions page, in the order a shopkeeper reads it.
export const PERMISSION_ROWS: { group: string; rows: PermissionRow[] }[] = [
    {
        group: 'البيع والولاء',
        rows: [
            { label: 'تسجيل فاتورة ومنح نقاط وأختام', action: 'loyalty.cashier', why: 'الكاشير بيقف على الكاشير، وده شغله' },
            { label: 'استبدال مكافأة', action: 'loyalty.cashier', why: 'بيتم عند الدفع زي الخصم' },
            { label: 'يرجّع فاتورة بسبب مكتوب', action: 'invoice.reverse', why: 'الكاشير بيرجّع، والإرجاع بيبان لصاحب المحل باسمه ووقته وسببه' },
            { label: 'العملاء وبياناتهم', action: 'loyalty.customers', why: 'محتاج يدوّر على العميل ويسجله' },
            { label: 'قواعد النقاط والمكافآت', action: 'loyalty.settings', why: 'قرار صاحب المحل، بيغيّر حساب كل رصيد' },
            { label: 'فريق العمل وكلمات السر', action: 'loyalty.team', why: 'إضافة حساب كاشير قرار صاحب المحل' },
        ],
    },
    {
        group: 'الخزينة',
        rows: [
            { label: 'شوف رصيد الخزينة وحركاتها', action: 'cash.view', why: 'أرباح المحل وسحوبه مش شغل الكاشير' },
            { label: 'سجّل حركة في الخزينة', action: 'cash.add', why: 'كل حركة بتغيّر رصيد المحل' },
            { label: 'تراجع عن حركة خزينة', action: 'cash.undo', why: 'التراجع بيعدّل رصيد، محتاج عين صاحب المحل' },
        ],
    },
    {
        group: 'الموردين',
        rows: [
            { label: 'شوف الموردين وأرصدتهم', action: 'suppliers.view', why: 'أسعار الشراء وديون المحل مش شغل الكاشير' },
            { label: 'ضيف مورد أو فاتورة أو دفعة', action: 'suppliers.manage', why: 'بتغيّر اللي المحل مديونه' },
        ],
    },
    {
        group: 'الموظفين والرواتب',
        rows: [
            { label: 'شوف الموظفين ورواتبهم', action: 'staff.view', why: 'رواتب الناس بيانات خاصة' },
            { label: 'ضيف موظف أو عدّل راتبه', action: 'staff.manage', why: 'قرار صاحب المحل' },
            { label: 'اقبض راتب أو سلفة', action: 'payroll.pay', why: 'بيطلع فلوس من الخزينة' },
        ],
    },
    {
        group: 'الحضور والانصراف',
        rows: [
            { label: 'سجّل حضوري وانصرافي', action: 'attendance.self', why: 'كل واحد بيسجل وقته هو' },
            { label: 'شوف حضور كل الموظفين', action: 'attendance.all', why: 'كشف الحضور بيخص صاحب المحل' },
            { label: 'عدّل حضور حد', action: 'attendance.manage', why: 'التعديل على وقت حد تاني محتاج صاحب المحل' },
        ],
    },
    {
        group: 'المخزون',
        rows: [
            { label: 'شوف الأصناف والكميات', action: 'stock.view', why: 'الكاشير محتاج يعرف المتاح' },
            { label: 'شوف سعر الشراء والتكلفة', action: 'stock.cost', why: 'هامش الربح مش شغل الكاشير' },
            { label: 'ضيف صنف أو حركة مخزون', action: 'stock.manage', why: 'بتغيّر قيمة المخزون' },
        ],
    },
    {
        group: 'التقارير والإدارة',
        rows: [
            { label: 'التقارير اليومية والشهرية', action: 'reports.view', why: 'أرقام المحل كلها' },
            { label: 'صفحة الصلاحيات', action: 'perms.view', why: 'صاحب المحل بس' },
            { label: 'مسح المحل من الجهاز', action: 'shop.delete', why: 'مفيش رجوع بعدها' },
        ],
    },
];
