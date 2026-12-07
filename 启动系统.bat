@echo off
chcp 65001 >nul
title 智学题库学习系统 V1.0
cd /d "%~dp0"

echo ============================================
echo   智学题库学习系统 V1.0
echo   地址 http://127.0.0.1:3081
echo   启动后请勿关闭本窗口（关掉服务就停了）
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有找到 Node.js。
  echo        请先装 Node.js 24（https://nodejs.org），装完重开本窗口。
  echo.
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo [错误] Node.js 版本太低，当前是：
  node -v
  echo        本项目用到内置 node:sqlite，需要 22.5 以上，建议直接装 24。
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo 首次运行，正在安装依赖（只有 express 一个）...
  call npm install --omit=dev
  if errorlevel 1 (
    echo.
    echo [错误] 依赖装不上，检查网络或换个 npm 源再试。
    pause
    exit /b 1
  )
  echo.
)

start "" http://127.0.0.1:3081
node server.js

echo.
echo 服务已退出。如果上面有红字报错，把内容发出来。
pause
