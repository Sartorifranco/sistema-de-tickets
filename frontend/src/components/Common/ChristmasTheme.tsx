import React, { useId, useMemo } from 'react';
import { isChristmasThemeActive, CHRISTMAS_LABEL } from '../../config/christmasTheme';
import './ChristmasTheme.css';

/** Rama de pino más densa y realista (capas + profundidad). */
const PineBranch: React.FC<{ className?: string }> = ({ className = '' }) => {
    const stemId = `stem-${useId().replace(/:/g, '')}`;
    const clusters = useMemo(
        () =>
            Array.from({ length: 14 }, (_, i) => {
                const t = i / 13;
                const x = 12 + t * 200;
                const y = 52 - Math.sin(t * Math.PI) * 10 - (i % 3) * 1.5;
                const scale = 0.72 + (1 - Math.abs(t - 0.45)) * 0.45;
                return { i, x, y, scale, side: i % 2 === 0 ? 1 : -1 };
            }),
        []
    );

    return (
        <svg className={`xmas-pine ${className}`} viewBox="0 0 240 110" fill="none" aria-hidden>
            <defs>
                <linearGradient id={stemId} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#0f3d2e" />
                    <stop offset="50%" stopColor="#1b5e40" />
                    <stop offset="100%" stopColor="#14532d" />
                </linearGradient>
            </defs>
            <path
                d="M6 58c42-8 78-26 118-32 34-5 66 0 100 14"
                stroke={`url(#${stemId})`}
                strokeWidth="5"
                strokeLinecap="round"
            />
            <path
                d="M10 60c40-6 74-22 112-28 32-5 62 1 94 13"
                stroke="#0b2e22"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.55"
            />
            {clusters.map(({ i, x, y, scale, side }) => (
                <g key={i} className="xmas-needle-group" style={{ transformOrigin: `${x}px ${y}px` }}>
                    {/* capa profunda */}
                    {[0, 1, 2, 3, 4, 5].map((n) => {
                        const ang = (-55 + n * 18) * side;
                        const rad = (ang * Math.PI) / 180;
                        const len = (22 + (n % 3) * 5) * scale;
                        const x2 = x + Math.cos(rad) * len;
                        const y2 = y + Math.sin(rad) * len - 4 * scale;
                        return (
                            <path
                                key={`d-${n}`}
                                d={`M${x} ${y} Q${x + Math.cos(rad) * len * 0.45} ${y + Math.sin(rad) * len * 0.2 - 6} ${x2} ${y2}`}
                                stroke="#0f3d2e"
                                strokeWidth={2.4 * scale}
                                strokeLinecap="round"
                                opacity="0.9"
                            />
                        );
                    })}
                    {/* capa media */}
                    {[0, 1, 2, 3, 4].map((n) => {
                        const ang = (-48 + n * 20) * side;
                        const rad = (ang * Math.PI) / 180;
                        const len = (18 + (n % 2) * 6) * scale;
                        const x2 = x + Math.cos(rad) * len * 0.92;
                        const y2 = y + Math.sin(rad) * len - 2 * scale;
                        return (
                            <path
                                key={`m-${n}`}
                                d={`M${x} ${y} L${x2} ${y2}`}
                                stroke="#1f6b45"
                                strokeWidth={1.7 * scale}
                                strokeLinecap="round"
                            />
                        );
                    })}
                    {/* highlights */}
                    {[0, 1, 2].map((n) => {
                        const ang = (-35 + n * 24) * side;
                        const rad = (ang * Math.PI) / 180;
                        const len = (12 + n * 3) * scale;
                        return (
                            <path
                                key={`h-${n}`}
                                d={`M${x} ${y} l${Math.cos(rad) * len} ${Math.sin(rad) * len - 1}`}
                                stroke="#3d9b66"
                                strokeWidth={1.15 * scale}
                                strokeLinecap="round"
                                opacity="0.85"
                            />
                        );
                    })}
                </g>
            ))}
        </svg>
    );
};

