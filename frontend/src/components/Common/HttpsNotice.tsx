import React from 'react';
import { Lock } from 'lucide-react';

export const HttpsNotice: React.FC = () => {
    // Si se definió REACT_APP_HTTPS_URL (ej. https://tickets.bacar.com.ar) se usa esa base;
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
        <div className="fixed inset-0 flex items-center justify-center bg-gradient-to-br from-blue-900 via-indigo-900 to-slate-900 p-4 z-50">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8 text-center border border-slate-100">
                <div className="mx-auto flex items-center justify-center h-16 w-16 rounded-full bg-blue-50 text-blue-600 mb-6 shadow-inner">
                    <Lock className="h-8 w-8" />
                </div>
                
                <h1 className="text-2xl font-bold text-slate-900 mb-3">
                    Ingresá por la conexión segura
                </h1>
                
                <p className="text-slate-600 text-sm leading-relaxed mb-6">
                    Estás entrando por una dirección no segura (http). Para proteger tus datos, el sistema se usa solo desde https.
                </p>
                
                <a
                    href={secureUrl}
                    className="inline-block w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-6 rounded-xl transition duration-200 shadow-lg shadow-blue-600/30 text-center mb-6"
                >
                    Ir a la versión segura
                </a>
                
                <p className="text-xs text-slate-400 break-all">
                    Tip: guardá este enlace en favoritos <span className="text-slate-600 font-medium block mt-1">{secureUrl}</span>
                </p>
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
