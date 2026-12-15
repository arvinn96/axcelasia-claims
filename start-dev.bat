@echo off
title Axcelasia Claims (developer mode)
cd /d "%~dp0"
echo Developer mode runs at http://localhost:3001 and keeps its files apart from start.bat, so both can run at once.
echo Pages are compiled on first visit, so it is slower. Use start.bat for normal use.
set NEXT_DIST_DIR=.next-dev
call npx next dev -p 3001
pause