/** Adorno esférico con brillo metálico. */
const Bauble: React.FC<{
    className?: string;
    tone?: 'crimson' | 'gold' | 'frost' | 'pine';
    size?: number;
}> = ({ className = '', tone = 'crimson', size = 56 }) => {
    const uid = useId().replace(/:/g, '');
    const fills: Record<string, [string, string, string]> = {
        crimson: ['#9f1239', '#e11d48', '#fda4af'],
        gold: ['#a16207', '#eab308', '#fef08a'],
        frost: ['#94a3b8', '#e2e8f0', '#ffffff'],
        pine: ['#14532d', '#16a34a', '#86efac'],
    };
    const [deep, mid, light] = fills[tone];

    return (
        <svg className={`xmas-bauble ${className}`} width={size} height={size * 1.25} viewBox="0 0 80 100" aria-hidden>
            <defs>
                <radialGradient id={`b-${uid}`} cx="30%" cy="26%" r="72%">
                    <stop offset="0%" stopColor={light} stopOpacity="0.95" />
                    <stop offset="42%" stopColor={mid} />
                    <stop offset="100%" stopColor={deep} />
                </radialGradient>
                <linearGradient id={`c-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f8fafc" />
                    <stop offset="100%" stopColor="#64748b" />
                </linearGradient>
                <linearGradient id={`r-${uid}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                    <stop offset="50%" stopColor="rgba(255,255,255,0.35)" />
                    <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>
            </defs>
            <path d="M40 2c8 0 12 5 12 10" stroke="#cbd5e1" strokeWidth="2.5" fill="none" strokeLinecap="round" />
            <rect x="32" y="10" width="16" height="9" rx="2" fill={`url(#c-${uid})`} stroke="rgba(255,255,255,0.35)" strokeWidth="0.75" />
            <circle cx="40" cy="58" r="30" fill={`url(#b-${uid})`} />
            <ellipse className="xmas-bauble-shine" cx="29" cy="44" rx="8" ry="12" fill="rgba(255,255,255,0.38)" />
            <path d="M16 58h48" stroke={`url(#r-${uid})`} strokeWidth="5" strokeLinecap="round" opacity="0.55" />
            <path d="M22 70c10 8 26 10 36 4" stroke="rgba(0,0,0,0.12)" strokeWidth="3" strokeLinecap="round" />
        </svg>
    );
};

/** Avatar compacto (sidebar / header). */
const SantaMark: React.FC<{ className?: string }> = ({ className = '' }) => (
    <svg className={`xmas-santa-mark ${className}`} viewBox="0 0 72 72" aria-hidden>
        <circle cx="36" cy="36" r="34" fill="rgba(15,23,42,0.08)" />
        <circle cx="36" cy="40" r="18" fill="#f6d7c3" />
        <path d="M18 42c2 18 12 26 18 26s16-8 18-26c-5 8-11 11-18 11s-13-3-18-11z" fill="#fafaf9" />
        <path d="M20 34c3-14 14-20 24-16 7 3 12 10 14 16H20z" fill="#c41e3a" />
        <path d="M20 33c6 3 20 4 36 0" stroke="#fafaf9" strokeWidth="5" strokeLinecap="round" />
        <circle cx="52" cy="22" r="5" fill="#fafaf9" />
        <circle cx="30" cy="40" r="1.6" fill="#1c1917" />
        <circle cx="42" cy="40" r="1.6" fill="#1c1917" />
        <ellipse cx="36" cy="45" rx="2.2" ry="1.6" fill="#e07a5f" />
    </svg>
);

/** Papá Noel premium de cuerpo completo, con saludo. */
const SantaPremium: React.FC<{ className?: string; size?: 'md' | 'lg' }> = ({ className = '', size = 'lg' }) => (
    <div className={`xmas-santa-premium xmas-santa-premium--${size} ${className}`} aria-hidden>
        <svg viewBox="0 0 160 200" className="xmas-santa-premium-svg" fill="none">
            <ellipse cx="80" cy="188" rx="42" ry="8" fill="rgba(15,23,42,0.16)" />
            {/* piernas / botas */}
            <path d="M58 150v28c0 4 4 8 10 8h6v-36" fill="#1c1917" />
            <path d="M102 150v28c0 4-4 8-10 8h-6v-36" fill="#1c1917" />
            <path d="M54 178h24c3 0 4 3 2 5H56c-3 0-4-3-2-5z" fill="#c41e3a" />
            <path d="M82 178h24c3 0 4 3 2 5H84c-3 0-4-3-2-5z" fill="#c41e3a" />
            {/* cuerpo */}
            <path d="M48 96c2 44 18 60 32 60s30-16 32-60c-10 8-22 12-32 12s-22-4-32-12z" fill="#c41e3a" />
            <path d="M52 108c8 36 16 44 28 44s20-8 28-44" stroke="#9f1239" strokeWidth="2" opacity="0.35" />
            {/* cinturón */}
            <rect x="52" y="132" width="56" height="12" rx="2" fill="#1c1917" />
            <rect x="72" y="133" width="16" height="10" rx="1.5" fill="#eab308" />
            <rect x="76" y="136" width="8" height="4" rx="0.5" fill="#a16207" />
            {/* ribete blanco */}
            <path d="M50 150h60v8c0 6-10 12-30 12s-30-6-30-12v-8z" fill="#fafaf9" />
            {/* brazo izquierdo quieto */}
            <path d="M50 102c-14 10-18 24-12 34" stroke="#c41e3a" strokeWidth="14" strokeLinecap="round" />
            <circle cx="40" cy="136" r="9" fill="#f6d7c3" />
            <path d="M34 132h12" stroke="#fafaf9" strokeWidth="3.5" strokeLinecap="round" />
            {/* brazo que saluda */}
            <g className="xmas-santa-wave-arm">
                <path d="M110 102c16-4 28 2 30 16" stroke="#c41e3a" strokeWidth="14" strokeLinecap="round" />
                <circle cx="142" cy="120" r="9" fill="#f6d7c3" />
                <path d="M136 116h12" stroke="#fafaf9" strokeWidth="3.5" strokeLinecap="round" />
            </g>
            {/* cabeza */}
            <circle cx="80" cy="68" r="30" fill="#f6d7c3" />
            {/* barba */}
            <path d="M52 74c4 34 16 48 28 48s24-14 28-48c-8 14-18 20-28 20s-20-6-28-20z" fill="#fafaf9" />
            <path d="M58 80c6 22 14 32 22 32s16-10 22-32" stroke="#e7e5e4" strokeWidth="2.5" fill="none" />
            {/* bigote */}
            <path d="M62 92c8-8 14-8 18-2 4-6 10-6 18 2-10 6-14 6-18 3-4 3-8 3-18-3z" fill="#fafaf9" />
            {/* cara */}
            <circle cx="70" cy="66" r="2.4" fill="#1c1917" />
            <circle cx="90" cy="66" r="2.4" fill="#1c1917" />
            <circle cx="71" cy="65" r="0.7" fill="#fff" />
            <circle cx="91" cy="65" r="0.7" fill="#fff" />
            <ellipse cx="80" cy="76" rx="3.4" ry="2.6" fill="#e07a5f" />
            <circle cx="62" cy="74" r="4" fill="rgba(196,30,58,0.22)" />
            <circle cx="98" cy="74" r="4" fill="rgba(196,30,58,0.22)" />
            {/* gorro */}
            <path d="M52 58c6-28 28-38 46-30 10 5 18 16 20 26H52z" fill="#c41e3a" />
            <path d="M52 56c10 5 34 7 60 0" stroke="#fafaf9" strokeWidth="9" strokeLinecap="round" />
            <g className="xmas-santa-pompom">
                <circle cx="122" cy="38" r="10" fill="#fafaf9" />
            </g>
            {/* cejas amables */}
            <path d="M64 58c3-2 8-2 11 0" stroke="#1c1917" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M85 58c3-2 8-2 11 0" stroke="#1c1917" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
    </div>
);

type Bokeh = { id: number; left: number; top: number; size: number; delay: number; duration: number; tone: number };

function useBokeh(count: number): Bokeh[] {
    return useMemo(
        () =>
            Array.from({ length: count }, (_, i) => ({
                id: i,
                left: (i * 47 + 9) % 100,
                top: (i * 29 + 13) % 100,
                size: 6 + ((i * 17) % 28),
                delay: (i * 0.41) % 5,
                duration: 4.5 + ((i * 13) % 6),
                tone: i % 4,
            })),
        [count]
    );
}

type Flake = { id: number; left: number; size: number; delay: number; duration: number; drift: number };

function useSnow(count: number): Flake[] {
    return useMemo(
        () =>
            Array.from({ length: count }, (_, i) => ({
                id: i,
                left: (i * 41 + 7) % 100,
                size: 1.5 + ((i * 11) % 3.5),
                delay: (i * 0.45) % 7,
                duration: 9 + ((i * 19) % 10),
                drift: -30 + ((i * 27) % 60),
            })),
        [count]
    );
}

/** Escena atmosférica: pino + bokeh + adornos (estilo doodle). */
const AtmosphereScene: React.FC<{ variant?: 'panel' | 'banner' | 'app'; dense?: boolean }> = ({
    variant = 'panel',
    dense = false,
}) => {
    const bokeh = useBokeh(dense ? 28 : 18);
    const snow = useSnow(dense ? 18 : 12);

    return (
        <div className={`xmas-atmosphere xmas-atmosphere--${variant}`} aria-hidden>
            <div className="xmas-atmosphere-base" />
            <div className="xmas-atmosphere-pine-texture" />

            <div className="xmas-bokeh-field">
                {bokeh.map((b) => (
                    <span
                        key={b.id}
                        className={`xmas-bokeh xmas-bokeh--${b.tone}`}
                        style={{
                            left: `${b.left}%`,
                            top: `${b.top}%`,
                            width: b.size,
                            height: b.size,
                            animationDelay: `${b.delay}s`,
                            animationDuration: `${b.duration}s`,
                        }}
                    />
                ))}
            </div>

            <div className="xmas-snow-soft">
                {snow.map((f) => (
                    <span
                        key={f.id}
                        className="xmas-snow-dot"
                        style={
                            {
                                left: `${f.left}%`,
                                width: f.size,
                                height: f.size,
                                animationDelay: `${f.delay}s`,
                                animationDuration: `${f.duration}s`,
                                ['--xmas-drift' as string]: `${f.drift}px`,
                            } as React.CSSProperties
                        }
                    />
                ))}
            </div>

            <PineBranch className="xmas-pine--tl" />
            <PineBranch className="xmas-pine--tr" />
            <PineBranch className="xmas-pine--br" />

            <Bauble className="xmas-bauble--a" tone="crimson" size={variant === 'banner' ? 52 : 64} />
            <Bauble className="xmas-bauble--b" tone="gold" size={variant === 'banner' ? 36 : 44} />
            <Bauble className="xmas-bauble--c" tone="frost" size={variant === 'banner' ? 28 : 34} />
            {dense && <Bauble className="xmas-bauble--d" tone="pine" size={40} />}

            <div className="xmas-atmosphere-vignette" />
        </div>
    );
};

/** Guirnalda de luces cálidas (glow realista). */
const FairyLights: React.FC<{ count?: number; className?: string }> = ({ count = 11, className = '' }) => (
    <div className={`xmas-fairy ${className}`} aria-hidden>
        <svg className="xmas-fairy-wire" viewBox="0 0 400 28" preserveAspectRatio="none">
            <path
                d="M0 10 Q50 24 100 10 T200 10 T300 10 T400 10"
                stroke="rgba(226,232,240,0.35)"
                strokeWidth="1.25"
                fill="none"
            />
        </svg>
        {Array.from({ length: count }, (_, i) => (
            <span
                key={i}
                className={`xmas-fairy-bulb xmas-fairy-bulb--${(i % 5) + 1}`}
                style={{ left: `${(i / Math.max(count - 1, 1)) * 100}%`, animationDelay: `${i * 0.22}s` }}
            />
        ))}
    </div>
);

/** Decoración del panel de login. */
export const ChristmasLoginPanelFestive: React.FC = () => {
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-login-panel-festive" aria-hidden>
            <AtmosphereScene variant="panel" dense />
            <FairyLights count={10} className="xmas-fairy--panel" />
            <SantaPremium className="xmas-login-santa-float" size="lg" />
        </div>
    );
};

