@echo off
REM AUTO-TAG DISHES - Batch Script
REM Quick runner for auto-tagging dishes on Windows
REM Usage: run-auto-tag.bat

setlocal enabledelayedexpansion

echo.
echo 🍽️  AKLA Auto-Tagging System
echo ==================================================
echo.

REM Check if Node.js is installed
node --version >nul 2>&1
if errorlevel 1 (
    echo ❌ Error: Node.js is not installed or not in PATH
    echo Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

for /f "tokens=*" %%i in ('node --version') do set NODE_VERSION=%%i
echo ✓ Node.js %NODE_VERSION% detected
echo.

REM Run the auto-tag script
echo Processing dishes...
echo.

node autoTagDishes.js

if errorlevel 1 (
    echo.
    echo ❌ Auto-tagging failed with error
    pause
    exit /b 1
) else (
    echo.
    echo ✓ Auto-tagging completed successfully!
    echo Results saved to: auto-tag-results.json
    echo.
    pause
)

endlocal
