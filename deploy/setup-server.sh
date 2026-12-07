#!/usr/bin/env bash
# 智学题库 —— 服务器端首次部署脚本（在 ECS 上执行）
set -euo pipefail

NODE_VER=24.16.0
NODE_DIR=/opt/node24
APP_DIR=/opt/zhixue

echo "==> 1/5 安装 Node ${NODE_VER} 到 ${NODE_DIR}（不动系统自带的 node 20）"
if [ ! -x "${NODE_DIR}/bin/node" ]; then
  cd /tmp
  curl -fsSLO "https://nodejs.org/dist/v${NODE_VER}/node-v${NODE_VER}-linux-x64.tar.xz"
  mkdir -p "${NODE_DIR}"
  tar -xJf "node-v${NODE_VER}-linux-x64.tar.xz" -C "${NODE_DIR}" --strip-components=1
fi
"${NODE_DIR}/bin/node" -v
"${NODE_DIR}/bin/node" -e "const{DatabaseSync}=require('node:sqlite');new DatabaseSync(':memory:');console.log('node:sqlite ok')"

echo "==> 2/5 准备目录与运行账号"
id -u zhixue >/dev/null 2>&1 || useradd --system --home "${APP_DIR}" --shell /usr/sbin/nologin zhixue
mkdir -p "${APP_DIR}/var"
chown -R zhixue:zhixue "${APP_DIR}"

echo "==> 3/5 生成 .env（演示令牌只在这里，不进任何页面）"
if [ ! -f "${APP_DIR}/.env" ]; then
  TOKEN=$("${NODE_DIR}/bin/node" -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
  cat > "${APP_DIR}/.env" <<EOF
PORT=3081
HOST=127.0.0.1
COOKIE_SECURE=1
DEMO_TOKEN=${TOKEN}
EOF
  chown zhixue:zhixue "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
  echo "演示令牌已生成：${TOKEN}"
else
  echo "沿用已有 .env"
fi

echo "==> 4/5 写 systemd 单元"
cat > /etc/systemd/system/zhixue.service <<EOF
[Unit]
Description=Zhixue Quiz System
After=network.target

[Service]
Type=simple
User=zhixue
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
ExecStart=${NODE_DIR}/bin/node server.js
Restart=always
RestartSec=3
# 加固：只读系统盘 + 仅可写自身目录
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=${APP_DIR}/var
# 日志走 journald
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload

echo "==> 5/5 完成，等待代码同步"
echo "APP_DIR=${APP_DIR} NODE_DIR=${NODE_DIR}"
