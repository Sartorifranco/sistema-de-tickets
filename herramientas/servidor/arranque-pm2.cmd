@echo off
rem Arranque automatico del sistema de tickets al encender el servidor.
rem Lo ejecuta la tarea programada "ST-Bacar arranque" (al iniciar, con 1 minuto de espera).
rem Levanta todo lo guardado en pm2 (backend, Caddy-HTTPS, bacarguard-api).
rem Si se agrega o quita una app de pm2, correr "pm2 save" para que quede guardada.
set LOG=C:\ST - Bacar\herramientas\servidor\arranque-pm2.log
echo ==== %DATE% %TIME% ==== >> "%LOG%"
call "%APPDATA%\npm\pm2.cmd" resurrect >> "%LOG%" 2>&1
