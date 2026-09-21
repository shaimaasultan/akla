@echo off
REM AKLA - Start script (Windows)
REM Starts the local server that hosts both the public site and the admin panel,
REM then opens them in your browser. Close this window (or press Ctrl+C) to stop.
REM
REM Optional environment variables:
REM   PORT=5000        use a different port (default 4000)
REM   NO_BROWSER=1     don't open the browser automatically

setlocal
cd /d "%~dp0"

if not defined PORT set PORT=4000

echo.
echo AKLA - Global Menu Viewer
echo ==================================================
echo.

REM Node.js is required
node --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install it from https://nodejs.org/ and run this file again.
    pause
    exit /b 1
)

REM Install dependencies on first run
if not exist "node_modules\express" (
    echo Installing dependencies ^(first run only^)...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
    echo.
)

REM If something is already listening on the port, don't start a second server
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo Port %PORT% is already in use - assuming Akla is already running.
    if not defined NO_BROWSER (
        start "" "http://localhost:%PORT%/ui.html"
        start "" "http://localhost:%PORT%/admin.html"
    )
    echo.
    pause
    exit /b 0
)

echo Public site : http://localhost:%PORT%/ui.html
echo Admin panel : http://localhost:%PORT%/admin.html
echo.
echo Press Ctrl+C or close this window to stop the server.
echo.

REM Open the browser a moment after the server has had time to start
if not defined NO_BROWSER (
    start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start "" http://localhost:%PORT%/ui.html & start "" http://localhost:%PORT%/admin.html"
)

node admin\server.js

echo.
echo Server stopped.
pause
endlocal
