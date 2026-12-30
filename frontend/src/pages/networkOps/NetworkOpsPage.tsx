import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Activity,
    Bell,
    History,
    KeyRound,
    Monitor,
    Network,
    Phone,
    RefreshCw,
    Settings,
    ShieldAlert,
    ShieldOff,
    Users,
} from 'lucide-react';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import AlertasTab from './AlertasTab';
import BloqueosTab from './BloqueosTab';
import ConfigTab from './ConfigTab';
import EquiposTab from './EquiposTab';
import HistorialTab from './HistorialTab';
import IncidentesTab from './IncidentesTab';
import InicioTab from './InicioTab';
import MfaSetup from './MfaSetup';
import RedTab from './RedTab';
import TelefonosTab from './TelefonosTab';
import UsuariosTab from './UsuariosTab';
import type { NetworkOpsTab } from './types';
import {
    btnPrimary,
    btnSecondary,
    emptyBox,
    errorBox,
    pageInner,
    pageShell,
    pageSubtitle,
    pageTitle,
} from './ui';
import { useNetworkOpsData } from './useNetworkOpsData';
import { alertaAbierta } from './utils';
import VpnTab from './VpnTab';

const TABS: { id: NetworkOpsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'resumen', label: 'Resumen', icon: <Activity className="w-4 h-4" /> },
    { id: 'alertas', label: 'Alertas', icon: <Bell className="w-4 h-4" /> },
    { id: 'red', label: 'Red', icon: <Network className="w-4 h-4" /> },
    { id: 'vpn', label: 'VPN', icon: <KeyRound className="w-4 h-4" /> },
    { id: 'bloqueos', label: 'Bloqueos', icon: <ShieldOff className="w-4 h-4" /> },
    { id: 'equipos', label: 'Equipos', icon: <Monitor className="w-4 h-4" /> },
    { id: 'telefonos', label: 'Teléfonos', icon: <Phone className="w-4 h-4" /> },
    { id: 'incidentes', label: 'Incidentes', icon: <ShieldAlert className="w-4 h-4" /> },
    { id: 'historial', label: 'Historial', icon: <History className="w-4 h-4" /> },
];

const TABS_ADMIN: { id: NetworkOpsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'usuarios', label: 'Usuarios', icon: <Users className="w-4 h-4" /> },
    { id: 'config', label: 'Configuración', icon: <Settings className="w-4 h-4" /> },
];

const TAB_IDS = new Set<string>([...TABS, ...TABS_ADMIN].map((t) => t.id));

/** Alias de hashes viejos → id canónico. */
const TAB_ALIASES: Record<string, NetworkOpsTab> = {
    inicio: 'resumen',
    seguridad: 'equipos',
};

type MfaGate = 'loading' | 'setup' | 'session' | 'ready' | 'error';

interface AccessMfa {
    required: boolean;
    enabled: boolean;
    sessionVerified: boolean;
}

function tabFromHash(): NetworkOpsTab {
    const h = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    const base = h.split('/')[0];
    if (TAB_ALIASES[base]) return TAB_ALIASES[base];
    if (TAB_IDS.has(base)) return base as NetworkOpsTab;
    return 'resumen';
}

function gateFromMfa(mfa: AccessMfa | undefined): MfaGate {
    if (!mfa) return 'ready';
    if (mfa.required && !mfa.enabled) return 'setup';
    if (mfa.required && mfa.enabled && !mfa.sessionVerified) return 'session';
    return 'ready';
}

