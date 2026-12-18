'use strict';
/**
 * 智学题库学习系统 V1.0 —— 服务入口
 *
 * 启动：npm start      访问：http://127.0.0.1:3081
 * 依赖：仅 express ^5（页面是服务端模板字符串直出，无前端构建）
 *
 * 路由分区：
 *   /login /register /logout       账号
 *   /dashboard /bank /papers       学习台、题库、试卷
 *   /exam/:paperId → /attempt/:id  开卷与答题
 *   /attempt/:id/submit            交卷判分（PRG 重定向到成绩单）
 *   /result/:attemptId             成绩单与逐题解析
 *   /wrongbook /review /report     错题本、复习计划、学习报告
 *   /wrongbook/:qid/explain        错题讲解（未配置 XAI_API_KEY 时整段 404）
 *   /admin/**                      管理后台（题库、知识点、组卷）
 */

const express = require('express');
const path = require('node:path');

const { get, ROOT } = require('./lib/db');
const auth = require('./lib/auth');
const papers = require('./lib/paper');
const learn = require('./lib/learn');
const grade = require('./lib/grade');
const seed = require('./lib/seed');
const access = require('./lib/access');
const bankNE = require('./lib/bank_ne');
const bankReal = require('./lib/bank_ne_real');
const bankRealPm = require('./lib/bank_ne_pm_real');
const sec = require('./lib/security');
const explain = require('./lib/explain');
const V = require('./views/pages');
const M = require('./views/manage');
const L = require('./views/layout');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3081);
const db = get();
seed.ensureSeed(db);
// 软考中级·网络工程师题库：上午卷 75 题 + 下午卷 5 大案例，幂等灌库
try {
  const ne = bankNE.ensureNetworkEngineer(db);
  console.log(`网络工程师题库就绪：知识点 ${ne.topics} 个，题目 ${ne.questions} 道，试卷 #${ne.papers.join(' / #')}`);
  // 历年真题上午卷（lib/data/real/am/*.json 解析自公开 PDF），幂等灌库
  const real = bankReal.ensureRealPapers(db, ne.subjectId);
  if (real.count) console.log(`历年真题上午卷就绪：${real.count} 份，题目 ${real.questions} 道`);
  const realPm = bankRealPm.ensureRealPapers(db, ne.subjectId);
  if (realPm.count) console.log(`历年真题下午卷就绪：${realPm.count} 份，案例 ${realPm.questions} 道`);
} catch (e) {
  console.error('[zhixue] 网络工程师题库灌库失败：', e && e.message);
}
auth.sweepSessions();

const app = express();
app.disable('x-powered-by');
// 只信任本机反代（nginx 在 127.0.0.1 上转发），X-Forwarded-For 才不会被外网伪造
app.set('trust proxy', 'loopback');
app.use(sec.securityHeaders);
app.use(express.urlencoded({ extended: true, limit: '256kb' }));
app.use('/assets', express.static(path.join(ROOT, 'assets'), { maxAge: '1h' }));
app.use(sec.originGuard);
app.use(auth.attachUser);

// ─────────────────────────── 反爬与限流 ───────────────────────────
// 全站默认拒绝收录：robots + 每页响应头（见 securityHeaders）
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send('User-agent: *\nDisallow: /\n');
});

// 单 IP 每分钟 240 次请求：正常翻页/答题远低于此，脚本批量爬会被挡住
const floodLimiter = sec.createLimiter({ max: 240, windowMs: 60_000, blockMs: 5 * 60_000 });
// 登录：单 IP 10 次 / 10 分钟；同一账号 20 次 / 小时（防换 IP 猜同一个口令）
const loginLimiter = sec.createLimiter({ max: 10, windowMs: 10 * 60_000, blockMs: 15 * 60_000 });
const userLimiter = sec.createLimiter({ max: 20, windowMs: 60 * 60_000, blockMs: 30 * 60_000 });
// 注册：单 IP 每小时 5 个账号
const regLimiter = sec.createLimiter({ max: 5, windowMs: 60 * 60_000, blockMs: 60 * 60_000 });
// 错题讲解：单用户滚动 24 小时 30 次，全站每分钟 10 次。只在真正去调接口时计数。
const explainUserLimiter = sec.createLimiter({ max: 30, windowMs: 24 * 60 * 60_000, blockMs: 60 * 60_000 });
const explainSiteLimiter = sec.createLimiter({ max: 10, windowMs: 60_000, blockMs: 60_000 });

app.use((req, res, next) => {
  if (req.path === '/healthz' || req.path.startsWith('/assets/')) return next();
  const r = floodLimiter.hit('ip:' + sec.clientIp(req));
  if (r.ok) return next();
  res.setHeader('Retry-After', String(r.retryAfter));
  res.status(429).type('text/plain').send('请求太频繁，请稍后再试');
});

/** 小工具：安全取整 */
function toInt(v, def) {
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n) : def;
}

/** 小工具：把 id 列表拼成 IN (?,?,?) 的占位符 */
function placeholders(n) {
  return new Array(n).fill('?').join(',');
}

/** 当前用户可见的题库 id 列表（公共 + 自己的） */
function visibleSubjectIds(user) {
  return access.listVisibleSubjects(user).map((s) => Number(s.id));
}

/**
 * 未指定题库时默认打开哪个：取题量最大的那个。
 * 按 id 取第一个会让用户每次进来先落在只有几十道自建题的题库上，
 * 而网络工程师（真题 1360 道、19 份卷）才是主线，所以按题量挑。
 * 同题量时保持原有顺序（sort 是稳定的），不会来回跳。
 */
function pickDefaultSubject(subjects) {
  if (!subjects.length) return null;
  const rows = db.prepare(
    `SELECT t.subject_id AS sid, COUNT(q.id) AS n
       FROM topics t LEFT JOIN questions q ON q.topic_id = t.id
      GROUP BY t.subject_id`
  ).all();
  const bySubject = new Map(rows.map((r) => [Number(r.sid), Number(r.n)]));
  return subjects.slice().sort(
    (a, b) => (bySubject.get(Number(b.id)) || 0) - (bySubject.get(Number(a.id)) || 0)
  )[0];
}

