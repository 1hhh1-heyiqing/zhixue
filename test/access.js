'use strict';
/**
 * 智学题库学习系统 V1.0 —— 归属 / 可见性 / 封禁 的端到端自检
 *
 * 与 test/run.js 同为真跑：临时库 + 独立端口 + 真 HTTP。
 * 覆盖四件事：
 *   1. 学生自建题库默认私有，别人看不到（列表与直链都拦住）
 *   2. 建者可以把自己的库公开分享，公开后别人能看能练，但仍不能改
 *   3. 管理员「删除用户」默认是封禁：立即踢下线、不能登录、解封后恢复
 *   4. 彻底删除需要二次确认，且不能把自己或最后一个管理员关在门外
 */

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.ZX_TEST_PORT || 3098);
const BASE = `http://127.0.0.1:${PORT}`;
const DBL = ['.db', '.db-wal', '.db-shm'].map((s) => path.join(ROOT, 'var', 'test-access' + s));
const DB = DBL[0];

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

/** 极简会话：手动带 Cookie 头 */
function makeClient() {
  const jar = { cookie: '' };
  async function req(method, url, form) {
    const headers = {};
    if (jar.cookie) headers.cookie = jar.cookie;
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(BASE + url, { method, headers, body, redirect: 'manual' });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookie) {
      const first = c.split(';')[0];
      const sid = first.slice(first.indexOf('=') + 1);
      // Max-Age=0 = 清除
      if (/Max-Age=0/i.test(c) || !sid) jar.cookie = '';
      else jar.cookie = first;
    }
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location') || '', text };
  }
  return { req, jar };
}