/** Hero del login: marca sobre atmósfera (estilo doodle). */
export const ChristmasLoginHero: React.FC = () => {
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-login-hero">
            <AtmosphereScene variant="banner" />
            <FairyLights count={9} className="xmas-fairy--hero" />
            <div className="xmas-login-hero-content">
                <SantaPremium size="md" className="xmas-login-hero-santa" />
                <div>
                    <p className="xmas-login-hero-kicker">Edición de fin de año</p>
                    <p className="xmas-login-hero-title">¡Felices Fiestas!</p>
                    <p className="xmas-login-hero-subline">Temporada {CHRISTMAS_LABEL} · Bacar OS</p>
                </div>
            </div>
            <Bauble className="xmas-hero-bauble" tone="crimson" size={48} />
        </div>
    );
};

interface ChristmasDashboardBannerProps {
    pageTitle: string;
    userName?: string | null;
}

export const ChristmasAppSnow: React.FC = () => {
    const snow = useSnow(16);
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-app-snow-layer" aria-hidden>
            {snow.map((f) => (
                <span
                    key={f.id}
                    className="xmas-snow-dot"
                    style={
                        {
                            left: `${f.left}%`,
                            width: f.size,
                            height: f.size,
                            animationDelay: `${f.delay}s`,
                            animationDuration: `${f.duration}s`,
                            ['--xmas-drift' as string]: `${f.drift}px`,
                        } as React.CSSProperties
                    }
                />
            ))}
        </div>
    );
};

