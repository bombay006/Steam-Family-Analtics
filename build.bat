@echo off
setlocal
title Compilar Steam Family Analytics (.exe)
cd /d "%~dp0"

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY goto :nopython

if exist "backend\.venv\Scripts\python.exe" goto :venvok
echo Creando entorno virtual...
%PY% -m venv "backend\.venv"
if errorlevel 1 goto :fail

:venvok
echo Verificando herramientas de compilacion...
"backend\.venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r "backend\requirements-build.txt"
if errorlevel 1 goto :fail

"backend\.venv\Scripts\python.exe" build_exe.py
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo  Compilacion terminada: SteamFamilyAnalytics.exe
echo ============================================================
goto :end

:nopython
echo No se encontro Python 3.10+. Instalalo desde https://www.python.org/downloads/
:fail
echo.
echo Error durante la compilacion.
pause
:end
endlocal
