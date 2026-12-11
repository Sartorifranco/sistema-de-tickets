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
}

type BrowserKind = 'chrome' | 'edge' | 'other';

const TOTAL_STEPS = 5;

function deviceStorageKey(userId: number): string {
    return `alertSetupDevice:${userId}`;
}

function loadDeviceState(userId: number): DeviceSetupState {
    try {
        const raw = localStorage.getItem(deviceStorageKey(userId));
        if (!raw) {
            return {
                soundConfirmed: false,
                permissionConfirmed: false,
                pushConfirmed: false,
                wizardCompleted: false,
            };
        }
        const parsed = JSON.parse(raw) as Partial<DeviceSetupState>;
        return {
            soundConfirmed: Boolean(parsed.soundConfirmed),
            permissionConfirmed: Boolean(parsed.permissionConfirmed),
            pushConfirmed: Boolean(parsed.pushConfirmed),
            wizardCompleted: Boolean(parsed.wizardCompleted),
        };
    } catch {
        return {
            soundConfirmed: false,
            permissionConfirmed: false,
            pushConfirmed: false,
            wizardCompleted: false,
        };
    }
}

function saveDeviceState(userId: number, state: DeviceSetupState): void {
    localStorage.setItem(deviceStorageKey(userId), JSON.stringify(state));
}

function detectBrowser(): BrowserKind {
    const ua = navigator.userAgent;
    if (/Edg\//.test(ua)) return 'edge';
    if (/Chrome\//.test(ua) && !/Edg\//.test(ua) && !/OPR\//.test(ua)) return 'chrome';
    return 'other';
}

function apiErrorMessage(err: unknown, fallback: string): string {
    if (isAxiosErrorTypeGuard(err)) {
        const data = err.response?.data as ApiResponseError | undefined;
        if (data?.message) return data.message;
    }
    if (err instanceof Error && err.message) return err.message;
    return fallback;
}

function resolveInitialStep(
    emailVerified: boolean,
    device: DeviceSetupState,
    permissionOk: boolean,
    hasLocalSub: boolean
): WizardStep {
    if (!emailVerified) return 1;
    if (!device.soundConfirmed) return 2;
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
            if (!permissionOk) {
                nextDevice = {
                    ...nextDevice,
                    permissionConfirmed: false,
                    pushConfirmed: false,
                    wizardCompleted: false,
                };
            } else if (!hasLocalSub) {
                nextDevice = {
                    ...nextDevice,
                    pushConfirmed: false,
                    wizardCompleted: false,
                };
            }

            if (
                nextDevice.permissionConfirmed !== stored.permissionConfirmed ||
                nextDevice.pushConfirmed !== stored.pushConfirmed ||
                nextDevice.wizardCompleted !== stored.wizardCompleted
            ) {
                saveDeviceState(user.id, nextDevice);
            }

            setDevice(nextDevice);
            setEmailVerified(Boolean(status.emailVerified));

            const allDone =
                Boolean(status.emailVerified) &&
                nextDevice.soundConfirmed &&
                permissionOk &&
                nextDevice.permissionConfirmed &&
                hasLocalSub &&
                nextDevice.pushConfirmed &&
                nextDevice.wizardCompleted;

            if (allDone) {
                setVisible(false);
            } else {
                setStep(
                    resolveInitialStep(
                        Boolean(status.emailVerified),
                        nextDevice,
                        permissionOk,
                        hasLocalSub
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
                updateDevice({ permissionConfirmed: true });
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
        updateDevice({ pushConfirmed: true });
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
            await api.put('/api/users/me/notification-preferences', { push_enabled: true });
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
            title: 'Permiso del navegador',
            subtitle: 'Sin este permiso, Windows no puede mostrar notificaciones.',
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
            subtitle: 'Tu cuenta y este navegador están preparados para recibir alertas.',
            Icon: CheckCircle2,
            iconBg: 'bg-green-50',
            iconColor: 'text-green-600',
        },
    };

    const meta = stepMeta[step];
    const StepIcon = meta.Icon;

    return (
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="alert-setup-title"
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div
                className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-6 pt-5 pb-3 border-b border-gray-100">
                    <div className="flex items-center justify-between mb-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Paso {step} de {TOTAL_STEPS}
                        </p>
                        <p className="text-xs text-gray-400">Configuración obligatoria</p>
                    </div>
                    <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-red-600 rounded-full transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                        />
                    </div>
                </div>

                <div className="px-6 py-6">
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
                                    <div className="flex gap-3">
                                        <button
                                            type="button"
                                            onClick={confirmSoundYes}
                                            className="flex-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold py-2 text-sm"
                                        >
                                            Sí
                                        </button>
                                        <button
                                            type="button"
                                            onClick={confirmSoundNo}
                                            className="flex-1 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold py-2 text-sm"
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
                                        <li>Subí el volumen de Windows y desactivá el silencio.</li>
                                        <li>
                                            En el navegador, hacé clic en el candado de la barra de
                                            dirección → Configuración del sitio → Sonido → Permitir.
                                        </li>
                                        <li>Volvé a pulsar &quot;Probar sonido&quot;.</li>
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}

                    {step === 3 && (
                        <div className="mt-6 space-y-4">
                            {browser === 'other' && (
                                <div className="rounded-lg bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-900">
                                    Este navegador no está recomendado. Usá{' '}
                                    <strong>Google Chrome</strong> o <strong>Microsoft Edge</strong>{' '}
                                    para que las notificaciones de Windows funcionen bien.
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
                                            Hacé clic en el candado (o el ícono de información) a la
                                            izquierda de la barra de dirección.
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
                                    <div className="flex gap-3">
                                        <button
                                            type="button"
                                            onClick={confirmPushYes}
                                            className="flex-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold py-2 text-sm"
                                        >
                                            Sí
                                        </button>
                                        <button
                                            type="button"
                                            onClick={confirmPushNo}
                                            className="flex-1 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-800 font-semibold py-2 text-sm"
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
                                            <code className="bg-amber-100 px-1 rounded text-xs">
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
                        </div>
                    )}

                    {step === 5 && (
                        <div className="mt-6 space-y-4">
                            <ul className="space-y-2 text-sm text-gray-700">
                                <li className="flex items-center gap-2">
                                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                                    Correo verificado
                                </li>
                                <li className="flex items-center gap-2">
                                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                                    Sonido de alertas confirmado
                                </li>
                                <li className="flex items-center gap-2">
                                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                                    Permiso del navegador concedido
                                </li>
                                <li className="flex items-center gap-2">
                                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                                    Notificación de Windows recibida
                                </li>
                            </ul>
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
