@echo off
chcp 65001 >nul
title 智学题库学习系统 V1.0
cd /d D:\deepseek\zhixue
echo ============================================
echo   智学题库学习系统 V1.0
echo   启动后请勿关闭本窗口（关了服务就停了）
echo   地址：http://127.0.0.1:3081
echo   账号：admin / admin123    student / student123
echo ============================================
echo.
start "" http://127.0.0.1:3081
node server.js
echo.
echo 服务已退出（若上面有红字报错，把内容发我）
pause
