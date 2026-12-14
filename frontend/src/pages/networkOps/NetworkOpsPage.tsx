import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Activity,
    Bell,
    History,
    Network,
    RefreshCw,
    Shield,
    ShieldOff,
    KeyRound,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import AlertasTab from './AlertasTab';
import BloqueosTab from './BloqueosTab';
import HistorialTab from './HistorialTab';
import InicioTab from './InicioTab';
import './networkOps.css';
import RedTab from './RedTab';
import SeguridadTab from './SeguridadTab';
import type { NetworkOpsTab } from './types';
import { useNetworkOpsData } from './useNetworkOpsData';
import { alertaAbierta } from './utils';
import VpnTab from './VpnTab';

const TABS: { id: NetworkOpsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'inicio', label: 'Inicio', icon: <Activity className="w-4 h-4" /> },
    { id: 'alertas', label: 'Alertas', icon: <Bell className="w-4 h-4" /> },
    { id: 'red', label: 'Red', icon: <Network className="w-4 h-4" /> },
    { id: 'seguridad', label: 'Seguridad', icon: <Shield className="w-4 h-4" /> },
    { id: 'bloqueos', label: 'Bloqueos', icon: <ShieldOff className="w-4 h-4" /> },
    { id: 'vpn', label: 'VPN', icon: <KeyRound className="w-4 h-4" /> },
    { id: 'historial', label: 'Historial', icon: <History className="w-4 h-4" /> },
];

const TAB_IDS = new Set<string>(TABS.map((t) => t.id));

function tabFromHash(): NetworkOpsTab {
    const h = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (h === 'resumen') return 'inicio';
    const base = h.split('/')[0];
    if (TAB_IDS.has(base)) return base as NetworkOpsTab;
    return 'inicio';
}

const NetworkOpsPage: React.FC = () => {
    const { user } = useAuth();
    const [tab, setTab] = useState<NetworkOpsTab>(() =>
        typeof window !== 'undefined' ? tabFromHash() : 'inicio'
    );
    const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

    const { resumen, wifi, seguridad, isLoading, error, actualizadoA, actualizar } =
        useNetworkOpsData(tab);

    const ticketBasePath = user?.role === 'admin' ? '/admin/tickets' : '/agent/tickets';

    const alertasAbiertas = useMemo(
        () => (resumen?.alertas || []).filter(alertaAbierta).length,
        [resumen]
    );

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
        const onHash = () => setTab(tabFromHash());
        window.addEventListener('hashchange', onHash);
        if (!window.location.hash) {
            try {
                window.history.replaceState(null, '', '#inicio');
            } catch {
                /* ignore */
            }
        }
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const onToggleOpen = useCallback((id: string, open: boolean) => {
        setOpenIds((prev) => ({ ...prev, [id]: open }));
    }, []);

    const hora =
        actualizadoA?.toLocaleTimeString('es-AR', { hour12: false }) ??
        '—';

    return (
        <div className="vb-ops">
            <header className="vb-header">
                <h1>Victor Bravo · Operaciones de Red</h1>
                <small>Actualizado {hora}</small>
                <div className="vb-header-actions">
                    <button
                        type="button"
                        className="vb-btn vb-btn-s"
                        onClick={() => actualizar()}
                        disabled={isLoading}
                    >
                        <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                        Actualizar
                    </button>
                </div>
            </header>

            <nav className="vb-nav">
                {TABS.map((t) => {
                    const on = t.id === tab;
                    return (
                        <button
                            key={t.id}
                            type="button"
                            className={on ? 'on' : ''}
                            onClick={() => goTab(t.id)}
                        >
                            <span className="vb-nav-ico">{t.icon}</span>
                            {t.label}
                            {t.id === 'alertas' && resumen ? (
                                <>
                                    <span className="vb-nav-count"> ({alertasAbiertas})</span>
                                    {alertasAbiertas > 0 ? (
                                        <span className="vb-nav-badge">{alertasAbiertas}</span>
                                    ) : null}
                                </>
                            ) : null}
                        </button>
                    );
                })}
            </nav>

            {error ? <div className="vb-error">{error}</div> : null}

            <main className="vb-main">
                {isLoading && !resumen ? (
                    <div className="vb-vacio">Cargando…</div>
                ) : !resumen && error ? null : !resumen ? (
                    <div className="vb-vacio">Sin datos para mostrar.</div>
                ) : (
                    <>
                        {tab === 'inicio' && (
                            <InicioTab
                                resumen={resumen}
                                wifi={wifi}
                                wifiLoading={isLoading && !wifi}
                                openIds={openIds}
                                onToggleOpen={onToggleOpen}
                                onGoTab={goTab}
                                ticketBasePath={ticketBasePath}
                            />
                        )}
                        {tab === 'alertas' && (
                            <AlertasTab
                                resumen={resumen}
                                openIds={openIds}
                                onToggleOpen={onToggleOpen}
                                ticketBasePath={ticketBasePath}
                            />
                        )}
                        {tab === 'red' && (
                            <RedTab
                                resumen={resumen}
                                wifi={wifi}
                                wifiLoading={isLoading && !wifi}
                                openIds={openIds}
                                onToggleOpen={onToggleOpen}
                            />
                        )}
                        {tab === 'seguridad' && (
                            <SeguridadTab
                                seguridad={seguridad}
                                isLoading={isLoading && !seguridad}
                            />
                        )}
                        {tab === 'bloqueos' && (
                            <BloqueosTab
                                resumen={resumen}
                                openIds={openIds}
                                onToggleOpen={onToggleOpen}
                            />
                        )}
                        {tab === 'vpn' && <VpnTab resumen={resumen} />}
                        {tab === 'historial' && <HistorialTab resumen={resumen} />}
                    </>
                )}
            </main>
        </div>
    );
};

export default NetworkOpsPage;
