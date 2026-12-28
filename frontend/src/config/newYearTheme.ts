/** Tema visual de fin de año (activable por fechas de temporada o variable de entorno). */

function envOverride(): boolean | null {
    const raw = process.env.REACT_APP_NEW_YEAR_THEME?.trim().toLowerCase();
    if (raw === 'true' || raw === '1' || raw === 'on') return true;
    if (raw === 'false' || raw === '0' || raw === 'off') return false;
    return null;
}

/**
 * 26 dic 00:00 → 4 ene 00:00 (hora local del navegador).
 * El 4 de enero a las 00:00 ya está desactivado.
 */
export function isInNewYearSeason(now: Date): boolean {
    const month = now.getMonth(); // 11 = diciembre, 0 = enero
    const day = now.getDate();
    return (month === 11 && day >= 26) || (month === 0 && day <= 3);
}

export function isNewYearThemeActive(): boolean {
    const override = envOverride();
    if (override !== null) return override;
    return isInNewYearSeason(new Date());
}

export interface NewYearTarget {
    /** 1 de enero 00:00 (hora local) del año que empieza. */
    target: Date;
    /** Año que empieza. */
    targetYear: number;
    /** Año que termina. */
    endingYear: number;
}

/** En diciembre apunta al 1 de enero siguiente; en cualquier otro mes, al 1 de enero del año actual. */
export function getNewYearTarget(now: Date = new Date()): NewYearTarget {
    const targetYear = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
    return {
        target: new Date(targetYear, 0, 1, 0, 0, 0, 0),
        targetYear,
        endingYear: targetYear - 1,
    };
}
