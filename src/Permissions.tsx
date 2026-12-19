import React from 'react';
import { num } from './lib/i18n';
import { Callout, Group, Paragraph, Text } from './kit';
import { Kpi, Panel } from './ui';
import { GRANTS, PERMISSION_ROWS } from './lib/perms';
import { useLang } from './lib/lang';
import type { Store } from './store';

// الشاشة دي بتشرح الجدول اللي الكود بيقرأ منه. كل كلمة فيها بتمر على القاموس
// بمفتاح زي باقي الشاشات، عشان تتبع لغة المحل زي أي تاب تاني — كانت مكتوبة
// عربي في الكود، فكانت تفضل عربي في en و it.
export function Permissions({ store }: { store: Store }) {
    const { t } = useLang();
    const owner = GRANTS.owner.length;
    const cashier = GRANTS.cashier.length;

    return (
        <>
            <Callout title={t('perms.callout.title', 'الصلاحيات هنا تنظيم شاشات، مش حماية')} tone="warning">
                {t(
                    'perms.callout.body',
                    'الكاشير مش بيشوف الخزينة ولا الموردين ولا المرتبات، والبرنامج بيرفض الحركة لو حساب الكاشير حاول يعملها. بس الصفحة بتشتغل في المتصفح، فاللي بيفتح كود الصفحة ويعدّله بيعدّي كل حاجة. الحماية الحقيقية محتاجة سيرفر، ودي أول حاجة تتعمل قبل محل حقيقي.',
                )}
            </Callout>

            <div className="nq-kpis">
                <Kpi label={t('perms.kpi.owner', 'صلاحيات صاحب المحل')} value={num(owner)} />
                <Kpi label={t('perms.kpi.cashier', 'صلاحيات الكاشير')} value={num(cashier)} />
                <Kpi label={t('perms.kpi.you', 'إنت داخل')} value={store.role === 'owner' ? t('app.role.owner', 'صاحب المحل') : t('app.role.cashier', 'كاشير')} />
            </div>

            <Panel title={t('perms.table.title', 'الجدول')} sub={t('perms.table.sub', 'نفس الجدول اللي الكود بيقرأ منه. لو حاجة اتغيرت في الكود، الجدول بيتغير معاها.')}>
                <div className="nq-tablewrap">
                    <table className="nq-table">
                        <thead>
                            <tr>
                                <th>{t('perms.col.permission', 'الصلاحية')}</th>
                                <th>{t('perms.col.owner', 'صاحب المحل')}</th>
                                <th>{t('perms.col.cashier', 'كاشير')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {PERMISSION_ROWS.map((group) => (
                                <React.Fragment key={group.id}>
                                    <tr className="nq-table-group">
                                        <td colSpan={3}>{t(`perms.group.${group.id}`, group.group)}</td>
                                    </tr>
                                    {group.rows.map((row) => (
                                        <tr key={row.key}>
                                            <td>
                                                {t(`perms.row.${row.key}`, row.label)}
                                                <i className="nq-table-why">{t(`perms.row.${row.key}.why`, row.why)}</i>
                                            </td>
                                            <td className="nq-table-mark">{GRANTS.owner.includes(row.action) ? '✓' : '—'}</td>
                                            <td className="nq-table-mark">{GRANTS.cashier.includes(row.action) ? '✓' : '—'}</td>
                                        </tr>
                                    ))}
                                </React.Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Panel>

            <Panel title={t('perms.how.title', 'إزاي بتتنفذ')} sub={t('perms.how.sub', 'تلات حاجات، كلها من نفس القايمة.')}>
                <ul className="nq-list">
                    <li><span>{t('perms.how.tabs', 'التبويبات')}</span><b>{t('perms.how.tabs.what', 'الكاشير بيشوف ٣ بس')}</b></li>
                    <li><span>{t('perms.how.buttons', 'الأزرار جوّه الشاشة')}</span><b>{t('perms.how.buttons.what', 'بتختفي لو مش من صلاحيتك')}</b></li>
                    <li><span>{t('perms.how.action', 'الحركة نفسها')}</span><b>{t('perms.how.action.what', 'بترجع «مش من صلاحيتك» لو الحساب غلط')}</b></li>
                </ul>
                <p className="nq-fine">{t('perms.how.fine', 'التالتة هي المهمة: مش مجرد إن الزر مخفي. الحركة بتترفض في الكود كمان.')}</p>
            </Panel>

            <Group label={t('perms.server.heading', 'اللي محتاج سيرفر')} heading>
                <Text>
                    <Paragraph>
                        {t(
                            'perms.server.body',
                            'الصلاحيات الحقيقية بتحصل على السيرفر: كل طلب بيتشيك على صاحب الحساب ودوره قبل ما يلمس البيانات، وسجل التدقيق بيكتب مين عمل إيه وامتى. في النسخة دي الحماية على مستوى الشاشة بس.',
                        )}
                    </Paragraph>
                </Text>
            </Group>
        </>
    );
}
