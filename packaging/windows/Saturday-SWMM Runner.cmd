@echo off
rem Saturday-SWMM Runner: lets Saturday-SWMM Online (saturday-swmm.com) run 2D models on this computer.
rem Keep this window open while you work; close it to stop the Runner.
setlocal
cd /d "%~dp0"
title Saturday-SWMM
set PYTHONNOUSERSITE=1
set PYTHONDONTWRITEBYTECODE=
if not exist "%~dp0python\python.exe" (
  echo The "python" folder is missing. Unzip the whole Saturday-SWMM folder and try again.
  pause
  exit /b 1
)
echo Starting the Saturday-SWMM Runner - its page opens in your browser in a moment...
"%~dp0python\python.exe" -m app.launcher --runner %*
if errorlevel 1 (
  echo.
  echo Saturday-SWMM stopped with an error. See the messages above.
  pause
)
