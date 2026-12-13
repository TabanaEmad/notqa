import React from 'react';
import { Panel } from './ui';

// A section that exists in the list but is not open yet. It says so once, says
// what it will do, and offers nothing that looks like it works: no form, no
// button, no fake data behind it.
export function ComingSoon({ title, sub, points }: { title: string; sub: string; points: { what: string; how: string }[] }) {
    return (
        <Panel title={title} sub={sub}>
            <div className="nq-soon">
                <span className="nq-soon-badge">قريباً</span>
                <p>الجزء ده لسه مش مفتوح. أول ما يفتح هتلاقيه هنا، ومش محتاج تعمل حاجة.</p>
                <ul className="nq-list">
                    {points.map((point) => (
                        <li key={point.what}>
                            <span>{point.what}</span>
                            <b>{point.how}</b>
                        </li>
                    ))}
                </ul>
            </div>
        </Panel>
    );
}