/** 提示后重定向（PRG） */
function back(res, to, msg, err) {
  const q = err ? 'err=' + encodeURIComponent(err) : 'msg=' + encodeURIComponent(msg || '');
  res.redirect(303, to + (to.includes('?') ? '&' : '?') + q);
}

// ─────────────────────────── 健康检查 ───────────────────────────

app.get('/healthz', (req, res) => {
  const n = db.prepare('SELECT COUNT(*) AS n FROM questions').get();
  res.json({ ok: true, questions: Number(n.n), users: Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n) });
});

// ─────────────────────────── 账号 ───────────────────────────

app.get('/', (req, res) => res.redirect(303, req.user ? '/dashboard' : '/login'));

app.get('/login', (req, res) => {
  if (req.user) return res.redirect(303, '/dashboard');
  res.send(V.loginPage({ next: req.query.next || '/dashboard', username: req.query.u || '', allowRegister: !REGISTER_OFF }));
});

app.post('/login', (req, res) => {
  const next = String(req.body.next || '/dashboard');
  const ip = sec.clientIp(req);
  const uname = String(req.body.username || '').trim().toLowerCase().slice(0, 64);
  const byIp = loginLimiter.hit('ip:' + ip);
  const byUser = uname ? userLimiter.hit('u:' + uname) : { ok: true };
  if (!byIp.ok || !byUser.ok) {
    const retry = Math.max(byIp.retryAfter || 0, byUser.retryAfter || 0);
    res.setHeader('Retry-After', String(retry));
    return res.status(429).send(V.loginPage({
      error: `尝试次数过多，请 ${Math.max(1, Math.ceil(retry / 60))} 分钟后再试`,
      next,
      username: req.body.username,
      allowRegister: !REGISTER_OFF
    }));
  }
  try {
    const row = auth.login(req.body.username, req.body.password);
    auth.sweepSessions();
    const sid = auth.createSession(row.id);
    auth.setSessionCookie(res, sid);
    // 登录成功把该 IP/账号的失败计数清零，避免正常用户被自己的手抖拖累
    loginLimiter.reset('ip:' + ip);
    if (uname) userLimiter.reset('u:' + uname);
    return res.redirect(303, next.startsWith('/') ? next : '/dashboard');
  } catch (e) {
    return res.status(401).send(V.loginPage({
      error: e.message,
      next,
      username: req.body.username,
      allowRegister: !REGISTER_OFF
    }));
  }
});

// 公开演示时不开放自助注册：REGISTER_OFF=1 直接当作页面不存在（演示入口 /demo 照常可用）
const REGISTER_OFF = process.env.REGISTER_OFF === '1';

app.get('/register', (req, res) => {
  if (REGISTER_OFF) return res.status(404).type('text/plain').send('页面不存在');
  if (req.user) return res.redirect(303, '/dashboard');
  res.send(V.registerPage({}));
});

app.post('/register', (req, res) => {
  if (REGISTER_OFF) return res.status(404).type('text/plain').send('页面不存在');
  const r = regLimiter.hit('ip:' + sec.clientIp(req));
  if (!r.ok) {
    res.setHeader('Retry-After', String(r.retryAfter));
    return res.status(429).send(V.registerPage({
      error: '注册太频繁，请稍后再试',
      form: req.body
    }));
  }
  try {
    const id = auth.register(req.body);
    const sid = auth.createSession(id);
    auth.setSessionCookie(res, sid);
    return res.redirect(303, '/dashboard');
  } catch (e) {
    return res.status(400).send(V.registerPage({ error: e.message, form: req.body }));
  }
});

/**
 * 演示入口：/demo?t=<令牌>
 *
 * 令牌只从环境变量 DEMO_TOKEN 读，不出现在任何页面、任何静态文件里。
 * 爬虫抓不到页面就等于抓不到口令；令牌可随时换（改环境变量重启即可）。
 */
app.get('/demo', (req, res) => {
  const token = String(process.env.DEMO_TOKEN || '');
  if (!token || !sec.safeEqual(req.query.t || '', token)) {
    return res.status(404).type('text/plain').send('页面不存在');
  }
  const crypto = require('node:crypto');
  let row = db.prepare('SELECT id FROM users WHERE username = ?').get('demo');
  if (!row) {
    // 演示账号的口令是随机串，没人知道，只能从这个入口进
    const id = auth.register({
      username: 'demo',
      nick: '演示账号',
      password: crypto.randomBytes(24).toString('hex'),
      goal: '体验智学题库：刷题、判分、错题归档、记忆曲线复习'
    });
    row = { id };
  } else if (String(db.prepare('SELECT status FROM users WHERE id = ?').get(row.id).status) !== 'active') {
    // 演示号被误封就放回来，否则入口点了没反应
    db.prepare("UPDATE users SET status = 'active', disabled_at = NULL WHERE id = ?").run(row.id);
  }
  const sid = auth.createSession(Number(row.id));
  auth.setSessionCookie(res, sid);
  res.redirect(303, '/dashboard');
});

app.post('/logout', (req, res) => {
  auth.destroySession(req.sid);
  auth.clearSessionCookie(res);
  res.redirect(303, '/login');
});

// ─────────────────────────── 个人设置 ───────────────────────────

app.get('/me', auth.requireUser, (req, res) => {
  res.send(V.mePage({ user: req.user, msg: req.query.msg, err: req.query.err }));
});

app.post('/me/profile', auth.requireUser, (req, res) => {
  const nick = String(req.body.nick || '').trim().slice(0, 20);
  const goal = String(req.body.goal || '').trim().slice(0, 120);
  if (!nick) return back(res, '/me', '', '昵称不能为空');
  db.prepare('UPDATE users SET nick = ?, goal = ? WHERE id = ?').run(nick, goal, req.user.id);
  back(res, '/me', '资料已保存');
});

