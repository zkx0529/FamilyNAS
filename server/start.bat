@echo off
title FamilyNAS Server
cd /d %~dp0
echo ============================================
echo   FamilyNAS starting...
echo   First time: open http://localhost:8787
echo   on THIS computer to create the admin account.
echo   Keep this window open. Press Ctrl+C to stop.
echo ============================================
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" src\index.js
) else (
  node src\index.js
)
echo.
echo FamilyNAS stopped.
pause
