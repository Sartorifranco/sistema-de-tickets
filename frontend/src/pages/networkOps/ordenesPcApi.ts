import api from '../../config/axiosConfig';
import type { HistorialItem, PanelEquipo } from './types';

export type OrdenPcAccion =
    | 'aislar'
    | 'reiniciar_pc'
    | 'cancelar_reinicio_pc'
    | 'apagar_pc'
    | 'cerrar_sesion_pc'
    | 'cancelar_cierre_pc'
    | 'windows_update_pc'
    | 'programas_pc'
    | 'usuario_local_pc'
    | 'terminar_proceso_pc'
    | 'cuarentena_pc'
    | 'cuarentena_restaurar_pc'
    | 'info_pc'
    | 'procesos_pc'
    | 'archivos_pc'
    | 'mensaje_pc_enviar';

export type OrdenPcCampos = Record<string, string | number>;

/** Elemento de lista_leer: procesos (n, c, mb, p), archivos (r, kb, f, q) o info (s, t). */
export interface ListaPcItem {
    n?: string;
    c?: number | string;
    mb?: number | string;
    p?: boolean | number;
    r?: string;
    kb?: number | string;
    f?: string;
    q?: boolean | number;
    s?: string;
    t?: string;
}

export interface ListaPcData {
    listo?: boolean;
    lista?: ListaPcItem[] | null;
}

async function post<T>(accion: string, campos: OrdenPcCampos): Promise<T> {
    const res = await api.post<T & { ok?: boolean; message?: string }>(
        '/api/network-ops/acciones/orden-pc',
        { ...campos, accion }
    );
    if (!res.data || res.data.ok === false) {
        throw new Error(res.data?.message || 'Respuesta inválida del servidor.');
    }
    return res.data;
}

/** Envía una orden. El permiso lo decide el panel con el rol que manda el backend. */
export async function enviarOrdenPc(accion: OrdenPcAccion, campos: OrdenPcCampos): Promise<void> {
    await post(accion, campos);
}

export async function leerListaPc(rid: string): Promise<ListaPcData> {
    const res = await post<{ data?: ListaPcData }>('lista_leer', { rid });
    return res.data ?? {};
}

/** Base64 de un texto en UTF-8 (igual que btoa(unescape(encodeURIComponent(v))) del panel). */
export function base64Utf8(texto: string): string {
    let bin = '';
    new TextEncoder().encode(texto).forEach((b) => {
        bin += String.fromCharCode(b);
    });
    return window.btoa(bin);
}

const PC_NOMBRE_RE = /^[A-Za-z0-9._ -]{1,60}$/;

/** Nombre de la PC para las órdenes (pcn del panel). */
export function nombrePc(e: PanelEquipo): string {
    return e.wazuh?.nombre || e.nombre || '';
}

/** Reiniciar usa e.nombre en el panel; si ese nombre no pasa la validación, el de Wazuh. */
export function nombrePcReinicio(e: PanelEquipo): string {
    const n = e.nombre || '';
    return PC_NOMBRE_RE.test(n) && n.trim() ? n : nombrePc(e);
}

export function esServidor(e: PanelEquipo, tipoInventario?: string): boolean {
    return (
        /server/i.test(String(e.wazuh?.so || '')) ||
        /servidor/i.test(String(e.tipo || '')) ||
        /servidor/i.test(String(tipoInventario || ''))
    );
}

export interface EstadoAislamiento {
    estado: 'aislando' | 'aislado' | 'quitando';
    h?: HistorialItem;
    hq?: HistorialItem;
    por?: string;
    error?: string;
}

/** Estado de aislamiento de un equipo según el historial (aislados() del panel). */
export function estadoAislamiento(
    historial: HistorialItem[] | null | undefined,
    agente: string,
    ahora = Date.now()
): EstadoAislamiento | null {
    if (!agente || !Array.isArray(historial)) return null;
    let a = null as EstadoAislamiento | null;
    const eventos = historial
        .filter((h) => h && h.objeto === agente)
        .sort((x, y) => String(x.fecha).localeCompare(String(y.fecha)));
    for (const h of eventos) {
        if (h.accion === 'Equipo aislado') a = { estado: 'aislando', h };
        else if (h.accion === 'Confirmado: equipo aislado') {
            a = { estado: 'aislado', h, por: a?.h?.usuario || '' };
        } else if (h.accion === 'Aislamiento quitado') a = { ...a, estado: 'quitando', hq: h };
        else if (h.accion === 'Confirmado: aislamiento quitado') a = null;
        else if (h.accion === 'Error en el equipo' && a) a = { ...a, error: h.detalle };
    }
    if (a?.estado === 'quitando' && a.hq && ahora - new Date(a.hq.fecha).getTime() > 30 * 60_000) {
        return null;
    }
    return a;
}
