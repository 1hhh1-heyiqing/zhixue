#!/usr/bin/env bash
# 上线后自检：证书续期、权限隔离、页面是否泄露口令
set -uo pipefail
TOKEN=$(grep '^DEMO_TOKEN=' /opt/zhixue/.env | cut -d= -f2)

echo "== 证书续期 =="
crontab -l 2>/dev/null | grep -i acme || echo "（root crontab 无 acme 条目）"
systemctl list-timers --all 2>/dev/null | grep -i acme || true

echo "== 演示号权限 =="
SID=$(curl -s -i "http://127.0.0.1:3081/demo?t=${TOKEN}" | tr -d '\r' | awk -F'zx_sid=' '/^Set-Cookie/{split($2,a,";");print a[1]}' | head -1)
echo "sid=${SID:0:10}..."
curl -s -o /dev/null -w '  /admin/users -> %{http_code} (应为 403 或 302)\n' -H "Cookie: zx_sid=${SID}" http://127.0.0.1:3081/admin/users
curl -s -o /dev/null -w '  /mybank      -> %{http_code}\n' -H "Cookie: zx_sid=${SID}" http://127.0.0.1:3081/mybank

echo "== 页面口令泄露检查 =="
for want in student123 admin123; do
  n=$(curl -s http://127.0.0.1:3081/login | grep -c "$want" || true)
  echo "  /login 出现 $want : $n 次"
done

echo "== 错误口令计入限流 =="
curl -s -o /dev/null -w '  bad login -> %{http_code}\n' -d 'username=admin&password=nope' http://127.0.0.1:3081/login

echo "== 服务状态 =="
systemctl is-active zhixue
ss -lntp | grep 3081
