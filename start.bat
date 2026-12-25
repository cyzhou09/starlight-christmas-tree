@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if not errorlevel 1 (
  node serve.mjs %*
  exit /b %errorlevel%
)

where py >nul 2>nul
if not errorlevel 1 (
  py serve.py %*
  exit /b %errorlevel%
)

where python >nul 2>nul
if not errorlevel 1 (
  python serve.py %*
  exit /b %errorlevel%
)

echo.
echo Node.js or Python 3 was not found.
echo Please install Node.js 18+ or Python 3, then run in a terminal:
echo     python serve.py
echo or  node serve.mjs
echo.
pause
