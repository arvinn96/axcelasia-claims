@echo off
title Axcelasia Claims
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Open Command Prompt and run:  winget install OpenJS.NodeJS.LTS
  echo Then close this window and double-click start.bat again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing components. This takes a few minutes...
  call npm install
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
)
fc /b package.json node_modules\.package-stamp.json >nul 2>nul
if errorlevel 1 (
  echo Updating components...
  call npm install
  if errorlevel 1 ( echo Install failed. & pause & exit /b 1 )
  copy /y package.json node_modules\.package-stamp.json >nul
)
node scripts\start.mjs
pause