app.post('/me/password', auth.requireUser, (req, res) => {
  const current = String(req.body.current || '');
  const next = String(req.body.password || '');
  const row = db.prepare('SELECT pass_hash, pass_salt FROM users WHERE id = ?').get(req.user.id);
  if (!row || !auth.verifyPassword(current, row.pass_salt, row.pass_hash)) {
    return back(res, '/me', '', '当前口令不正确');
  }
  if (next.length < 6) return back(res, '/me', '', '新口令至少 6 位');
  auth.changePassword(req.user.id, next);
  // 其他设备上的旧会话一并作废，当前这次保留
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND sid <> ?').run(req.user.id, req.sid || '');
  back(res, '/me', '口令已修改，其他设备需要重新登录');
});

// ─────────────────────────── 学习台 ───────────────────────────

app.get('/dashboard', auth.requireUser, (req, res) => {
  const userId = req.user.id;
  const stat = learn.summary(userId);
  const due = learn.dueReview(userId, 5);
  const recent = db.prepare(
    `SELECT a.*, p.title FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ? AND a.status = 'done'
      ORDER BY a.submitted_at DESC LIMIT 5`
  ).all(userId);
  const list = (() => {
    const ids = visibleSubjectIds(req.user);
    if (!ids.length) return [];
    return db.prepare(
      `SELECT p.*, s.name AS subject_name FROM papers p JOIN subjects s ON s.id = p.subject_id
        WHERE p.subject_id IN (${placeholders(ids.length)})
          AND p.config NOT LIKE '%"kind":"wrongbook"%'
        ORDER BY p.created_at DESC LIMIT 4`
    ).all(...ids);
  })();
  // 未交卷的作答：学习台主任务区优先推这一张
  const doing = db.prepare(
    `SELECT a.id, a.paper_id, a.started_at, p.title, p.score_total,
            (SELECT COUNT(*) FROM answers WHERE attempt_id = a.id) AS answered,
            (SELECT COUNT(*) FROM paper_items WHERE paper_id = a.paper_id) AS total
       FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ? AND a.status = 'doing'
      ORDER BY a.started_at DESC LIMIT 1`
  ).get(userId) || null;
  res.send(V.dashboardPage({ user: req.user, stat, due, recent, papers: list, doing }));
});

// ─────────────────────────── 题库 ───────────────────────────

app.get('/bank', auth.requireUser, (req, res) => {
  const subjects = access.listVisibleSubjects(req.user);
  const wanted = toInt(req.query.subject, 0);
  if (wanted && !subjects.some((s) => Number(s.id) === wanted)) {
    return res.status(403).send(L.layout({
      title: '无权访问', user: req.user, active: '/bank',
      body: `<div class="card empty"><h1>无权访问该题库</h1>
        <p class="muted">这个题库是私有的，只有建者本人和管理员能看到。</p>
        <a class="btn primary" href="/bank">回到题库列表</a></div>`
    }));
  }
  const subject = subjects.find((s) => Number(s.id) === wanted) || pickDefaultSubject(subjects);
  if (!subject) {
    return res.send(L.layout({
      title: '题库', user: req.user, active: '/bank',
      body: '<div class="card empty">还没有可用的题库。<a href="/mybank">去我的题库建一个</a>。</div>'
    }));
  }
  const tree = db.prepare('SELECT * FROM topics WHERE subject_id = ? ORDER BY ord, id').all(subject.id);
  const counts = db.prepare(
    `SELECT q.topic_id, COUNT(*) AS n FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE t.subject_id = ? GROUP BY q.topic_id`
  ).all(subject.id);
  const statsByTopic = {};
  for (const c of counts) statsByTopic[c.topic_id] = { n: Number(c.n) };

  const topicId = toInt(req.query.topic, 0);
  // 关键词 + 题型筛选 + 分页：题目多了以后 60 条封顶看不全
  const kw = String(req.query.q || '').trim().slice(0, 50);
  const TYPES = ['single', 'multi', 'judge', 'fill', 'short'];
  const type = TYPES.includes(String(req.query.type || '')) ? String(req.query.type) : '';
  const where = ['t.subject_id = ?'];
  const args = [subject.id];
  if (topicId) {
    const ids = [topicId, ...tree.filter((t) => t.parent_id === topicId).map((t) => t.id)];
    where.push(`q.topic_id IN (${ids.map(() => '?').join(',')})`);
    args.push(...ids);
  }
  if (kw) {
    where.push('(q.stem LIKE ? OR q.analysis LIKE ?)');
    args.push(`%${kw}%`, `%${kw}%`);
  }
  if (type) {
    where.push('q.type = ?');
    args.push(type);
  }
  const whereSql = where.join(' AND ');
  const total = Number(db.prepare(
    `SELECT COUNT(*) AS n FROM questions q JOIN topics t ON t.id = q.topic_id WHERE ${whereSql}`
  ).get(...args).n);
  const PAGE_SIZE = 20;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, toInt(req.query.page, 1)), pages);
  const questions = db.prepare(
    `SELECT q.*, t.name AS topic_name FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE ${whereSql} ORDER BY q.type, q.difficulty, q.id LIMIT ? OFFSET ?`
  ).all(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  res.send(V.bankPage({
    user: req.user, subjects, subject, tree, questions, statsByTopic,
    topicId, kw, type, total, page, pages
  }));
});

// ─────────────────────────── 试卷 ───────────────────────────

