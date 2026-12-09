@echo off
chcp 65001 > nul
setlocal
title K-STOCK MASTER - Stock Analysis Platform
cd /d "%~dp0"

echo =========================================================
echo   K-STOCK MASTER — 실시간 주식 분석 플랫폼
echo =========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [안내] 이 PC에 Node.js가 설치되어 있지 않습니다.
    echo   https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행해주세요.
    pause
    exit /b 1
)

for /f "tokens=1 delims=v." %%a in ('node -v') do set NODE_MAJOR=%%a
if %NODE_MAJOR% LSS 20 (
    echo [안내] 현재 설치된 Node.js 버전이 너무 낮습니다. ^(20 버전 이상 필요^)
    node -v
    pause
    exit /b 1
)

echo   서버를 시작합니다... ^(잠시 후 브라우저가 자동으로 열립니다^)
echo   접속 주소: http://localhost:3000
echo   종료하려면 이 검은 창을 닫아주세요.
echo =========================================================
echo.

start "" /b powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process http://localhost:3000"

node server.js
echo.
echo [안내] 서버가 종료되었습니다.
pause
