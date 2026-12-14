import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, Shield } from 'lucide-react';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { ApiResponseError, User } from '../../types';
import { isAxiosErrorTypeGuard } from '../../utils/typeGuards';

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
        <div className="vb-ops">
            <header className="vb-header">
                <h1>
                    <Shield className="w-4 h-4" aria-hidden />
                    Doble factor · Operaciones de Red
                </h1>
            </header>

            <main className="vb-main" style={{ maxWidth: 560, margin: '0 auto', padding: '28px 24px' }}>
                <div
                    className="vb-card"
                    style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}
                >
                    {step === 1 && (
                        <form onSubmit={handleSetup} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            <p style={{ margin: 0, color: 'var(--vb-tx)', lineHeight: 1.5 }}>
                                Para usar Operaciones de Red necesitás activar el doble factor. Vas a necesitar el
                                celular con Google Authenticator o Microsoft Authenticator.
                            </p>
                            <div>
                                <label htmlFor="mfa-setup-password" style={{ display: 'block', marginBottom: 6, color: 'var(--vb-mu)', fontSize: 12 }}>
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
                                />
                            </div>
                            {error ? <div className="vb-error" style={{ margin: 0 }}>{error}</div> : null}
                            <button type="submit" className="vb-btn" disabled={busy || !password}>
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
                            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
                        >
                            <p style={{ margin: 0, color: 'var(--vb-mu)', fontSize: 13 }}>
                                Escaneá el código QR con tu app de autenticación, o ingresá la clave a mano.
                            </p>
                            <div style={{ display: 'flex', justifyContent: 'center' }}>
                                <img
                                    src={qrDataUrl}
                                    alt="Código QR para configurar el autenticador"
                                    style={{ width: 200, height: 200, borderRadius: 12, background: '#fff' }}
                                />
                            </div>
                            <div>
                                <label style={{ display: 'block', marginBottom: 6, color: 'var(--vb-mu)', fontSize: 12 }}>
                                    Clave manual
                                </label>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                    <code
                                        style={{
                                            flex: 1,
                                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                            fontSize: 13,
                                            letterSpacing: '0.06em',
                                            padding: '10px 12px',
                                            background: 'rgba(0,0,0,0.28)',
                                            border: '1px solid var(--vb-bd)',
                                            borderRadius: 10,
                                            wordBreak: 'break-all',
                                        }}
                                    >
                                        {formatSecretGroups(secret)}
                                    </code>
                                    <button
                                        type="button"
                                        className="vb-btn vb-btn-s"
                                        onClick={() => void copyText(secret, 'Clave copiada.')}
                                    >
                                        <Copy className="w-4 h-4" />
                                        Copiar
                                    </button>
                                </div>
                                <p id="mfa-copy-hint" style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--vb-ok)' }} />
                            </div>
                            <div>
                                <label htmlFor="mfa-enable-code" style={{ display: 'block', marginBottom: 6, color: 'var(--vb-mu)', fontSize: 12 }}>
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
                                    style={{ letterSpacing: '0.35em', textAlign: 'center', fontSize: 18 }}
                                />
                            </div>
                            {error ? <div className="vb-error" style={{ margin: 0 }}>{error}</div> : null}
                            <button type="submit" className="vb-btn" disabled={busy || totpCode.length !== 6}>
                                {busy ? 'Activando…' : 'Activar'}
                            </button>
                        </form>
                    )}

                    {step === 3 && recoveryCodes && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            <p style={{ margin: 0, color: 'var(--vb-wa)', fontWeight: 600 }}>
                                Guardalos en un lugar seguro. No se vuelven a mostrar.
                            </p>
                            <div
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: '1fr 1fr',
                                    gap: 8,
                                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                    fontSize: 13,
                                }}
                            >
                                {recoveryCodes.map((c) => (
                                    <div
                                        key={c}
                                        style={{
                                            padding: '8px 10px',
                                            background: 'rgba(0,0,0,0.28)',
                                            border: '1px solid var(--vb-bd)',
                                            borderRadius: 8,
                                            textAlign: 'center',
                                            letterSpacing: '0.04em',
                                        }}
                                    >
                                        {c}
                                    </div>
                                ))}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                <button
                                    type="button"
                                    className="vb-btn vb-btn-s"
                                    onClick={() =>
                                        void copyText(recoveryCodes.join('\n'), 'Códigos copiados.')
                                    }
                                >
                                    <Copy className="w-4 h-4" />
                                    Copiar
                                </button>
                                <button type="button" className="vb-btn vb-btn-s" onClick={downloadRecoveryTxt}>
                                    <Download className="w-4 h-4" />
                                    Descargar .txt
                                </button>
                            </div>
                            <label
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 10,
                                    cursor: 'pointer',
                                    color: 'var(--vb-tx)',
                                    fontSize: 13,
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={savedConfirm}
                                    onChange={(e) => setSavedConfirm(e.target.checked)}
                                    style={{ width: 'auto', maxWidth: 'none' }}
                                />
                                Ya los guardé
                            </label>
                            <button
                                type="button"
                                className="vb-btn"
                                disabled={!savedConfirm}
                                onClick={handleFinish}
                            >
                                Terminar
                            </button>
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
};

export default MfaSetup;
