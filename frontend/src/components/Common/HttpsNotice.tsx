import React from 'react';
import { Lock, ArrowRight } from 'lucide-react';

const BACAR_RED = '#DB0632';

export const HttpsNotice: React.FC = () => {
    // Si se definió REACT_APP_HTTPS_URL (ej. https://bacarsa.dyndns.org) se usa esa base;
    // si no, misma dirección con https y sin el puerto http (ej. :5040).
    const base = process.env.REACT_APP_HTTPS_URL;
    const { pathname, search, hash } = window.location;
    let secureUrl: string;
    if (base) {
        secureUrl = base.replace(/\/$/, '') + pathname + search + hash;
    } else {
        const url = new URL(window.location.href);
        url.protocol = 'https:';
        url.port = '';
        secureUrl = url.toString();
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-100 p-4"
            style={{
                fontFamily: "'Urbanist', ui-sans-serif, system-ui, sans-serif",
                backgroundImage: `radial-gradient(circle at 15% 10%, ${BACAR_RED}14 0, transparent 45%), radial-gradient(circle at 85% 90%, ${BACAR_RED}1f 0, transparent 50%)`,
            }}
        >
            <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
                <div className="h-1.5 w-full" style={{ backgroundColor: BACAR_RED }} />

                <div className="px-8 pb-8 pt-7 text-center">
                    <img
                        src="/images/logo-bacar-recortado.png"
                        alt="Grupo Bacar"
                        className="mx-auto h-14 w-auto object-contain"
                    />
                    <p className="mt-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                        Sistema de Tickets
                    </p>

                    <div
                        className="mx-auto mt-7 flex h-14 w-14 items-center justify-center rounded-full"
                        style={{ backgroundColor: `${BACAR_RED}12`, color: BACAR_RED }}
                    >
                        <Lock className="h-7 w-7" />
                    </div>

                    <h1 className="mt-5 text-2xl font-bold text-slate-900">Ingresá por la conexión segura</h1>
                    <p className="mt-3 text-sm leading-relaxed text-slate-600">
                        Estás entrando por una dirección no segura (<span className="font-semibold">http</span>).
                        Para proteger tus datos y recibir las notificaciones, el sistema se usa solo desde https.
                    </p>

                    <a
                        href={secureUrl}
                        className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-bold uppercase tracking-wider text-white shadow-lg transition-opacity hover:opacity-90"
                        style={{ backgroundColor: BACAR_RED, boxShadow: `0 10px 20px -8px ${BACAR_RED}99` }}
                    >
                        Ir a la versión segura
                        <ArrowRight className="h-4 w-4" />
                    </a>

                    <div className="mt-6 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
                        Guardá este enlace en favoritos:
                        <span className="mt-1 block break-all font-semibold text-slate-700">{secureUrl}</span>
                    </div>
                </div>
            </div>
        </div>
    );
};

/**
 * true si se entró por http:// a un host que no es local (ahí se muestra la tarjeta).
 * Solo se activa si está definida REACT_APP_HTTPS_URL (la dirección https real),
 * para no mandar a nadie a https://<ip>, donde el certificado no es válido.
 */
export const isInsecureRemote = (): boolean => {
    if (!process.env.REACT_APP_HTTPS_URL) return false;
    const { protocol, hostname } = window.location;
    return protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
};
