import React, { useEffect, useMemo, useState } from 'react';
import { getNewYearTarget, isNewYearThemeActive } from '../../config/newYearTheme';
import { isChristmasThemeActive } from '../../config/christmasTheme';
import './NewYearTheme.css';

export interface NewYearCountdown {
    days: number;
    hours: number;
    minutes: number;
    /** Ya pasó el 1 de enero 00:00 (del 1 al 3 de enero). */
    celebrating: boolean;
    targetYear: number;
    endingYear: number;
}

function computeCountdown(now: Date): NewYearCountdown {
    const { target, targetYear, endingYear } = getNewYearTarget(now);
    const ms = target.getTime() - now.getTime();
    if (ms <= 0) {
        return { days: 0, hours: 0, minutes: 0, celebrating: true, targetYear, endingYear };
    }
    return {
        days: Math.floor(ms / 864e5),
        hours: Math.floor(ms / 36e5) % 24,
        minutes: Math.floor(ms / 6e4) % 60,
        celebrating: false,
        targetYear,
        endingYear,
    };
}

export function useNewYearCountdown(): NewYearCountdown {
    const active = isNewYearThemeActive();
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        if (!active) return undefined;
        const id = window.setInterval(() => setNow(new Date()), 30000);
        return () => window.clearInterval(id);
    }, [active]);

    return useMemo(() => computeCountdown(now), [now]);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export interface NewYearFirework {
    left?: string;
    right?: string;
    bottom?: string;
    /** Altura a la que explota (ej. '120px'). */
    h: string;
    color: string;
    /** Demora de la animación (ej. '-1.2s'). */
    delay: string;
}

const BURST_RAYS = Array.from({ length: 16 }, (_, i) => i * 22.5);

/** Fuegos artificiales: se ubican absolutos dentro del contenedor posicionado más cercano. */
export const NewYearFireworks: React.FC<{ fireworks: NewYearFirework[] }> = ({ fireworks }) => {
    if (!isNewYearThemeActive()) return null;

    return (
        <>
            {fireworks.map((fw, idx) => (
                <div
                    key={idx}
                    className="ny-fw"
                    aria-hidden
                    style={
                        {
                            left: fw.left,
                            right: fw.right,
                            bottom: fw.bottom,
                            '--h': fw.h,
                            '--c': fw.color,
                            '--d': fw.delay,
                        } as React.CSSProperties
                    }
                >
                    <span className="ny-fw-trail" />
                    <span className="ny-fw-burst">
                        {BURST_RAYS.map((r) => (
                            <i key={r} style={{ '--r': `${r}deg` } as React.CSSProperties} />
                        ))}
                    </span>
                </div>
            ))}
        </>
    );
};

const BANNER_FIREWORKS: NewYearFirework[] = [
    { right: '330px', bottom: '78%', h: '20px', color: '#f7e7b4', delay: '0s' },
    { right: '18px', bottom: '0px', h: '40px', color: '#f4a7b9', delay: '-1.2s' },
    { left: '22px', bottom: '0px', h: '36px', color: '#e9c46a', delay: '-2.4s' },
];

const LOGIN_FIREWORKS: NewYearFirework[] = [
    { right: '3%', bottom: '48%', h: '40px', color: '#f7e7b4', delay: '-1.1s' },
    { left: '3%', bottom: '4%', h: '40px', color: '#f4a7b9', delay: '-2s' },
];

interface NewYearDashboardBannerProps {
    pageTitle: string;
    userName?: string | null;
}

export const NewYearDashboardBanner: React.FC<NewYearDashboardBannerProps> = ({ pageTitle, userName }) => {
    const { days, hours, minutes, celebrating, targetYear, endingYear } = useNewYearCountdown();
    if (!isNewYearThemeActive() || isChristmasThemeActive()) return null;

    const greeting = userName ? `¡Hola, ${userName}!` : '¡Hola!';

    return (
        <div className="ny-root ny-banner">
            <NewYearFireworks fireworks={BANNER_FIREWORKS} />
            <div className="ny-banner-inner">
                <div className="ny-year ny-foil" aria-hidden>
                    {targetYear}
                </div>
                <div className="ny-copy">
                    <span className="ny-kicker">✦ Edición fin de año · Bacar OS</span>
                    <p className="ny-title">
                        {greeting}{' '}
                        <em className="ny-foil">
                            {celebrating ? `Arrancamos el ${targetYear}` : `Gracias por este ${endingYear}`}
                        </em>
                    </p>
                    <p className="ny-sub">{pageTitle} — cerramos el año juntos y vamos por más.</p>
                </div>
                {celebrating ? (
                    <p className="ny-foil m-0 flex-shrink-0 text-4xl font-extrabold">¡Feliz {targetYear}!</p>
                ) : (
                    <div>
                        <div className="ny-count">
                            {[
                                [days, 'días'],
                                [hours, 'horas'],
                                [minutes, 'min'],
                            ].map(([value, label]) => (
                                <div key={label} className="ny-count-box">
                                    <span className="ny-count-num ny-foil">{pad2(value as number)}</span>
                                    <span className="ny-count-lbl">{label}</span>
                                </div>
                            ))}
                        </div>
                        <div className="ny-count-caption">para el 1° de enero</div>
                    </div>
                )}
            </div>
        </div>
    );
};

