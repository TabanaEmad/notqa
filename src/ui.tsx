import React from 'react';
import { num } from './lib/i18n';

export type Result = { ok: boolean; text: string; ref?: string };

export function Panel({ title, sub, children, tone }: { title?: string; sub?: string; children: React.ReactNode; tone?: 'plain' | 'teal' }) {
    return (
        <section className={tone === 'teal' ? 'nq-panel nq-panel-teal' : 'nq-panel'}>
            {title ? <h2 className="nq-h2">{title}</h2> : null}
            {sub ? <p className="nq-sub">{sub}</p> : null}
            {children}
        </section>
    );
}

// العدّاد بيطبع بأرقام الصفحة زي أي رقم تاني: عربي-هندي في العربي، لاتيني
// في الإنجليزي والإيطالي. النصوص اللي جاهزة (زي المبالغ) بتفضل زي ما هي.
export function Kpi({ value, label }: { value: string | number; label: string }) {
    return (
        <div className="nq-kpi">
            <b>{typeof value === 'number' ? num(value) : value}</b>
            <span>{label}</span>
        </div>
    );
}

export function Avatar({ letter, small }: { letter: string; small?: boolean }) {
    return <span className={small ? 'nq-avatar is-small' : 'nq-avatar'} aria-hidden="true">{letter}</span>;
}

export function Stamp({ on }: { on: boolean }) {
    return <span className={on ? 'nq-stamp is-on' : 'nq-stamp'} aria-hidden="true">{on ? '✓' : ''}</span>;
}

export function Field({
    label,
    value,
    onChange,
    type = 'text',
    inputMode,
    placeholder,
    hint,
    error,
    onEnter,
    autoComplete,
}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    type?: 'text' | 'password' | 'tel' | 'number';
    inputMode?: 'text' | 'tel' | 'numeric' | 'decimal';
    placeholder?: string;
    hint?: string;
    // The message under the field. A field with an error gets a red edge and
    // shakes once when the message appears; the hint steps aside for it.
    error?: string | null;
    onEnter?: () => void;
    autoComplete?: string;
}) {
    return (
        <label className={error ? 'nq-field is-err' : 'nq-field'}>
            <span>{label}</span>
            <input
                type={type}
                inputMode={inputMode}
                value={value}
                placeholder={placeholder}
                autoComplete={autoComplete}
                aria-invalid={error ? true : undefined}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && onEnter) {
                        event.preventDefault();
                        onEnter();
                    }
                }}
            />
            {error ? (
                <i className="nq-field-err" role="alert">
                    {error}
                </i>
            ) : hint ? (
                <i className="nq-hint">{hint}</i>
            ) : null}
        </label>
    );
}

export function Note({ result }: { result: Result | null }) {
    if (!result) return null;
    return <p className={result.ok ? 'nq-note is-ok' : 'nq-note is-err'} role="status">{result.text}</p>;
}

export function Tabs({ items, value, onChange, label }: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void; label: string }) {
    return (
        <div className="nq-tabs" role="tablist" aria-label={label}>
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={value === item.id}
                    className={value === item.id ? 'nq-tab is-on' : 'nq-tab'}
                    onClick={() => onChange(item.id)}
                >
                    {item.label}
                </button>
            ))}
        </div>
    );
}

export function Btn({
    children,
    onClick,
    kind = 'solid',
    disabled,
    small,
}: {
    children: React.ReactNode;
    onClick?: () => void;
    kind?: 'solid' | 'ghost' | 'teal';
    disabled?: boolean;
    small?: boolean;
}) {
    const cls = ['nq-btn', kind === 'ghost' ? 'is-ghost' : '', kind === 'teal' ? 'is-teal' : '', small ? 'is-small' : '']
        .filter(Boolean)
        .join(' ');
    return (
        <button type="button" className={cls} onClick={onClick} disabled={disabled}>
            {children}
        </button>
    );
}

// An empty list that says what to do next instead of just saying it is empty.
export function Empty({ title, sub, action, onAction }: { title: string; sub?: string; action?: string; onAction?: () => void }) {
    return (
        <div className="nq-empty">
            <p className="nq-empty-title">{title}</p>
            {sub ? <p className="nq-empty-sub">{sub}</p> : null}
            {action && onAction ? (
                <Btn small kind="teal" onClick={onAction}>
                    {action}
                </Btn>
            ) : null}
        </div>
    );
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
    return (
        <div className="nq-stat">
            <span>{label}</span>
            <b>{value}</b>
            {hint ? <i>{hint}</i> : null}
        </div>
    );
}

// A print sheet: the page draws it on screen at paper width, and the same rows
// ship as a PDF, because the viewer cannot open a print dialog.
export function Sheet({ title, meta, children, foot }: { title: string; meta: string; children: React.ReactNode; foot?: string }) {
    return (
        <div className="nq-sheet">
            <div className="nq-sheet-head">
                <p className="nq-sheet-title">{title}</p>
                <p className="nq-sheet-meta">{meta}</p>
            </div>
            {children}
            {foot ? <p className="nq-sheet-foot">{foot}</p> : null}
        </div>
    );
}

export function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
    return (
        <div className="nq-tablewrap">
            <table className="nq-table">
                <thead>
                    <tr>{head.map((cell) => <th key={cell}>{cell}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((row, index) => (
                        <tr key={index}>
                            {row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