export const ChristmasAppCorners: React.FC = () => {
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-app-corners" aria-hidden>
            <PineBranch className="xmas-pine--corner-tl" />
            <Bauble className="xmas-bauble--corner-tr" tone="gold" size={34} />
            <Bauble className="xmas-bauble--corner-bl" tone="crimson" size={40} />
            <SantaPremium size="md" className="xmas-santa-corner" />
        </div>
    );
};

export const ChristmasSidebarFestive: React.FC = () => {
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-sidebar-festive">
            <FairyLights count={7} className="xmas-fairy--sidebar" />
            <div className="xmas-sidebar-festive-badge">
                <SantaMark />
                <div>
                    <p className="xmas-sidebar-festive-text">¡Felices Fiestas!</p>
                    <p className="xmas-sidebar-festive-sub">Temporada especial</p>
                </div>
            </div>
        </div>
    );
};

export const ChristmasHeaderRibbon: React.FC<{ userName?: string | null }> = ({ userName }) => {
    if (!isChristmasThemeActive()) return null;

    return (
        <div className="xmas-root xmas-header-ribbon">
            <span className="xmas-header-chip">
                <SantaMark />
            </span>
            <span className="xmas-header-ribbon-text">
                {userName ? `${userName}, ` : ''}
                <strong>felices fiestas</strong> · {CHRISTMAS_LABEL}
            </span>
            <span className="xmas-header-pulse" />
        </div>
    );
};

