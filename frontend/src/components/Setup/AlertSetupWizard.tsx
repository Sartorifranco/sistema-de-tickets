import React, { useCallback, useEffect, useState } from 'react';
import {
    Mail,
    Volume2,
    Bell,
    Monitor,
    CheckCircle2,
    AlertTriangle,
} from 'lucide-react';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { ApiResponseError } from '../../types';
import { isAxiosErrorTypeGuard } from '../../utils/typeGuards';
import { playAlertSound, unlockAudio } from '../../utils/alertSound';
import {
    getNotificationPermission,
    hasLocalPushSubscription,
    isBrowserPushUnavailable,
    isIosDevice,
    isPushSupported,
    subscribeUserToPush,
} from '../../utils/pushNotifications';

type WizardStep = 1 | 2 | 3 | 4 | 5;

interface SetupStatus {
    emailVerified: boolean;
    email?: string | null;
    pushDevices: number;
    requiresSetup: boolean;
}

interface DeviceSetupState {
    soundConfirmed: boolean;
    permissionConfirmed: boolean;
    pushConfirmed: boolean;
    wizardCompleted: boolean;
    /** El usuario eligió continuar sin Web Push en este dispositivo. */
    pushSkipped: boolean;
}

type BrowserKind = 'chrome' | 'edge' | 'other';

const TOTAL_STEPS = 5;

function deviceStorageKey(userId: number): string {
    return `alertSetupDevice:${userId}`;
}

function deferredSessionKey(userId: number): string {
    return `alertSetupDeferred:${userId}`;
}

function loadDeviceState(userId: number): DeviceSetupState {
    try {
        const raw = window.localStorage.getItem(deviceStorageKey(userId));
        if (!raw) {
            return {
                soundConfirmed: false,
                permissionConfirmed: false,
                pushConfirmed: false,
                wizardCompleted: false,
                pushSkipped: false,
            };
        }
        const parsed = JSON.parse(raw) as Partial<DeviceSetupState>;
        return {
            soundConfirmed: Boolean(parsed.soundConfirmed),
            permissionConfirmed: Boolean(parsed.permissionConfirmed),
            pushConfirmed: Boolean(parsed.pushConfirmed),
            wizardCompleted: Boolean(parsed.wizardCompleted),
            pushSkipped: Boolean(parsed.pushSkipped),
        };
    } catch {
        return {
            soundConfirmed: false,
            permissionConfirmed: false,
            pushConfirmed: false,
            wizardCompleted: false,
            pushSkipped: false,
        };
    }
}

function saveDeviceState(userId: number, state: DeviceSetupState): void {
    window.localStorage.setItem(deviceStorageKey(userId), JSON.stringify(state));
}

function isDeferredThisSession(userId: number): boolean {
    try {
        return window.sessionStorage.getItem(deferredSessionKey(userId)) === '1';
    } catch {
        return false;
    }
}

function deferForThisSession(userId: number): void {
    try {
        window.sessionStorage.setItem(deferredSessionKey(userId), '1');
    } catch {
        // sessionStorage puede fallar en modo privado; igual cerramos la UI.
    }
}

