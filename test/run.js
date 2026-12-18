'use strict';
/**
 * 智学题库学习系统 V1.0 —— 自检脚本
 *
 * 分两段：
 *   一、纯函数单测：判分规则、题型配额分配、记忆曲线
 *   二、端到端：用一个临时库另起一个服务进程（端口 3099），
 *       真实走「登录 → 开卷 → 交卷 → 成绩单 → 错题本 → 复习 → 报告 → 管理后台」
 *
 * 运行：npm run check   或   node test/run.js
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;

function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (extra ? '  → ' + extra : ''));
  }
}

// ───────────────────────── 一、纯函数单测 ─────────────────────────

console.log('\n[1] 判分引擎');
const grade = require('../lib/grade');

ok('单选答对得满分', grade.gradeOne('single', ['B'], ['B'], 5).score === 5);
ok('单选答错得 0', grade.gradeOne('single', ['B'], ['A'], 5).score === 0);
ok('单选大小写与空格无关', grade.gradeOne('single', ['B'], [' b '], 5).score === 5);
ok('多选全对得满分', grade.gradeOne('multi', ['A', 'C'], ['A', 'C'], 10).score === 10);
ok('多选漏选得一半', grade.gradeOne('multi', ['A', 'C'], ['A'], 10).score === 5);
ok('多选错选得 0', grade.gradeOne('multi', ['A', 'C'], ['A', 'B'], 10).score === 0);
ok('判断答对得满分', grade.gradeOne('judge', ['对'], ['对'], 4).score === 4);
ok('判断答错得 0', grade.gradeOne('judge', ['对'], ['错'], 4).score === 0);
ok('填空单空答对', grade.gradeOne('fill', ['物理'], ['物理'], 6).score === 6);
ok('填空多空按比例给分', grade.gradeOne('fill', ['20', '60'], ['20', '40'], 8).score === 4);
ok('填空全角空格不影响判分', grade.gradeOne('fill', ['ARP'], ['ａｒｐ'], 5).score === 5);
ok('简答题转人工批改', grade.gradeOne('short', ['随便'], ['作答'], 10).graded_by === 'manual');
ok('简答题不自动给分', grade.gradeOne('short', ['随便'], ['作答'], 10).score === 0);

console.log('\n[2] 组卷与复习计划');
const paper = require('../lib/paper');
const learn = require('../lib/learn');

ok('题型配额之和等于题量', (() => {
  const q = paper.allocate(20, paper.TYPE_ORDER);
  return Object.values(q).reduce((a, b) => a + b, 0) === 20;
})());
ok('题量 7 时配额也精确', (() => {
  const q = paper.allocate(7, paper.TYPE_ORDER);
  return Object.values(q).reduce((a, b) => a + b, 0) === 7;
})());
ok('权重高的题抽题分更高', paper.scoreOf({ weight: 20, difficulty: 3 }) > paper.scoreOf({ weight: 10, difficulty: 3 }));
ok('答对时复习阶段前进', learn.nextReview(0, 1).stage === 1);
ok('答错时复习阶段回到 0', learn.nextReview(3, 0.2).stage === 0);
ok('答错后复习时间在 1 天内', (() => {
  const r = learn.nextReview(3, 0.2);
  return r.review_at - Date.now() <= learn.DAY_MS + 1000;
})());

// ───────────────────────── 二、端到端 ─────────────────────────

const TMP_DB = path.join(ROOT, 'var', 'test-' + Date.now() + '.db');
const PORT = 3099;
const BASE = 'http://127.0.0.1:' + PORT;

/** 极简 Cookie 罐 */
function jar() {
  const store = {};
  return {
    header() {
      return Object.entries(store).map(([k, v]) => k + '=' + v).join('; ');
    },
    absorb(res) {
      const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const line of raw) {
        const [pair] = line.split(';');
        const i = pair.indexOf('=');
        if (i > 0) store[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
      }
    }
  };
}

async function req(cookies, method, url, form) {
  const headers = {};
  if (cookies && cookies.header()) headers.cookie = cookies.header();
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }
  const res = await fetch(BASE + url, { method, headers, body, redirect: 'manual' });
  if (cookies) cookies.absorb(res);
  const text = await res.text();
  return { status: res.status, location: res.headers.get('location'), text };
}

/** 起临时服务并等健康检查通过 */
function startServer() {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      ZHIXUE_DB: TMP_DB,
      PORT: String(PORT),
      LIMIT_OFF: '1',
      XAI_API_KEY: ''
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const out = [];
  child.stdout.on('data', (d) => out.push(String(d)));
  child.stderr.on('data', (d) => out.push(String(d)));
  return { child, out };
}

