@echo off
rem Double-click to start the local demo of IAS Florida (both apps + database). Keep this window open; Ctrl+C stops the apps.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\start-demo.ps1"
if errorlevel 1 (
  echo.
  echo Something went wrong (see above). Press any key to close.  /  Algo fallo (mira arriba). Pulsa una tecla para cerrar.
  pause >nul
)
