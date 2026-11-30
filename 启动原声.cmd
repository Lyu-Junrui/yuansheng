@echo off
cd /d "%~dp0"
if not exist ".local\electron\electron.exe" (
  echo Electron runtime is missing. See README.md.
  pause
  exit /b 1
)
start "" ".local\electron\electron.exe" "%CD%"
