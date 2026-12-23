<#
.SYNOPSIS
    Script de copia de seguridad diaria para base de datos MySQL y carpeta de uploads, utilizando rclone hacia Google Drive.
.DESCRIPTION
    Lee la configuración del archivo .env del backend (o variables de entorno), realiza un mysqldump seguro usando un archivo de credenciales temporal, comprime el volcado en un ZIP, valida que no esté vacío, lo sincroniza y limpia respaldos antiguos locales y remotos.
#>

$ErrorActionPreference = "Stop"

# Directorio base del script (backend/scripts/backup)
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$BackendDir = Resolve-Path (Join-Path $ScriptDir "..\..")

# 1. Cargar variables desde .env si existe
$EnvPath = Join-Path $BackendDir ".env"
if (Test-Path $EnvPath) {
    Get-Content $EnvPath | ForEach-Object {
        if ($_ -match '^\s*([^#\s][^=]*?)\s*=\s*(.*)\s*$') {
            $name = $Matches[1].Trim()
            $value = $Matches[2].Trim().Trim('"').Trim("'")
            if (-not [Environment]::GetEnvironmentVariable($name, "Process")) {
                [Environment]::SetEnvironmentVariable($name, $value, "Process")
            }
        }
    }
}

# 2. Configuración de parámetros con valores por defecto y sobreescribibles por entorno
$BackupDir = if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { "C:\Backups\tickets" }
$MysqldumpPath = if ($env:MYSQLDUMP_PATH) { $env:MYSQLDUMP_PATH } else { "mysqldump" }
$DbHost = if ($env:DB_HOST) { $env:DB_HOST } else { "localhost" }
$DbPort = if ($env:DB_PORT) { $env:DB_PORT } else { "3306" }
$DbUser = if ($env:DB_USER) { $env:DB_USER } else { "root" }
$DbName = if ($env:DB_NAME) { $env:DB_NAME } else { "ticket_system" }
$DbPassword = $env:DB_PASSWORD
$UploadsDir = if ($env:UPLOADS_DIR) { $env:UPLOADS_DIR } else { Join-Path $BackendDir "uploads" }
$RcloneRemote = if ($env:RCLONE_REMOTE) { $env:RCLONE_REMOTE } else { "gdrive:Backups/SistemaTickets" }
$RclonePath = if ($env:RCLONE_PATH) { $env:RCLONE_PATH } else { "rclone" }
$RetentionDays = if ($env:RETENTION_DAYS) { [int]$env:RETENTION_DAYS } else { 30 }

# 3. Preparación de directorios y logs
$LogsDir = Join-Path $BackupDir "logs"
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }
if (-not (Test-Path $LogsDir)) { New-Item -ItemType Directory -Path $LogsDir | Out-Null }

$Timestamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$LogFile = Join-Path $LogsDir "backup_$Timestamp.log"

function Write-Log {
    param ([string]$Message)
    $LogEntry = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') - $Message"
    Write-Output $LogEntry
    Add-Content -Path $LogFile -Value $LogEntry
}

function Assert-ExitCode {
    param ([string]$Paso)
    if ($LASTEXITCODE -ne 0) { throw "$Paso terminó con código $LASTEXITCODE (ver logs en $LogsDir)." }
}

