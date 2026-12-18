import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang } from './lib/lang';
import { useReducedMotion } from './motion';

// Three charts, drawn by hand in SVG. No chart library: the page has to open on
// a weak connection, and these three shapes are a few hundred bytes each.
//
// Each one draws once in 600ms and then stops. Touching or hovering a point
// shows its number and its day; nothing moves on its own afterwards.

const CURVE = 'cubic-bezier(0.2, 0, 0, 1)';

// ---------- seven days of sales ----------

export type DayPoint = { day: string; label: string; value: number };

export function SalesLine({ points, title, caption }: { points: DayPoint[]; title: string; caption?: string }) {
    const { t, num, money } = useLang();
    const reduced = useReducedMotion();
    const [drawn, setDrawn] = useState(false);
    const [active, setActive] = useState<number | null>(null);
    const pathRef = useRef<SVGPathElement | null>(null);

    const width = 320;
    const height = 120;
    const pad = { top: 12, right: 8, bottom: 22, left: 8 };
    const peak = points.length ? Math.max(...points.map((point) => point.value)) : 0;
    const max = Math.max(1, peak);

    const geometry = useMemo(() => {
        const innerW = width - pad.left - pad.right;
        const innerH = height - pad.top - pad.bottom;
        const step = points.length > 1 ? innerW / (points.length - 1) : 0;
        const coords = points.map((point, index) => ({
            x: pad.left + step * index,
            y: pad.top + innerH - (point.value / max) * innerH,
        }));
        const line = coords.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
        const area = `${line} L${coords[coords.length - 1]?.x ?? pad.left} ${pad.top + innerH} L${coords[0]?.x ?? pad.left} ${pad.top + innerH} Z`;
        return { coords, line, area };
    }, [points, max]);

    useEffect(() => {
        if (reduced) {
            setDrawn(true);
            return;
        }
        const frame = requestAnimationFrame(() => setDrawn(true));
        return () => cancelAnimationFrame(frame);
    }, [reduced]);

    const length = 600;
    const current = active === null ? null : points[active];

    return (
        <figure className="nq-chart">
            <figcaption>
                <b>{title}</b>
                {caption ? <span>{caption}</span> : null}
            </figcaption>
            <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} className="nq-chart-svg">
                <defs>
                    <linearGradient id="nqLineFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2f6f5e" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#2f6f5e" stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d={geometry.area} fill="url(#nqLineFill)" opacity={drawn ? 1 : 0} style={{ transition: reduced ? undefined : `opacity 600ms ${CURVE}` }} />
                <path
                    ref={pathRef}
                    d={geometry.line}
                    fill="none"
                    stroke="#2f6f5e"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={length}
                    strokeDashoffset={drawn ? 0 : length}
                    style={{ transition: reduced ? undefined : `stroke-dashoffset 600ms ${CURVE}` }}
                />
                {geometry.coords.map((point, index) => (
                    <g key={points[index].day}>
                        <circle cx={point.x} cy={point.y} r={active === index ? 4.5 : 2.8} fill={active === index ? '#1f3a33' : '#fff'} stroke="#2f6f5e" strokeWidth="1.6" />
                        <rect
                            x={point.x - 18}
                            y={0}
                            width={36}
                            height={height}
                            fill="transparent"
                            onPointerEnter={() => setActive(index)}
                            onPointerLeave={() => setActive(null)}
                            onFocus={() => setActive(index)}
                            onBlur={() => setActive(null)}
                            tabIndex={0}
                            role="button"
                            aria-label={t('chart.point', `${points[index].label}: ${money(Math.round(points[index].value))}`, { label: points[index].label, value: money(Math.round(points[index].value)) })}
                        />
                    </g>
                ))}
            </svg>
            <div className="nq-chart-axis">
                {points.map((point, index) => (
                    <span key={point.day} className={active === index ? 'is-on' : ''}>
                        {point.label}
                    </span>
                ))}
            </div>
            <p className={current ? 'nq-chart-read is-on' : 'nq-chart-read'}>
                {current
                    ? t('chart.point', `${current.label}: ${money(Math.round(current.value))}`, { label: current.label, value: money(Math.round(current.value)) })
                    : peak > 0
                      ? t('chart.peak', `أعلى يوم ${money(Math.round(peak))}`, { value: money(Math.round(peak)) })
                      : '—'}
            </p>
        </figure>
    );
}

// ---------- how the day was paid ----------

export type MethodRow = { label: string; value: number; count: number };

export function MethodBars({ rows, title }: { rows: MethodRow[]; title: string }) {
    const { t, money, num } = useLang();
    const reduced = useReducedMotion();
    const [drawn, setDrawn] = useState(false);
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const max = Math.max(1, ...rows.map((row) => row.value));

    useEffect(() => {
        const frame = requestAnimationFrame(() => setDrawn(true));
        return () => cancelAnimationFrame(frame);
    }, []);

    return (
        <figure className="nq-chart">
            <figcaption>
                <b>{title}</b>
                <span>{total ? money(Math.round(total)) : t('chart.no_sales', 'مفيش مبيعات')}</span>
            </figcaption>
            <div className="nq-bars">
                {rows.map((row) => (
                    <div className="nq-bar-row" key={row.label}>
                        <span className="nq-bar-label">{row.label}</span>
                        <span className="nq-bar-track">
                            <span
                                className="nq-bar-fill"
                                style={{
                                    width: drawn ? `${Math.round((row.value / max) * 100)}%` : '0%',
                                    transition: reduced ? undefined : `width 600ms ${CURVE}`,
                                }}
                            />
                        </span>
                        <span className="nq-bar-value">{num(Math.round(row.value))}</span>
                    </div>
                ))}
            </div>
        </figure>
    );
}

// ---------- stamps toward a free one ----------

export function StampsRing({ value, target, title, caption }: { value: number; target: number; title: string; caption?: string }) {
    const { t, num } = useLang();
    const reduced = useReducedMotion();
    const [drawn, setDrawn] = useState(false);
    const size = 132;
    const stroke = 12;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    const safeTarget = Math.max(1, target);
    const filled = Math.min(value, safeTarget);
    const progress = filled / safeTarget;

    useEffect(() => {
        const frame = requestAnimationFrame(() => setDrawn(true));
        return () => cancelAnimationFrame(frame);
    }, []);

    return (
        <figure className="nq-chart nq-chart-ring">
            <figcaption>
                <b>{title}</b>
                {caption ? <span>{caption}</span> : null}
            </figcaption>
            <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${title}: ${t('chart.ring_aria', `${num(filled)} من ${num(safeTarget)}`, { filled: num(filled), total: num(safeTarget) })}`}>
                <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#eae9ea" strokeWidth={stroke} />
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke="#2f6f5e"
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={drawn ? circumference * (1 - progress) : circumference}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    style={{ transition: reduced ? undefined : `stroke-dashoffset 600ms ${CURVE}` }}
                />
                <text x="50%" y="48%" textAnchor="middle" className="nq-ring-number">
                    {num(filled)}
                </text>
                <text x="50%" y="64%" textAnchor="middle" className="nq-ring-sub">
                    {t('chart.ring_of', `من ${num(safeTarget)}`, { total: num(safeTarget) })}
                </text>
            </svg>
        </figure>
    );
}