app.get('/papers', auth.requireUser, (req, res) => {
  const subjects = access.listVisibleSubjects(req.user);
  const wanted = toInt(req.query.subject, 0);
  if (wanted && !subjects.some((s) => Number(s.id) === wanted)) {
    return res.status(403).send(L.layout({
      title: '无权访问', user: req.user, active: '/papers',
      body: `<div class="card empty"><h1>无权访问该题库</h1>
        <p class="muted">这个题库是私有的，只有建者本人和管理员能看到。</p>
        <a class="btn primary" href="/papers">回到试卷列表</a></div>`
    }));
  }
  const subject = subjects.find((s) => Number(s.id) === wanted) || pickDefaultSubject(subjects);
  const kind = ['am', 'pm', 'other'].includes(String(req.query.kind || '')) ? String(req.query.kind) : '';
  const pkw = String(req.query.q || '').trim().slice(0, 50);
  let list = subject
    ? db.prepare(
      `SELECT p.*, s.name AS subject_name FROM papers p JOIN subjects s ON s.id = p.subject_id
        WHERE p.subject_id = ? AND p.config NOT LIKE '%"kind":"wrongbook"%'
        ORDER BY p.created_at DESC`
    ).all(subject.id)
    : [];
  if (kind) {
    const groupOf = (p) => (/上午/.test(p.title) ? 'am' : /下午/.test(p.title) ? 'pm' : 'other');
    list = list.filter((p) => groupOf(p) === kind);
  }
  if (pkw) list = list.filter((p) => String(p.title).includes(pkw));
  res.send(V.papersPage({ user: req.user, subjects, subject, papers: list, kind, kw: pkw }));
});

/** 开卷：建（或复用）一次作答记录后跳答题页 */
app.get('/exam/:paperId', auth.requireUser, (req, res) => {
  try {
    const paperId = toInt(req.params.paperId, 0);
    const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId);
    if (!paper) throw new Error('试卷不存在');
    // 试卷跟着题库走：私有题库的卷子对别人不可见
    access.requireViewable(req.user, paper.subject_id);
    const attemptId = papers.startAttempt(req.user.id, paperId);
    res.redirect(303, '/attempt/' + attemptId);
  } catch (e) {
    res.status(400).send(L.layout({
      title: '无法开卷', user: req.user, active: '/papers',
      body: `<div class="card"><h1>无法开卷</h1><p>${L.esc(e.message)}</p><a class="btn" href="/papers">返回试卷列表</a></div>`
    }));
  }
});

app.get('/attempt/:id', auth.requireUser, (req, res) => {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?')
    .get(toInt(req.params.id, 0), req.user.id);
  if (!attempt) return res.status(404).send(L.layout({ title: '404', user: req.user, body: '<div class="card">作答记录不存在</div>' }));
  if (attempt.status === 'done') return res.redirect(303, '/result/' + attempt.id);
  const data = papers.paperWithItems(attempt.paper_id);
  res.send(V.attemptPage({ user: req.user, attempt, paper: data.paper, items: data.items }));
});

/** 交卷判分 */
app.post('/attempt/:id/submit', auth.requireUser, (req, res) => {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?')
    .get(toInt(req.params.id, 0), req.user.id);
  if (!attempt) return res.status(404).send('作答记录不存在');
  if (attempt.status === 'done') return res.redirect(303, '/result/' + attempt.id);

  const data = papers.paperWithItems(attempt.paper_id);
  const items = data.items.filter((q) => q.type !== 'multi' || true).map((q) => {
    const reply = grade.collectReply(req.body, q);
    const r = grade.gradeOne(q.type, q.answer, reply, q.item_score);
    return {
      question_id: q.id,
      topic_id: q.topic_id,
      reply,
      correct: r.correct,
      score: r.score,
      graded_by: r.graded_by,
      full: q.item_score
    };
  });
  // 多选题多选了 A,C 这种由表单数组给出；这里统一按题号顺序提交
  learn.applyAttempt(attempt.id, items);
  res.redirect(303, '/result/' + attempt.id);
});

// ─────────────────────────── 成绩单 ───────────────────────────

app.get('/result/:id', auth.requireUser, (req, res) => {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ? AND user_id = ?')
    .get(toInt(req.params.id, 0), req.user.id);
  if (!attempt) return res.status(404).send(L.layout({ title: '404', user: req.user, body: '<div class="card">作答记录不存在</div>' }));
  const data = papers.paperWithItems(attempt.paper_id);
  const rows = db.prepare('SELECT * FROM answers WHERE attempt_id = ?').all(attempt.id);
  const replies = {};
  for (const r of rows) replies[r.question_id] = { reply: papers.safeJson(r.reply, []), correct: r.correct, score: r.score, graded_by: r.graded_by };
  res.send(V.resultPage({ user: req.user, attempt, paper: data.paper, items: data.items, replies }));
});

// ─────────────────────────── 错题本 ───────────────────────────

function loadWrongbook(userId) {
  return db.prepare(
    `SELECT w.question_id, w.times, w.last_wrong_at, q.stem, q.type, q.answer, q.analysis, q.figure,
            t.name AS topic_name, e.body AS explanation
       FROM wrong_book w
       JOIN questions q ON q.id = w.question_id
       JOIN topics t ON t.id = q.topic_id
       LEFT JOIN question_explanations e ON e.question_id = w.question_id
      WHERE w.user_id = ? AND w.mastered = 0
      ORDER BY w.times DESC, w.last_wrong_at DESC`
  ).all(userId);
}

function flashText(v) {
  if (Array.isArray(v)) return String(v[0] || '');
  return String(v || '');
}

app.get('/wrongbook', auth.requireUser, (req, res) => {
  res.send(V.wrongbookPage({
    user: req.user,
    rows: loadWrongbook(req.user.id),
    explainOn: explain.enabled(),
    msg: flashText(req.query.msg),
    err: flashText(req.query.err)
  }));
});

app.post('/wrongbook/:qid/mastered', auth.requireUser, (req, res) => {
  db.prepare('UPDATE wrong_book SET mastered = 1 WHERE user_id = ? AND question_id = ?')
    .run(req.user.id, toInt(req.params.qid, 0));
  res.redirect(303, '/wrongbook');
});

/**
 * 错题重练：把还没攻克的错题按出错次数取前 20 道，临时组一张练习卷直接开答。
 * 错题可能跨科目，先取错得最多的那个科目，避免一张卷子混着不同题库。
 * 这类卷子带 kind=wrongbook，不出现在试卷列表和学习台「新卷」里。
 */
