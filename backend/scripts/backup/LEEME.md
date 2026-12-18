# Copia de Seguridad Diaria - Sistema de Tickets

Este script (`backup.ps1`) realiza una copia de seguridad automatizada de la base de datos MySQL y la carpeta de archivos adjuntos (`uploads`), subiéndolos de manera segura a Google Drive utilizando `rclone`.

## Requisitos Previos

1. **PowerShell 5.1** o superior (incluido en Windows Server).
2. **MySQL Client / mysqldump**: Asegurarse de que `mysqldump.exe` esté accesible en el PATH del sistema o configurar su ruta en la variable de entorno `MYSQLDUMP_PATH`.
3. **rclone**: Herramienta de línea de comandos para almacenamiento en la nube.

### Instalación y Configuración de rclone

1. Descargar e instalar rclone para Windows.
2. Configurar una conexión remota hacia Google Drive ejecutando en la terminal:
   ```cmd
   rclone config
   ```
   - Crear un nuevo remote (ej. nombrarlo `gdrive`).
   - Seleccionar `drive` (Google Drive).
   - Seguir las instrucciones para autenticarse con la cuenta de Google Workspace/Drive correspondiente.

## Configuración

El script lee automáticamente las variables desde el archivo `.env` ubicado en el directorio `backend/`. Las principales variables utilizadas son:

- `BACKUP_DIR`: Carpeta local temporal (por defecto `C:\Backups\tickets`).
- `MYSQLDUMP_PATH`: Ruta completa a `mysqldump.exe` (opcional si está en el PATH).
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME`, `DB_PASSWORD`: Datos de conexión a MySQL.
- `UPLOADS_DIR`: Carpeta local de adjuntos.
- `RCLONE_REMOTE`: Destino en rclone (por defecto `gdrive:Backups/SistemaTickets`).
- `RETENTION_DAYS`: Días de retención en la nube (por defecto `30`).
- `RCLONE_PATH`: Ruta completa a `rclone.exe` (opcional si está en el PATH).

## Probar a Mano

Ejecutar PowerShell como Administrador (o con permisos del usuario de servicio) y correr:

```powershell
powershell -ExecutionPolicy Bypass -File "C:\ruta\al\proyecto\backend\scripts\backup\backup.ps1"
```

Revisar la carpeta de logs local (`C:\Backups\tickets\logs\`) para verificar el resultado.

## Programación de Tarea Diaria (02:00)

**Importante:** rclone guarda la conexión a Drive en la configuración del usuario que corrió `rclone config` (`%APPDATA%\rclone\rclone.conf`). La tarea tiene que correr **con ese mismo usuario**, no como `SYSTEM`; si no, no encuentra el remoto `gdrive`.

En el servidor (`C:\ST - Bacar`), en una consola como Administrador:

```cmd
schtasks /create /tn "SistemaTickets_BackupDiario" /sc DAILY /st 02:00 /ru "<DOMINIO\usuario>" /rp * /rl HIGHEST /f /tr "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"C:\ST - Bacar\backend\scripts\backup\backup.ps1\""
```

`/rp *` pide la contraseña del usuario: así la tarea corre aunque no haya sesión iniciada. Para probarla sin esperar a las 02:00: `schtasks /run /tn "SistemaTickets_BackupDiario"` y revisar el log del día.

Si el script termina con error, el Programador de tareas muestra "Último resultado" distinto de `0x0`. Revisarlo de vez en cuando (o mirar que en Drive aparezca el zip del día).

## Plan de Restauración

### 1. Restaurar Base de Datos
1. Descargar el archivo ZIP correspondiente desde Google Drive (`<remote>/db/db_YYYY-MM-DD_HHmm.zip`).
2. Descomprimir el archivo para obtener el volcado `.sql`.
3. Ejecutar el comando de restauración en la terminal:
   Recomendado: restaurar primero en una base de prueba (`CREATE DATABASE tickets_prueba;`) y revisar antes de pisar la de producción.
   ```cmd
   mysql -h <host> -u <usuario> -p --default-character-set=utf8mb4 <nombre_base_datos> < ruta_al_archivo.sql
   ```

### 2. Restaurar Archivos de Carga (`uploads`)
1. Copiar o sincronizar los archivos desde Google Drive usando rclone hacia la carpeta local del backend:
   ```cmd
   rclone copy gdrive:Backups/SistemaTickets/uploads/ C:\ruta\al\proyecto\backend\uploads/
   ```
