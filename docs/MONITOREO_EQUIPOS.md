# Monitoreo de Equipos (HWAgente)

Esta sección integra el sistema de tickets con el agente [HWAgente](https://github.com/surlymeyer24/HWAgente) para monitorear el hardware de las PCs de la empresa.

## Arquitectura

```
[PC Windows] → HWAgente (servicio) → Firebase Firestore ← Backend (Firebase Admin) ← Sistema de Tickets (frontend)
```

- **HWAgente**: Ejecutable que corre como servicio en cada PC. Recolecta CPU, RAM, discos, errores del sistema, aplicaciones activas, AnyDesk ID, etc.
- **Firebase Firestore**: Almacena los datos en la colección `computadoras`. Cada documento es un equipo (document ID = UUID del equipo).
- **Backend**: Lee `computadoras` con Firebase Admin y lo expone en `GET /api/monitoring/equipos`, solo para admin/agente con el permiso `monitoring.equipos`.
- **Sistema de Tickets (frontend)**: Consume ese endpoint con la sesión del sistema de tickets. No lee Firestore directamente.

## Configuración

### 1. Firebase Admin en el backend

`FIREBASE_CREDENTIALS` (en `backend/.env`) debe apuntar a una cuenta de servicio del mismo proyecto donde escribe HWAgente (`devbac-42d14`). Ver `backend/src/config/firebase.js`.

### 2. Reglas de Firestore

Las reglas están en `firestore.rules`. Publicalas en [Firebase Console](https://console.firebase.google.com) → Firestore → Reglas (o con `firebase deploy --only firestore:rules`):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /computadoras/{document} {
      allow read, write: if false;
    }
    match /tareas/{document} {
      allow read, write: if false;
    }
  }
}
```

**Nota**: El HWAgente usa `serviceAccountKey.json` (Firebase Admin) para escribir y el backend usa Firebase Admin para leer; Admin no pasa por estas reglas. Ningún cliente web debe poder leer `computadoras`: contiene hostnames, IP pública, AnyDesk ID y usuarios de cada PC.

### 3. HWAgente en cada PC

1. Clonar o descargar [HWAgente](https://github.com/surlymeyer24/HWAgente)
2. En `config/config.py` o dentro del build, el agente debe apuntar al mismo proyecto Firebase (`devbac-42d14`)
3. Colocar `serviceAccountKey.json` en `auth/serviceAccountKey.json` (descargar desde Firebase Console → Configuración del proyecto → Cuentas de servicio)
4. Ejecutar el agente (o instalarlo como servicio). Se auto-instala como "Agente de Monitoreo IT"

### 4. Estructura de datos en Firestore

Cada documento en `computadoras` tiene (ejemplo):

- `uuid`, `hostname`, `sistema_operativo`, `procesador`, `ram_total_gb`
- `cpu_uso_porcentaje`, `ram_uso_porcentaje`
- `discos`, `servicios_criticos`, `errores_recientes`, `aplicaciones_activas`
- `ip_publica`, `anydesk_id`
- `ultima_sincronizacion` (timestamp)

## Uso en el sistema de tickets

- **Admin** y **Agente** ven el menú "🖥️ Monitoreo Equipos"
- Tarjetas por equipo: hostname, CPU, RAM, última sync, indicador de estado (verde/amarillo/rojo según antigüedad)
- Clic en una tarjeta abre el detalle: discos, servicios críticos, errores, apps activas, AnyDesk ID

## Variables de entorno (opcional)

Si querés sobrescribir la config de Firebase:

```env
REACT_APP_FIREBASE_API_KEY=...
REACT_APP_FIREBASE_AUTH_DOMAIN=...
REACT_APP_FIREBASE_PROJECT_ID=...
REACT_APP_FIREBASE_STORAGE_BUCKET=...
REACT_APP_FIREBASE_MESSAGING_SENDER_ID=...
REACT_APP_FIREBASE_APP_ID=...
REACT_APP_FIREBASE_MEASUREMENT_ID=...
```