app.post('/wrongbook/redo', auth.requireUser, (req, res) => {
  const rows = db.prepare(
    `SELECT q.id, t.subject_id FROM wrong_book w
       JOIN questions q ON q.id = w.question_id
       JOIN topics t ON t.id = q.topic_id
      WHERE w.user_id = ? AND w.mastered = 0
      ORDER BY w.times DESC, w.last_wrong_at DESC`
  ).all(req.user.id);
  if (!rows.length) return back(res, '/wrongbook', '', '错题本里没有待攻克的题目');

  const bySubject = new Map();
  for (const r of rows) {
    const sid = Number(r.subject_id);
    if (!bySubject.has(sid)) bySubject.set(sid, []);
    bySubject.get(sid).push(Number(r.id));
  }
  let subjectId = 0;
  let ids = [];
  for (const [sid, list] of bySubject) {
    if (list.length > ids.length) { subjectId = sid; ids = list; }
  }
  ids = ids.slice(0, 20);

  const d = new Date();
  const stamp = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} `
    + `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  try {
    const paperId = papers.createManualPaper({
      title: `错题重练 · ${stamp}`,
      subjectId,
      questionIds: ids,
      createdBy: req.user.id,
      kind: 'wrongbook'
    });
    const attemptId = papers.startAttempt(req.user.id, paperId);
    return res.redirect(303, '/attempt/' + attemptId);
  } catch (e) {
    return back(res, '/wrongbook', '', e.message || '组卷失败');
  }
});

/** 超限时直接把错题本连同说明返回，不进 500 报错页 */
function explainLimited(req, res, retryAfter, message) {
  res.setHeader('Retry-After', String(retryAfter || 60));
  res.status(429).send(V.wrongbookPage({
    user: req.user,
    rows: loadWrongbook(req.user.id),
    explainOn: true,
    err: message
  }));
}

app.post('/wrongbook/:qid/explain', (req, res, next) => {
  if (!explain.enabled()) return res.status(404).type('text/plain').send('页面不存在');
  next();
}, auth.requireUser, async (req, res) => {
  const qid = toInt(req.params.qid, 0);
  const row = db.prepare(
    `SELECT q.id, q.stem, q.options, q.answer
       FROM wrong_book w
       JOIN questions q ON q.id = w.question_id
      WHERE w.user_id = ? AND w.question_id = ? AND w.mastered = 0`
  ).get(req.user.id, qid);
  if (!row) return res.status(404).type('text/plain').send('页面不存在');

  if (explain.getCached(db, qid)) return res.redirect(303, '/wrongbook');

  const byUser = explainUserLimiter.hit('u:' + req.user.id);
  if (!byUser.ok) {
    return explainLimited(req, res, byUser.retryAfter, '今天的讲解次数已经用完（每天最多 30 次），请明天再试');
  }
  const bySite = explainSiteLimiter.hit('site');
  if (!bySite.ok) {
    return explainLimited(req, res, bySite.retryAfter, '讲解请求有点集中，请稍后再试');
  }

  const replyRow = db.prepare(
    `SELECT a.reply FROM answers a
       JOIN attempts t ON t.id = a.attempt_id
      WHERE t.user_id = ? AND a.question_id = ?
      ORDER BY a.correct ASC, COALESCE(t.submitted_at, t.started_at) DESC, a.id DESC
      LIMIT 1`
  ).get(req.user.id, qid);

  const result = await explain.generate({
    stem: row.stem,
    options: row.options,
    answer: row.answer,
    reply: replyRow ? replyRow.reply : '[]'
  });
  if (!result.ok) return back(res, '/wrongbook', '', '讲解暂时没有生成，请稍后再试');
  explain.saveCached(db, qid, result.body, result.model);
  return back(res, '/wrongbook', '讲解已生成');
});

// ─────────────────────────── 复习计划 ───────────────────────────

app.get('/review', auth.requireUser, (req, res) => {
  const due = learn.dueReview(req.user.id, 30);
  const future = db.prepare(
    `SELECT m.*, t.name AS topic_name, t.subject_id, s.name AS subject_name
       FROM mastery m JOIN topics t ON t.id = m.topic_id JOIN subjects s ON s.id = t.subject_id
      WHERE m.user_id = ? AND m.review_at > ?
      ORDER BY m.review_at ASC LIMIT 30`
  ).all(req.user.id, Date.now());
  res.send(V.reviewPage({ user: req.user, due, future }));
});

// ─────────────────────────── 学习报告 ───────────────────────────

app.get('/report', auth.requireUser, (req, res) => {
  const stat = learn.summary(req.user.id);
  const byTopic = db.prepare(
    `SELECT m.*, t.name AS topic_name FROM mastery m JOIN topics t ON t.id = m.topic_id
      WHERE m.user_id = ? ORDER BY m.mastery ASC`
  ).all(req.user.id);
  const attempts = db.prepare(
    `SELECT a.*, p.title FROM attempts a JOIN papers p ON p.id = a.paper_id
      WHERE a.user_id = ? AND a.status = 'done' ORDER BY a.submitted_at DESC LIMIT 30`
  ).all(req.user.id);
  res.send(V.reportPage({ user: req.user, stat, byTopic, attempts }));
});

// ───────────────────── 我的题库（自己建，可私有可公开） ─────────────────────

/** 题库统计：知识点 / 题目 / 试卷 */
function bankCounts(subjectId) {
  return {
    topic_count: Number(db.prepare('SELECT COUNT(*) AS n FROM topics WHERE subject_id = ?').get(subjectId).n),
    question_count: Number(db.prepare(
      'SELECT COUNT(*) AS n FROM questions q JOIN topics t ON t.id = q.topic_id WHERE t.subject_id = ?'
    ).get(subjectId).n),
    paper_count: Number(db.prepare('SELECT COUNT(*) AS n FROM papers WHERE subject_id = ?').get(subjectId).n)
  };
}

