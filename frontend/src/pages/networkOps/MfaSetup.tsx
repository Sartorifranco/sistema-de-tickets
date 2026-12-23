import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, Shield } from 'lucide-react';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { ApiResponseError, User } from '../../types';
import { isAxiosErrorTypeGuard } from '../../utils/typeGuards';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    clInput,
    errorBox,
    pageInner,
    pageShell,
    pageSubtitle,
    pageTitle,
} from './ui';

type Step = 1 | 2 | 3;

interface SetupResponse {
    otpauthUrl?: string;
    qrDataUrl?: string;
    secret?: string;
}

interface EnableResponse {
    token: string;
    refreshToken?: string;
    user: User;
    recoveryCodes: string[];
}

function formatSecretGroups(secret: string): string {
    const clean = secret.replace(/\s+/g, '');
    return clean.replace(/(.{4})/g, '$1 ').trim();
}

function apiMessage(err: unknown, fallback: string): string {
    if (isAxiosErrorTypeGuard(err)) {
        return (err.response?.data as ApiResponseError)?.message || fallback;
    }
    if (err instanceof Error) return err.message;
    return fallback;
}

interface MfaSetupProps {
    onFinished: () => void;
}

const MfaSetup: React.FC<MfaSetupProps> = ({ onFinished }) => {
    const { applySession } = useAuth();
    const [step, setStep] = useState<Step>(1);
    const [password, setPassword] = useState('');
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [secret, setSecret] = useState<string | null>(null);
    const [totpCode, setTotpCode] = useState('');
    const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
    const [enableTokens, setEnableTokens] = useState<{
        token: string;
        refreshToken?: string;
        user: User;
    } | null>(null);
    const [savedConfirm, setSavedConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const codeRef = useRef<HTMLInputElement>(null);
    const enablingRef = useRef(false);

    useEffect(() => {
        if (step === 2) codeRef.current?.focus();
    }, [step]);

    const clearSensitive = () => {
        setQrDataUrl(null);
        setSecret(null);
        setRecoveryCodes(null);
        setEnableTokens(null);
        setPassword('');
        setTotpCode('');
    };

    const handleSetup = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!password || busy) return;
        setBusy(true);
        setError(null);
        try {
            const { data } = await api.post<SetupResponse>('/api/auth/mfa/setup', { password });
            if (!data?.qrDataUrl || !data?.secret) {
                throw new Error('Respuesta de setup incompleta.');
            }
            setQrDataUrl(data.qrDataUrl);
            setSecret(data.secret);
            setStep(2);
        } catch (err: unknown) {
            setError(apiMessage(err, 'No se pudo iniciar el alta de doble factor.'));
        } finally {
            setBusy(false);
        }
    };

    const handleEnable = async (codeRaw: string) => {
        if (enablingRef.current) return;
        const code = codeRaw.replace(/\D/g, '').slice(0, 6);
        if (code.length !== 6) return;

        enablingRef.current = true;
        setBusy(true);
        setError(null);
        try {
            const { data } = await api.post<EnableResponse>('/api/auth/mfa/enable', { code });
            if (!data?.token || !data?.user || !Array.isArray(data.recoveryCodes)) {
                throw new Error('Respuesta de activación incompleta.');
            }
            setEnableTokens({
                token: data.token,
                refreshToken: data.refreshToken,
                user: data.user,
            });
            setRecoveryCodes(data.recoveryCodes);
            setQrDataUrl(null);
            setSecret(null);
            setTotpCode('');
            setStep(3);
        } catch (err: unknown) {
            const codeErr = isAxiosErrorTypeGuard(err)
                ? (err.response?.data as ApiResponseError)?.code
                : undefined;
            if (codeErr === 'MFA_INVALID_CODE') {
                setError('Código incorrecto.');
                setTotpCode('');
                requestAnimationFrame(() => codeRef.current?.focus());
            } else {
                setError(apiMessage(err, 'No se pudo activar el doble factor.'));
                setTotpCode('');
            }
        } finally {
            enablingRef.current = false;
            setBusy(false);
        }
    };

    const onTotpChange = (value: string) => {
        const digits = value.replace(/\D/g, '').slice(0, 6);
        setTotpCode(digits);
        setError(null);
        if (digits.length === 6) void handleEnable(digits);
    };

    const copyText = async (text: string, okMsg: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setError(null);
            const el = document.getElementById('mfa-copy-hint');
            if (el) el.textContent = okMsg;
        } catch {
            setError('No se pudo copiar al portapapeles.');
        }
    };

    const downloadRecoveryTxt = () => {
        if (!recoveryCodes?.length) return;
        const fecha = new Date().toLocaleString('es-AR');
        const body = [
            'Códigos de respaldo — Bacar OS (doble factor)',
            `Generados: ${fecha}`,
            '',
            'Cada código sirve una sola vez. Guardalos en un lugar seguro.',
            '',
            ...recoveryCodes,
            '',
        ].join('\n');
        const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'codigos-respaldo-tickets.txt';
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleFinish = () => {
        if (!enableTokens || !savedConfirm) return;
        applySession(enableTokens.token, enableTokens.refreshToken, enableTokens.user);
        clearSensitive();
        onFinished();
    };

    return (
        <div className={pageShell}>
            <div className={`${pageInner} max-w-xl`}>
                <div className="mb-6">
                    <h1 className={`${pageTitle} flex items-center gap-2`}>
                        <Shield className="h-6 w-6 text-red-600" aria-hidden />
                        Doble factor · Operaciones de Red
                    </h1>
                    <p className={pageSubtitle}>Victor Bravo · solo red interna</p>
                </div>

                <div className={`${clCard} flex flex-col gap-4 p-6`}>
                    {step === 1 && (
                        <form onSubmit={handleSetup} className="flex flex-col gap-4">
                            <p className="m-0 text-sm leading-relaxed text-gray-700">
                                Para usar Operaciones de Red necesitás activar el doble factor. Vas a necesitar el
                                celular con Google Authenticator o Microsoft Authenticator.
                            </p>
                            <div>
                                <label
                                    htmlFor="mfa-setup-password"
                                    className="mb-1.5 block text-xs font-semibold text-gray-600"
                                >
                                    Contraseña actual
                                </label>
                                <input
                                    id="mfa-setup-password"
                                    type="password"
                                    autoComplete="current-password"
                                    value={password}
                                    onChange={(e) => {
                                        setPassword(e.target.value);
                                        setError(null);
                                    }}
                                    disabled={busy}
                                    required
                                    className={clInput}
                                />
                            </div>
                            {error ? <div className={`${errorBox} mb-0`}>{error}</div> : null}
                            <button type="submit" className={btnPrimary} disabled={busy || !password}>
                                {busy ? 'Validando…' : 'Continuar'}
                            </button>
                        </form>
                    )}

                    {step === 2 && qrDataUrl && secret && (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void handleEnable(totpCode);
                            }}
                            className="flex flex-col gap-4"
                        >
                            <p className="m-0 text-sm text-gray-500">
                                Escaneá el código QR con tu app de autenticación, o ingresá la clave a mano.
                            </p>
                            <div className="flex justify-center">
                                <img
                                    src={qrDataUrl}
                                    alt="Código QR para configurar el autenticador"
                                    className="h-[200px] w-[200px] rounded-xl bg-white"
                                />
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                                    Clave manual
                                </label>
                                <div className="flex items-center gap-2">
                                    <code className="flex-1 break-all rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 font-mono text-sm tracking-wider text-gray-900">
                                        {formatSecretGroups(secret)}
                                    </code>
                                    <button
                                        type="button"
                                        className={btnSecondary}
                                        onClick={() => void copyText(secret, 'Clave copiada.')}
                                    >
                                        <Copy className="h-4 w-4" />
                                        Copiar
                                    </button>
                                </div>
                                <p id="mfa-copy-hint" className="mt-1.5 mb-0 text-xs text-emerald-600" />
                            </div>
                            <div>
                                <label
                                    htmlFor="mfa-enable-code"
                                    className="mb-1.5 block text-xs font-semibold text-gray-600"
                                >
                                    Código de 6 números
                                </label>
                                <input
                                    ref={codeRef}
                                    id="mfa-enable-code"
                                    type="text"
                                    inputMode="numeric"
                                    autoComplete="one-time-code"
                                    pattern="[0-9]*"
                                    maxLength={6}
                                    value={totpCode}
                                    onChange={(e) => onTotpChange(e.target.value)}
                                    disabled={busy}
                                    placeholder="000000"
                                    className={`${clInput} text-center text-lg tracking-[0.35em]`}
                                />
                            </div>
                            {error ? <div className={`${errorBox} mb-0`}>{error}</div> : null}
                            <button
                                type="submit"
                                className={btnPrimary}
                                disabled={busy || totpCode.length !== 6}
                            >
                                {busy ? 'Activando…' : 'Activar'}
                            </button>
                        </form>
                    )}

                    {step === 3 && recoveryCodes && (
                        <div className="flex flex-col gap-4">
                            <p className="m-0 font-semibold text-amber-700">
                                Guardalos en un lugar seguro. No se vuelven a mostrar.
                            </p>
                            <div className="grid grid-cols-2 gap-2 font-mono text-sm">
                                {recoveryCodes.map((c) => (
                                    <div
                                        key={c}
                                        className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-center tracking-wide text-gray-900"
                                    >
                                        {c}
                                    </div>
                                ))}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    onClick={() =>
                                        void copyText(recoveryCodes.join('\n'), 'Códigos copiados.')
                                    }
                                >
                                    <Copy className="h-4 w-4" />
                                    Copiar
                                </button>
                                <button type="button" className={btnSecondary} onClick={downloadRecoveryTxt}>
                                    <Download className="h-4 w-4" />
                                    Descargar .txt
                                </button>
                            </div>
                            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-gray-700">
                                <input
                                    type="checkbox"
                                    checked={savedConfirm}
                                    onChange={(e) => setSavedConfirm(e.target.checked)}
                                    className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-100"
                                />
                                Ya los guardé
                            </label>
                            <button
                                type="button"
                                className={btnPrimary}
                                disabled={!savedConfirm}
                                onClick={handleFinish}
                            >
                                Terminar
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default MfaSetup;
