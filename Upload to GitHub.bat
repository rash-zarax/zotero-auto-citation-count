@echo off
title Upload Auto-citation count to GitHub
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\upload.ps1"
echo.
pause
