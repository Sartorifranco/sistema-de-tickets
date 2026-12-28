import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, AuthApiError } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { toast } from 'react-toastify';
import { clInput } from '../utils/cleanLightUi';
import { getDefaultPathForUser } from '../utils/permissions';
import {
    WorldCupLoginPanelFestive,
    WorldCupLoginHero,
    getWorldCupLoginPanelClass,
    getWorldCupSubmitButtonClass,
    getWorldCupRegisterLinkClass,
} from '../components/Common/WorldCupArgentinaTheme';
import {
    ChristmasLoginPanelFestive,
    ChristmasLoginHero,
    getChristmasLoginPanelClass,
    getChristmasSubmitButtonClass,
    getChristmasRegisterLinkClass,
} from '../components/Common/ChristmasTheme';
import {
    NewYearLoginPanelFestive,
    NewYearLoginHero,
    getNewYearLoginPanelClass,
    getNewYearSubmitButtonClass,
    getNewYearRegisterLinkClass,
} from '../components/Common/NewYearTheme';
import { isWorldCupThemeActive } from '../config/worldCupTheme';
import { isChristmasThemeActive } from '../config/christmasTheme';
import { isNewYearThemeActive } from '../config/newYearTheme';

/** Video local en `public/assets/video/`. */
const LOGIN_VIDEO = '/assets/video/login-video.mp4';

/** Textura SVG muy sutil (ruido) para disimular bandas de compresión en clips suaves. */
const GRAIN_TEXTURE =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E";

const videoSharpStyle: React.CSSProperties = {
    objectFit: 'cover',
    imageRendering: 'auto',
    filter: 'brightness(1.02) contrast(1.06) saturate(1.04)',
};

type MfaMode = 'totp' | 'recovery';