app.get('/mybank', auth.requireUser, (req, res) => {
  const banks = access.listOwnSubjects(req.user.id).map((b) => Object.assign({}, b, bankCounts(b.id)));
  res.send(M.myBankPage({ user: req.user, banks, msg: req.query.msg, err: req.query.err }));
});

app.post('/mybank', auth.requireUser, (req, res) => {
  try {
    const r = access.createSubject(req.user, {
      name: req.body.name,
      code: req.body.code,
      descr: req.body.descr,
      passScore: req.body.passScore,
      visibility: req.body.visibility
    });
    back(res, '/mybank/' + r.id, '题库已创建，接着加知识点和题目');
  } catch (e) {
    back(res, '/mybank', '', e.message);
  }
});

app.get('/mybank/:id', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  try {
    const bank = access.requireEditable(req.user, bankId);
    const topics = db.prepare('SELECT * FROM topics WHERE subject_id = ? ORDER BY ord, id').all(bank.id);
    const questions = db.prepare(
      `SELECT q.*, t.name AS topic_name FROM questions q JOIN topics t ON t.id = q.topic_id
        WHERE t.subject_id = ? ORDER BY q.id DESC`
    ).all(bank.id).map((q) => Object.assign({}, q, {
      options: papers.safeJson(q.options, []),
      answer: papers.safeJson(q.answer, [])
    }));
    res.send(M.bankEditPage({ user: req.user, bank, topics, questions, msg: req.query.msg, err: req.query.err }));
  } catch (e) {
    res.status(403).send(L.layout({
      title: '无权管理', user: req.user, active: '/mybank',
      body: `<div class="card empty"><h1>无权管理该题库</h1>
        <p class="muted">${L.esc(e.message)}</p>
        <a class="btn primary" href="/mybank">回到我的题库</a></div>`
    }));
  }
});

/** 切换公开 / 私有（建者可以自由分享自己的库） */
app.post('/mybank/:id/visibility', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  try {
    const v = access.setVisibility(req.user, bankId, String(req.body.visibility || 'private'));
    back(res, '/mybank/' + bankId, v === 'public' ? '已公开：所有学生都能练这个题库了' : '已收回：只有你自己能用这个题库');
  } catch (e) {
    back(res, '/mybank', '', e.message);
  }
});

app.post('/mybank/:id/delete', auth.requireUser, (req, res) => {
  try {
    const s = access.deleteSubject(req.user, toInt(req.params.id, 0));
    back(res, '/mybank', '题库「' + s.name + '」及其内容已删除');
  } catch (e) {
    back(res, '/mybank', '', e.message);
  }
});

