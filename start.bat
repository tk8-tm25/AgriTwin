@echo off
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"
if exist local.bat call local.bat
if not exist "%PY%" if exist ".venv-chronos\Scripts\python.exe" set "PY=.venv-chronos\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" -B server.py --open
if errorlevel 1 pause