export const NewYearHeaderRibbon: React.FC<{ userName?: string | null }> = ({ userName }) => {
    const { days, hours, celebrating, targetYear, endingYear } = useNewYearCountdown();
    if (!isNewYearThemeActive()) return null;

    return (
        <div className="ny-root hidden min-w-0 sm:flex">
            <div className="ny-ribbon">
                <span className="ny-ribbon-chip" aria-hidden>
                    ✦
                </span>
                <span>
                    {userName ? `${userName}, ` : ''}
                    <strong>{celebrating ? `¡Feliz ${targetYear}!` : `cerramos el ${endingYear}`}</strong>
                </span>
                {!celebrating && (
                    <>
                        <span className="ny-ribbon-sep" aria-hidden />
                        <span>
                            faltan {days} d {hours} h para el {targetYear}
                        </span>
                    </>
                )}
            </div>
        </div>
    );
};

export const NewYearSidebarFestive: React.FC = () => {
    const { celebrating, targetYear, endingYear } = useNewYearCountdown();
    if (!isNewYearThemeActive()) return null;

    return (
        <div className="ny-root ny-side">
            <div className="ny-side-years ny-foil">
                {endingYear}
                <span aria-hidden>→</span>
                {targetYear}
            </div>
            <div className="ny-side-txt">{celebrating ? `Feliz ${targetYear}` : 'Cierre de año'}</div>
        </div>
    );
};

const GLITTER_COLORS = ['#e9c46a', '#f7e7b4', '#f4a7b9', '#c99a3b', '#1f1b4d'];

export const NewYearAppGlitter: React.FC = () => {
    const pieces = useMemo(
        () =>
            Array.from({ length: 22 }, (_, i) => {
                const duration = 9 + Math.random() * 9;
                return {
                    id: i,
                    left: Math.random() * 100,
                    color: GLITTER_COLORS[i % GLITTER_COLORS.length],
                    duration,
                    delay: -Math.random() * duration,
                    rotate: Math.random() * 180,
                };
            }),
        []
    );
    if (!isNewYearThemeActive()) return null;

    return (
        <div className="ny-root ny-glitter" aria-hidden>
            {pieces.map((p) => (
                <span
                    key={p.id}
                    style={{
                        left: `${p.left}%`,
                        background: p.color,
                        animationDuration: `${p.duration}s`,
                        animationDelay: `${p.delay}s`,
                        transform: `rotate(${p.rotate}deg)`,
                    }}
                />
            ))}
        </div>
    );
};

/** Decoración del panel de login (cielo con estrellas + fuegos). */
export const NewYearLoginPanelFestive: React.FC = () => {
    if (!isNewYearThemeActive()) return null;

    return (
        <div className="ny-root ny-login-panel-festive" aria-hidden>
            <NewYearFireworks fireworks={LOGIN_FIREWORKS} />
        </div>
    );
};

export const NewYearLoginHero: React.FC = () => {
    const { days, celebrating, targetYear, endingYear } = useNewYearCountdown();
    if (!isNewYearThemeActive()) return null;

    let subline: string;
    if (celebrating) subline = `Bienvenido al ${targetYear}`;
    else if (days === 0) subline = `Últimas horas del ${endingYear}`;
    else if (days === 1) subline = 'Falta 1 día';
    else subline = `Faltan ${days} días`;

    return (
        <div className="ny-root ny-login-hero">
            <div className="ny-login-hero-year ny-foil" aria-hidden>
                {targetYear}
            </div>
            <div>
                <p className="ny-login-hero-kicker">✦ Edición fin de año</p>
                <p className="ny-login-hero-title">¡Feliz Año Nuevo!</p>
                <p className="ny-login-hero-sub">{subline} · Bacar OS</p>
            </div>
        </div>
    );
};

export function getNewYearLoginPanelClass(): string {
    return isNewYearThemeActive() ? 'ny-login-panel' : '';
}

export function getNewYearSubmitButtonClass(loading: boolean): string {
    const base =
        'flex w-full justify-center rounded-xl px-4 py-3.5 text-sm !font-bold uppercase tracking-wider shadow-lg transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:bg-gray-400 disabled:hover:bg-gray-400 disabled:shadow-none';

    if (!isNewYearThemeActive()) {
        return `${base} bg-[#DC2626] text-white hover:bg-[#B91C1C] focus:ring-[#DC2626]`;
    }

    return `${base} ny-btn`;
}

export function getNewYearRegisterLinkClass(): string {
    return 'ny-link underline-offset-2 hover:underline';
}