const NetworkOpsPage: React.FC = () => {
    const { user, logout } = useAuth();
    const navigate = useNavigate();
    const [tab, setTab] = useState<NetworkOpsTab>(() =>
        typeof window !== 'undefined' ? tabFromHash() : 'resumen'
    );
    const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
    const [refreshNonce, setRefreshNonce] = useState(0);
    const [mfaGate, setMfaGate] = useState<MfaGate>('loading');
    const [accessError, setAccessError] = useState<string | null>(null);

    const refreshAccess = useCallback(async () => {
        setAccessError(null);
        try {
            const { data } = await api.get<{ mfa?: AccessMfa }>('/api/network-ops/access');
            setMfaGate(gateFromMfa(data?.mfa));
        } catch (err: unknown) {
            const message =
                err && typeof err === 'object' && 'response' in err
                    ? ((err as { response?: { data?: { message?: string } } }).response?.data?.message)
                    : undefined;
            setAccessError(message || 'No se pudo verificar el acceso a Operaciones de Red.');
            setMfaGate('error');
        }
    }, []);

    useEffect(() => {
        void refreshAccess();
    }, [refreshAccess]);

    const onMfaBlock = useCallback(() => {
        void refreshAccess();
    }, [refreshAccess]);

    const dataEnabled = mfaGate === 'ready';
    const { resumen, wifi, seguridad, isLoading, error, actualizadoA, actualizar } =
        useNetworkOpsData(tab, { enabled: dataEnabled, onMfaBlock });

    const ticketBasePath = user?.role === 'admin' ? '/admin/tickets' : '/agent/tickets';

    const alertasAbiertas = useMemo(
        () => (resumen?.alertas || []).filter(alertaAbierta).length,
        [resumen]
    );

    const esAdminPanel = Array.isArray(resumen?.usuarios_full);
    const tabsVisibles = esAdminPanel ? [...TABS, ...TABS_ADMIN] : TABS;

    const goTab = useCallback((next: NetworkOpsTab) => {
        setTab(next);
        try {
            window.history.replaceState(null, '', `#${next}`);
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch {
            window.location.hash = next;
        }
        window.scrollTo(0, 0);
    }, []);

    useEffect(() => {
        if (!resumen) return;
        if ((tab === 'usuarios' || tab === 'config') && !esAdminPanel) {
            goTab('resumen');
        }
    }, [resumen, tab, esAdminPanel, goTab]);

    useEffect(() => {
        const onHash = () => setTab(tabFromHash());
        window.addEventListener('hashchange', onHash);
        if (!window.location.hash) {
            try {
                window.history.replaceState(null, '', '#resumen');
            } catch {
                /* ignore */
            }
        }
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const onToggleOpen = useCallback((id: string, open: boolean) => {
        setOpenIds((prev) => ({ ...prev, [id]: open }));
    }, []);

    const handleLogoutForMfa = () => {
        logout();
        navigate('/login', { replace: true });
    };

    if (mfaGate === 'loading') {
        return (
            <div className={pageShell}>
                <div className={pageInner}>
                    <div className={emptyBox}>Verificando doble factor…</div>
                </div>
            </div>
        );
    }

    if (mfaGate === 'error') {
        return (
            <div className={pageShell}>
                <div className={pageInner}>
                    <div className={errorBox}>{accessError || 'Error de acceso.'}</div>
                    <button type="button" className={btnSecondary} onClick={() => void refreshAccess()}>
                        Reintentar
                    </button>
                </div>
            </div>
        );
    }

    if (mfaGate === 'setup') {
        return (
            <MfaSetup
                onFinished={() => {
                    setMfaGate('ready');
                }}
            />
        );
    }

    if (mfaGate === 'session') {
        return (
            <div className={pageShell}>
                <div className={`${pageInner} max-w-lg`}>
                    <h1 className={pageTitle}>Operaciones de Red</h1>
                    <p className={pageSubtitle}>Victor Bravo · solo red interna</p>
                    <div className="mt-8 rounded-2xl border border-gray-100 bg-white p-6 text-center shadow-sm">
                        <p className="mb-5 text-sm leading-relaxed text-gray-700">
                            Tu sesión no está verificada con doble factor. Cerrá sesión y volvé a entrar para usar
                            Operaciones de Red.
                        </p>
                        <button type="button" className={btnPrimary} onClick={handleLogoutForMfa}>
                            Cerrar sesión
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    const hora =
        actualizadoA?.toLocaleTimeString('es-AR', { hour12: false }) ??
        '—';

    return (
        <div className={pageShell}>
            <div className={pageInner}>
                <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        <h1 className={pageTitle}>Operaciones de Red</h1>
                        <p className={pageSubtitle}>
                            Victor Bravo · solo red interna
                            {hora !== '—' ? ` · Actualizado ${hora}` : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        className={`${btnSecondary} self-start`}
                        onClick={() => {
                            actualizar();
                            setRefreshNonce((n) => n + 1);
                        }}
                        disabled={isLoading}
                    >
                        <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                        Actualizar
                    </button>
                </div>

                <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
                    {tabsVisibles.map((t) => {
                        const on = t.id === tab;
                        const label =
                            t.id === 'alertas' ? `Alertas (${alertasAbiertas})` : t.label;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => goTab(t.id)}
                                className={`inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:flex-none sm:px-4 ${
                                    on ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-600 hover:bg-gray-100'
                                }`}
                            >
                                {t.icon}
                                {label}
                            </button>
                        );
                    })}
                </div>

                {error ? <div className={errorBox}>{error}</div> : null}

                <main>
                    {isLoading && !resumen ? (
                        <div className={emptyBox}>Cargando…</div>
                    ) : !resumen && error ? null : !resumen ? (
                        <div className={emptyBox}>Sin datos para mostrar.</div>
                    ) : (
                        <>
                            {tab === 'resumen' && (
                                <InicioTab
                                    resumen={resumen}
                                    wifi={wifi}
                                    wifiLoading={isLoading && !wifi}
                                    openIds={openIds}
                                    onToggleOpen={onToggleOpen}
                                    onGoTab={goTab}
                                    ticketBasePath={ticketBasePath}
                                    onRefresh={actualizar}
                                />
                            )}
                            {tab === 'alertas' && (
                                <AlertasTab
                                    resumen={resumen}
                                    openIds={openIds}
                                    onToggleOpen={onToggleOpen}
                                    ticketBasePath={ticketBasePath}
                                    onRefresh={actualizar}
                                />
                            )}
                            {tab === 'red' && (
                                <RedTab
                                    resumen={resumen}
                                    wifi={wifi}
                                    wifiLoading={isLoading && !wifi}
                                    openIds={openIds}
                                    onToggleOpen={onToggleOpen}
                                    onRefresh={actualizar}
                                    refreshNonce={refreshNonce}
                                />
                            )}
                            {tab === 'vpn' && (
                                <VpnTab
                                    resumen={resumen}
                                    onRefresh={actualizar}
                                    esAdmin={esAdminPanel}
                                />
                            )}
                            {tab === 'bloqueos' && (
                                <BloqueosTab
                                    resumen={resumen}
                                    openIds={openIds}
                                    onToggleOpen={onToggleOpen}
                                    onRefresh={actualizar}
                                />
                            )}
                            {tab === 'equipos' && (
                                <EquiposTab
                                    seguridad={seguridad}
                                    inventario={resumen.inventario || []}
                                    historial={resumen.historial}
                                    isLoading={isLoading && !seguridad}
                                    refreshNonce={refreshNonce}
                                    onRefresh={actualizar}
                                    barridoRed={resumen.barrido_red}
                                />
                            )}
                            {tab === 'telefonos' && (
                                <TelefonosTab
                                    refreshNonce={refreshNonce}
                                    inventario={resumen.inventario || []}
                                />
                            )}
                            {tab === 'incidentes' && (
                                <IncidentesTab
                                    refreshNonce={refreshNonce}
                                    alertas={resumen.alertas || []}
                                    historial={resumen.historial}
                                    inventario={resumen.inventario || []}
                                    onRefresh={actualizar}
                                />
                            )}
                            {tab === 'historial' && <HistorialTab resumen={resumen} />}
                            {tab === 'usuarios' && esAdminPanel && (
                                <UsuariosTab resumen={resumen} onRefresh={actualizar} />
                            )}
                            {tab === 'config' && esAdminPanel && (
                                <ConfigTab resumen={resumen} onRefresh={actualizar} />
                            )}
                        </>
                    )}
                </main>
            </div>
        </div>
    );
};

export default NetworkOpsPage;
