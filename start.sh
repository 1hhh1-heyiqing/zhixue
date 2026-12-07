#!/usr/bin/env bash
# 智学题库学习系统：Linux / macOS 启动脚本
set -e
cd "$(dirname "$0")"

echo "============================================"
echo "  智学题库学习系统 V1.0"
echo "  地址 http://127.0.0.1:3081"
echo "  Ctrl+C 停止服务"
echo "============================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 没有找到 Node.js，请先安装 Node.js 24：https://nodejs.org"
  exit 1
fi

if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"; then
  echo "[错误] Node.js 版本太低（当前 $(node -v)），本项目需要 22.5 以上，建议 24。"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "首次运行，正在安装依赖（只有 express 一个）..."
  npm install --omit=dev
fi

exec node server.js
