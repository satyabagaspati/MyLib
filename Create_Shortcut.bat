@echo off
title Create MyLib Desktop / Folder Shortcut
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $dir = (Get-Location).Path; $sc = $ws.CreateShortcut((Join-Path $dir 'MyLib.lnk')); $sc.TargetPath = 'C:\Windows\System32\wscript.exe'; $sc.Arguments = '\"' + (Join-Path $dir 'static\launcher.vbs') + '\"'; $sc.WorkingDirectory = $dir; $sc.IconLocation = (Join-Path $dir 'static\img\mylib-logo.ico') + ',0'; $sc.Description = 'MyLib - Local Windows PDF Library'; $sc.Save()"

if exist "MyLib.lnk" (
    echo [OK] MyLib.lnk shortcut created with custom MyLib icon!
) else (
    echo [ERROR] Failed to create shortcut.
)
pause
