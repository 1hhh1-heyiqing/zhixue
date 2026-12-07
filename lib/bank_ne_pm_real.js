'use strict';
/**
 * 智学题库学习系统 V1.0 —— 历年真题（下午卷）落库
 *
 * 数据来源：lib/data/real/pm/*.json（每份一个场次的下午卷，4~5 道案例分析题）
 * 由 tools/fetch_pm.cjs 下载题本 PDF、tools/pdf_text.py 抽文本、tools/parse_pm.cjs
 * 机械解析、tools/figs_pm.py 从 PDF 裁案例配图而来。
 *
 * 与上午卷 loader 的约定保持一致：
 *   - 知识点 code = ne-pm-real-<slug>，按 (subject_id, code) 幂等
 *   - 试卷按标题幂等，卷面 paper_items 每次重建
 * 下午卷没有选项，所以去重键用「题干 + 答案」（上午卷是题干+选项+答案三元组）。
 */
const fs = require('fs');
const path = require('path');

const REAL_DIR = path.join(__dirname, 'data', 'real', 'pm');

/** 读目录下所有下午卷真题 JSON；坏文件跳过，不让单份脏数据挡住启动 */
function loadPapers() {
  if (!fs.existsSync(REAL_DIR)) return [];
  const out = [];
  for (const name of fs.readdirSync(REAL_DIR).sort()) {
    if (!name.endsWith('.json')) continue;
    try {
      const one = JSON.parse(fs.readFileSync(path.join(REAL_DIR, name), 'utf8'));
      if (one && Array.isArray(one.cases) && one.cases.length) out.push(one);
    } catch (e) {
      console.warn('下午卷真题 JSON 解析失败，已跳过：' + name + '（' + e.message + '）');
    }
  }
  return out;
}

function titleOf(one) {
  // JSON 里的 title 自带「75 分」，但各年下午卷每题分值不一致（库里统一按 15 分计），
  // 写死的总分和试卷实际 score_total 会打架，所以统一去掉尾部「N 分」。
  const base = one.title || (() => {
    const half = one.session === '上' ? '上半年' : '下半年';
    return `网络工程师（中级）${one.year} 年${half}下午卷 · 真题 ${one.count} 大题`;
  })();
  return String(base).replace(/\s*\d+\s*分\s*$/, '');
}

function topicNameOf(one) {
  return `真题·${one.year}年${one.session === '上' ? '上' : '下'}半年下午卷`;
}

/** 取或建真题知识点（每份卷一个知识点） */
function ensureTopic(db, subjectId, one) {
  const code = 'ne-pm-real-' + one.slug;
  const hit = db.prepare('SELECT id FROM topics WHERE subject_id = ? AND code = ?').get(subjectId, code);
  if (hit) return Number(hit.id);
  const ord = Number(db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM topics WHERE subject_id = ?')
    .get(subjectId).m) + 1;
  const info = db.prepare(
    'INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)'
  ).run(subjectId, topicNameOf(one), code, 10, ord, Date.now());
  return Number(info.lastInsertRowid);
}

/** 题干里若声明「原题此处有配图」但没有图，就在末尾补一句提示，别让读者以为漏了 */
const NOFIG_HINT = '（原题此处有配图，需看图作答）';
function stemOf(c) {
  const stem = String(c.stem || '').trim();
  if (c.needs_figure && !c.figure && !stem.includes(NOFIG_HINT)) return stem + '\n' + NOFIG_HINT;
  return stem;
}

/** 取或建题目，返回题目 id 列表（按 JSON 顺序） */
function ensureCases(db, subjectId, topicId, one) {
  const ids = [];
  const find = db.prepare(
    `SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE t.subject_id = ? AND q.stem = ? AND q.answer = ?`
  );
  const ins = db.prepare(
    `INSERT INTO questions (topic_id, type, stem, options, answer, analysis, figure, difficulty, score, created_at)
     VALUES (?, 'short', ?, '[]', ?, ?, ?, 3, 15, ?)`
  );
  for (const c of one.cases) {
    const stem = stemOf(c);
    const ans = JSON.stringify([c.answer || '']);
    const hit = find.get(subjectId, stem, ans);
    if (hit) {
      // 配图可能后来才补上，命中时顺手刷新 figure，避免旧行一直空图
      db.prepare('UPDATE questions SET figure = ?, analysis = ? WHERE id = ?')
        .run(c.figure || '', c.why || '', Number(hit.id));
      ids.push(Number(hit.id));
      continue;
    }
    const info = ins.run(topicId, stem, ans, c.why || '', c.figure || '', Date.now());
    ids.push(Number(info.lastInsertRowid));
  }
  return ids;
}

/** 取或建试卷（按标题认），重建卷面题目；每题 15 分 */
function ensurePaper(db, subjectId, one, ids) {
  const title = titleOf(one);
  let paperId = Number((db.prepare('SELECT id FROM papers WHERE subject_id = ? AND title = ?')
    .get(subjectId, title) || {}).id || 0);
  const scoreTotal = ids.length * 15;
  if (!paperId) {
    const info = db.prepare(
      `INSERT INTO papers (title, subject_id, mode, config, total, score_total, created_by, created_at)
       VALUES (?, ?, 'manual', ?, ?, ?, NULL, ?)`
    ).run(title, subjectId, JSON.stringify({
      desc: `历年真题原文（${one.source || one.slug}），5 道案例分析题，每题 15 分`,
      session: 'pm',
      real: true,
      slug: one.slug,
    }), ids.length, scoreTotal, Date.now());
    paperId = Number(info.lastInsertRowid);
  } else {
    db.prepare('UPDATE papers SET total = ?, score_total = ? WHERE id = ?').run(ids.length, scoreTotal, paperId);
    db.prepare('DELETE FROM paper_items WHERE paper_id = ?').run(paperId);
  }
  const insItem = db.prepare('INSERT INTO paper_items (paper_id, question_id, ord, score) VALUES (?, ?, ?, ?)');
  ids.forEach((qid, i) => insItem.run(paperId, qid, i + 1, 15));
  return paperId;
}

/** 入口：把 lib/data/real/pm 下的下午卷真题全部落库，返回统计 */
function ensureRealPapers(db, subjectId) {
  const papers = [];
  let questions = 0;
  for (const one of loadPapers()) {
    const topicId = ensureTopic(db, subjectId, one);
    const ids = ensureCases(db, subjectId, topicId, one);
    questions += ids.length;
    papers.push(ensurePaper(db, subjectId, one, ids));
  }
  return { papers, questions, count: papers.length };
}

module.exports = { ensureRealPapers, loadPapers, REAL_DIR };
