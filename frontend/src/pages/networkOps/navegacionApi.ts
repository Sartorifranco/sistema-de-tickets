import api from '../../config/axiosConfig';
import type { SitiosEquipoData } from './types';
import { invalidarPanelLectura } from './usePanelLectura';
import { normalizarMac } from './utils';

const SITIOS_CACHE_MS = 120_000;

export interface EquipoSitios {
    mac: string;
    ip: string;
    nombre: string;
}

const sitiosCache = new Map<string, { at: number; data: SitiosEquipoData }>();
const sitiosEnCurso = new Map<string, Promise<SitiosEquipoData>>();
/** Sube al limpiar el cache: una respuesta pedida antes no se guarda. */
let generacion = 0;

function claveSitios(e: EquipoSitios): string {
    return normalizarMac(e.mac) || `${e.ip}|${e.nombre}`;
}

async function post<T>(ruta: string, body: object): Promise<T> {
    const res = await api.post<T & { ok?: boolean; message?: string }>(
        `/api/network-ops/acciones/${ruta}`,
        body
    );
    if (!res.data || res.data.ok === false) {
        throw new Error(res.data?.message || 'Respuesta inválida del servidor.');
    }
    return res.data;
}

export async function leerNavegacion<T>(ruta: 'sitios' | 'reglas', body: object): Promise<T> {
    const res = await post<{ data?: T }>(ruta, body);
    return (res.data ?? {}) as T;
}

/** Envía una acción y devuelve el mensaje del panel (o `porDefecto`). */
export async function enviarNavegacion(
    ruta: 'categoria' | 'regla-nueva' | 'regla-quitar' | 'filtro-ya',
    body: object,
    porDefecto: string
): Promise<string> {
    const res = await post<{ msg?: string }>(ruta, body);
    return res.msg && res.msg !== 'Listo' ? res.msg : porDefecto;
}

/** Sitios de un equipo, guardados 2 minutos por MAC (como SQ del panel). */
export function leerSitiosEquipo(e: EquipoSitios): Promise<SitiosEquipoData> {
    const k = claveSitios(e);
    const hit = sitiosCache.get(k);
    if (hit && Date.now() - hit.at < SITIOS_CACHE_MS) return Promise.resolve(hit.data);
    const enCurso = sitiosEnCurso.get(k);
    if (enCurso) return enCurso;

    const gen = generacion;
    const pedido = leerNavegacion<SitiosEquipoData>('sitios', { ip: e.ip, nombre: e.nombre })
        .then((data) => {
            if (gen === generacion) sitiosCache.set(k, { at: Date.now(), data });
            return data;
        })
        .finally(() => {
            if (sitiosEnCurso.get(k) === pedido) sitiosEnCurso.delete(k);
        });
    sitiosEnCurso.set(k, pedido);
    return pedido;
}

/** Cambia la categoría de un dominio e invalida lo guardado (setCat del panel). */
export async function guardarCategoria(dominio: string, categoria: string): Promise<string> {
    const msg = await enviarNavegacion(
        'categoria',
        { dominio, categoria },
        `${dominio}: ${categoria}`
    );
    generacion += 1;
    sitiosCache.clear();
    sitiosEnCurso.clear();
    invalidarPanelLectura('sitios_resumen');
    return msg;
}
