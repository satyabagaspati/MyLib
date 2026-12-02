@echo off
chcp 65001 >nul
title MyLib - Local Windows PDF Library
color 0B

echo =====================================================================
echo              MYLIB - LOCAL WINDOWS PDF LIBRARY
echo =====================================================================
echo.
echo Checking Python environment...

where python >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERROR] Python was not found on your system!
    echo Please install Python 3.8+ from https://www.python.org/downloads/
    echo and make sure to check "Add Python to PATH" during installation.
    echo.
    pause
    exit /b 1
)

python -c "import pypdf" >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0E
    echo [!] Missing Python package: pypdf
    echo Installing requirements...
    pip install -r requirements.txt
)

echo [OK] Python environment ready.
echo.
echo Starting MyLib local server...
echo.
echo ---------------------------------------------------------------------
echo App URL : http://127.0.0.1:54321
echo Status  : Running (Edge/Browser window will open automatically)
echo.
echo Tip: Keep this CMD window open while using MyLib.
echo Press Ctrl+C in this window to stop the server.
echo ---------------------------------------------------------------------
echo.

python app.py

pause
