@echo off
title Axcelasia Claims - set up
cd /d "%~dp0"
echo.
echo  Axcelasia Claims - one-time set-up
echo  ----------------------------------
echo  After this, the claims system starts by itself (hidden) every time you sign in to Windows,
echo  and updates are picked up by themselves. Open it with the "Axcelasia Claims" icon on your desktop.
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed. Open Command Prompt and run:  winget install OpenJS.NodeJS.LTS
  echo  Then double-click this file again.
  pause
  exit /b 1
)

rem 1. Start at Windows sign-in
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%STARTUP%\Axcelasia Claims.vbs" echo CreateObject("WScript.Shell").Run "wscript.exe ""%~dp0run-hidden.vbs""", 0, False
if errorlevel 1 ( echo  Could not add it to Windows start-up. & pause & exit /b 1 )
echo  [1/3] Added to Windows start-up.

rem 2. Desktop icon that opens the system in the browser
for /f "usebackq delims=" %%d in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"`) do set "DESK=%%d"
if not defined DESK set "DESK=%USERPROFILE%\Desktop"
> "%DESK%\Axcelasia Claims.url" (
  echo [InternetShortcut]
  echo URL=http://localhost:3000
)
echo  [2/3] Desktop icon "Axcelasia Claims" created.

rem 3. Start it now (closes an older copy if one is running)
wscript.exe "%~dp0run-hidden.vbs"
echo  [3/3] Starting now. The first start can take a few minutes while it prepares; please wait
node scripts\wait-ready.mjs
echo.
echo  All set. You can close this window. Next time, just use the desktop icon.
pause
