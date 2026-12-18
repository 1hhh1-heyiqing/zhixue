'use strict';
/**
 * 智学题库学习系统 V1.0 —— 页面渲染
 *
 * 每个函数返回 HTML 字符串，不做任何数据库访问：查数据在 server.js，拼页面在这里。
 * 交卷后的判分结果页会把「你的作答 / 正确答案 / 解析」三项并排给出，简答题标注待批改。
 */

const { esc, layout, bareLayout, alertBox, TYPE_LABEL, stars, masteryBar, PRODUCT } = require('./layout');

const LETTERS = 'ABCDEFGH'.split('');

/** 选项值 → 展示文字（A → 「A. xxx」） */
function optionText(opt, i) {
  const v = typeof opt === 'string' ? opt : (opt && opt.text) || '';
  return `${LETTERS[i]}. ${v}`;
}

/** 作答数组 → 可读文本 */
function replyText(type, reply) {
  const list = Array.isArray(reply) ? reply : [];
  if (!list.length) return '<span class="muted">（未作答）</span>';
  return esc(list.filter((x) => String(x).trim() !== '').join(' / ') || '（未作答）');
}

/** 正确答案 → 可读文本 */
function answerText(q) {
  const list = Array.isArray(q.answer) ? q.answer : [];
  return esc(list.join(' / '));
}

// ─────────────────────────── 登录 / 注册 ───────────────────────────

function loginPage({ error, next, username, allowRegister = true }) {
  const card = `
  ${alertBox(error, 'error')}
  <form method="post" action="/login">
    <input type="hidden" name="next" value="${esc(next || '/dashboard')}">
    <label class="field"><span>用户名</span>
      <input type="text" name="username" value="${esc(username || '')}" autocomplete="username" required autofocus>
    </label>
    <label class="field"><span>口令</span>
      <input type="password" name="password" autocomplete="current-password" required>
    </label>
    <button class="btn primary" type="submit" style="width:100%">登录</button>
  </form>
  <p class="small muted" style="margin-top:14px">${
    allowRegister ? '还没有账号？<a href="/register">注册一个</a>' : '本系统为申请演示环境，账号由管理员发放。'
  }</p>`;
  return bareLayout({ title: '登录', card });
}

function registerPage({ error, form }) {
  const f = form || {};
  const card = `
  ${alertBox(error, 'error')}
  <form method="post" action="/register">
    <label class="field"><span>用户名（3-20 位字母、数字或下划线）</span>
      <input type="text" name="username" value="${esc(f.username || '')}" required autofocus>
    </label>
    <label class="field"><span>昵称</span>
      <input type="text" name="nick" value="${esc(f.nick || '')}" placeholder="显示在页面上">
    </label>
    <label class="field"><span>口令（至少 6 位）</span>
      <input type="password" name="password" required>
    </label>
    <label class="field"><span>学习目标（可留空，会写进学习报告）</span>
      <input type="text" name="goal" value="${esc(f.goal || '')}" placeholder="例：本学期把计算机网络刷到 80 分">
    </label>
    <button class="btn primary" type="submit" style="width:100%">注册并登录</button>
  </form>
  <p class="small muted" style="margin-top:14px">已有账号？<a href="/login">去登录</a></p>`;
  return bareLayout({ title: '注册', card });
}

// ─────────────────────────── 学习台 ───────────────────────────