app.post('/mybank/:id/topics', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  try {
    const bank = access.requireEditable(req.user, bankId);
    const name = String(req.body.name || '').trim();
    if (!name) throw new Error('知识点名称不能为空');
    const code = String(req.body.code || '').trim() || 't' + Date.now().toString(36);
    if (db.prepare('SELECT id FROM topics WHERE subject_id = ? AND code = ?').get(bank.id, code)) {
      throw new Error('编码「' + code + '」在本题库里已存在');
    }
    const parent = toInt(req.body.parent, 0) || null;
    if (parent && !db.prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ?').get(parent, bank.id)) {
      throw new Error('上级知识点不属于这个题库');
    }
    const ord = Number(db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM topics WHERE subject_id = ?').get(bank.id).m) + 1;
    db.prepare('INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(bank.id, parent, name, code, Math.max(0, Number(req.body.weight) || 10), ord, Date.now());
    back(res, '/mybank/' + bank.id, '知识点已添加');
  } catch (e) {
    back(res, '/mybank/' + bankId, '', e.message);
  }
});

/** 录入题目：知识点必须属于本库 */
app.post('/mybank/:id/questions', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  try {
    const bank = access.requireEditable(req.user, bankId);
    const p = parseQuestionForm(req.body);
    if (!db.prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ?').get(p.topicId, bank.id)) {
      throw new Error('请选择本题库内的知识点');
    }
    db.prepare(
      `INSERT INTO questions (topic_id, type, stem, options, answer, analysis, difficulty, score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(p.topicId, p.type, p.stem, p.options, p.answer, p.analysis, p.difficulty, p.score, Date.now());
    back(res, '/mybank/' + bank.id, '题目已添加');
  } catch (e) {
    back(res, '/mybank/' + bankId, '', e.message);
  }
});

app.post('/mybank/:id/questions/:qid', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  const qid = toInt(req.params.qid, 0);
  try {
    const bank = access.requireEditable(req.user, bankId);
    const owned = db.prepare(
      'SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id WHERE q.id = ? AND t.subject_id = ?'
    ).get(qid, bank.id);
    if (!owned) throw new Error('这道题不属于本题库');
    const p = parseQuestionForm(req.body);
    if (!db.prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ?').get(p.topicId, bank.id)) {
      throw new Error('请选择本题库内的知识点');
    }
    db.prepare(
      `UPDATE questions SET topic_id = ?, type = ?, stem = ?, options = ?, answer = ?,
         analysis = ?, difficulty = ?, score = ? WHERE id = ?`
    ).run(p.topicId, p.type, p.stem, p.options, p.answer, p.analysis, p.difficulty, p.score, qid);
    back(res, '/mybank/' + bank.id, '题目 #' + qid + ' 已更新');
  } catch (e) {
    back(res, '/mybank/' + bankId, '', e.message);
  }
});

app.post('/mybank/:id/questions/:qid/delete', auth.requireUser, (req, res) => {
  const bankId = toInt(req.params.id, 0);
  const qid = toInt(req.params.qid, 0);
  try {
    const bank = access.requireEditable(req.user, bankId);
    const owned = db.prepare(
      'SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id WHERE q.id = ? AND t.subject_id = ?'
    ).get(qid, bank.id);
    if (!owned) throw new Error('这道题不属于本题库');
    db.prepare('DELETE FROM questions WHERE id = ?').run(qid);
    back(res, '/mybank/' + bank.id, '题目已删除');
  } catch (e) {
    back(res, '/mybank/' + bankId, '', e.message);
  }
});

// ─────────────────────────── 管理后台 ───────────────────────────

function adminData(extra) {
  const subjects = db.prepare('SELECT * FROM subjects ORDER BY id').all();
  const topics = db.prepare('SELECT * FROM topics ORDER BY subject_id, ord, id').all();
  const questions = db.prepare(
    `SELECT q.*, t.name AS topic_name FROM questions q JOIN topics t ON t.id = q.topic_id
      ORDER BY q.id DESC LIMIT 50`
  ).all();
  const paperList = db.prepare('SELECT * FROM papers ORDER BY id DESC LIMIT 20').all();
  const stat = {
    questions: Number(db.prepare('SELECT COUNT(*) AS n FROM questions').get().n),
    topics: topics.length,
    papers: Number(db.prepare('SELECT COUNT(*) AS n FROM papers').get().n),
    users: Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n)
  };
  return Object.assign({ subjects, topics, questions, papers: paperList, stat }, extra || {});
}

app.get('/admin', auth.requireAdmin, (req, res) => {
  res.send(V.adminPage(Object.assign({ user: req.user }, adminData())));
});

app.post('/admin/topics', auth.requireAdmin, (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const code = String(req.body.code || '').trim();
    const subjectId = toInt(req.body.subjectId, 0);
    if (!name || !code || !subjectId) throw new Error('名称、编码、科目都不能为空');
    const parent = toInt(req.body.parent, 0) || null;
    const ord = Number(db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM topics WHERE subject_id = ?').get(subjectId).m) + 1;
    db.prepare('INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(subjectId, parent, name, code, Math.max(0, Number(req.body.weight) || 10), ord, Date.now());
    res.redirect(303, '/admin?msg=' + encodeURIComponent('知识点已添加'));
  } catch (e) {
    res.redirect(303, '/admin?err=' + encodeURIComponent(e.message));
  }
});

/** 解析题目表单 */
function parseQuestionForm(body) {
  const type = String(body.type || 'single');
  const stem = String(body.stem || '').trim();
  if (!stem) throw new Error('题干不能为空');
  const topicId = toInt(body.topicId, 0);
  if (!topicId) throw new Error('请选择知识点');
  let options = String(body.options || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (type === 'judge' && !options.length) options = ['对', '错'];
  if ((type === 'single' || type === 'multi') && options.length < 2) throw new Error('选择题至少要有 2 个选项');
  const answerRaw = String(body.answer || '').trim();
  if (!answerRaw) throw new Error('正确答案不能为空');
  const answer = answerRaw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
  return {
    topicId,
    type,
    stem,
    options: JSON.stringify(options),
    answer: JSON.stringify(answer),
    analysis: String(body.analysis || '').trim(),
    difficulty: Math.max(1, Math.min(5, Number(body.difficulty) || 3)),
    score: Math.max(1, Math.min(50, Number(body.score) || 5))
  };
}

app.get('/admin/questions/new', auth.requireAdmin, (req, res) => {
  const topics = db.prepare('SELECT * FROM topics ORDER BY subject_id, ord, id').all();
  res.send(V.questionFormPage({ user: req.user, q: null, topics }));
});

app.get('/admin/questions/:id', auth.requireAdmin, (req, res) => {
  const q = db.prepare('SELECT * FROM questions WHERE id = ?').get(toInt(req.params.id, 0));
  if (!q) return res.redirect(303, '/admin?err=' + encodeURIComponent('题目不存在'));
  q.options = papers.safeJson(q.options, []);
  q.answer = papers.safeJson(q.answer, []);
  const topics = db.prepare('SELECT * FROM topics ORDER BY subject_id, ord, id').all();
  res.send(V.questionFormPage({ user: req.user, q, topics }));
});

app.post('/admin/questions', auth.requireAdmin, (req, res) => {
  try {
    const p = parseQuestionForm(req.body);
    db.prepare(
      `INSERT INTO questions (topic_id, type, stem, options, answer, analysis, difficulty, score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(p.topicId, p.type, p.stem, p.options, p.answer, p.analysis, p.difficulty, p.score, Date.now());
    res.redirect(303, '/admin?msg=' + encodeURIComponent('题目已添加'));
  } catch (e) {
    const topics = db.prepare('SELECT * FROM topics ORDER BY subject_id, ord, id').all();
    res.status(400).send(V.questionFormPage({ user: req.user, q: Object.assign({ options: [], answer: [] }, req.body, { id: 0 }), topics, error: e.message }));
  }
});

app.post('/admin/questions/:id', auth.requireAdmin, (req, res) => {
  const id = toInt(req.params.id, 0);
  try {
    const p = parseQuestionForm(req.body);
    db.prepare(
      `UPDATE questions SET topic_id = ?, type = ?, stem = ?, options = ?, answer = ?,
         analysis = ?, difficulty = ?, score = ? WHERE id = ?`
    ).run(p.topicId, p.type, p.stem, p.options, p.answer, p.analysis, p.difficulty, p.score, id);
    res.redirect(303, '/admin?msg=' + encodeURIComponent('题目 #' + id + ' 已更新'));
  } catch (e) {
    const topics = db.prepare('SELECT * FROM topics ORDER BY subject_id, ord, id').all();
    res.status(400).send(V.questionFormPage({
      user: req.user, topics, error: e.message,
      q: Object.assign({ options: [], answer: [] }, req.body, { id })
    }));
  }
});

app.post('/admin/questions/:id/delete', auth.requireAdmin, (req, res) => {
  db.prepare('DELETE FROM questions WHERE id = ?').run(toInt(req.params.id, 0));
  res.redirect(303, '/admin?msg=' + encodeURIComponent('题目已删除'));
});

app.post('/admin/papers/auto', auth.requireAdmin, (req, res) => {
  try {
    const subjectId = toInt(req.body.subjectId, 0);
    if (!subjectId) throw new Error('请选择科目');
    const total = Math.max(1, Math.min(100, Number(req.body.total) || 20));
    const title = String(req.body.title || '').trim() || `自动组卷 ${new Date().toLocaleDateString('zh-CN')}（${total} 题）`;
    const id = papers.createAutoPaper({ subjectId, title, total, createdBy: req.user.id });
    res.redirect(303, '/admin?msg=' + encodeURIComponent('已生成试卷 #' + id));
  } catch (e) {
    res.redirect(303, '/admin?err=' + encodeURIComponent(e.message));
  }
});

app.post('/admin/papers/manual', auth.requireAdmin, (req, res) => {
  try {
    const subjectId = toInt(req.body.subjectId, 0);
    if (!subjectId) throw new Error('请选择科目');
    const ids = String(req.body.ids || '').split(/[,，\s]+/).map(Number).filter(Boolean);
    const title = String(req.body.title || '').trim() || '手工组卷';
    const id = papers.createManualPaper({ subjectId, title, questionIds: ids, createdBy: req.user.id });
    res.redirect(303, '/admin?msg=' + encodeURIComponent('已生成试卷 #' + id));
  } catch (e) {
    res.redirect(303, '/admin?err=' + encodeURIComponent(e.message));
  }
});

// ───────────────────── 用户管理（封禁为主，“删除”默认是封禁） ─────────────────────

/** 还能用的管理员数量（防止把自己或最后一个管理员关在门外） */
function activeAdminCount() {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get().n);
}

/** 取目标用户，顺带做「不能操作自己」与「不能没有管理员」的守卫 */
function targetUser(req) {
  const id = toInt(req.params.id, 0);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) throw new Error('用户不存在');
  if (Number(row.id) === Number(req.user.id)) throw new Error('不能对自己的账号做这个操作');
  return row;
}