async function waitReady(child, ms) {
  const deadline = Date.now() + (ms || 8000);
  while (Date.now() < deadline) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    if (child.exitCode !== null) return false;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

(async () => {
  console.log('\n[3] 端到端流程');
  const { child, out } = startServer();
  const ready = await waitReady(child);
  ok('服务启动并通过健康检查', ready, out.join('').slice(-300));

  if (ready) {
    const student = jar();
    let r = await req(student, 'POST', '/login', { username: 'student', password: 'student123', next: '/dashboard' });
    ok('学生登录返回 303', r.status === 303, r.status);
    ok('登录后带回会话 Cookie', /zx_sid=/.test(student.header()));

    r = await req(student, 'GET', '/dashboard');
    ok('学习台可访问', r.status === 200 && r.text.includes('场已交'));

    r = await req(student, 'GET', '/bank');
    ok('题库页可访问并列出知识点', r.status === 200 && r.text.includes('知识点结构'));

    // 默认题库按题量挑（现在是网络工程师，含历年真题卷），所以只认「列出了可开的卷」
    r = await req(student, 'GET', '/papers');
    ok('试卷列表可访问', r.status === 200 && /\/exam\/\d+/.test(r.text));

    r = await req(student, 'GET', '/exam/1');
    ok('开卷重定向到答题页', r.status === 303 && /\/attempt\/\d+/.test(r.location || ''), r.location);
    const attemptUrl = r.location;

    r = await req(student, 'GET', attemptUrl);
    ok('答题页可访问', r.status === 200 && r.text.includes('交卷并判分'));
    const qids = [...new Set([...r.text.matchAll(/name="q(\d+)/g)].map((m) => Number(m[1])))];
    ok('答题页渲染出题目', qids.length >= 10, '题数 ' + qids.length);

    // 从库里取标准答案，全答对（简答题按自动判分只拿 0 分）
    const db = require('../lib/db').open(TMP_DB);
    const items = db.prepare(
      `SELECT q.id, q.type, q.answer, i.score FROM paper_items i JOIN questions q ON q.id = i.question_id
        WHERE i.paper_id = 1 ORDER BY i.ord`
    ).all();
    const form = {};
    let expectAuto = 0;
    for (const it of items) {
      const ans = JSON.parse(it.answer);
      if (it.type === 'short') continue;
      if (it.type === 'fill') {
        ans.forEach((a, i) => { form['q' + it.id + '_' + i] = a; });
      } else if (it.type === 'multi') {
        form['q' + it.id] = ans;
      } else {
        form['q' + it.id] = ans[0];
      }
      expectAuto += it.score;
    }

    r = await req(student, 'POST', attemptUrl + '/submit', form);
    ok('交卷返回 303 到成绩单', r.status === 303 && /\/result\/\d+/.test(r.location || ''), r.location);
    const resultUrl = r.location;
    r = await req(student, 'GET', resultUrl);
    ok('成绩单可访问', r.status === 200 && r.text.includes('逐题解析'));
    ok('成绩单包含客观题得分', r.text.includes(String(expectAuto)));
    ok('简答题标注待批改', r.text.includes('待批改'));

    const att = db.prepare('SELECT * FROM attempts ORDER BY id DESC LIMIT 1').get();
    ok('交卷后状态为 done', att.status === 'done');
    ok('得分等于客观题总分', Math.round(att.score) === expectAuto, att.score + ' vs ' + expectAuto);
    ok('交卷后记录了用时', att.duration_ms >= 0 && att.submitted_at > 0);

    const ms = db.prepare('SELECT COUNT(*) AS n FROM mastery').get();
    ok('掌握度已生成', Number(ms.n) > 0, '知识点记录 ' + ms.n);
    const ansRows = db.prepare('SELECT COUNT(*) AS n FROM answers').get();
    ok('逐题作答已入库', Number(ansRows.n) === items.length, ansRows.n + ' / ' + items.length);

    r = await req(student, 'GET', '/wrongbook');
    ok('错题本可访问', r.status === 200 && r.text.includes('错题本'));
    ok('未配置密钥时不渲染讲解按钮', !r.text.includes('让 Grok 讲讲'));
    const explainPost = await req(student, 'POST', '/wrongbook/1/explain', {});
    ok('未配置密钥时讲解接口返回 404', explainPost.status === 404, explainPost.status);
    r = await req(student, 'GET', '/review');
    ok('复习计划可访问', r.status === 200 && r.text.includes('复习计划'));
    ok('复习计划里有知识点排期', r.text.includes('后续安排'));
    r = await req(student, 'GET', '/report');
    ok('学习报告可访问', r.status === 200 && r.text.includes('知识点掌握情况'));

    // 题库搜索 / 题型筛选 / 分页
    r = await req(student, 'GET', '/bank?subject=1&q=' + encodeURIComponent('TCP'));
    ok('题库关键词搜索可用', r.status === 200 && r.text.includes('共 '), r.status);
    r = await req(student, 'GET', '/bank?subject=1&type=single');
    ok('题库按题型筛选可用', r.status === 200 && r.text.includes('全部题型'));
    r = await req(student, 'GET', '/bank?subject=1&page=999');
    ok('题库页码越界不报错', r.status === 200);

    // 试卷筛选
    r = await req(student, 'GET', '/papers?subject=1&kind=am');
    ok('试卷按场次筛选可用', r.status === 200);
    r = await req(student, 'GET', '/papers?subject=1&q=' + encodeURIComponent('不存在的标题'));
    ok('试卷标题无结果给空状态', r.status === 200 && r.text.includes('该科目暂无试卷'));

    // 错题重练：先保证错题本里有一条待攻克记录（前面的卷子可能全答对了）
    const stuRow = db.prepare('SELECT id FROM users WHERE username = ?').get('student');
    const anyQ = db.prepare(
      'SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id WHERE t.subject_id = 1 LIMIT 1'
    ).get();
    db.prepare(
      'INSERT INTO wrong_book (user_id, question_id, times, last_wrong_at, mastered) VALUES (?, ?, 2, ?, 0) ' +
      'ON CONFLICT(user_id, question_id) DO UPDATE SET mastered = 0'
    ).run(stuRow.id, anyQ.id, Date.now());
    r = await req(student, 'POST', '/wrongbook/redo', {});
    ok('错题重练生成练习卷并跳答题页', r.status === 303 && /\/attempt\/\d+/.test(r.location || ''), r.status + ' ' + (r.location || ''));
    const redoPaper = db.prepare("SELECT * FROM papers WHERE title LIKE '错题重练%' ORDER BY id DESC LIMIT 1").get();
    ok('错题重练卷带 wrongbook 标记', !!redoPaper && /wrongbook/.test(redoPaper.config || ''));
    r = await req(student, 'GET', '/papers?subject=1');
    ok('错题重练卷不出现在试卷列表', r.status === 200 && !r.text.includes('错题重练'));

    // 个人设置
    r = await req(student, 'GET', '/me');
    ok('个人设置页可访问', r.status === 200 && r.text.includes('修改口令'));
    r = await req(student, 'POST', '/me/profile', { nick: '新昵称', goal: '新目标' });
    const me = db.prepare('SELECT nick, goal FROM users WHERE username = ?').get('student');
    ok('资料已保存', r.status === 303 && me.nick === '新昵称' && me.goal === '新目标');
    r = await req(student, 'POST', '/me/password', { current: 'wrong-pass', password: 'whatever123' });
    ok('当前口令不对时拒绝改口令', /err=/.test(r.location || ''), r.location);
    r = await req(student, 'POST', '/me/password', { current: 'student123', password: 'student456' });
    ok('改口令成功', r.status === 303 && /msg=/.test(r.location || ''), r.location);
    r = await req(null, 'POST', '/login', { username: 'student', password: 'student456' });
    ok('新口令可以登录', r.status === 303, r.status);

    r = await req(student, 'GET', '/admin');
    ok('学生访问后台被拒（403）', r.status === 403, r.status);

    // 管理员流程
    const admin = jar();
    r = await req(admin, 'POST', '/login', { username: 'admin', password: 'admin123' });
    ok('管理员登录成功', r.status === 303);
    r = await req(admin, 'GET', '/admin');
    ok('后台首页可访问', r.status === 200 && r.text.includes('管理后台'));
    r = await req(admin, 'GET', '/admin/questions/new');
    ok('新增题目表单可访问', r.status === 200 && r.text.includes('正确答案'));
    r = await req(admin, 'POST', '/admin/questions', {
      topicId: 2, type: 'single', stem: '自检新增的题目：TCP 属于哪一层？',
      options: '应用层\n传输层\n网络层\n物理层', answer: 'B', analysis: '自检用', difficulty: 2, score: 5
    });
    ok('新增题目成功', r.status === 303 && /msg=/.test(r.location || ''), r.location);
    const newQ = db.prepare("SELECT * FROM questions WHERE stem LIKE '自检新增的题目%'").get();
    ok('新题已入库', !!newQ && newQ.type === 'single');
    r = await req(admin, 'POST', '/admin/papers/auto', { subjectId: 1, title: '自检自动组卷', total: 8 });
    ok('自动组卷成功', r.status === 303 && /msg=/.test(r.location || ''), r.location);
    const newPaper = db.prepare("SELECT * FROM papers WHERE title = '自检自动组卷'").get();
    ok('新试卷题量为 8', newPaper && Number(newPaper.total) === 8, newPaper && newPaper.total);
    r = await req(admin, 'POST', '/admin/questions/' + newQ.id + '/delete');
    ok('删除题目成功', r.status === 303);
    ok('题目已从库中移除', !db.prepare('SELECT id FROM questions WHERE id = ?').get(newQ.id));

    r = await req(admin, 'POST', '/logout');
    ok('退出登录返回 303', r.status === 303);
    r = await req(admin, 'GET', '/dashboard');
    ok('退出后访问学习台被跳登录', r.status === 303 && /\/login/.test(r.location || ''));

    r = await req(null, 'POST', '/login', { username: 'student', password: 'wrong-pass' });
    ok('错误口令被拒（401）', r.status === 401);
    r = await req(null, 'GET', '/nope');
    ok('未知路径返回 404', r.status === 404);
  }

  child.kill();
  await new Promise((r) => setTimeout(r, 300));
  try { fs.rmSync(TMP_DB, { force: true }); fs.rmSync(TMP_DB + '-wal', { force: true }); fs.rmSync(TMP_DB + '-shm', { force: true }); } catch { /* 忽略 */ }

  console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项。\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('自检异常：', e);
  process.exit(1);
});