function dashboardPage({ user, stat, due, recent, papers, doing }) {
  const fmtWhen = (t) => new Date(t).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });

  // ── 主任务区：学台上只有一件事值得优先做 ──
  // 没交完的卷 > 今天到期的复习 > 开新卷
  let focus;
  if (doing) {
    const answered = Number(doing.answered) || 0;
    const total = Number(doing.total) || 0;
    const pct = total ? Math.round((answered * 100) / total) : 0;
    focus = `
    <section class="focus card dark">
      <span class="eyebrow">接着做</span>
      <h2 class="focus-h">${esc(doing.title)}</h2>
      <p class="focus-meta">已答 ${answered} / ${total} 题 · ${fmtWhen(doing.started_at)} 开的卷，还没交</p>
      <div class="meter focus-meter"><i style="width:${pct}%"></i></div>
      <div class="focus-acts">
        <a class="btn solid" href="/exam/${doing.paper_id}">继续作答</a>
        <a class="btn ghost" href="/papers">换一张</a>
      </div>
    </section>`;
  } else if (stat.due > 0 || due.length) {
    const n = stat.due || due.length;
    focus = `
    <section class="focus card dark">
      <span class="eyebrow">今天先做这个</span>
      <h2 class="focus-h">${n} 个知识点到期了</h2>
      <p class="focus-meta">按记忆曲线排的，掌握度低的在前面。过一遍大概 ${Math.max(5, n * 2)} 分钟。</p>
      <div class="focus-acts">
        <a class="btn solid" href="/review">开始复习</a>
        <a class="btn ghost" href="/wrongbook">先刷错题</a>
      </div>
    </section>`;
  } else {
    focus = `
    <section class="focus card dark">
      <span class="eyebrow">今天先做这个</span>
      <h2 class="focus-h">今天没有到期的</h2>
      <p class="focus-meta">没有复习任务压着，正好开一张新卷把下一批知识点拉进来。</p>
      <div class="focus-acts">
        <a class="btn solid" href="/papers">开一张卷</a>
        <a class="btn ghost" href="/bank">翻题库</a>
      </div>
    </section>`;
  }

  // ── 到期清单：一行一条，不做成卡片 ──
  const dueRows = due.map((d) => {
    const p = Math.round((Number(d.mastery) || 0) * 100);
    return `
      <a class="drow" href="/review">
        <span class="drow-name">${esc(d.topic_name)}</span>
        <span class="drow-sub">${esc(d.subject_name)}</span>
        <span class="drow-bar"><i style="width:${p}%"></i></span>
        <span class="drow-pct">${p}%</span>
      </a>`;
  }).join('');

  // ── 最近成绩：右栏小字列表 ──
  const recentRows = recent.map((a) => {
    const pct = a.score_total ? Math.round((a.score * 100) / a.score_total) : 0;
    return `
      <a class="rrow" href="/result/${a.id}">
        <span class="rrow-t">${esc(a.title)}</span>
        <span class="rrow-m">${pct}% · 对 ${a.correct} 错 ${a.wrong} · ${fmtWhen(a.submitted_at)}</span>
      </a>`;
  }).join('');

  // ── 新卷：文字列表，不铺卡片格 ──
  const paperRows = papers.map((p) => `
    <a class="prow" href="/exam/${p.id}">
      <span class="prow-t">${esc(p.title)}</span>
      <span class="prow-m">${p.total} 题 · ${p.score_total} 分</span>
      <span class="prow-go">开始</span>
    </a>`).join('');

  const body = `
  <div class="dash">
    <div class="dash-main">
      <div class="statline">
        <span><b>${stat.attempts}</b> 场已交</span>
        <span><b>${stat.avg_pct}%</b> 平均得分率</span>
        <span><b>${Math.round(stat.mastery * 100)}%</b> 掌握度</span>
      </div>
      ${focus}
      ${due.length ? `
      <section class="sect">
        <h2 class="sect-h">到期清单<span class="sect-n">${stat.due || due.length}</span></h2>
        <div class="drows">${dueRows}</div>
        ${stat.due > due.length ? `<p class="small muted" style="margin-top:10px">上面是掌握度最低的 ${due.length} 个，<a href="/review">全部 ${stat.due} 个</a>。</p>` : ''}
      </section>` : ''}
      ${papers.length ? `
      <section class="sect">
        <h2 class="sect-h">新卷<a class="sect-a" href="/papers">全部试卷</a></h2>
        <div class="prows">${paperRows}</div>
      </section>` : ''}
    </div>
    <aside class="dash-side">
      <section class="side">
        <h3 class="side-h">最近成绩</h3>
        ${recentRows || '<p class="small muted">还没交过卷。</p>'}
      </section>
      <section class="side">
        <h3 class="side-h">错题</h3>
        <p class="side-num"><b>${stat.wrong_book}</b> 题还没攻克</p>
        <p class="small muted">累计做错 ${stat.wrong} 次，答对 ${stat.correct} 次。</p>
        <p style="margin:10px 0 0"><a class="btn small" href="/wrongbook">去错题本</a></p>
      </section>
      ${user.goal ? `<section class="side">
        <h3 class="side-h">学习目标</h3>
        <p class="small" style="margin:0">${esc(user.goal)}</p>
      </section>` : ''}
    </aside>
  </div>`;
  return layout({ title: '学习台', user, active: '/dashboard', body });
}

// ─────────────────────────── 题库浏览 ───────────────────────────