/** 被操作的人如果还是管理员，且这是最后一个能用的管理员，就拒绝 */
function guardLastAdmin(target) {
  if (target.role === 'admin' && String(target.status) === 'active' && activeAdminCount() <= 1) {
    throw new Error('这是最后一个可用管理员，不能封禁 / 降级 / 删除');
  }
}

app.get('/admin/users', auth.requireAdmin, (req, res) => {
  const users = db.prepare(
    `SELECT u.*,
            (SELECT COUNT(*) FROM subjects s WHERE s.owner_id = u.id) AS bank_count,
            (SELECT COUNT(*) FROM attempts a WHERE a.user_id = u.id) AS attempt_count
       FROM users u ORDER BY u.id`
  ).all();
  res.send(M.usersPage({ user: req.user, users, msg: req.query.msg, err: req.query.err }));
});

/** 封禁（默认的“删除用户”）：数据保留，立即踢下线，不能再登录 */
app.post('/admin/users/:id/ban', auth.requireAdmin, (req, res) => {
  try {
    const t = targetUser(req);
    guardLastAdmin(t);
    db.prepare("UPDATE users SET status = 'banned', disabled_at = ? WHERE id = ?").run(Date.now(), t.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    back(res, '/admin/users', '已封禁「' + t.username + '」：账号立即下线且不能登录，数据保留');
  } catch (e) {
    back(res, '/admin/users', '', e.message);
  }
});

app.post('/admin/users/:id/unban', auth.requireAdmin, (req, res) => {
  try {
    const t = targetUser(req);
    db.prepare("UPDATE users SET status = 'active', disabled_at = NULL WHERE id = ?").run(t.id);
    back(res, '/admin/users', '已解封「' + t.username + '」，可以正常登录了');
  } catch (e) {
    back(res, '/admin/users', '', e.message);
  }
});

app.post('/admin/users/:id/role', auth.requireAdmin, (req, res) => {
  try {
    const t = targetUser(req);
    const role = String(req.body.role || '') === 'admin' ? 'admin' : 'student';
    if (role === 'student') guardLastAdmin(t);
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, t.id);
    back(res, '/admin/users', '「' + t.username + '」现在是' + (role === 'admin' ? '管理员' : '学生'));
  } catch (e) {
    back(res, '/admin/users', '', e.message);
  }
});

app.post('/admin/users/:id/password', auth.requireAdmin, (req, res) => {
  try {
    const t = targetUser(req);
    auth.changePassword(t.id, req.body.password);
    // 重置口令后让旧会话失效，避免旧登录态继续可用
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    back(res, '/admin/users', '已重置「' + t.username + '」的口令，旧会话已下线');
  } catch (e) {
    back(res, '/admin/users', '', e.message);
  }
});

/** 彻底删除：连带清掉他的私有题库（知识点/题目/试卷级联）、作答、错题本、掌握度 */
app.post('/admin/users/:id/purge', auth.requireAdmin, (req, res) => {
  try {
    const t = targetUser(req);
    guardLastAdmin(t);
    if (String(req.body.confirm || '') !== '1') throw new Error('彻底删除需要二次确认');
    db.prepare('DELETE FROM subjects WHERE owner_id = ?').run(t.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(t.id);
    back(res, '/admin/users', '已彻底删除「' + t.username + '」及其题库与作答记录');
  } catch (e) {
    back(res, '/admin/users', '', e.message);
  }
});

// ─────────────────────────── 兜底 ───────────────────────────

app.use((req, res) => {
  res.status(404).send(L.layout({
    title: '页面不存在', user: req.user, body: '<div class="card"><h1>404</h1><p>没有这个页面。</p><a class="btn" href="/dashboard">回学习台</a></div>'
  }));
});

app.use((err, req, res, next) => {  // eslint-disable-line no-unused-vars
  console.error('[zhixue]', err);
  res.status(500).send('服务器内部错误：' + (err && err.message ? err.message : '未知错误'));
});

const server = app.listen(PORT, HOST, () => {
  console.log(`智学题库学习系统 V1.0 已启动 → http://${HOST}:${PORT}`);
});

process.on('SIGINT', () => { server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });

module.exports = app;
