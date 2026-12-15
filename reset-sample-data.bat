@echo off
cd /d "%~dp0"
echo This deletes the local test database and uploaded files, and recreates the sample data.
choice /m "Continue"
if errorlevel 2 exit /b 0
call npm run db:reset
pause
