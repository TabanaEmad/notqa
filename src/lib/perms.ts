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

export type PermissionRow = { key: string; label: string; action: Action; why: string };

// The developer's three, kept apart from the shop table: they are not shop work,
// they are the work of running the product.
export const DEVELOPER_ROWS: PermissionRow[] = [
    { key: 'dev_branches', label: 'يعمل فرع جديد ويطلع أول كلمة سر', action: 'dev.branches', why: 'الفروع بتتعمل من عند مبرمج المشروع' },
    { key: 'dev_support', label: 'يدخل أي فرع للدعم والمراجعة', action: 'dev.support', why: 'الدعم محتاج يشوف المشكلة بعينه' },
    { key: 'dev_reset', label: 'يعمل ريست لكلمة سر', action: 'dev.reset', why: 'لما صاحب المحل ينسى كلمته، ومش بيشوف اللي بعدها' },
];

// The table on the permissions page, in the order a shopkeeper reads it.
export const PERMISSION_ROWS: { id: string; group: string; rows: PermissionRow[] }[] = [
    {
        id: 'sales',
        group: 'البيع والولاء',
        rows: [
            { key: 'invoice_points', label: 'تسجيل فاتورة ومنح نقاط وأختام', action: 'loyalty.cashier', why: 'الكاشير بيقف على الكاشير، وده شغله' },
            { key: 'redeem_reward', label: 'استبدال مكافأة', action: 'loyalty.cashier', why: 'بيتم عند الدفع زي الخصم' },
            { key: 'reverse_invoice', label: 'يرجّع فاتورة بسبب مكتوب', action: 'invoice.reverse', why: 'الكاشير بيرجّع، والإرجاع بيبان لصاحب المحل باسمه ووقته وسببه' },
            { key: 'customers', label: 'العملاء وبياناتهم', action: 'loyalty.customers', why: 'محتاج يدوّر على العميل ويسجله' },
            { key: 'loyalty_rules', label: 'قواعد النقاط والمكافآت', action: 'loyalty.settings', why: 'قرار صاحب المحل، بيغيّر حساب كل رصيد' },
            { key: 'team', label: 'فريق العمل وكلمات السر', action: 'loyalty.team', why: 'إضافة حساب كاشير قرار صاحب المحل' },
        ],
    },
    {
        id: 'cash',
        group: 'الخزينة',
        rows: [
            { key: 'cash_view', label: 'شوف رصيد الخزينة وحركاتها', action: 'cash.view', why: 'أرباح المحل وسحوبه مش شغل الكاشير' },
            { key: 'cash_add', label: 'سجّل حركة في الخزينة', action: 'cash.add', why: 'كل حركة بتغيّر رصيد المحل' },
            { key: 'cash_undo', label: 'تراجع عن حركة خزينة', action: 'cash.undo', why: 'التراجع بيعدّل رصيد، محتاج عين صاحب المحل' },
        ],
    },
    {
        id: 'suppliers',
        group: 'الموردين',
        rows: [
            { key: 'suppliers_view', label: 'شوف الموردين وأرصدتهم', action: 'suppliers.view', why: 'أسعار الشراء وديون المحل مش شغل الكاشير' },
            { key: 'suppliers_manage', label: 'ضيف مورد أو فاتورة أو دفعة', action: 'suppliers.manage', why: 'بتغيّر اللي المحل مديونه' },
        ],
    },
    {
        id: 'staff',
        group: 'الموظفين والرواتب',
        rows: [
            { key: 'staff_view', label: 'شوف الموظفين ورواتبهم', action: 'staff.view', why: 'رواتب الناس بيانات خاصة' },
            { key: 'staff_manage', label: 'ضيف موظف أو عدّل راتبه', action: 'staff.manage', why: 'قرار صاحب المحل' },
            { key: 'payroll_pay', label: 'اقبض راتب أو سلفة', action: 'payroll.pay', why: 'بيطلع فلوس من الخزينة' },
        ],
    },
    {
        id: 'attendance',
        group: 'الحضور والانصراف',
        rows: [
            { key: 'attendance_self', label: 'سجّل حضوري وانصرافي', action: 'attendance.self', why: 'كل واحد بيسجل وقته هو' },
            { key: 'attendance_all', label: 'شوف حضور كل الموظفين', action: 'attendance.all', why: 'كشف الحضور بيخص صاحب المحل' },
            { key: 'attendance_manage', label: 'عدّل حضور حد', action: 'attendance.manage', why: 'التعديل على وقت حد تاني محتاج صاحب المحل' },
        ],
    },
    {
        id: 'stock',
        group: 'المخزون',
        rows: [
            { key: 'stock_view', label: 'شوف الأصناف والكميات', action: 'stock.view', why: 'الكاشير محتاج يعرف المتاح' },
            { key: 'stock_cost', label: 'شوف سعر الشراء والتكلفة', action: 'stock.cost', why: 'هامش الربح مش شغل الكاشير' },
            { key: 'stock_manage', label: 'ضيف صنف أو حركة مخزون', action: 'stock.manage', why: 'بتغيّر قيمة المخزون' },
        ],
    },
    {
        id: 'reports',
        group: 'التقارير والإدارة',
        rows: [
            { key: 'reports_view', label: 'التقارير اليومية والشهرية', action: 'reports.view', why: 'أرقام المحل كلها' },
            { key: 'perms_view', label: 'صفحة الصلاحيات', action: 'perms.view', why: 'صاحب المحل بس' },
            { key: 'shop_delete', label: 'مسح المحل من الجهاز', action: 'shop.delete', why: 'مفيش رجوع بعدها' },
        ],
    },
];