const LoginPage: React.FC = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [mfaToken, setMfaToken] = useState<string | null>(null);
    const [mfaMode, setMfaMode] = useState<MfaMode>('totp');
    const [mfaCode, setMfaCode] = useState('');
    const [mfaError, setMfaError] = useState<string | null>(null);
    const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
    const mfaInputRef = useRef<HTMLInputElement>(null);
    const verifyingRef = useRef(false);

    const { login, verifyMfa, user } = useAuth();
    const { addNotification } = useNotification();
    const navigate = useNavigate();
    const location = useLocation();
    const christmas = isChristmasThemeActive();
    const newYear = !christmas && isNewYearThemeActive();
    const worldCup = !christmas && !newYear && isWorldCupThemeActive();
    const requestedPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;

    const inMfaStep = Boolean(mfaToken);

    useEffect(() => {
        if (user) {
            const backToFieldApp = requestedPath === '/mobile' || requestedPath === '/depositarios';
            navigate(backToFieldApp ? '/mobile' : getDefaultPathForUser(user), { replace: true });
        }
    }, [user, navigate, requestedPath]);

    useEffect(() => {
        if (inMfaStep) {
            mfaInputRef.current?.focus();
        }
    }, [inMfaStep, mfaMode]);

    const backToPassword = (notice?: string) => {
        setMfaToken(null);
        setMfaCode('');
        setMfaMode('totp');
        setMfaError(null);
        setPasswordNotice(notice || null);
    };

    const showRecoveryCodesToast = (left: number) => {
        const low = left <= 3;
        const msg = low
            ? `Usaste un código de respaldo. Te quedan ${left}. Pedile a un super administrador que resetee el doble factor para generar nuevos.`
            : `Usaste un código de respaldo. Te quedan ${left}.`;
        if (low) toast.error(msg);
        else toast.warn(msg);
    };

    const submitMfa = async (codeRaw: string) => {
        if (!mfaToken || verifyingRef.current) return;
        const code = codeRaw.trim();
        if (mfaMode === 'totp' && code.length !== 6) return;
        if (mfaMode === 'recovery' && !code) return;

        verifyingRef.current = true;
        setLoading(true);
        setMfaError(null);
        try {
            const result = await verifyMfa(mfaToken, code);
            if (typeof result.recoveryCodesLeft === 'number') {
                showRecoveryCodesToast(result.recoveryCodesLeft);
            }
            addNotification('Inicio de sesión exitoso.', 'success');
            // Redirección vía useEffect cuando se setea user
        } catch (err: unknown) {
            const code =
                err instanceof AuthApiError
                    ? err.code
                    : (err as { code?: string })?.code;
            if (code === 'MFA_LOCKED') {
                setMfaError('Demasiados intentos. Esperá 15 minutos.');
            } else if (code === 'TOKEN_EXPIRED' || code === 'TOKEN_INVALID') {
                backToPassword('Pasaron más de 5 minutos. Ingresá de nuevo.');
            } else if (code === 'MFA_INVALID_CODE') {
                setMfaError('Código incorrecto.');
                setMfaCode('');
                requestAnimationFrame(() => mfaInputRef.current?.focus());
            } else {
                const message =
                    err instanceof Error ? err.message : 'Error al verificar el código.';
                setMfaError(message);
                setMfaCode('');
            }
        } finally {
            verifyingRef.current = false;
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (inMfaStep) {
            await submitMfa(mfaCode);
            return;
        }

        setLoading(true);
        setPasswordNotice(null);
        try {
            const result = await login(
                { email: email.trim(), password },
                { mfaCapable: true }
            );
            if (typeof result === 'object' && result.mfaRequired) {
                setMfaToken(result.mfaToken);
                setMfaCode('');
                setMfaMode('totp');
                setMfaError(null);
                return;
            }
            if (result === true) {
                addNotification('Inicio de sesión exitoso.', 'success');
            } else {
                toast.error('No se pudo iniciar sesión. Revisá email y contraseña.');
            }
        } catch (err: unknown) {
            const message =
                err instanceof Error ? err.message : 'Error en el inicio de sesión.';
            toast.error(message);
        } finally {
            setLoading(false);
        }
    };

    const onTotpChange = (value: string) => {
        const digits = value.replace(/\D/g, '').slice(0, 6);
        setMfaCode(digits);
        setMfaError(null);
        if (digits.length === 6) {
            void submitMfa(digits);
        }
    };

    const onRecoveryChange = (value: string) => {
        // Permite escribir XXXXX-XXXXX; normaliza guiones sueltos
        const cleaned = value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 11);
        setMfaCode(cleaned);
        setMfaError(null);
    };

    const urbanist = { fontFamily: "'Urbanist', ui-sans-serif, system-ui, sans-serif", fontWeight: 500 as const };
    const inputClass = `${clInput} !font-medium w-full rounded-xl text-slate-900 placeholder:text-slate-400 ${
        christmas ? 'xmas-input' : newYear ? 'ny-input' : worldCup ? 'wc-input-argentina' : 'border-gray-200'
    }`;
    const loginPanelClass = christmas
        ? getChristmasLoginPanelClass()
        : newYear
          ? getNewYearLoginPanelClass()
          : getWorldCupLoginPanelClass();
    const submitButtonClass = christmas
        ? getChristmasSubmitButtonClass(loading)
        : newYear
          ? getNewYearSubmitButtonClass(loading)
          : getWorldCupSubmitButtonClass(loading);
    const registerLinkClass = christmas
        ? getChristmasRegisterLinkClass()
        : newYear
          ? getNewYearRegisterLinkClass()
          : getWorldCupRegisterLinkClass();
    const darkPanel = christmas || newYear;
    const labelClass = `mb-1.5 block text-sm font-medium ${darkPanel ? 'text-slate-100' : 'text-slate-900'}`;
    const mutedClass = darkPanel ? 'text-slate-300' : 'text-slate-600';
    const linkBtnClass = darkPanel
        ? 'text-amber-200 hover:text-amber-100 underline text-sm font-medium'
        : worldCup
          ? 'text-[#2B6CB0] hover:text-[#1A4F8A] underline text-sm font-medium'
          : 'text-red-600 hover:text-red-700 underline text-sm font-medium';

    return (
        <div className="flex h-screen min-h-0 w-full flex-col overflow-hidden md:flex-row" style={urbanist}>
            {/* 70% — video sin decoración mundialista */}
            <div className="relative z-0 h-[38vh] w-full min-h-0 shrink-0 overflow-hidden bg-slate-900 md:h-full md:w-[70%] md:min-w-0 md:shrink-0">
                <video
                    autoPlay
                    muted
                    loop
                    playsInline
                    preload="auto"
                    className="absolute left-1/2 top-1/2 z-0 min-h-full min-w-full -translate-x-1/2 -translate-y-1/2 origin-center scale-[1.12] transform-gpu object-cover will-change-transform"
                    src={LOGIN_VIDEO}
                    style={videoSharpStyle}
                />
                <div className="pointer-events-none absolute inset-0 z-[1] bg-black/10" aria-hidden />
                <div
                    className="pointer-events-none absolute inset-0 z-[2] opacity-[0.045] mix-blend-soft-light"
                    style={{
                        backgroundImage: `url("${GRAIN_TEXTURE}")`,
                        backgroundSize: '180px 180px',
                    }}
                    aria-hidden
                />
            </div>

            {/* 30% — panel de login (festivo según temporada) */}
            <div
                className={`relative z-10 flex min-h-0 w-full flex-1 flex-col items-center justify-center overflow-y-auto overflow-x-hidden bg-white px-5 py-8 shadow-[-4px_0_4px_0_rgba(255,255,255,1)] sm:px-8 md:h-full md:w-[30%] md:flex-none md:shrink-0 md:px-8 md:py-10 lg:px-10 ${loginPanelClass}`}
            >
                {christmas ? (
                    <ChristmasLoginPanelFestive />
                ) : newYear ? (
                    <NewYearLoginPanelFestive />
                ) : (
                    <WorldCupLoginPanelFestive />
                )}

                <div className="relative z-10 flex w-full max-w-full flex-col font-medium">
                    {christmas ? <ChristmasLoginHero /> : newYear ? <NewYearLoginHero /> : <WorldCupLoginHero />}

                    <div className="flex w-full flex-col items-center text-center">
                        <img
                            className="mx-auto h-24 w-auto max-w-[min(100%,260px)] object-contain drop-shadow-sm sm:h-28"
                            src="/images/logo-grupo-bacar-horizontal.png"
                            alt="Grupo BACAR"
                        />
                        <p
                            className={`mt-2 text-xs font-medium uppercase tracking-[0.2em] ${
                                christmas
                                    ? 'text-amber-100 font-bold'
                                    : newYear
                                      ? 'text-[#f7e7b4] font-bold'
                                      : worldCup
                                      ? 'text-[#2B6CB0] font-bold'
                                      : 'text-slate-500'
                            }`}
                        >
                            Bacar OS
                        </p>
                        <h1
                            className={`mt-6 leading-tight sm:text-3xl ${
                                darkPanel
                                    ? 'text-2xl font-black text-white tracking-tight'
                                    : worldCup
                                      ? 'text-2xl font-black text-[#1A4F8A] tracking-tight'
                                      : 'text-2xl font-medium text-slate-900'
                            }`}
                        >
                            {inMfaStep
                                ? 'Verificación en dos pasos'
                                : darkPanel
                                  ? 'Bienvenido'
                                  : worldCup
                                    ? '¡Entrá con garra!'
                                    : 'Bienvenido'}
                        </h1>
                        <p
                            className={`mt-2 max-w-full text-sm font-medium leading-snug ${mutedClass}`}
                        >
                            {inMfaStep
                                ? mfaMode === 'recovery'
                                    ? 'Ingresá un código de respaldo (formato XXXXX-XXXXX).'
                                    : 'Ingresá el código de 6 números de tu app de autenticación.'
                                : darkPanel
                                  ? 'Ingresá con tu cuenta corporativa'
                                  : worldCup
                                    ? 'La Scaloneta te espera — ingresá con tu cuenta corporativa'
                                    : 'Ingresá con tu cuenta corporativa'}
                        </p>
                    </div>

                    <form className="mt-8 w-full space-y-6" onSubmit={handleSubmit} noValidate style={{ fontWeight: 500 }}>
                        {!inMfaStep ? (
                            <>
                                {passwordNotice ? (
                                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                                        {passwordNotice}
                                    </div>
                                ) : null}
                                <div className="space-y-5">
                                    <div>
                                        <label htmlFor="email-address" className={labelClass}>
                                            Correo electrónico
                                        </label>
                                        <input
                                            id="email-address"
                                            name="email"
                                            type="email"
                                            autoComplete="email"
                                            required
                                            className={inputClass}
                                            placeholder="nombre@empresa.com"
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            disabled={loading}
                                        />
                                    </div>
                                    <div>
                                        <label htmlFor="password" className={labelClass}>
                                            Contraseña
                                        </label>
                                        <input
                                            id="password"
                                            name="password"
                                            type="password"
                                            autoComplete="current-password"
                                            required
                                            className={inputClass}
                                            placeholder="••••••••"
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            disabled={loading}
                                        />
                                        <p className="mt-2 text-right">
                                            <Link to="/forgot-password" className={linkBtnClass}>
                                                ¿Olvidaste tu contraseña?
                                            </Link>
                                        </p>
                                    </div>
                                </div>

                                <button
                                    type="submit"
                                    className={submitButtonClass}
                                    disabled={loading}
                                    style={{ fontWeight: 700 }}
                                >
                                    {loading
                                        ? 'Iniciando sesión...'
                                        : darkPanel
                                          ? 'Ingresar'
                                          : worldCup
                                            ? '⚽ ¡Vamos, ingresar!'
                                            : 'Ingresar'}
                                </button>
                            </>
                        ) : (
                            <>
                                <div className="space-y-5">
                                    <div>
                                        <label htmlFor="mfa-code" className={labelClass}>
                                            {mfaMode === 'recovery' ? 'Código de respaldo' : 'Código'}
                                        </label>
                                        {mfaMode === 'totp' ? (
                                            <input
                                                ref={mfaInputRef}
                                                id="mfa-code"
                                                name="mfa-code"
                                                type="text"
                                                inputMode="numeric"
                                                autoComplete="one-time-code"
                                                pattern="[0-9]*"
                                                maxLength={6}
                                                required
                                                className={`${inputClass} tracking-[0.35em] text-center text-lg`}
                                                placeholder="000000"
                                                value={mfaCode}
                                                onChange={(e) => onTotpChange(e.target.value)}
                                                disabled={loading}
                                            />
                                        ) : (
                                            <input
                                                ref={mfaInputRef}
                                                id="mfa-code"
                                                name="mfa-code"
                                                type="text"
                                                autoComplete="one-time-code"
                                                required
                                                className={`${inputClass} font-mono tracking-wider text-center`}
                                                placeholder="XXXXX-XXXXX"
                                                value={mfaCode}
                                                onChange={(e) => onRecoveryChange(e.target.value)}
                                                disabled={loading}
                                            />
                                        )}
                                    </div>
                                    {mfaError ? (
                                        <p className="text-sm font-medium text-red-600" role="alert">
                                            {mfaError}
                                        </p>
                                    ) : null}
                                </div>

                                <button
                                    type="submit"
                                    className={submitButtonClass}
                                    disabled={
                                        loading ||
                                        (mfaMode === 'totp' ? mfaCode.length !== 6 : mfaCode.trim().length < 11)
                                    }
                                    style={{ fontWeight: 700 }}
                                >
                                    {loading ? 'Verificando…' : 'Verificar'}
                                </button>

                                <div className="flex flex-col items-center gap-3">
                                    {mfaMode === 'totp' ? (
                                        <button
                                            type="button"
                                            className={linkBtnClass}
                                            onClick={() => {
                                                setMfaMode('recovery');
                                                setMfaCode('');
                                                setMfaError(null);
                                            }}
                                            disabled={loading}
                                        >
                                            Usar un código de respaldo
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            className={linkBtnClass}
                                            onClick={() => {
                                                setMfaMode('totp');
                                                setMfaCode('');
                                                setMfaError(null);
                                            }}
                                            disabled={loading}
                                        >
                                            Usar código de la app
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className={`text-sm font-medium ${mutedClass} hover:underline`}
                                        onClick={() => backToPassword()}
                                        disabled={loading}
                                    >
                                        Volver
                                    </button>
                                </div>
                            </>
                        )}
                    </form>

                    {!inMfaStep ? (
                        <p className={`mt-8 text-center text-sm font-medium ${mutedClass}`}>
                            ¿No tenés cuenta?{' '}
                            <Link to="/register" className={registerLinkClass}>
                                Registrate aquí
                            </Link>
                        </p>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

export default LoginPage;