function bankPage({ user, subjects, subject, tree, questions, statsByTopic, topicId = 0, kw = '', type = '', total = 0, page = 1, pages = 1 }) {
  const subNav = subjects.map((s) => `
    <a class="btn small ${subject && s.id === subject.id ? 'primary' : ''}" href="/bank?subject=${s.id}">${esc(s.name)}</a>`).join('');
  const byParent = {};
  for (const t of tree) {
    const key = t.parent_id || 0;
    (byParent[key] = byParent[key] || []).push(t);
  }
  const renderTopics = (pid, depth) => (byParent[pid] || []).map((t) => {
    const st = statsByTopic[t.id] || { n: 0 };
    const kids = renderTopics(t.id, depth + 1);
    return `<div class="card pad-sm" style="margin-bottom:10px;${depth ? 'margin-left:18px' : ''}">
      <div class="row">
        <b>${esc(t.name)}</b>
        <span class="tag gray">权重 ${t.weight}</span>
        <span class="tag">${st.n} 题</span>
        <span class="right"><a class="btn small" href="/bank?subject=${subject.id}&topic=${t.id}">看题目</a></span>
      </div>
      ${kids ? `<div style="margin-top:10px">${kids}</div>` : ''}
    </div>`;
  }).join('');

  // 筛选/分页链接统一从这里拼，避免各处漏参数
  const link = (extra = {}) => {
    const p = new URLSearchParams();
    p.set('subject', subject.id);
    if (topicId) p.set('topic', topicId);
    if (kw) p.set('q', kw);
    if (type) p.set('type', type);
    for (const [k, v] of Object.entries(extra)) {
      if (v === '' || v == null) p.delete(k); else p.set(k, v);
    }
    return '/bank?' + p.toString();
  };
  const TYPE_CHIPS = [['', '全部题型'], ['single', '单选'], ['multi', '多选'], ['judge', '判断'], ['fill', '填空'], ['short', '简答']];
  const typeChips = TYPE_CHIPS.map(([k, label]) =>
    `<a class="chip ${type === k ? 'on' : ''}" href="${esc(link({ type: k, page: '' }))}">${label}</a>`).join('');
  const curTopic = tree.find((t) => Number(t.id) === Number(topicId));
  const filtered = Boolean(kw || type || topicId);

  const rows = questions.map((q) => `<tr>
      <td style="width:64px"><span class="tag">${TYPE_LABEL[q.type] || q.type}</span></td>
      <td>${esc(q.stem).slice(0, 120)}${q.stem.length > 120 ? '…' : ''}
        ${q.analysis ? `<div class="small muted" style="margin-top:4px">解析：${esc(q.analysis).slice(0, 90)}…</div>` : ''}
      </td>
      <td style="width:90px" class="small muted">${esc(q.topic_name)}</td>
      <td style="width:80px" class="small muted">${stars(q.difficulty)}</td>
    </tr>`).join('');

  const pager = pages > 1 ? `<div class="row" style="justify-content:center;gap:8px;margin-top:14px">
      ${page > 1 ? `<a class="btn small" href="${esc(link({ page: page - 1 }))}">上一页</a>` : ''}
      <span class="small muted">第 ${page} / ${pages} 页</span>
      ${page < pages ? `<a class="btn small" href="${esc(link({ page: page + 1 }))}">下一页</a>` : ''}
    </div>` : '';

  const body = `
  <h1>题库</h1>
  <div class="row" style="margin-bottom:16px">${subNav}</div>
  ${subject ? `
    <div class="chips" style="margin-bottom:10px">${typeChips}</div>
    <form class="row" method="get" action="/bank" style="gap:8px;margin-bottom:14px;flex-wrap:wrap">
      <input type="hidden" name="subject" value="${subject.id}">
      ${topicId ? `<input type="hidden" name="topic" value="${topicId}">` : ''}
      ${type ? `<input type="hidden" name="type" value="${esc(type)}">` : ''}
      <input type="text" name="q" value="${esc(kw)}" placeholder="搜题干或解析里的关键词" style="max-width:280px">
      <button class="btn small primary" type="submit">搜索</button>
      ${filtered ? `<a class="btn small" href="/bank?subject=${subject.id}">清除筛选</a>` : ''}
      <span class="small muted">共 ${total} 题${curTopic ? ' · 当前知识点：' + esc(curTopic.name) : ''}</span>
    </form>
    <div class="grid g2">
      <div>
        <h2>知识点结构</h2>
        ${renderTopics(0, 0)}
      </div>
      <div>
        <h2>题目预览</h2>
        ${questions.length ? `<div class="card"><table><tbody>${rows}</tbody></table>
          <p class="small muted" style="margin-top:10px">题目正答不在此处展示，做完卷子在成绩单里看解析。</p>
          ${pager}</div>`
          : '<div class="card muted">该范围下暂无题目。</div>'}
      </div>
    </div>` : '<div class="card muted">请选择一个科目。</div>'}`;
  return layout({ title: '题库', user, active: '/bank', body });
}

// ─────────────────────────── 试卷列表 ───────────────────────────

/** 题干配图（真题拓扑图等）：题目没配图就返回空串 */
function figureBlock(q) {
  if (!q || !q.figure) return '';
  const alt = '题目配图：' + String(q.stem || '').slice(0, 40);
  return `<figure class="qfig"><img src="${esc(String(q.figure))}" alt="${esc(alt)}" loading="lazy">
      <figcaption>题目配图</figcaption></figure>`;
}

