/**
 * Web Push nativas - Suscripción del usuario
 */
import api from '../config/axiosConfig';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

export function isPushSupported(): boolean {
    return typeof window !== 'undefined'
        && 'serviceWorker' in window.navigator
        && 'PushManager' in window
        && typeof Notification !== 'undefined';
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
}

/** iPhone / iPad / iPod (incl. iPadOS que se reporta como Mac). */
export function isIosDevice(): boolean {
    if (typeof window === 'undefined') return false;
    const ua = window.navigator.userAgent;
    if (/iphone|ipad|ipod/i.test(ua)) return true;
    // iPadOS 13+ puede reportarse como Macintosh con touch
    return /Macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1;
}

/** App instalada (PWA / Add to Home Screen). */
export function isStandaloneDisplay(): boolean {
    if (typeof window === 'undefined') return false;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

/**
 * true si este dispositivo no puede usar Web Push de forma fiable:
 * sin soporte, iOS/iPadOS fuera de PWA, o permiso denegado.
 */
export function isBrowserPushUnavailable(): boolean {
    if (!isPushSupported()) return true;
    if (isIosDevice() && !isStandaloneDisplay()) return true;
    return getNotificationPermission() === 'denied';
}

/** true si este navegador ya tiene una PushSubscription local. */
export async function hasLocalPushSubscription(): Promise<boolean> {
    if (!isPushSupported()) return false;
    try {
        const registration = await window.navigator.serviceWorker.getRegistration('/sw.js')
            || await window.navigator.serviceWorker.getRegistration();
        if (!registration) return false;
        const subscription = await registration.pushManager.getSubscription();
        return Boolean(subscription);
    } catch {
        return false;
    }
}

export const subscribeUserToPush = async () => {
    if (!isPushSupported()) {
        throw new Error('El navegador no soporta notificaciones Push.');
    }

    try {
        // 1. PEDIR PERMISO EXPLÍCITO PRIMERO
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
            throw new Error('Permiso de notificaciones denegado por el usuario.');
        }

        // 2. Si dio permiso, registramos el Service Worker
        const registration = await window.navigator.serviceWorker.register('/sw.js');
        await window.navigator.serviceWorker.ready;

        // 3. Obtener suscripción existente o crear una nueva
        let subscription = await registration.pushManager.getSubscription();

        if (!subscription) {
            const publicVapidKey = process.env.REACT_APP_VAPID_PUBLIC_KEY;
            if (!publicVapidKey) throw new Error('VAPID Key no configurada');

            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicVapidKey),
            });
        }

        // 4. Enviar al backend (subscription.toJSON() para serialización correcta)
        const subJson = subscription.toJSON();
        await api.post('/api/notifications/subscribe', subJson);
        return subscription;
    } catch (error) {
        console.error('[WebPush] Error al suscribir:', error);
        throw error;
    }
};
