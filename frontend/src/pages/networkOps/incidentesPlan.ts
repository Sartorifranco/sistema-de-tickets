/**
 * Plan de contingencia de incidentes, copiado del panel (COMUN + pasos por tipo + FIN).
 * En el panel, `pasos` es un JSON { idPaso: { u, f } } con los pasos hechos y
 * `notas` un JSON [{ f, u, t }] donde las notas de un paso empiezan con "Paso N - ".
 */

export type IrA =
    | { texto: string; tab: 'equipos' | 'alertas' | 'bloqueos' | 'vpn' | 'red' }
    | { texto: string; url: string };

export interface PasoPlan {
    id: string;
    texto: string;
    irA: IrA[];
}

const EQ: IrA = { texto: 'Ir a Equipos', tab: 'equipos' };
const AL: IrA = { texto: 'Ir a Alertas', tab: 'alertas' };
const BL: IrA = { texto: 'Ir a Bloqueos', tab: 'bloqueos' };
const VP: IrA = { texto: 'Ir a VPN', tab: 'vpn' };
const RD: IrA = { texto: 'Ir a Red', tab: 'red' };
const GOOG: IrA = { texto: 'Consola de Google', url: 'https://admin.google.com/' };

const p = (id: string, texto: string, irA: IrA[] = []): PasoPlan => ({ id, texto, irA });

const COMUN: PasoPlan[] = [
    p('c1', 'Confirmar que la alerta es real: abrir la ficha del equipo y revisar programas abiertos, instalados y últimos eventos.', [EQ, AL]),
    p('c2', 'Fijar la gravedad y avisar al responsable del incidente.'),
    p('c3', 'Aislar el equipo afectado. Con ransomware activo, cortar también el cable o el Wi-Fi y no reiniciar.', [EQ, BL]),
    p('c4', 'Si hay una cuenta involucrada: cerrar sus sesiones, cambiar la clave y revocar los accesos de aplicaciones en Google Workspace.', [GOOG]),
    p('c5', 'Buscar en Wazuh la misma alerta, IP o archivo en otros equipos, para saber si se movió.', [AL]),
    p('c6', 'Abrir el ticket del incidente en Soporte IT y guardar la evidencia (capturas). No borrar ni reinstalar todavía.'),
];

const POR_TIPO: Record<string, PasoPlan[]> = {
    ransomware: [
        p('r1', 'Avisar a los usuarios de las carpetas compartidas de srvback que no abran ni muevan archivos.'),
        p('r2', 'Desconectar o desmontar el destino de las copias de seguridad antes de que el cifrado lo alcance.'),
        p('r3', 'Verificar que srvsalario, vientrisrv y srvback siguen sanos.', [EQ]),
        p('r4', 'Identificar el primer equipo afectado (archivos cifrados más antiguos).', [AL]),
        p('r5', 'Dirección decide sobre cualquier negociación o pago, con asesoramiento legal. IT no decide solo.'),
        p('r6', 'Restaurar desde una copia limpia en un equipo reinstalado, nunca sobre el infectado.'),
    ],
    malware: [
        p('m1', 'Cerrar el proceso, bloquear el programa y desinstalarlo desde la ficha (Programas). El análisis con IA ayuda a decidir.', [EQ]),
        p('m2', 'Pasar el análisis completo de Defender.'),
        p('m3', 'Cambiar las claves que se usaron en esa PC.'),
        p('m4', 'Si no hay certeza de que quedó limpia, reinstalar.'),
    ],
    cuenta_google: [
        p('g1', 'Suspender la cuenta o forzar el cambio de clave y cerrar sesiones.', [GOOG]),
        p('g2', 'Revocar las aplicaciones conectadas.', [GOOG]),
        p('g3', 'Revisar reglas de reenvío y filtros del buzón.', [GOOG]),
        p('g4', 'Buscar el correo malicioso y borrarlo de todos los buzones.', [GOOG]),
        p('g5', 'Avisar a quienes lo recibieron o abrieron.'),
        p('g6', 'Si es una cuenta de administrador: tratar como ALTA y rotar las claves que gestiona.'),
    ],
    vpn: [
        p('v1', 'Bloquear el usuario VPN.', [VP]),
        p('v2', 'Registrar a qué servidores entró por Escritorio remoto.', [VP, AL]),
        p('v3', 'Cambiar las claves de esos servidores y revisar en Wazuh lo que se hizo en la sesión.', [AL]),
        p('v4', 'Si es un proveedor, avisarle y pedir que revise su equipo antes de volver a habilitarlo.'),
    ],
    fuga: [
        p('f1', 'Determinar qué datos salieron, por dónde (correo, Drive, srvback, USB) y desde qué cuenta o equipo.', [AL]),
        p('f2', 'Cortar ese canal y conservar los registros.'),
        p('f3', 'Consultar con el asesor legal si corresponde informar a las personas afectadas y a la autoridad.'),
    ],
    servidor: [
        p('s1', 'No apagarlo ni reiniciarlo sin aprobación del responsable.'),
        p('s2', 'Si hay que cortarlo, aislarlo desde el switch o el router.', [RD]),
        p('s3', 'Confirmar la última copia buena antes de restaurar.'),
        p('s4', 'Para srvsalario, avisar al proveedor del sistema de sueldos antes de cualquier cambio.'),
    ],
    internet: [
        p('i1', 'Ver en el panel qué línea cayó (Personal en RT01, IPLAN o Starlink en RT02).', [RD]),
        p('i2', 'Determinar si la falla es del proveedor o del router.', [RD]),
        p('i3', 'Sin nadie en el lugar: acceso remoto por la VPN o AnyDesk a SIS3.'),
    ],
};