function papersPage({ user, subjects, subject, papers, kind = '', kw = '' }) {
  const subNav = subjects.map((s) => `
    <a class="btn small ${subject && s.id === subject.id ? 'primary' : ''}" href="/papers?subject=${s.id}">${esc(s.name)}</a>`).join('');
  // 上下午分场：标题里带「上午」/「下午」的自动归场，其余进「其他试卷」
  const groupOf = (p) => (/上午/.test(p.title) ? 'am' : /下午/.test(p.title) ? 'pm' : 'other');
  const SECTIONS = [
    { key: 'am', name: '上午卷', tip: '单项选择题，机考 150 分钟，满分 75 分，交卷即判' },
    { key: 'pm', name: '下午卷', tip: '案例分析必做题，满分 75 分，填空题自动判分、分析题人工批改' },
    { key: 'other', name: '其他试卷', tip: '自动组卷或手工组卷的练习卷' }
  ];
  const link = (extra = {}) => {
    const p = new URLSearchParams();
    if (subject) p.set('subject', subject.id);
    if (kind) p.set('kind', kind);
    if (kw) p.set('q', kw);
    for (const [k, v] of Object.entries(extra)) {
      if (v === '' || v == null) p.delete(k); else p.set(k, v);
    }
    return '/papers?' + p.toString();
  };
  const KIND_CHIPS = [['', '全部'], ['am', '上午卷'], ['pm', '下午卷'], ['other', '自编/其他']];
  const kindChips = KIND_CHIPS.map(([k, label]) =>
    `<a class="chip ${kind === k ? 'on' : ''}" href="${esc(link({ kind: k }))}">${label}</a>`).join('');
  const tableOf = (list) => {
    const rows = list.map((p) => `<tr>
      <td><b>${esc(p.title)}</b><div class="small muted">${esc(p.subject_name || '')}</div></td>
      <td><span class="tag gray">${p.mode === 'auto' ? '自动组卷' : '手工组卷'}</span></td>
      <td>${p.total} 题 / ${p.score_total} 分</td>
      <td class="small muted">${new Date(p.created_at).toLocaleDateString('zh-CN')}</td>
      <td class="right"><a class="btn small primary" href="/exam/${p.id}">开始作答</a></td>
    </tr>`).join('');
    return `<table>
      <thead><tr><th>试卷</th><th>组卷方式</th><th>题量</th><th>创建</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  };
  const sections = SECTIONS.map((sec) => {
    const list = papers.filter((p) => groupOf(p) === sec.key);
    if (!list.length) return '';
    return `<section class="sec">
      <div class="sec-head"><h2>${sec.name}</h2><span class="small muted">${sec.tip}</span></div>
      <div class="card">${tableOf(list)}</div>
    </section>`;
  }).join('');

  const body = `
  <h1>试卷</h1>
  <div class="row" style="margin-bottom:16px">${subNav}</div>
  <div class="chips" style="margin-bottom:10px">${kindChips}</div>
  <form class="row" method="get" action="/papers" style="gap:8px;margin-bottom:16px;flex-wrap:wrap">
    ${subject ? `<input type="hidden" name="subject" value="${subject.id}">` : ''}
    ${kind ? `<input type="hidden" name="kind" value="${esc(kind)}">` : ''}
    <input type="text" name="q" value="${esc(kw)}" placeholder="搜试卷标题" style="max-width:260px">
    <button class="btn small primary" type="submit">搜索</button>
    ${(kw || kind) ? `<a class="btn small" href="/papers${subject ? '?subject=' + subject.id : ''}">清除筛选</a>` : ''}
    <span class="small muted">共 ${papers.length} 份</span>
  </form>
  ${sections || '<div class="card empty">该科目暂无试卷，去 <a href="/bank">题库</a> 或 <a href="/mybank">我的题库</a> 组一张。</div>'}
  <p class="small muted">开始作答会记录开始时间；中断后可回到同一张卷子继续（未交卷的记录会保留）。</p>`;
  return layout({ title: '试卷', user, active: '/papers', body });
}

// ─────────────────────────── 答题页 ───────────────────────────

/** 单题作答控件 */
function questionInput(q, idx) {
  const name = 'q' + q.id;
  if (q.type === 'single' || q.type === 'judge') {
    const opts = (q.options && q.options.length ? q.options : ['对', '错']).map((o, i) => `
      <label class="opt"><input type="radio" name="${name}" value="${q.type === 'judge' ? esc(String(o)) : LETTERS[i]}">
        <span>${q.type === 'judge' ? esc(String(o)) : esc(optionText(o, i))}</span></label>`).join('');
    return `<div class="opts">${opts}</div>`;
  }
  if (q.type === 'multi') {
    const opts = (q.options || []).map((o, i) => `
      <label class="opt"><input type="checkbox" name="${name}" value="${LETTERS[i]}">
        <span>${esc(optionText(o, i))}</span></label>`).join('');
    return `<div class="opts">${opts}</div><p class="small muted">多选题：少选得一半分，选错不得分。</p>`;
  }
  if (q.type === 'fill') {
    const n = Math.max(1, (q.answer || []).length);
    const inputs = Array.from({ length: n }, (_, i) =>
      `<label class="field" style="margin-bottom:8px"><span>第 ${i + 1} 空</span>
        <input type="text" name="${name}_${i}" autocomplete="off"></label>`).join('');
    return `<div class="answers">${inputs}</div>`;
  }
  return `<textarea name="${name}" placeholder="写出你的答案要点，交卷后由老师批改"></textarea>`;
}

function attemptPage({ user, attempt, paper, items }) {
  const blocks = items.map((q, i) => `
    <div class="qitem">
      <div class="qhead">
        <span class="qno">${i + 1}</span>
        <span class="tag">${TYPE_LABEL[q.type] || q.type}</span>
        <span class="tag gray">${q.item_score} 分</span>
        <span class="tag gray">${esc(q.topic_name)}</span>
        <span class="right small muted">${stars(q.difficulty)}</span>
      </div>
      <div class="stem">${esc(q.stem)}</div>
      ${figureBlock(q)}
      ${questionInput(q, i)}
    </div>`).join('');

  const body = `
  <h1>${esc(paper.title)}</h1>
  <p class="muted">${items.length} 题 · 卷面 ${paper.score_total} 分 ·
    开始于 ${new Date(attempt.started_at).toLocaleTimeString('zh-CN')}</p>
  <form method="post" action="/attempt/${attempt.id}/submit">
    ${blocks}
    <div class="card row">
      <span class="muted small">交卷后自动判分（简答题转人工批改）</span>
      <span class="right"><button class="btn primary" type="submit">交卷并判分</button></span>
    </div>
  </form>`;
  return layout({ title: paper.title, user, active: '/papers', body });
}

// ─────────────────────────── 成绩单 ───────────────────────────

function resultPage({ user, attempt, paper, items, replies }) {
  const pct = attempt.score_total ? Math.round((attempt.score * 1000) / attempt.score_total) / 10 : 0;
  const pass = pct >= 60;
  const rows = items.map((q, i) => {
    const a = replies[q.id] || { reply: [], correct: 0, score: 0, graded_by: 'auto' };
    const pending = a.graded_by === 'manual' && !a.score;
    const cls = pending ? 'pend' : Number(a.correct) === 1 ? 'ok' : 'bad';
    const verdict = pending ? '<span class="tag warn">待批改</span>'
      : Number(a.correct) === 1 ? '<span class="tag ok">正确</span>'
        : (Number(a.score) > 0 ? '<span class="tag warn">部分得分</span>' : '<span class="tag bad">错误</span>');
    return `<div class="judge ${cls}">
      <div class="row">
        <b>第 ${i + 1} 题</b>
        <span class="tag">${TYPE_LABEL[q.type] || q.type}</span>
        ${verdict}
        <span class="right small muted">${a.score} / ${q.item_score} 分</span>
      </div>
      <div class="stem" style="margin:8px 0">${esc(q.stem)}</div>
      ${figureBlock(q)}
      <div class="small">你的作答：${replyText(q.type, a.reply)}</div>
      <div class="small">参考答案：<b>${answerText(q)}</b></div>
      ${q.analysis ? `<div class="small muted" style="margin-top:6px">解析：${esc(q.analysis)}</div>` : ''}
    </div>`;
  }).join('');

  const body = `
  <div class="card">
    <div class="score-hero">
      <b style="color:${pass ? 'var(--ok)' : 'var(--bad)'}">${attempt.score}</b>
      <div class="muted">得分 / 卷面 ${attempt.score_total} 分 · 得分率 ${pct}% · ${pass ? '达到及格线' : '未达及格线（60%）'}</div>
    </div>
    <div class="row" style="justify-content:center">
      <span class="tag ok">正确 ${attempt.correct}</span>
      <span class="tag bad">错误 ${attempt.wrong}</span>
      <span class="tag gray">用时 ${Math.max(1, Math.round((attempt.duration_ms || 0) / 1000))} 秒</span>
    </div>
    <hr>
    <div class="row">
      <a class="btn" href="/papers">再选一张卷子</a>
      <a class="btn" href="/wrongbook">去错题本</a>
      <a class="btn" href="/report">看学习报告</a>
    </div>
  </div>
  <h2 style="margin-top:22px">逐题解析</h2>
  ${rows}`;
  return layout({ title: '成绩单 · ' + paper.title, user, active: '/papers', body });
}

// ─────────────────────────── 错题本 ───────────────────────────

function wrongbookPage({ user, rows, explainOn, msg, err }) {
  const list = rows.map((r, i) => {
    const ask = explainOn && !r.explanation
      ? `<form method="post" action="/wrongbook/${r.question_id}/explain" style="margin:0">
          <button class="btn small" type="submit">让 Grok 讲讲</button>
        </form>`
      : '';
    const explained = explainOn && r.explanation
      ? `<div class="card" style="margin-top:10px">
          <div class="small muted">Grok 讲解</div>
          <div class="small" style="margin-top:6px;white-space:pre-wrap">${esc(r.explanation)}</div>
        </div>`
      : '';
    return `<div class="judge bad">
      <div class="row">
        <b>${i + 1}.</b>
        <span class="tag">${TYPE_LABEL[r.type] || r.type}</span>
        <span class="tag gray">${esc(r.topic_name)}</span>
        <span class="tag bad">错 ${r.times} 次</span>
        <span class="right small muted">${new Date(r.last_wrong_at).toLocaleDateString('zh-CN')}</span>
      </div>
      <div class="stem" style="margin:8px 0">${esc(r.stem)}</div>
      ${figureBlock(r)}
      <div class="small">正确答案：<b>${esc((JSON.parse(r.answer || '[]') || []).join(' / '))}</b></div>
      ${r.analysis ? `<div class="small muted" style="margin-top:6px">解析：${esc(r.analysis)}</div>` : ''}
      <div class="row" style="margin-top:8px">
        <form method="post" action="/wrongbook/${r.question_id}/mastered" style="margin:0">
          <button class="btn small" type="submit">标记为已掌握</button>
        </form>
        ${ask}
      </div>
      ${explained}
    </div>`;
  }).join('');
  const body = `
  <h1>错题本</h1>
  ${alertBox(err, 'error')}
  ${alertBox(msg, 'ok')}
  <p class="muted">同一道题反复错会累加次数；再次答对或手动标记后移出列表。</p>
  ${rows.length ? `<form method="post" action="/wrongbook/redo" style="margin-bottom:14px">
      <button class="btn primary" type="submit">错题重练（最多 20 题）</button>
      <span class="small muted" style="margin-left:8px">按出错次数挑题，生成一张临时练习卷</span>
    </form>
    ${list}` : '<div class="card muted">错题本是空的。去 <a href="/papers">做张卷子</a> 吧。</div>'}`;
  return layout({ title: '错题本', user, active: '/wrongbook', body });
}

// ─────────────────────────── 个人设置 ───────────────────────────

function mePage({ user, msg, err }) {
  const body = `
  <h1>个人设置</h1>
  ${alertBox(err, 'error')}
  ${alertBox(msg, 'ok')}
  <div class="card">
    <h2>基本资料</h2>
    <p class="small muted">登录账号 <b>${esc(user.username || '')}</b>${user.role === 'admin' ? ' · 管理员' : ''}</p>
    <form method="post" action="/me/profile">
      <label class="field"><span>显示昵称</span>
        <input type="text" name="nick" value="${esc(user.nick || '')}" maxlength="20" required>
      </label>
      <label class="field"><span>学习目标（会显示在学习台与学习报告）</span>
        <input type="text" name="goal" value="${esc(user.goal || '')}" maxlength="120" placeholder="例：本月把网络层刷到 80 分">
      </label>
      <button class="btn primary" type="submit">保存资料</button>
    </form>
  </div>
  <div class="card" style="margin-top:16px">
    <h2>修改口令</h2>
    <p class="small muted">改完后其他设备上的登录会失效，需要重新登录。</p>
    <form method="post" action="/me/password">
      <label class="field"><span>当前口令</span>
        <input type="password" name="current" autocomplete="current-password" required>
      </label>
      <label class="field"><span>新口令（至少 6 位）</span>
        <input type="password" name="password" autocomplete="new-password" required>
      </label>
      <button class="btn" type="submit">修改口令</button>
    </form>
  </div>`;
  return layout({ title: '个人设置', user, active: '/me', body });
}

// ─────────────────────────── 复习计划 ───────────────────────────

function reviewPage({ user, due, future }) {
  const dueRows = due.map((d) => `<tr>
      <td>${esc(d.topic_name)}</td>
      <td class="small muted">${esc(d.subject_name)}</td>
      <td style="width:160px">${masteryBar(d.mastery)}</td>
      <td class="small muted">${d.answered} 题 / 对 ${d.correct}</td>
      <td class="right"><a class="btn small primary" href="/bank?subject=${d.subject_id}&topic=${d.topic_id}">去复习</a></td>
    </tr>`).join('');
  const futureRows = future.map((d) => `<tr>
      <td>${esc(d.topic_name)}</td>
      <td style="width:160px">${masteryBar(d.mastery)}</td>
      <td class="small muted">${new Date(d.review_at).toLocaleDateString('zh-CN')}</td>
    </tr>`).join('');
  const body = `
  <h1>复习计划</h1>
  <p class="muted">按记忆曲线排期：第 1 / 2 / 4 / 7 / 15 / 30 天各复习一次；答错则回到第 1 天。</p>
  <div class="card">
    <h2>今天该复习（${due.length}）</h2>
    <table><thead><tr><th>知识点</th><th>科目</th><th>掌握度</th><th>累计</th><th></th></tr></thead>
    <tbody>${dueRows || '<tr><td colspan="5" class="muted">今天没有到期项。</td></tr>'}</tbody></table>
  </div>
  <div class="card" style="margin-top:16px">
    <h2>后续安排</h2>
    <table><thead><tr><th>知识点</th><th>掌握度</th><th>下次复习</th></tr></thead>
    <tbody>${futureRows || '<tr><td colspan="3" class="muted">交卷后会自动生成复习计划。</td></tr>'}</tbody></table>
  </div>`;
  return layout({ title: '复习计划', user, active: '/review', body });
}

// ─────────────────────────── 学习报告 ───────────────────────────

function reportPage({ user, stat, byTopic, attempts }) {
  const topicRows = byTopic.map((t) => `<tr>
      <td>${esc(t.topic_name)}</td>
      <td style="width:170px">${masteryBar(t.mastery)}</td>
      <td class="small muted">${t.answered} 题 / 对 ${t.correct}</td>
      <td class="small muted">阶段 ${t.stage} · ${t.review_at ? new Date(t.review_at).toLocaleDateString('zh-CN') : '—'}</td>
    </tr>`).join('');
  const attRows = attempts.map((a) => `<tr>
      <td><a href="/result/${a.id}">${esc(a.title)}</a></td>
      <td>${a.score} / ${a.score_total}</td>
      <td class="small muted">${a.score_total ? Math.round((a.score * 100) / a.score_total) : 0}%</td>
      <td class="small muted">${new Date(a.submitted_at).toLocaleString('zh-CN')}</td>
    </tr>`).join('');
  const body = `
  <h1>学习报告</h1>
  <p class="muted">${esc(user.nick)}${user.goal ? ' · 目标：' + esc(user.goal) : ''}</p>
  <div class="grid g4" style="margin:16px 0">
    <div class="card pad-sm"><div class="num"><b>${stat.attempts}</b><span>交卷场次</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${stat.avg_pct}%</b><span>平均得分率</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${stat.correct}</b><span>累计答对</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${Math.round(stat.mastery * 100)}%</b><span>掌握度均值</span></div></div>
  </div>
  <div class="card">
    <h2>知识点掌握情况</h2>
    <table><thead><tr><th>知识点</th><th>掌握度</th><th>作答</th><th>复习安排</th></tr></thead>
    <tbody>${topicRows || '<tr><td colspan="4" class="muted">还没有作答记录。</td></tr>'}</tbody></table>
  </div>
  <div class="card" style="margin-top:16px">
    <h2>历史成绩</h2>
    <table><thead><tr><th>试卷</th><th>得分</th><th>得分率</th><th>交卷时间</th></tr></thead>
    <tbody>${attRows || '<tr><td colspan="4" class="muted">还没有交卷记录。</td></tr>'}</tbody></table>
  </div>`;
  return layout({ title: '学习报告', user, active: '/report', body });
}

// ─────────────────────────── 管理后台 ───────────────────────────

function adminPage({ user, stat, subjects, subject, topics, questions, papers, msg, err }) {
  const subOpts = (subjects || []).length
    ? `<select name="subject"><option value="">全部科目</option>${subjects.map((s) =>
      `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>` : '';

  const topicOpts = topics.map((t) =>
    `<option value="${t.id}">${t.parent_id ? '　└ ' : ''}${esc(t.name)}</option>`).join('');

  const qRows = questions.map((q) => `<tr>
      <td style="width:56px">#${q.id}</td>
      <td><span class="tag">${TYPE_LABEL[q.type] || q.type}</span></td>
      <td>${esc(q.stem).slice(0, 80)}${q.stem.length > 80 ? '…' : ''}</td>
      <td class="small muted">${esc(q.topic_name)}</td>
      <td style="width:82px"><a class="btn small" href="/admin/questions/${q.id}">编辑</a></td>
      <td style="width:70px">
        <form method="post" action="/admin/questions/${q.id}/delete" style="margin:0"
              onsubmit="return confirm('确定删除第 ${q.id} 题？')">
          <button class="btn small danger" type="submit">删除</button></form>
      </td>
    </tr>`).join('');

  const paperRows = papers.map((p) => `<tr>
      <td>${esc(p.title)}</td>
      <td class="small muted">${p.mode === 'auto' ? '自动' : '手工'}</td>
      <td>${p.total} 题 / ${p.score_total} 分</td>
      <td class="small muted">${new Date(p.created_at).toLocaleDateString('zh-CN')}</td>
    </tr>`).join('');

  const body = `
  <h1>管理后台</h1>
  ${alertBox(msg, 'ok')}${alertBox(err, 'error')}
  <div class="grid g4" style="margin-bottom:18px">
    <div class="card pad-sm"><div class="num"><b>${stat.questions}</b><span>题目总数</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${stat.topics}</b><span>知识点</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${stat.papers}</b><span>试卷</span></div></div>
    <div class="card pad-sm"><div class="num"><b>${stat.users}</b><span>注册用户</span></div></div>
  </div>

  <div class="grid g2">
    <div class="card">
      <h2>新增知识点</h2>
      <form method="post" action="/admin/topics">
        <label class="field"><span>所属科目</span>${subOpts.replace('name="subject"', 'name="subjectId"')}</label>
        <label class="field"><span>上级知识点（留空表示新建一章）</span>
          <select name="parent"><option value="">— 作为章 —</option>${topicOpts}</select></label>
        <div class="inline-form">
          <label class="field"><span>名称</span><input type="text" name="name" required></label>
          <label class="field" style="max-width:110px"><span>编码</span><input type="text" name="code" required></label>
          <label class="field" style="max-width:90px"><span>权重</span><input type="number" name="weight" value="10" min="0" max="100"></label>
          <button class="btn primary small" type="submit">添加</button>
        </div>
      </form>
      <hr>
      <h3>现有知识点（${topics.length}）</h3>
      <table><tbody>${topics.map((t) =>
        `<tr><td>${t.parent_id ? '　└ ' : ''}${esc(t.name)}</td>
         <td class="small muted">${esc(t.code)}</td><td class="small muted">权重 ${t.weight}</td></tr>`).join('')}</tbody></table>
    </div>

    <div class="card">
      <h2>组卷</h2>
      <h3 style="font-size:15px">自动组卷</h3>
      <form method="post" action="/admin/papers/auto">
        <label class="field"><span>科目</span>${subOpts.replace('name="subject"', 'name="subjectId"')}</label>
        <div class="inline-form">
          <label class="field"><span>试卷标题</span><input type="text" name="title" placeholder="留空自动命名"></label>
          <label class="field" style="max-width:100px"><span>题量</span><input type="number" name="total" value="20" min="1" max="100"></label>
          <button class="btn primary small" type="submit">生成</button>
        </div>
      </form>
      <p class="small muted">按知识点权重 × 难度适中抽题，题型按 45% 单选 / 20% 多选 / 15% 判断 / 12% 填空 / 8% 简答 配比。</p>
      <hr>
      <h3 style="font-size:15px">手工组卷</h3>
      <form method="post" action="/admin/papers/manual">
        <label class="field"><span>科目</span>${subOpts.replace('name="subject"', 'name="subjectId"')}</label>
        <label class="field"><span>试卷标题</span><input type="text" name="title" placeholder="例：第一章专项练习"></label>
        <label class="field"><span>题目 ID（逗号分隔，顺序即卷面顺序）</span>
          <input type="text" name="ids" placeholder="1,2,3,4"></label>
        <button class="btn primary small" type="submit">生成</button>
      </form>
      <hr>
      <h3 style="font-size:15px">已有试卷（${papers.length}）</h3>
      <table><tbody>${paperRows}</tbody></table>
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <div class="row"><h2 style="margin:0">题目管理</h2>
      <span class="right"><a class="btn primary small" href="/admin/questions/new">新增题目</a></span></div>
    <table style="margin-top:12px">
      <thead><tr><th>ID</th><th>题型</th><th>题干</th><th>知识点</th><th></th><th></th></tr></thead>
      <tbody>${qRows || '<tr><td colspan="6" class="muted">暂无题目</td></tr>'}</tbody>
    </table>
    <p class="small muted">新题需刷新页面才会出现在列表里（服务端直出，无前端状态）。</p>
  </div>`;
  return layout({ title: '管理后台', user, active: '/admin', body });
}

/** 题目新增 / 编辑表单 */
function questionFormPage({ user, q, topics, error }) {
  const isNew = !q || !q.id;
  const v = q || { type: 'single', stem: '', options: [], answer: [], analysis: '', difficulty: 3, score: 5 };
  const optText = (v.options || []).join('\n');
  const ansText = (v.answer || []).join(',');
  const body = `
  <h1>${isNew ? '新增题目' : '编辑题目 #' + v.id}</h1>
  ${alertBox(error, 'error')}
  <form method="post" action="${isNew ? '/admin/questions' : '/admin/questions/' + v.id}" class="card">
    <div class="grid g3">
      <label class="field"><span>知识点</span>
        <select name="topicId" required>
          <option value="">请选择</option>
          ${topics.map((t) => `<option value="${t.id}" ${Number(v.topic_id) === Number(t.id) ? 'selected' : ''}>
            ${t.parent_id ? '　└ ' : ''}${esc(t.name)}</option>`).join('')}
        </select></label>
      <label class="field"><span>题型</span>
        <select name="type">
          ${Object.entries(TYPE_LABEL).map(([k, label]) =>
            `<option value="${k}" ${v.type === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>
      <label class="field"><span>难度（1-5）</span>
        <input type="number" name="difficulty" min="1" max="5" value="${v.difficulty || 3}"></label>
    </div>
    <label class="field"><span>题干</span>
      <textarea name="stem" required style="min-height:90px">${esc(v.stem || '')}</textarea></label>
    <label class="field"><span>选项（每行一个；判断题与填空题可留空）</span>
      <textarea name="options" style="min-height:110px">${esc(optText)}</textarea></label>
    <div class="grid g2">
      <label class="field"><span>正确答案（单选填 A；多选填 A,C；判断填「对」或「错」；填空多空用逗号分隔）</span>
        <input type="text" name="answer" value="${esc(ansText)}" required></label>
      <label class="field"><span>本题分值</span>
        <input type="number" name="score" min="1" max="50" value="${v.score || 5}"></label>
    </div>
    <label class="field"><span>解析（交卷后展示给学生）</span>
      <textarea name="analysis">${esc(v.analysis || '')}</textarea></label>
    <div class="row">
      <button class="btn primary" type="submit">保存</button>
      <a class="btn" href="/admin">返回</a>
    </div>
  </form>`;
  return layout({ title: isNew ? '新增题目' : '编辑题目', user, active: '/admin', body });
}

module.exports = {
  loginPage, registerPage, dashboardPage, bankPage, papersPage,
  attemptPage, resultPage, wrongbookPage, reviewPage, reportPage, mePage,
  adminPage, questionFormPage, LETTERS
};
