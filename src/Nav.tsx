import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLang } from './lib/lang';

// The section bar. On a phone it sits at the bottom of the screen where a thumb
// reaches it; on a wide screen it stays under the shop name. One indicator
// slides between sections, and the active one grows a little, so the eye knows
// where it is without reading.

type Group = { id: string; label: string; subs: { id: string; label: string }[]; soon?: boolean };

const ICONS: Record<string, React.ReactNode> = {
    dashboard: (
        <>
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
    ),
    sales: (
        <>
            <path d="M6 3h12a1 1 0 0 1 1 1v16l-3-2-3 2-3-2-3 2V4a1 1 0 0 1 1-1z" />
            <path d="M9 8h6M9 12h6" />
        </>
    ),
    money: (
        <>
            <rect x="3" y="6" width="18" height="13" rx="2" />
            <path d="M3 10h18" />
            <circle cx="17" cy="14.5" r="1.2" />
        </>
    ),
    people: (
        <>
            <circle cx="9" cy="8" r="3" />
            <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
            <path d="M16 5.5a3 3 0 0 1 0 5.8" />
            <path d="M17.5 20a5.5 5.5 0 0 0-2-4.2" />
        </>
    ),
    stock: (
        <>
            <path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9z" />
            <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
        </>
    ),
    marketing: (
        <>
            <path d="M21 12a8 8 0 0 1-8 8H7l-4 2 1.4-4.2A8 8 0 1 1 21 12z" />
            <path d="M9 11h6M9 14.5h4" />
        </>
    ),
    reports: (
        <>
            <path d="M4 20V4" />
            <path d="M4 20h16" />
            <path d="M8 17v-5M12.5 17V7M17 17v-8" />
        </>
    ),
    admin: (
        <>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
        </>
    ),
    guide: (
        <>
            <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
            <path d="M10.5 18h3" />
            <path d="M12 7.5v5.5M9.6 10.6 12 13l2.4-2.4" />
        </>
    ),
    learn: (
        <>
            <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
            <path d="M4 5.5V20.5" />
            <path d="M8.5 7.5h6M8.5 11h4" />
        </>
    ),
    offers: (
        <>
            <path d="M20.5 12.5 12.5 20.5a2 2 0 0 1-2.8 0L4 14.8V4h10.8l5.7 5.7a2 2 0 0 1 0 2.8z" />
            <circle cx="8.5" cy="8.5" r="1.4" />
        </>
    ),
    store: (
        <>
            <path d="M5.5 8h13l-1 11.5a2 2 0 0 1-2 1.5h-7a2 2 0 0 1-2-1.5z" />
            <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
        </>
    ),
    notes: (
        <>
            <path d="M5 4h14v11l-4 4H5z" />
            <path d="M15 19v-4h4" />
            <path d="M8 8h8M8 11.5h5" />
        </>
    ),
    orders: (
        <>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3.5 7l8.5 6 8.5-6" />
        </>
    ),
    assistant: (
        <>
            <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
            <path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" />
        </>
    ),
    attendance: (
        <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" />
        </>
    ),
    // A cup: the one section that is a break rather than work.
    break: (
        <>
            <path d="M4.5 9h11v4.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5z" />
            <path d="M15.5 10h1.6a2.4 2.4 0 0 1 0 4.8h-1.6" />
            <path d="M7.5 3v2.4M11 3v2.4M14.5 3v2.4" />
        </>
    ),
};