try {
    Write-Log "Iniciando proceso de respaldo..."
    if (-not $DbPassword) { throw "Falta DB_PASSWORD (en el .env del backend o en el entorno)." }

    # 4. Archivo de credenciales temporal (la contraseña no va en la línea de comandos).
    #    Sin BOM: MySQL no siempre acepta archivos de opciones con BOM.
    $TempConfig = [System.IO.Path]::GetTempFileName()
    $cnfContent = "[client]`r`nhost=`"$DbHost`"`r`nport=$DbPort`r`nuser=`"$DbUser`"`r`npassword=`"$DbPassword`"`r`n"
    [System.IO.File]::WriteAllText($TempConfig, $cnfContent, (New-Object System.Text.UTF8Encoding($false)))

    $SqlFile = Join-Path $BackupDir "db_$Timestamp.sql"
    $ZipFile = Join-Path $BackupDir "db_$Timestamp.zip"

    # --result-file escribe el volcado directo a disco: pasarlo por la tubería de
    # PowerShell 5.1 rompe los acentos y la ñ.
    Write-Log "Generando volcado de base de datos ($DbName)..."
    $DumpErr = Join-Path $LogsDir "mysqldump_$Timestamp.err"
    & $MysqldumpPath "--defaults-extra-file=$TempConfig" --single-transaction --routines --triggers --events --default-character-set=utf8mb4 "--result-file=$SqlFile" $DbName 2> $DumpErr
    Assert-ExitCode "mysqldump"

    # 5. Validar que el volcado esté completo
    if (-not (Test-Path $SqlFile) -or (Get-Item $SqlFile).Length -eq 0) {
        throw "El volcado SQL no se generó o está vacío."
    }
    $Ultima = Get-Content -Path $SqlFile -Tail 1
    if ($Ultima -notmatch 'Dump completed') {
        throw "El volcado SQL parece incompleto (no termina con 'Dump completed')."
    }
    Write-Log ("Volcado OK: {0:N1} MB" -f ((Get-Item $SqlFile).Length / 1MB))

    Write-Log "Comprimiendo volcado SQL a ZIP..."
    Compress-Archive -Path $SqlFile -DestinationPath $ZipFile -Force
    Remove-Item -Path $SqlFile -Force

    # 6. Subida con rclone
    Write-Log "Subiendo volcado a Google Drive ($RcloneRemote/db/)..."
    & $RclonePath copy $ZipFile "$RcloneRemote/db/" "--log-file=$LogsDir\rclone.log" --log-level INFO
    Assert-ExitCode "rclone copy (base)"

    if (Test-Path $UploadsDir) {
        # Incremental: solo sube lo nuevo; lo borrado localmente se mueve a uploads-borrados/<fecha>.
        Write-Log "Sincronizando adjuntos ($UploadsDir)..."
        $DeleteDateFolder = Get-Date -Format "yyyy-MM-dd"
        & $RclonePath sync $UploadsDir "$RcloneRemote/uploads/" --backup-dir "$RcloneRemote/uploads-borrados/$DeleteDateFolder" "--log-file=$LogsDir\rclone.log" --log-level INFO
        Assert-ExitCode "rclone sync (adjuntos)"
    } else {
        Write-Log "Aviso: la carpeta de adjuntos no existe en $UploadsDir, se omite."
    }

    # 7. Limpieza local (zips de más de 7 días)
    Write-Log "Limpiando copias locales de más de 7 días..."
    Get-ChildItem -Path $BackupDir -Filter "db_*.zip" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -Force

    # 8. Limpieza en Drive
    Write-Log "Limpiando copias en Drive de más de $RetentionDays días..."
    & $RclonePath delete "$RcloneRemote/db/" --min-age "${RetentionDays}d" "--log-file=$LogsDir\rclone.log" --log-level INFO
    Assert-ExitCode "rclone delete (base)"
    & $RclonePath delete "$RcloneRemote/uploads-borrados/" --min-age "${RetentionDays}d" --rmdirs "--log-file=$LogsDir\rclone.log" --log-level INFO
    # uploads-borrados puede no existir todavía: no se trata como error.

    Write-Log "Respaldo completado exitosamente."
}
catch {
    Write-Log "ERROR CRÍTICO: $_"
    exit 1
}
finally {
    if ($SqlFile -and (Test-Path $SqlFile)) { Remove-Item -Path $SqlFile -Force }
    if ($TempConfig -and (Test-Path $TempConfig)) {
        Remove-Item -Path $TempConfig -Force
    }
}
