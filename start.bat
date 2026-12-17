@echo off
setlocal
title Steam Family Analytics
cd /d "%~dp0"

rem Nota: la ruta puede contener parentesis como (1), por lo que evitamos bloques if ( ... ).
if not exist "SteamFamilyAnalytics.exe" goto :fromsource
start "" "SteamFamilyAnalytics.exe" %*
goto :end

:fromsource
cd /d "%~dp0backend"
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY goto :nopython

if exist ".venv\Scripts\python.exe" goto :venvok
echo Creando entorno virtual de Python...
%PY% -m venv .venv
if errorlevel 1 goto :fail

:venvok
echo Comprobando dependencias...
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt
if errorlevel 1 goto :fail

if exist "..\frontend\dist\index.html" goto :run
if exist ".venv\Scripts\npm.exe" set "PATH=%CD%\.venv\Scripts;%PATH%"
where npm >nul 2>nul
if errorlevel 1 goto :nonode
echo Compilando el frontend...
pushd "..\frontend"
call npm install --no-audit --no-fund
call npm run build
popd
if not exist "..\frontend\dist\index.html" goto :fail

:run
start "" ".venv\Scripts\pythonw.exe" desktop.py %*
goto :end

:nopython
echo No se encontro Python. Instala Python 3.10+ desde https://www.python.org/downloads/ o usa SteamFamilyAnalytics.exe.
goto :fail
:nonode
echo Falta frontend\dist y no hay Node.js para compilarlo. Ejecuta build.bat para instalar el compilador.
:fail
echo.
echo Ha ocurrido un error. Revisa los mensajes anteriores.
pause
:end
endlocal