export const ChristmasDashboardBanner: React.FC<ChristmasDashboardBannerProps> = ({ pageTitle, userName }) => {
    if (!isChristmasThemeActive()) return null;

    const greeting = userName ? `¡Hola, ${userName}!` : '¡Bienvenido!';

    return (
        <div className="xmas-root xmas-dashboard-banner" role="status" aria-live="polite">
            <AtmosphereScene variant="banner" dense />
            <FairyLights count={12} className="xmas-fairy--banner" />
            <div className="xmas-dashboard-inner">
                <SantaPremium size="lg" className="xmas-dashboard-santa" />
                <div className="xmas-dashboard-copy">
                    <p className="xmas-dashboard-kicker">Edición navideña · Bacar OS</p>
                    <p className="xmas-dashboard-title">
                        {greeting} <em>¡Felices Fiestas!</em>
                    </p>
                    <p className="xmas-dashboard-subtitle">
                        {pageTitle} — temporada {CHRISTMAS_LABEL}
                    </p>
                </div>
                <Bauble className="xmas-dashboard-bauble" tone="gold" size={54} />
            </div>
        </div>
    );
};

export function getChristmasLoginPanelClass(): string {
    return isChristmasThemeActive() ? 'xmas-login-panel' : '';
}

export function getChristmasSubmitButtonClass(loading: boolean): string {
    const base =
        'flex w-full justify-center rounded-xl px-4 py-3.5 text-sm !font-bold uppercase tracking-wider shadow-lg transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:bg-gray-400 disabled:hover:bg-gray-400 disabled:shadow-none';

    if (!isChristmasThemeActive()) {
        return `${base} bg-[#DC2626] text-white hover:bg-[#B91C1C] focus:ring-[#DC2626]`;
    }

    return `${base} xmas-btn text-white`;
}

export function getChristmasRegisterLinkClass(): string {
    if (!isChristmasThemeActive()) {
        return 'font-medium text-[#DC2626] underline-offset-2 hover:text-[#B91C1C] hover:underline';
    }
    return 'font-bold text-[#9F1239] underline-offset-2 hover:text-[#881337] hover:underline xmas-link';
}
