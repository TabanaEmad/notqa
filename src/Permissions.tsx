import React from 'react';
import { num } from './lib/i18n';
import { Callout, Group, Paragraph, Text } from './kit';
import { Kpi, Panel } from './ui';
import { GRANTS, PERMISSION_ROWS } from './lib/perms';
import type { Store } from './store';

export function Permissions({ store }: { store: Store }) {
    const owner = GRANTS.owner.length;
    const cashier = GRANTS.cashier.length;

    return (
        <>
            <Callout title="الصلاحيات هنا تنظيم شاشات، مش حماية" tone="warning">
                الكاشير مش بيشوف الخزينة ولا الموردين ولا المرتبات، والبرنامج بيرفض الحركة لو حساب الكاشير حاول يعملها. بس الصفحة بتشتغل في المتصفح، فاللي بيفتح كود الصفحة ويعدّله بيعدّي كل حاجة. الحماية الحقيقية محتاجة سيرفر، ودي أول حاجة تتعمل قبل محل حقيقي.
            </Callout>

            <div className="nq-kpis">
                <Kpi label="صلاحيات صاحب المحل" value={num(owner)} />
                <Kpi label="صلاحيات الكاشير" value={num(cashier)} />
                <Kpi label="إنت داخل" value={store.role === 'owner' ? 'صاحب المحل' : 'كاشير'} />
            </div>

            <Panel title="الجدول" sub="نفس الجدول اللي الكود بيقرأ منه. لو حاجة اتغيرت في الكود، الجدول بيتغير معاها.">
                <div className="nq-tablewrap">
                    <table className="nq-table">
                        <thead>
                            <tr>
                                <th>الصلاحية</th>
                                <th>صاحب المحل</th>
                                <th>كاشير</th>
                            </tr>
                        </thead>
                        <tbody>
                            {PERMISSION_ROWS.map((group) => (
                                <React.Fragment key={group.group}>
                                    <tr className="nq-table-group">
                                        <td colSpan={3}>{num(group.group)}</td>
                                    </tr>
                                    {group.rows.map((row) => (
                                        <tr key={row.label}>
                                            <td>
                                                {row.label}
                                                <i className="nq-table-why">{num(row.why)}</i>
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

            <Panel title="إزاي بتتنفذ" sub="تلات حاجات، كلها من نفس القايمة.">
                <ul className="nq-list">
                    <li><span>التبويبات</span><b>الكاشير بيشوف ٣ بس</b></li>
                    <li><span>الأزرار جوّه الشاشة</span><b>بتختفي لو مش من صلاحيتك</b></li>
                    <li><span>الحركة نفسها</span><b>بترجع «مش من صلاحيتك» لو الحساب غلط</b></li>
                </ul>
                <p className="nq-fine">التالتة هي المهمة: مش مجرد إن الزر مخفي. الحركة بتترفض في الكود كمان.</p>
            </Panel>

            <Group label="اللي محتاج سيرفر" heading>
                <Text>
                    <Paragraph>الصلاحيات الحقيقية بتحصل على السيرفر: كل طلب بيتشيك على صاحب الحساب ودوره قبل ما يلمس البيانات، وسجل التدقيق بيكتب مين عمل إيه وامتى. في النسخة دي الحماية على مستوى الشاشة بس.</Paragraph>
                </Text>
            </Group>
        </>
    );
}
