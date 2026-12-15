@echo off
title Axcelasia Claims - turn off auto-start
cd /d "%~dp0"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Axcelasia Claims.vbs" >nul 2>nul
echo  Auto-start removed: the claims system will no longer start when you sign in.
node scripts\stop.mjs
echo  To start it by hand later, double-click start.bat (or "Set up auto-start.bat" to turn auto-start back on).
pause
