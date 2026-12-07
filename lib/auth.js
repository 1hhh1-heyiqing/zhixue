'use strict';
/**
 * 智学题库学习系统 V1.0 —— 认证与会话
 *
 * 只依赖 node:crypto 与内置 node:sqlite：
 *   · 口令用 scrypt 加盐散列，比较时用 timingSafeEqual 防时序侧信道
 *   · 会话只把随机 sid 放进 HttpOnly Cookie（zx_sid），真正的用户身份查 sessions 表
 *   · 不引任何第三方中间件（cookie-parser / express-session 都不需要）
 */

const crypto = require('node:crypto');
const { get } = require('./db');

const COOKIE_NAME = 'zx_sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 会话 7 天
const KEY_LEN = 64;

/** 生成 16 字节随机盐（hex） */
function makeSalt() {
  return crypto.randomBytes(16).toString('hex');
}

/** 口令散列：scrypt(password, salt) → hex */
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), String(salt), KEY_LEN).toString('hex');
}

/** 常数时间比较口令 */
function verifyPassword(password, salt, expectedHex) {
  const actual = Buffer.from(hashPassword(password, salt), 'hex');
  const expected = Buffer.from(String(expectedHex || ''), 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/** 解析 Cookie 头（不引 cookie-parser） */
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** 新建会话，返回 sid */
function createSession(userId) {
  const db = get();
  const sid = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (sid, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sid, userId, now, now + SESSION_TTL_MS);
  return sid;
}

/** 注销单个会话 */
function destroySession(sid) {
  if (!sid) return;
  get().prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
}

/** 清理过期会话（启动时与登录时都可调用） */
function sweepSessions() {
  get().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

/**
 * 把 sid 写进 Cookie：HttpOnly + SameSite=Lax + 7 天。
 * 线上挂在 nginx 的 https 后面，由 COOKIE_SECURE=1 打开 Secure，
 * 否则浏览器不会在 http 下回传，本地调试也就废了。
 */
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

function setSessionCookie(res, sid) {
  res.append(
    'Set-Cookie',
    `${COOKIE_NAME}=${sid}; Path=/; HttpOnly; SameSite=Lax` +
      `${COOKIE_SECURE ? '; Secure' : ''}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  );
}

/** 清除 Cookie */
function clearSessionCookie(res) {
  res.append(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${COOKIE_SECURE ? '; Secure' : ''}; Max-Age=0`
  );
}

/** 按 sid 查当前用户，过期即视为未登录 */
function userBySid(sid) {
  if (!sid) return null;
  const db = get();
  const row = db.prepare(
    `SELECT u.id, u.username, u.nick, u.role, u.goal, u.status, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.sid = ?`
  ).get(sid);
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
    return null;
  }
  // 被封禁的账号会话立即失效（封禁时也已主动清会话，这里兜底）
  if (String(row.status || 'active') !== 'active') {
    db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
    return null;
  }
  return row;
}

/** 中间件：解析 req.user / req.sid（不拦未登录） */
function attachUser(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  req.sid = cookies[COOKIE_NAME] || '';
  req.user = userBySid(req.sid);
  res.locals.user = req.user || null;
  next();
}

/** 中间件：必须登录，否则跳登录页 */
function requireUser(req, res, next) {
  if (!req.user) return res.redirect(303, '/login?next=' + encodeURIComponent(req.originalUrl || '/'));
  next();
}

/** 中间件：必须是管理员 */
function requireAdmin(req, res, next) {
  if (!req.user) return res.redirect(303, '/login?next=' + encodeURIComponent(req.originalUrl || '/'));
  if (req.user.role !== 'admin') return res.status(403).send('需要管理员权限');
  next();
}

/** 注册：用户名唯一，口令至少 6 位 */
function register({ username, nick, password, goal }) {
  const db = get();
  const name = String(username || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new Error('用户名需为 3-20 位字母、数字或下划线');
  if (String(password || '').length < 6) throw new Error('口令至少 6 位');
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(name)) throw new Error('用户名已被占用');
  const salt = makeSalt();
  const info = db.prepare(
    'INSERT INTO users (username, nick, pass_hash, pass_salt, role, goal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(name, String(nick || name).trim() || name, hashPassword(password, salt), salt, 'student', String(goal || '').trim(), Date.now());
  return Number(info.lastInsertRowid);
}

/** 登录：成功返回用户行，失败抛错 */
function login(username, password) {
  const db = get();
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
  if (!row) throw new Error('用户名或口令不正确');
  if (!verifyPassword(password, row.pass_salt, row.pass_hash)) throw new Error('用户名或口令不正确');
  // 封禁优先于口令校验结果之后再判，避免把“账号存在”泄露给猜口令的人
  if (String(row.status || 'active') !== 'active') throw new Error('该账号已被封禁，请联系管理员');
  return row;
}

/** 改口令（管理后台与本人口令都用它） */
function changePassword(userId, newPassword) {
  if (String(newPassword || '').length < 6) throw new Error('口令至少 6 位');
  const salt = makeSalt();
  get().prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?')
    .run(hashPassword(newPassword, salt), salt, userId);
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_MS,
  makeSalt,
  hashPassword,
  verifyPassword,
  parseCookies,
  createSession,
  destroySession,
  sweepSessions,
  setSessionCookie,
  clearSessionCookie,
  userBySid,
  attachUser,
  requireUser,
  requireAdmin,
  register,
  login,
  changePassword
};
