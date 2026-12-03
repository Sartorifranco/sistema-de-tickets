import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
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
import { isWorldCupThemeActive } from '../config/worldCupTheme';
import { isChristmasThemeActive } from '../config/christmasTheme';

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

const LoginPage: React.FC = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const { login, user } = useAuth();
    const { addNotification } = useNotification();
    const navigate = useNavigate();
    const location = useLocation();
    const christmas = isChristmasThemeActive();
    const worldCup = !christmas && isWorldCupThemeActive();
    const requestedPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;

    useEffect(() => {
        if (user) {
            const backToFieldApp = requestedPath === '/mobile' || requestedPath === '/depositarios';
            navigate(backToFieldApp ? '/mobile' : getDefaultPathForUser(user), { replace: true });
        }
    }, [user, navigate, requestedPath]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const success = await login({ email: email.trim(), password });
            if (success) {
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

    const urbanist = { fontFamily: "'Urbanist', ui-sans-serif, system-ui, sans-serif", fontWeight: 500 as const };
    const inputClass = `${clInput} !font-medium w-full rounded-xl text-slate-900 placeholder:text-slate-400 ${
        christmas ? 'xmas-input' : worldCup ? 'wc-input-argentina' : 'border-gray-200'
    }`;
    const loginPanelClass = christmas ? getChristmasLoginPanelClass() : getWorldCupLoginPanelClass();
    const submitButtonClass = christmas
        ? getChristmasSubmitButtonClass(loading)
        : getWorldCupSubmitButtonClass(loading);
    const registerLinkClass = christmas ? getChristmasRegisterLinkClass() : getWorldCupRegisterLinkClass();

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
                {christmas ? <ChristmasLoginPanelFestive /> : <WorldCupLoginPanelFestive />}

                <div className="relative z-10 flex w-full max-w-full flex-col font-medium">
                    {christmas ? <ChristmasLoginHero /> : <WorldCupLoginHero />}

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
                                    : worldCup
                                      ? 'text-[#2B6CB0] font-bold'
                                      : 'text-slate-500'
                            }`}
                        >
                            Bacar OS
                        </p>
                        <h1
                            className={`mt-6 leading-tight sm:text-3xl ${
                                christmas
                                    ? 'text-2xl font-black text-white tracking-tight'
                                    : worldCup
                                      ? 'text-2xl font-black text-[#1A4F8A] tracking-tight'
                                      : 'text-2xl font-medium text-slate-900'
                            }`}
                        >
                            {christmas ? 'Bienvenido' : worldCup ? '¡Entrá con garra!' : 'Bienvenido'}
                        </h1>
                        <p
                            className={`mt-2 max-w-full text-sm font-medium leading-snug ${
                                christmas ? 'text-slate-300' : 'text-slate-600'
                            }`}
                        >
                            {christmas
                                ? 'Ingresá con tu cuenta corporativa'
                                : worldCup
                                  ? 'La Scaloneta te espera — ingresá con tu cuenta corporativa'
                                  : 'Ingresá con tu cuenta corporativa'}
                        </p>
                    </div>

                    <form className="mt-8 w-full space-y-6" onSubmit={handleSubmit} noValidate style={{ fontWeight: 500 }}>
                        <div className="space-y-5">
                            <div>
                                <label
                                    htmlFor="email-address"
                                    className={`mb-1.5 block text-sm font-medium ${christmas ? 'text-slate-100' : 'text-slate-900'}`}
                                >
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
                                <label
                                    htmlFor="password"
                                    className={`mb-1.5 block text-sm font-medium ${christmas ? 'text-slate-100' : 'text-slate-900'}`}
                                >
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
                                : christmas
                                  ? 'Ingresar'
                                  : worldCup
                                    ? '⚽ ¡Vamos, ingresar!'
                                    : 'Ingresar'}
                        </button>
                    </form>

                    <p className={`mt-8 text-center text-sm font-medium ${christmas ? 'text-slate-300' : 'text-slate-600'}`}>
                        ¿No tenés cuenta?{' '}
                        <Link to="/register" className={registerLinkClass}>
                            Registrate aquí
                        </Link>
                    </p>
                </div>
            </div>
        </div>
    );
};

export default LoginPage;
