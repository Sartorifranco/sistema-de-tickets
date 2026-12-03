/** Tema visual navideño (activable por fechas de temporada o variable de entorno). */

function envOverride(): boolean | null {
    const raw = process.env.REACT_APP_CHRISTMAS_THEME?.trim().toLowerCase();
    if (raw === 'true' || raw === '1' || raw === 'on') return true;
    if (raw === 'false' || raw === '0' || raw === 'off') return false;
    return null;
}

/** 1 dic – 6 ene (inclusive), año a año. */
function isInChristmasSeason(now: Date): boolean {
    const month = now.getMonth();
    const day = now.getDate();
    if (month === 11 && day >= 1) return true;
    if (month === 0 && day <= 6) return true;
    return false;
}

export function isChristmasThemeActive(): boolean {
    const override = envOverride();
    if (override !== null) return override;
    return isInChristmasSeason(new Date());
}

export const CHRISTMAS_LABEL = 'Navidad';