async function waitReady(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

async function main() {
  for (const f of DBL) { try { fs.unlinkSync(f); } catch { /* 不存在就算了 */ } }

  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1', ZHIXUE_DB: DB }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });

  try {
    if (!(await waitReady(15000))) throw new Error('服务未就绪：' + log);

    const A = makeClient();       // 学生甲
    const B = makeClient();       // 学生乙
    const admin = makeClient();

    console.log('\n[1] 账号准备');
    ok('学生甲登录', (await A.req('POST', '/login', { username: 'student', password: 'student123' })).status === 303);
    ok('学生乙注册并登录', (await B.req('POST', '/register', {
      username: 'stu_b', nick: '乙同学', password: 'stu_b123', goal: '网络工程师'
    })).status === 303);
    ok('管理员登录', (await admin.req('POST', '/login', { username: 'admin', password: 'admin123' })).status === 303);

    console.log('\n[2] 学生自建私有题库');
    let r = await A.req('POST', '/mybank', {
      name: '甲同学的私有库', code: 'a-private', descr: '只有我能用', passScore: '60', visibility: 'private'
    });
    ok('建库返回 303', r.status === 303, r.status + ' ' + r.text.slice(0, 80));
    const bankId = Number((r.location.match(/\/mybank\/(\d+)/) || [])[1] || 0);
    ok('重定向到题库管理页', bankId > 0, r.location);
    ok('我的题库列表能看到', (await A.req('GET', '/mybank')).text.includes('甲同学的私有库'));
    ok('乙同学列表里看不到', !(await B.req('GET', '/mybank')).text.includes('甲同学的私有库'));
    ok('乙同学直链访问被拒（403）', (await B.req('GET', '/bank?subject=' + bankId)).status === 403);
    ok('乙同学访问管理页被拒（403）', (await B.req('GET', '/mybank/' + bankId)).status === 403);
    // 管理员要能处理违规内容，所以可见范围是全部题库；学生之间才是完全隔离
    ok('管理员练习视角能看到（可管理全部题库）', (await admin.req('GET', '/bank')).text.includes('甲同学的私有库'));
    ok('管理员直链也能打开', (await admin.req('GET', '/bank?subject=' + bankId)).status === 200);

    console.log('\n[3] 加知识点与题目');
    r = await A.req('POST', '/mybank/' + bankId + '/topics', { name: '第一章 私有章', code: 'c1', weight: '10', parent: '' });
    ok('加知识点返回 303', r.status === 303, r.location);
    const editPage = (await A.req('GET', '/mybank/' + bankId)).text;
    ok('管理页出现知识点', editPage.includes('第一章 私有章'));
    const topicOption = (editPage.match(/<option value="(\d+)"[^>]*>第一章 私有章/) || [])[1] || '';
    ok('管理页给出知识点下拉选项', !!topicOption);
    r = await A.req('POST', '/mybank/' + bankId + '/questions', {
      topicId: topicOption, type: 'single', stem: '甲同学的私有题：TCP 三次握手第一步是什么？',
      options: 'SYN\nACK\nFIN', answer: 'A', analysis: '先发 SYN', difficulty: '3', score: '5'
    });
    ok('加题目返回 303', r.status === 303, r.location);
    ok('管理页出现题目', (await A.req('GET', '/mybank/' + bankId)).text.includes('TCP 三次握手第一步'));
    ok('建者自己能看到题目（练习页）', (await A.req('GET', '/bank?subject=' + bankId)).text.includes('TCP 三次握手第一步'));

    console.log('\n[4] 学生把自己的库公开分享');
    r = await A.req('POST', '/mybank/' + bankId + '/visibility', { visibility: 'public' });
    ok('切换可见性返回 303', r.status === 303, r.location);
    ok('乙同学列表里出现了公开库', (await B.req('GET', '/bank')).text.includes('甲同学的私有库'));
    ok('乙同学能直链访问（200）', (await B.req('GET', '/bank?subject=' + bankId)).status === 200);
    ok('乙同学能看到题目', (await B.req('GET', '/bank?subject=' + bankId)).text.includes('TCP 三次握手第一步'));
    r = await B.req('POST', '/mybank/' + bankId + '/questions', {
      topicId: topicOption, type: 'single', stem: '乙同学想往甲的库里塞题', options: 'A\nB', answer: 'A'
    });
    ok('乙同学改不了别人的库（重定向带 err）', r.status === 303 && /err=/.test(r.location), r.location);
    ok('乙同学的题没有进库', !(await A.req('GET', '/mybank/' + bankId)).text.includes('乙同学想往甲的库里塞题'));
    r = await A.req('POST', '/mybank/' + bankId + '/visibility', { visibility: 'private' });
    ok('再收回为私有', r.status === 303);
    ok('收回后乙同学又看不到了', (await B.req('GET', '/bank?subject=' + bankId)).status === 403);

    console.log('\n[5] 管理员用户管理：封禁即“删除”');
    const usersHtml = (await admin.req('GET', '/admin/users')).text;
    ok('用户管理页可访问', usersHtml.includes('用户管理'));
    ok('列表里有甲乙两人', usersHtml.includes('student') && usersHtml.includes('stu_b'));
    // 注意：要按行定位 stu_b 自己的 id，页面上第一个 /ban 表单是 student 的（admin 自己那行没有按钮）
    const bRow = (usersHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []).find((t) => t.includes('stu_b')) || '';
    const bId = Number((bRow.match(/\/admin\/users\/(\d+)\/ban/) || [])[1] || 0);
    ok('解析出乙同学的用户 id', bId > 0);
    r = await admin.req('POST', '/admin/users/' + bId + '/ban', {});
    ok('封禁返回 303', r.status === 303, r.location);
    ok('乙的会话立即失效（跳登录）', (await B.req('GET', '/dashboard')).status === 303);
    const blocked = await makeClient().req('POST', '/login', { username: 'stu_b', password: 'stu_b123' });
    ok('被封禁的账号登录被拒（401）', blocked.status === 401);
    ok('提示里说明是封禁', blocked.text.includes('封禁'));
    ok('数据还在（列表里仍是已封禁）', (await admin.req('GET', '/admin/users')).text.includes('已封禁'));
    r = await admin.req('POST', '/admin/users/' + bId + '/unban', {});
    ok('解封返回 303', r.status === 303);
    const back = await makeClient().req('POST', '/login', { username: 'stu_b', password: 'stu_b123' });
    ok('解封后可以登录', back.status === 303);

    console.log('\n[6] 守卫：不能操作自己 / 不能删掉最后一个管理员');
    const adminPage = (await admin.req('GET', '/admin/users')).text;
    const selfId = Number((adminPage.match(/\/admin\/users\/(\d+)\//) || [])[1] || 0);
    void selfId;
    ok('管理员自己那行不显示封禁按钮', adminPage.includes('不能操作自己'));
    r = await admin.req('POST', '/admin/users/1/ban', {});
    ok('封禁自己被拒（重定向带 err）', r.status === 303 && /err=/.test(r.location), r.location);

    console.log('\n[7] 彻底删除需要二次确认');
    r = await admin.req('POST', '/admin/users/' + bId + '/purge', {});
    ok('无确认时被拒（带 err）', r.status === 303 && /err=/.test(r.location), r.location);
    ok('乙同学还在', (await admin.req('GET', '/admin/users')).text.includes('stu_b'));
    r = await admin.req('POST', '/admin/users/' + bId + '/purge', { confirm: '1' });
    ok('带确认后删除返回 303', r.status === 303, r.location);
    ok('乙同学已消失', !(await admin.req('GET', '/admin/users')).text.includes('stu_b'));
    ok('删除后不能登录', (await makeClient().req('POST', '/login', { username: 'stu_b', password: 'stu_b123' })).status === 401);

    console.log('\n[8] 题库级联删除');
    r = await A.req('POST', '/mybank/' + bankId + '/delete', {});
    ok('删库返回 303', r.status === 303);
    ok('我的题库列表里没了', !(await A.req('GET', '/mybank')).text.includes('甲同学的私有库'));
    const afterDel = await A.req('GET', '/bank');
    ok('删库后题库列表正常且不含已删库', afterDel.status === 200 && !afterDel.text.includes('甲同学的私有库'), afterDel.status);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    for (const f of DBL) { try { fs.unlinkSync(f); } catch { /* 忽略 */ } }
  }

  console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项。');
  if (fail) process.exitCode = 1;
}

main().catch((e) => {
  console.error('自检异常：', e && e.stack ? e.stack : e);
  process.exitCode = 1;
});
