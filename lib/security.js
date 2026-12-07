'use strict';

/**
 * 轻量安全层（不引第三方依赖）
 *
 * 对外发布时必须挡住的三件事：
 *   1) 撞库 —— 登录/注册按 IP 与账号双计数，超限直接锁一段时间
 *   2) CSRF —— POST 一律校验 Origin/Referer 与本机同源（配合 SameSite=Lax）
 *   3) 爬虫/快照 —— 全站 noindex，robots 全禁，响应头去指纹
 *
 * 另外拒绝在页面上写任何口令：演示入口走环境变量里的随机令牌，
 * 令牌不出现在任何 HTML 里，爬虫拿不到也就无从登录。
 */

const crypto = require('node:crypto');

/** 取真实客户端 IP：nginx 反代后靠 X-Forwarded-For，直连时退回 socket */
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = xff || (req.socket && req.socket.remoteAddress) || '';
  return ip.replace(/^::ffff:/, '') || 'unknown';
}

/** 定长比较，避免按字符提前返回泄露长度信息 */
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

/**
 * 计数限流器：窗口内超过 max 次就锁 blockMs。
 * 纯内存，单进程足够；进程重启即清零，对本站是可接受的。
 */
function createLimiter({ max, windowMs, blockMs }) {
  const map = new Map();
  let lastSweep = 0;
  // 自检脚本一个进程里要跑几十次登录，限流会把测试自己挡住
  const off = process.env.LIMIT_OFF === '1';

  function sweep(now) {
    if (now - lastSweep < 60_000) return;
    lastSweep = now;
    for (const [k, v] of map) {
      const blockedUntil = v.blockedUntil || 0;
      if (blockedUntil <= now && v.resetAt <= now) map.delete(k);
    }
  }

  return {
    hit(key) {
      if (off) return { ok: true, left: max };
      const now = Date.now();
      sweep(now);
      let e = map.get(key);
      if (!e || e.resetAt <= now) {
        e = { count: 0, resetAt: now + windowMs, blockedUntil: 0 };
        map.set(key, e);
      }
      if (e.blockedUntil > now) {
        return { ok: false, retryAfter: Math.ceil((e.blockedUntil - now) / 1000) };
      }
      e.count += 1;
      if (e.count > max) {
        e.blockedUntil = now + blockMs;
        return { ok: false, retryAfter: Math.ceil(blockMs / 1000) };
      }
      return { ok: true, left: max - e.count };
    },
    reset(key) {
      map.delete(key);
    },
    size() {
      return map.size;
    }
  };
}

/** 全站安全响应头；CSP 里 style 必须放开 inline，模板大量用 style 属性 */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
}

/**
 * 跨站 POST 拦截。
 * 浏览器发跨站表单/请求一定带 Origin（或至少 Referer），
 * 两者都没有的多半是命令行工具，不构成 CSRF 风险，放过。
 */
function originGuard(req, res, next) {
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'DELETE') return next();
  const host = String(req.headers.host || '');
  const origin = req.headers.origin;
  const referer = req.headers.referer;

  const sameHost = (u) => {
    try {
      return new URL(u).host === host;
    } catch {
      return false;
    }
  };

  if (origin && !sameHost(origin)) {
    return res.status(403).type('text/plain').send('跨站请求已被拒绝');
  }
  if (!origin && referer && !sameHost(referer)) {
    return res.status(403).type('text/plain').send('跨站请求已被拒绝');
  }
  next();
}

module.exports = { clientIp, safeEqual, createLimiter, securityHeaders, originGuard };
