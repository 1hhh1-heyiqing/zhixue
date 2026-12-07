'use strict';
/**
 * 口令轮换：把指定账号的口令换成随机强口令（默认 admin 与 student）
 *
 * 用法：node tools/rotate-password.js [用户名...]
 * 新口令只打印一次到终端，不写进任何文件、不进数据库明文字段
 */
const crypto = require('node:crypto');
const auth = require('../lib/auth');
const { get } = require('../lib/db');

function strong() {
  // 去掉容易看混的 0/O/1/l/I
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (const b of crypto.randomBytes(20)) out += alphabet[b % alphabet.length];
  return out;
}

for (const u of process.argv.slice(2).length ? process.argv.slice(2) : ['admin', 'student']) {
  const pwd = strong();
  const row = get().prepare('SELECT id FROM users WHERE username = ?').get(u);
  if (!row) {
    console.log(`${u}: 不存在，跳过`);
    continue;
  }
  auth.changePassword(Number(row.id), pwd);
  console.log(`${u}\t${pwd}`);
}
