@echo off
chcp 65001 >nul
cd /d "%~dp0"
title SoundCloud

if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron не установлен. Выполняю npm install...
  call npm install
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo.
  echo Не удалось установить Electron. Проверьте Node.js и интернет.
  pause
  exit /b 1
)

start "" "node_modules\electron\dist\electron.exe" .
ping -n 7 127.0.0.1 >nul

tasklist /FI "IMAGENAME eq electron.exe" 2>nul | find /i "electron.exe" >nul
if errorlevel 1 (
  echo.
  echo Похоже, приложение не запустилось.
  echo Журнал: %APPDATA%\soundcloud-player\app.log
  if exist "%APPDATA%\soundcloud-player\app.log" (
    echo.
    type "%APPDATA%\soundcloud-player\app.log"
  )
  echo.
  echo Возможные причины: приложение уже запущено, его блокирует антивирус
  echo или не установлен Node.js.
  pause
) else (
  echo SoundCloud запущен.
)
