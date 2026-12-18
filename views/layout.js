'use strict';
/**
 * 智学题库学习系统 V1.0 —— 页面骨架
 *
 * 零构建：所有页面都是模板字符串拼出来的字符串，服务端直出 HTML。
 * 约定：
 *   · esc() 一律包裹用户可控内容，禁止裸插值
 *   · 导航高亮由 active 决定，登录页不走 layout（无导航）
 *   · 产品名只在 PRODUCT 出现一次，改一处全站生效
 */

const PRODUCT = '智学题库学习系统 V1.0';
const SHORT = '智学题库';

/** HTML 转义 */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 提示条 */
function alertBox(text, kind) {
  if (!text) return '';
  return `<div class="alert ${kind || ''}">${esc(text)}</div>`;
}

/** 题型中文 */
const TYPE_LABEL = { single: '单选', multi: '多选', judge: '判断', fill: '填空', short: '简答' };

/** 难度星级 */
function stars(n) {
  const v = Math.max(1, Math.min(5, Number(n) || 3));
  return '★'.repeat(v) + '☆'.repeat(5 - v);
}

/** 掌握度进度条 */
function masteryBar(v, label) {
  const p = Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100);
  const cls = p >= 75 ? 'ok' : p >= 50 ? '' : 'bad';
  return `<div class="bar ${cls}" title="掌握度 ${p}%"><i style="width:${p}%"></i></div>
    <div class="kv">${esc(label || '')} ${p}%</div>`;
}

/** 导航项 */
const NAV = [
  { href: '/dashboard', text: '学习台' },
  { href: '/bank', text: '题库' },
  { href: '/mybank', text: '我的题库' },
  { href: '/papers', text: '试卷' },
  { href: '/wrongbook', text: '错题本' },
  { href: '/review', text: '今日复习' },
  { href: '/report', text: '学习报告' }
];

/** 品牌标识（纯 CSS 方块字，不依赖图片资源） */
const BRAND_MARK = '<span class="brand-mark" aria-hidden="true">智</span>';

/** 整页骨架 */
function layout({ title, user, active, body }) {
  const navLinks = NAV.map(
    (n) => `<a href="${n.href}" class="${active === n.href ? 'on' : ''}">${esc(n.text)}</a>`
  ).join('');
  const adminLink = user && user.role === 'admin'
    ? `<a href="/admin" class="${active === '/admin' ? 'on' : ''}">管理后台</a>
       <a href="/admin/users" class="${active === '/admin/users' ? 'on' : ''}">用户管理</a>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(title)} · ${SHORT}</title>
<link rel="stylesheet" href="/assets/app.css">
</head>
<body>
<nav class="nav">
  <a class="brand" href="/dashboard">${BRAND_MARK}<span class="brand-text">${SHORT}<em>学习系统</em></span></a>
  <div class="nav-links">${navLinks}${adminLink}</div>
  <div class="nav-user">
    ${user ? `<span class="who">${esc(user.nick)}${user.role === 'admin' ? '<span class="tag brand">管理员</span>' : ''}</span>
    <a class="btn small ghost" href="/me">设置</a>
    <form method="post" action="/logout" style="margin:0"><button class="btn small ghost" type="submit">退出</button></form>`
    : `<a class="btn small" href="/login">登录</a>`}
  </div>
</nav>
<main class="wrap">
${body}
</main>
<footer><b>${PRODUCT}</b><span>主动刷题 · 即时判分 · 错题归档 · 记忆曲线复习</span></footer>
</body>
</html>`;
}

/** 无导航的独立页（登录 / 注册） */
function bareLayout({ title, card }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(title)} · ${SHORT}</title>
<link rel="stylesheet" href="/assets/app.css">
</head>
<body class="auth-body">
<div class="auth-wrap">
  <div class="auth-card">
    <div class="auth-head">
      ${BRAND_MARK}
      <h1>${PRODUCT}</h1>
      <p class="muted small">主动刷题 · 即时判分 · 错题归档 · 记忆曲线复习</p>
    </div>
    <div class="card auth-box">
      ${card}
    </div>
  </div>
</div>
<footer><b>${PRODUCT}</b><span>本地部署 · 数据自持</span></footer>
</body>
</html>`;
}

module.exports = { PRODUCT, SHORT, esc, alertBox, TYPE_LABEL, stars, masteryBar, layout, bareLayout, NAV };