export function GroupNav({ groups, active, onPick }: { groups: Group[]; active: string; onPick: (id: string) => void }) {
    const navRef = useRef<HTMLElement | null>(null);
    const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
    const [open, setOpen] = useState(false);

    useLayoutEffect(() => {
        const nav = navRef.current;
        if (!nav) return;
        const measure = () => {
            const button = nav.querySelector<HTMLElement>(`[data-group="${active}"]`);
            if (!button) return;
            setIndicator({ left: button.offsetLeft, width: button.offsetWidth });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(nav);
        return () => observer.disconnect();
    }, [active, groups.length]);

    useEffect(() => {
        const nav = navRef.current;
        if (!nav) return;
        const button = nav.querySelector<HTMLElement>(`[data-group="${active}"]`);
        if (button && typeof button.scrollIntoView === 'function') {
            button.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
        }
    }, [active]);

    // Sixteen sections do not fit a 1280 screen, and a tab hidden past the edge
    // with no sign that the bar scrolls reads as «the program has thirteen
    // sections». The bar reports which side still holds something, and the fade
    // and the small arrow say so without a scrollbar.
    const [edge, setEdge] = useState<'none' | 'start' | 'end' | 'both'>('none');
    const measureEdges = () => {
        const nav = navRef.current;
        if (!nav) return;
        const rtl = getComputedStyle(nav).direction === 'rtl';
        const max = nav.scrollWidth - nav.clientWidth;
        if (max < 4) {
            setEdge('none');
            return;
        }
        // scrollLeft counts from the inline-start edge in both directions, so
        // these two are about the reading direction, not the physical sides.
        const at = Math.abs(nav.scrollLeft);
        const moreAtStart = at > 4;
        const moreAtEnd = at < max - 4;
        void rtl;
        setEdge(moreAtStart && moreAtEnd ? 'both' : moreAtEnd ? 'end' : moreAtStart ? 'start' : 'none');
    };
    const scrollTabs = (side: 'none' | 'start' | 'end' | 'both') => {
        const nav = navRef.current;
        if (!nav) return;
        const rtl = getComputedStyle(nav).direction === 'rtl';
        const step = Math.max(200, nav.clientWidth * 0.6);
        const forward = side === 'end';
        // In a right-to-left bar the numbers run the other way.
        const delta = (forward ? 1 : -1) * step * (rtl ? -1 : 1);
        nav.scrollTo({ left: nav.scrollLeft + delta, behavior: 'smooth' });
    };

    useEffect(() => {
        measureEdges();
        const nav = navRef.current;
        if (!nav) return;
        const observer = new ResizeObserver(measureEdges);
        observer.observe(nav);
        window.addEventListener('resize', measureEdges);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', measureEdges);
        };
    }, [groups.length]);

    const activeGroup = groups.find((item) => item.id === active) || groups[0];
    // A section's name is one dictionary key per section, so a new language is a
    // file, not a code change. Unknown sections keep their Arabic name.
    const nameOf = (item: { id: string; label: string }) => t(`group.${item.id}`, item.label);

    const { t } = useLang();

    const mark = (id: string) => (
        <span className="nq-tab-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                {ICONS[id] || ICONS.dashboard}
            </svg>
        </span>
    );

    return (
        <>
            <div className={`nq-tabswrap${edge !== 'none' ? ` is-${edge}` : ''}`}>
            <nav className="nq-tabs nq-tabs-icons nq-nav-desktop" role="tablist" aria-label="أقسام البرنامج" ref={navRef} onScroll={measureEdges}>
                <span className="nq-tab-indicator" style={{ transform: `translateX(${indicator.left}px)`, width: `${indicator.width}px` }} aria-hidden="true" />
                {groups.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        data-group={item.id}
                        aria-selected={active === item.id}
                        className={active === item.id ? 'nq-tab is-on' : 'nq-tab'}
                        onClick={() => onPick(item.id)}
                    >
                        {mark(item.id)}
                        <span className="nq-tab-label">{nameOf(item)}</span>
                        {item.soon ? <span className="nq-soon-dot" aria-label={t('nav.soon', 'قريباً')} /> : null}
                    </button>
                ))}
            </nav>
                {edge !== 'none' ? (
                    <button
                        type="button"
                        className={`nq-tabswrap-more is-${edge}`}
                        onClick={() => scrollTabs(edge)}
                        aria-label="في أقسام تانية — اسحب الشريط"
                        title="في أقسام تانية"
                    >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            {/* The chevron points at the tabs that are out of sight: at the inline-end
                            edge in a right-to-left bar that is the left side. */}
                        <path d={edge === 'end' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
                        </svg>
                    </button>
                ) : null}
            </div>

            {/* On a phone the sections stay folded into one bar: it shows where
                you are and opens into the full list only when asked. */}
            <div className="nq-navbar">
                <button type="button" className="nq-navbar-here" onClick={() => setOpen(true)} aria-expanded={open} aria-label={t('nav.sections_button', 'الأقسام')}>
                    {mark(activeGroup.id)}
                    <span className="nq-navbar-label">{nameOf(activeGroup)}</span>
                    {activeGroup.soon ? <em className="nq-soon-tag">قريباً</em> : null}
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M6 15l6-6 6 6" />
                    </svg>
                </button>
            </div>

            {open ? (
                <div className="nq-navsheet-back" role="dialog" aria-modal="true" aria-label="أقسام البرنامج" onClick={() => setOpen(false)}>
                    <div className="nq-navsheet" onClick={(event) => event.stopPropagation()}>
                        <div className="nq-sheet-grip" aria-hidden="true" />
                        <div className="nq-navsheet-grid">
                            {groups.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    className={active === item.id ? 'nq-navsheet-item is-on' : 'nq-navsheet-item'}
                                    onClick={() => {
                                        onPick(item.id);
                                        setOpen(false);
                                    }}
                                >
                                    {mark(item.id)}
                                    <span>{nameOf(item)}</span>
                                    {item.soon ? <em className="nq-soon-tag">قريباً</em> : null}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}
        </>
    );
}
