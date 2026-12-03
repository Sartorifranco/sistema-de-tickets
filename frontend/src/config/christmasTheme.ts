/** Tema visual navideño (activable por fechas de temporada o variable de entorno). */

function envOverride(): boolean | null {
    const raw = process.env.REACT_APP_CHRISTMAS_THEME?.trim().toLowerCase();
    if (raw === 'true' || raw === '1' || raw === 'on') return true;
    if (raw === 'false' || raw === '0' || raw === 'off') return false;
    return null;
}

/**
 * 1 dic 00:00 → 26 dic 00:00 (hora local del navegador).
 * El 26 a las 00:00 ya está desactivado.
 */
function isInChristmasSeason(now: Date): boolean {
    const month = now.getMonth(); // 11 = diciembre
    const day = now.getDate();
    return month === 11 && day >= 1 && day <= 25;
}

export function isChristmasThemeActive(): boolean {
    const override = envOverride();
    if (override !== null) return override;
    return isInChristmasSeason(new Date());
}

export const CHRISTMAS_LABEL = 'Navidad';