const FIN: PasoPlan[] = [
    p('z1', 'Avisar a Dirección si la gravedad es ALTA.'),
    p('z2', 'Informe corto dentro de los 5 días: qué pasó, cómo entró, qué se afectó y qué mejorar.'),
];

export function pasosDelTipo(tipo: string): PasoPlan[] {
    return [...COMUN, ...(POR_TIPO[tipo] || []), ...FIN];
}

export interface PasoHecho {
    usuario: string;
    fecha: string;
}

export interface NotaIncidente {
    fecha: string;
    usuario: string;
    texto: string;
}

function parseJson(texto: string | null | undefined): unknown {
    const t = String(texto || '').trim();
    if (!t) return null;
    try {
        return JSON.parse(t);
    } catch {
        return undefined;
    }
}

/** null = vacío; undefined = no es el formato del panel (mostrar como texto). */
export function leerPasosHechos(
    pasos: string | null | undefined
): Record<string, PasoHecho> | null | undefined {
    const v = parseJson(pasos);
    if (v === null) return null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out: Record<string, PasoHecho> = {};
    for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
        const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        out[id] = { usuario: String(r.u ?? ''), fecha: String(r.f ?? '') };
    }
    return out;
}

export function leerNotas(notas: string | null | undefined): NotaIncidente[] | null | undefined {
    const v = parseJson(notas);
    if (v === null) return null;
    if (!Array.isArray(v)) return undefined;
    return v
        .filter((n) => n && typeof n === 'object')
        .map((n) => {
            const r = n as Record<string, unknown>;
            return { fecha: String(r.f ?? ''), usuario: String(r.u ?? ''), texto: String(r.t ?? '') };
        })
        .filter((n) => n.texto.trim() !== '');
}

/** Separa las notas de cada paso ("Paso N - …") de las generales. */
export function notasPorPaso(notas: NotaIncidente[]): {
    porPaso: Record<number, NotaIncidente[]>;
    generales: NotaIncidente[];
} {
    const porPaso: Record<number, NotaIncidente[]> = {};
    const generales: NotaIncidente[] = [];
    for (const n of notas) {
        const m = /^Paso (\d+) - ([\s\S]*)$/.exec(n.texto);
        if (m) {
            const num = Number(m[1]);
            (porPaso[num] = porPaso[num] || []).push({ ...n, texto: m[2] });
        } else {
            generales.push(n);
        }
    }
    return { porPaso, generales };
}
