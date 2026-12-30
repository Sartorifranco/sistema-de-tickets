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
    | 'mensaje_pc_enviar'
    | 'mensajes_pc_leer'
    | 'mensajes_cerrar'
    | 'mensajes_visto'
    | 'instalados_pc'
    | 'analizar_programas'
    | 'explicar_programa'
    | 'desinstalar_pc'
    | 'reiniciar_proceso_pc'
    | 'nombre_pc_guardar'
    | 'nombre_pc_renombrar'
    | 'prog_bloq_agregar'
    | 'prog_bloq_quitar'
    | 'autorizacion_resolver';

export type OrdenPcCampos = Record<string, unknown>;

/** Elemento de lista_leer: procesos, instalados, archivos o info. */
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
    u?: string;
    w?: boolean | number;
    k?: string;
    v?: string;
    e?: string;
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

/** Lectura o guardado que responde `{ ok, data }`. */
export async function leerOrdenPc<T>(accion: OrdenPcAccion, campos: OrdenPcCampos): Promise<T> {
    const res = await post<{ data?: T }>(accion, campos);
    return (res.data ?? {}) as T;
}

export async function leerListaPc(rid: string): Promise<ListaPcData> {
    const res = await post<{ data?: ListaPcData }>('lista_leer', { rid });
    return res.data ?? {};
}

export interface MensajePc {
    texto?: string;
    fecha?: string;
    de?: string;
    estado?: string;
    respuesta?: string;
    actualizado?: string;
}

export interface MensajesLeerData {
    mensajes?: MensajePc[];
}

export interface MensajesResumenItem {
    pc?: string;
    ultima?: string;
    ultima_mia?: string;
    visto?: string;
    agente_id?: string;
    de?: string;
}

export interface MensajesResumenData {
    items?: MensajesResumenItem[];
}

export interface NombrePcFila {
    agente_id?: string;
    nombre_actual?: string;
    tipo?: string;
    sector?: string;
    apellido?: string;
    nombre_nuevo?: string;
    estado?: string;
    actualizado_por?: string;
}

export interface NombresPcLeerData {
    nombres?: NombrePcFila[];
}

export interface NombrePcGuardarData {
    nombre_nuevo?: string;
    estado?: string;
}

export interface AnalizarProgramaItem {
    n: string;
    f: string;
    r: string;
    k: string;
}

export interface VeredictoPrograma {
    v?: string;
    c?: string;
    m?: string;
    s?: string;
    pend?: boolean | number;
}

export interface AnalizarProgramasData {
    res?: VeredictoPrograma[];
}

export interface ExplicarProgramaData {
    que_es?: string;
    fabricante?: string;
    origen?: string;
    que_hace?: string;
    riesgo?: string;
    riesgo_motivo?: string;
    recomendacion?: string;
    razon?: string;
}

export interface InstaladosPcData {
    lista?: ListaPcItem[] | null;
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

export const ACCION_AUTH_LABEL: Record<string, string> = {
    aislar: 'Aislar de la red',
    desaislar: 'Quitar el aislamiento',
    apagar: 'Apagar con aviso',
    cerrar_sesion: 'Cerrar sesion con aviso',
};

/** Nombre visible del equipo en el mapa (nom() del panel). */
export function nombreEquipoMapa(e: PanelEquipo): string {
    return String(e.wazuh?.nombre || e.nombre_omada || e.nombre || e.ip || e.mac || '?');
}

export function agenteIdDe(e: PanelEquipo | null | undefined): string {
    const id = e?.wazuh?.id;
    return id == null || id === '' ? '' : String(id);
}

/** Nombre que acepta el backend para una orden; prueba el visible y los de Wazuh/Omada. */
export function nombreParaOrden(e: PanelEquipo, preferido?: string): string {
    const cands = [preferido, e.wazuh?.nombre, e.nombre, e.nombre_omada];
    for (const c of cands) {
        const s = String(c || '').trim();
        if (PC_NOMBRE_RE.test(s)) return s;
    }
    return '';
}

/** Ejecuta aislar/desaislar/apagar/cerrar_sesion como exec() del panel. */
export async function ejecutarAccionAutorizada(
    accion: string,
    e: PanelEquipo,
    nombre: string,
    motivo: string
): Promise<void> {
    const id = agenteIdDe(e);
    if (accion === 'aislar' || accion === 'desaislar') {
        await enviarOrdenPc('aislar', {
            modo: accion,
            agente_id: id,
            agente: nombre,
            motivo,
        });
        return;
    }
    if (accion === 'apagar') {
        await enviarOrdenPc('apagar_pc', { agente_id: id, pc: nombre, minutos: 10 });
        return;
    }
    await enviarOrdenPc('cerrar_sesion_pc', { agente_id: id, pc: nombre, minutos: 10 });
}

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