function detectBrowser(): BrowserKind {
    const ua = window.navigator.userAgent;
    if (/Edg\//.test(ua)) return 'edge';
    if (/Chrome\//.test(ua) && !/Edg\//.test(ua) && !/OPR\//.test(ua)) return 'chrome';
    return 'other';
}

function isMobileViewport(): boolean {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-width: 640px)').matches || isIosDevice();
}

function apiErrorMessage(err: unknown, fallback: string): string {
    if (isAxiosErrorTypeGuard(err)) {
        const data = err.response?.data as ApiResponseError | undefined;
        if (data?.message) return data.message;
    }
    if (err instanceof Error && err.message) return err.message;
    return fallback;
}

/** pushSkipped cuenta como pasos 3–4 hechos, salvo que el permiso pase a granted. */
function isPushEffectivelySkipped(
    device: DeviceSetupState,
    permission: NotificationPermission | 'unsupported'
): boolean {
    return Boolean(device.pushSkipped) && permission !== 'granted';
}

function resolveInitialStep(
    emailVerified: boolean,
    device: DeviceSetupState,
    permissionOk: boolean,
    hasLocalSub: boolean,
    permission: NotificationPermission | 'unsupported'
): WizardStep {
    if (!emailVerified) return 1;
    if (!device.soundConfirmed) return 2;
    if (isPushEffectivelySkipped(device, permission)) return 5;
    if (!permissionOk || !device.permissionConfirmed) return 3;
    if (!hasLocalSub || !device.pushConfirmed) return 4;
    return 5;
}

const AlertSetupWizard: React.FC = () => {
    const { user, isAuthenticated, logout } = useAuth();
    const [checking, setChecking] = useState(true);
    const [visible, setVisible] = useState(false);
    const [step, setStep] = useState<WizardStep>(1);
    const [emailVerified, setEmailVerified] = useState(false);
    const [device, setDevice] = useState<DeviceSetupState>({
        soundConfirmed: false,
        permissionConfirmed: false,
        pushConfirmed: false,
        wizardCompleted: false,
        pushSkipped: false,
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [smtpFailed, setSmtpFailed] = useState(false);

    const [code, setCode] = useState('');
    const [codeSent, setCodeSent] = useState(false);

    const [soundTried, setSoundTried] = useState(false);
    const [showSoundHelp, setShowSoundHelp] = useState(false);

    const [permission, setPermission] = useState(getNotificationPermission());
    const browser = detectBrowser();
    const pushUnavailable = isBrowserPushUnavailable();
    const mobile = isMobileViewport();
    const pushSkippedActive = isPushEffectivelySkipped(device, permission);

    const [pushTried, setPushTried] = useState(false);
    const [showPushHelp, setShowPushHelp] = useState(false);

    const updateDevice = useCallback(
        (patch: Partial<DeviceSetupState>) => {
            if (!user) return;
            setDevice((prev) => {
                const next = { ...prev, ...patch };
                saveDeviceState(user.id, next);
                return next;
            });
        },
        [user]
    );

    const evaluateAndShow = useCallback(async () => {
        if (!isAuthenticated || !user) {
            setVisible(false);
            setChecking(false);
            return;
        }

        if (user.role !== 'admin' && user.role !== 'agent') {
            setVisible(false);
            setChecking(false);
            return;
        }

        if (isDeferredThisSession(user.id)) {
            setVisible(false);
            setChecking(false);
            return;
        }

        setChecking(true);
        setError(null);

        try {
            const res = await api.get('/api/alert-setup/status');
            const status = (res.data?.data ?? res.data) as SetupStatus;

            if (!status.requiresSetup) {
                setVisible(false);
                setChecking(false);
                return;
            }

            const stored = loadDeviceState(user.id);
            const perm = getNotificationPermission();
            setPermission(perm);
            const permissionOk = perm === 'granted';
            const hasLocalSub = await hasLocalPushSubscription();

            let nextDevice = { ...stored };

            // Si el permiso pasó a granted, pushSkipped deja de aplicar (lógica normal).
            if (permissionOk) {
                if (nextDevice.pushSkipped) {
                    nextDevice = { ...nextDevice, pushSkipped: false };
                }
                if (!hasLocalSub) {
                    nextDevice = {
                        ...nextDevice,
                        pushConfirmed: false,
                        wizardCompleted: false,
                    };
                }
            } else if (!nextDevice.pushSkipped) {
                nextDevice = {
                    ...nextDevice,
                    permissionConfirmed: false,
                    pushConfirmed: false,
                    wizardCompleted: false,
                };
            }

            if (
                nextDevice.permissionConfirmed !== stored.permissionConfirmed ||
                nextDevice.pushConfirmed !== stored.pushConfirmed ||
                nextDevice.wizardCompleted !== stored.wizardCompleted ||
                nextDevice.pushSkipped !== stored.pushSkipped
            ) {
                saveDeviceState(user.id, nextDevice);
            }

            setDevice(nextDevice);
            setEmailVerified(Boolean(status.emailVerified));

            const skipped = isPushEffectivelySkipped(nextDevice, perm);
            const allDone =
                Boolean(status.emailVerified) &&
                nextDevice.soundConfirmed &&
                nextDevice.wizardCompleted &&
                (skipped ||
                    (permissionOk &&
                        nextDevice.permissionConfirmed &&
                        hasLocalSub &&
                        nextDevice.pushConfirmed));

            if (allDone) {
                setVisible(false);
            } else {
                setStep(
                    resolveInitialStep(
                        Boolean(status.emailVerified),
                        nextDevice,
                        permissionOk,
                        hasLocalSub,
                        perm
                    )
                );
                setVisible(true);
            }
        } catch (err) {
            console.error('[AlertSetupWizard] setup-status:', err);
            setVisible(false);
        } finally {
            setChecking(false);
        }
    }, [isAuthenticated, user]);

    useEffect(() => {
        evaluateAndShow();
    }, [evaluateAndShow]);

    useEffect(() => {
        if (!visible) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [visible]);

    const handleDeferLater = () => {
        if (!user) return;
        deferForThisSession(user.id);
        setVisible(false);
    };

    const handleSkipPush = () => {
        updateDevice({
            pushSkipped: true,
            permissionConfirmed: true,
            pushConfirmed: true,
        });
        setError(null);
        setInfo(null);
        setShowPushHelp(false);
        setStep(5);
    };

    const handleSendCode = async () => {
        setBusy(true);
        setError(null);
        setInfo(null);
        setSmtpFailed(false);
        try {
            await api.post('/api/alert-setup/email/send-code');
            setCodeSent(true);
            setInfo('Te enviamos un código de 6 dígitos. Revisá tu bandeja (y spam).');
        } catch (err) {
            const status = isAxiosErrorTypeGuard(err) ? err.response?.status : undefined;
            if (status === 503) setSmtpFailed(true);
            setError(apiErrorMessage(err, 'No se pudo enviar el código.'));
        } finally {
            setBusy(false);
        }
    };

    const handleVerifyCode = async () => {
        setBusy(true);
        setError(null);
        setInfo(null);
        try {
            await api.post('/api/alert-setup/email/verify', { code: code.trim() });
            setEmailVerified(true);
            setInfo('Correo verificado.');
            setStep(2);
        } catch (err) {
            setError(apiErrorMessage(err, 'No se pudo verificar el código.'));
        } finally {
            setBusy(false);
        }
    };

    const handlePlaySound = () => {
        setError(null);
        setShowSoundHelp(false);
        unlockAudio();
        playAlertSound('ticket');
        setSoundTried(true);
    };

    const confirmSoundYes = () => {
        updateDevice({ soundConfirmed: true });
        setShowSoundHelp(false);
        setStep(3);
    };

    const confirmSoundNo = () => {
        setShowSoundHelp(true);
    };

    const handleAllowNotifications = async () => {
        setBusy(true);
        setError(null);
        setInfo(null);
        try {
            if (!isPushSupported()) {
                setError('Este navegador no soporta notificaciones push. Usá Chrome o Edge.');
                setPermission(getNotificationPermission());
                return;
            }
            await subscribeUserToPush();
            const perm = getNotificationPermission();
            setPermission(perm);
            if (perm === 'granted') {
                updateDevice({
                    permissionConfirmed: true,
                    pushSkipped: false,
                });
                setInfo('Permiso concedido y dispositivo registrado.');
                setStep(4);
            } else if (perm === 'denied') {
                updateDevice({ permissionConfirmed: false, pushConfirmed: false, wizardCompleted: false });
                setError('El permiso quedó denegado. Seguí las instrucciones para habilitarlo.');
            } else {
                setError('Todavía no se concedió el permiso. Intentá de nuevo.');
            }
        } catch (err) {
            const perm = getNotificationPermission();
            setPermission(perm);
            if (perm === 'denied') {
                updateDevice({ permissionConfirmed: false, pushConfirmed: false, wizardCompleted: false });
            }
            setError(apiErrorMessage(err, 'No se pudo activar las notificaciones.'));
        } finally {
            setBusy(false);
        }
    };

    const handleTestPush = async () => {
        setBusy(true);
        setError(null);
        setInfo(null);
        setShowPushHelp(false);
        try {
            // Siempre se vuelve a registrar: así el servidor tiene la suscripción vigente
            // y activa push_enabled aunque el usuario lo hubiera apagado antes.
            await subscribeUserToPush();
            await api.post('/api/notifications/test');
            setPushTried(true);
            setInfo('Notificación de prueba enviada. Mirá abajo a la derecha en Windows.');
        } catch (err) {
            setError(apiErrorMessage(err, 'No se pudo enviar la notificación de prueba.'));
            setShowPushHelp(true);
        } finally {
            setBusy(false);
        }
    };

    const confirmPushYes = () => {
        updateDevice({ pushConfirmed: true, pushSkipped: false });
        setShowPushHelp(false);
        setStep(5);
    };

    const confirmPushNo = () => {
        setShowPushHelp(true);
    };

    const handleFinish = async () => {
        setBusy(true);
        setError(null);
        try {
            if (!isPushEffectivelySkipped(device, permission)) {
                await api.put('/api/users/me/notification-preferences', { push_enabled: true });
            }
        } catch (err) {
            console.warn('[AlertSetupWizard] no se pudo activar push_enabled:', err);
        }
        updateDevice({ wizardCompleted: true });
        setBusy(false);
        setVisible(false);
    };

    if (checking || !visible) {
        return null;
    }

    const progressPct = (step / TOTAL_STEPS) * 100;

    const stepMeta: Record<
        WizardStep,
        { title: string; subtitle: string; Icon: typeof Mail; iconBg: string; iconColor: string }
    > = {
        1: {
            title: 'Verificá tu correo',
            subtitle: 'Necesitamos confirmar que las alertas te llegan al mail correcto.',
            Icon: Mail,
            iconBg: 'bg-red-50',
            iconColor: 'text-red-600',
        },
        2: {
            title: 'Probá el sonido',
            subtitle: 'Las alertas en el sistema también suenan en esta pestaña.',
            Icon: Volume2,
            iconBg: 'bg-amber-50',
            iconColor: 'text-amber-600',
        },
        3: {
            title: pushUnavailable ? 'Notificaciones del navegador' : 'Permiso del navegador',
            subtitle: pushUnavailable
                ? 'En este dispositivo las alertas llegan por correo y dentro del sistema.'
                : 'Sin este permiso, Windows no puede mostrar notificaciones.',
            Icon: Bell,
            iconBg: 'bg-blue-50',
            iconColor: 'text-blue-600',
        },
        4: {
            title: 'Notificación de Windows',
            subtitle: 'Confirmá que te llega la alerta nativa abajo a la derecha.',
            Icon: Monitor,
            iconBg: 'bg-indigo-50',
            iconColor: 'text-indigo-600',
        },
        5: {
            title: 'Listo',
            subtitle: pushSkippedActive
                ? 'En este dispositivo las alertas llegan por correo y dentro del sistema.'
                : 'Tu cuenta y este navegador están preparados para recibir alertas.',
            Icon: CheckCircle2,
            iconBg: 'bg-green-50',
            iconColor: 'text-green-600',
        },
    };

    const meta = stepMeta[step];
    const StepIcon = meta.Icon;

    const deferLink = step !== 5 && (
        <div className="mt-4 text-center">
            <button
                type="button"
                onClick={handleDeferLater}
                className="text-xs text-gray-400 hover:text-gray-600 underline underline-offset-2"
            >
                Configurar más tarde
            </button>
        </div>
    );

    const skipPushLink = (
        <div className="text-center">
            <button
                type="button"
                onClick={handleSkipPush}
                className="text-xs text-gray-500 hover:text-gray-700 underline underline-offset-2"
            >
                Seguir sin notificaciones en esta computadora
            </button>
        </div>
    );

    return (
        <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="alert-setup-title"
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div
                className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[min(92vh,100dvh)] overflow-y-auto overscroll-contain"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-4 sm:px-6 pt-5 pb-3 border-b border-gray-100 sticky top-0 bg-white z-10">
                    <div className="flex items-center justify-between mb-3 gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Paso {step} de {TOTAL_STEPS}
                        </p>
                        <p className="text-xs text-gray-400 shrink-0">Configuración obligatoria</p>
                    </div>
                    <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-red-600 rounded-full transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                        />
                    </div>
                </div>

                <div className="px-4 sm:px-6 py-5 sm:py-6">
                    <div
                        className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${meta.iconBg} ${meta.iconColor} mb-4`}
                    >
                        <StepIcon className="h-7 w-7" />
                    </div>

                    <h2 id="alert-setup-title" className="text-xl font-bold text-gray-900 text-center">
                        {meta.title}
                    </h2>
                    <p className="mt-2 text-sm text-gray-500 text-center">{meta.subtitle}</p>

                    {(error || info) && (
                        <div
                            className={`mt-4 rounded-lg px-3 py-2 text-sm ${
                                error
                                    ? 'bg-red-50 text-red-700 border border-red-100'
                                    : 'bg-green-50 text-green-700 border border-green-100'
                            }`}
                        >
                            {error || info}
                            {smtpFailed && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={handleSendCode}
                                    className="mt-3 w-full rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-2 text-sm transition"
                                >
                                    {busy ? 'Reintentando…' : 'Reintentar envío'}
                                </button>
                            )}
                        </div>
                    )}

                    {step === 1 && (
                        <div className="mt-6 space-y-4">
                            <div className="rounded-lg bg-gray-50 border border-gray-100 px-4 py-3">
                                <p className="text-xs text-gray-500 mb-1">Correo de tu perfil</p>
                                <p className="text-sm font-semibold text-gray-800 break-all">
                                    {user?.email || '—'}
                                </p>
                            </div>
                            <p className="text-xs text-gray-500">
                                Si el correo está mal, pedile el cambio a un administrador. No podés
                                editarlo acá.
                            </p>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleSendCode}
                                className="w-full rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-2.5 text-sm transition"
                            >
                                {busy ? 'Enviando…' : codeSent || smtpFailed ? 'Reenviar código' : 'Enviarme código'}
                            </button>
                            {(codeSent || code) && (
                                <div className="space-y-2">
                                    <label
                                        htmlFor="alert-setup-code"
                                        className="block text-sm font-medium text-gray-700"
                                    >
                                        Código de 6 dígitos
                                    </label>
                                    <input
                                        id="alert-setup-code"
                                        type="text"
                                        inputMode="numeric"
                                        autoComplete="one-time-code"
                                        maxLength={6}
                                        value={code}
                                        onChange={(e) =>
                                            setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                                        }
                                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-red-500"
                                        placeholder="000000"
                                    />
                                    <button
                                        type="button"
                                        disabled={busy || code.trim().length !== 6}
                                        onClick={handleVerifyCode}
                                        className="w-full rounded-lg bg-gray-800 hover:bg-gray-900 disabled:opacity-60 text-white font-semibold py-2.5 text-sm transition"
                                    >
                                        Verificar código
                                    </button>
                                </div>
                            )}
                            {emailVerified && (
                                <button
                                    type="button"
                                    onClick={() => setStep(2)}
                                    className="w-full rounded-lg border border-gray-300 text-gray-700 font-semibold py-2.5 text-sm hover:bg-gray-50"
                                >
                                    Continuar
                                </button>
                            )}
                            {deferLink}
                        </div>
                    )}

                    {step === 2 && (
                        <div className="mt-6 space-y-4">
                            <button
                                type="button"
                                onClick={handlePlaySound}
                                className="w-full rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 text-sm transition"
                            >
                                Probar sonido
                            </button>
                            {soundTried && (
                                <div className="rounded-lg border border-gray-200 p-4 space-y-3">
                                    <p className="text-sm font-medium text-gray-800 text-center">
                                        ¿Lo escuchaste?
                                    </p>
                                    <div className="flex flex-col sm:flex-row gap-3">
                                        <button
                                            type="button"
                                            onClick={confirmSoundYes}
                                            className="w-full sm:flex-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold py-2 text-sm"
                                        >
                                            Sí
                                        </button>
                                        <button
                                            type="button"
                                            onClick={confirmSoundNo}
                                            className="w-full sm:flex-1 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold py-2 text-sm"
                                        >
                                            No
                                        </button>
                                    </div>
                                </div>
                            )}
                            {showSoundHelp && (
                                <div className="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-900 space-y-2">
                                    <div className="flex items-start gap-2">
                                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                                        <p className="font-semibold">No se escucha el sonido</p>
                                    </div>
                                    <ul className="list-disc pl-5 space-y-1 text-amber-800">
                                        <li>Subí el volumen del dispositivo y desactivá el silencio.</li>
                                        <li>
                                            En el navegador, hacé clic en el candado de la barra de
                                            dirección → Configuración del sitio → Sonido → Permitir.
                                        </li>
                                        <li>Volvé a pulsar &quot;Probar sonido&quot;.</li>
                                    </ul>
                                </div>
                            )}
                            {mobile && soundTried && (
                                <button
                                    type="button"
                                    onClick={confirmSoundYes}
                                    className="w-full rounded-lg border border-gray-300 text-gray-700 font-semibold py-2.5 text-sm hover:bg-gray-50"
                                >
                                    No escuché nada, seguir
                                </button>
                            )}
                            {deferLink}
                        </div>
                    )}

                    {step === 3 && (
                        <div className="mt-6 space-y-4">
                            {pushUnavailable ? (
                                <>
                                    <div className="rounded-lg bg-blue-50 border border-blue-100 px-4 py-3 text-sm text-blue-900 space-y-2">
                                        <p>
                                            Este dispositivo no permite notificaciones del navegador.
                                            Las alertas te van a llegar por correo y dentro del sistema.
                                        </p>
                                        {permission === 'denied' && !mobile && (
                                            <p className="text-blue-800">
                                                Para habilitarlas en Chrome o Edge: candado de la barra
                                                de direcciones → Notificaciones → Permitir. Después
                                                recargá la página.
                                            </p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleSkipPush}
                                        className="w-full rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 text-sm transition"
                                    >
                                        Continuar sin notificaciones
                                    </button>
                                </>
                            ) : (
                                <>
                                    {browser === 'other' && (
                                        <div className="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-900">
                                            Este navegador no está recomendado. Usá{' '}
                                            <strong>Google Chrome</strong> o{' '}
                                            <strong>Microsoft Edge</strong> para que las notificaciones
                                            de Windows funcionen bien.
                                        </div>
                                    )}
                                    <p className="text-sm text-gray-600 text-center">
                                        Estado actual:{' '}
                                        <span className="font-semibold">
                                            {permission === 'granted'
                                                ? 'Permitido'
                                                : permission === 'denied'
                                                  ? 'Bloqueado'
                                                  : permission === 'unsupported'
                                                    ? 'No soportado'
                                                    : 'Sin decidir'}
                                        </span>
                                    </p>
                                    {permission !== 'denied' && (
                                        <button
                                            type="button"
                                            disabled={busy || browser === 'other' || permission === 'unsupported'}
                                            onClick={handleAllowNotifications}
                                            className="w-full rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-2.5 text-sm transition"
                                        >
                                            {busy ? 'Solicitando…' : 'Permitir notificaciones'}
                                        </button>
                                    )}
                                    {permission === 'denied' && (
                                        <div className="rounded-lg bg-red-50 border border-red-100 px-4 py-3 text-sm text-red-900 space-y-2">
                                            <p className="font-semibold">El permiso quedó bloqueado</p>
                                            <ol className="list-decimal pl-5 space-y-1">
                                                <li>
                                                    Hacé clic en el candado (o el ícono de información) a
                                                    la izquierda de la barra de dirección.
                                                </li>
                                                <li>
                                                    Buscá <strong>Notificaciones</strong> y elegí{' '}
                                                    <strong>Permitir</strong>.
                                                </li>
                                                <li>Recargá esta página y volvé a intentar.</li>
                                            </ol>
                                            <p className="text-xs text-red-700 pt-1">
                                                {browser === 'edge'
                                                    ? 'Instrucciones para Microsoft Edge.'
                                                    : browser === 'chrome'
                                                      ? 'Instrucciones para Google Chrome.'
                                                      : 'En Chrome o Edge el camino es el mismo: candado → Notificaciones → Permitir.'}
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => window.location.reload()}
                                                className="w-full mt-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-800 font-semibold py-2 text-sm"
                                            >
                                                Ya lo cambié — recargar
                                            </button>
                                        </div>
                                    )}
                                    {permission === 'granted' && device.permissionConfirmed && (
                                        <button
                                            type="button"
                                            onClick={() => setStep(4)}
                                            className="w-full rounded-lg border border-gray-300 text-gray-700 font-semibold py-2.5 text-sm hover:bg-gray-50"
                                        >
                                            Continuar
                                        </button>
                                    )}
                                    {!mobile && skipPushLink}
                                </>
                            )}
                            {deferLink}
                        </div>
                    )}

                    {step === 4 && (
                        <div className="mt-6 space-y-4">
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleTestPush}
                                className="w-full rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-2.5 text-sm transition"
                            >
                                {busy ? 'Enviando…' : 'Enviar notificación de prueba'}
                            </button>
                            {pushTried && (
                                <div className="rounded-lg border border-gray-200 p-4 space-y-3">
                                    <p className="text-sm font-medium text-gray-800 text-center">
                                        ¿Te apareció abajo a la derecha?
                                    </p>
                                    <div className="flex flex-col sm:flex-row gap-3">
                                        <button
                                            type="button"
                                            onClick={confirmPushYes}
                                            className="w-full sm:flex-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold py-2 text-sm"
                                        >
                                            Sí
                                        </button>
                                        <button
                                            type="button"
                                            onClick={confirmPushNo}
                                            className="w-full sm:flex-1 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold py-2 text-sm"
                                        >
                                            No
                                        </button>
                                    </div>
                                </div>
                            )}
                            {showPushHelp && (
                                <div className="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-900 space-y-2">
                                    <div className="flex items-start gap-2">
                                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                                        <p className="font-semibold">No llegó la notificación de Windows</p>
                                    </div>
                                    <ol className="list-decimal pl-5 space-y-1 text-amber-800">
                                        <li>
                                            Configuración de Windows → Sistema → Notificaciones →
                                            activá las de{' '}
                                            {browser === 'edge' ? 'Microsoft Edge' : 'Google Chrome'}.
                                        </li>
                                        <li>Desactivá &quot;No molestar&quot; (o Modo de concentración).</li>
                                        <li>
                                            En el navegador, abrí{' '}
                                            <code className="bg-amber-100 px-1 rounded text-xs break-all">
                                                {browser === 'edge'
                                                    ? 'edge://settings/system'
                                                    : 'chrome://settings/system'}
                                            </code>{' '}
                                            y activá &quot;Seguir ejecutando aplicaciones en segundo
                                            plano al cerrar&quot;.
                                        </li>
                                        <li>Volvé a enviar la notificación de prueba.</li>
                                    </ol>
                                </div>
                            )}
                            {!mobile && skipPushLink}
                            {deferLink}
                        </div>
                    )}

                    {step === 5 && (
                        <div className="mt-6 space-y-4">
                            {pushSkippedActive ? (
                                <p className="text-sm text-gray-600 text-center">
                                    Listo. En este dispositivo las alertas llegan por correo y dentro
                                    del sistema.
                                </p>
                            ) : (
                                <ul className="space-y-2 text-sm text-gray-700">
                                    <li className="flex items-center gap-2">
                                        <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                                        Correo verificado
                                    </li>
                                    <li className="flex items-center gap-2">
                                        <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                                        Sonido de alertas confirmado
                                    </li>
                                    <li className="flex items-center gap-2">
                                        <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                                        Permiso del navegador concedido
                                    </li>
                                    <li className="flex items-center gap-2">
                                        <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                                        Notificación de Windows recibida
                                    </li>
                                </ul>
                            )}
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleFinish}
                                className="w-full rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-3 text-sm transition shadow-sm"
                            >
                                {busy ? 'Guardando…' : 'Empezar a usar el sistema'}
                            </button>
                        </div>
                    )}
                    {/* Salida para quien no puede completar el asistente en este equipo (otro navegador, sin correo). */}
                    <div className="mt-5 pt-4 border-t border-gray-100 text-center">
                        <button
                            type="button"
                            onClick={logout}
                            className="text-xs text-gray-500 hover:text-gray-800 underline"
                        >
                            Cerrar sesión
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default AlertSetupWizard;
