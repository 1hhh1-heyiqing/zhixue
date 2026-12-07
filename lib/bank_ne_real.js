'use strict';
/**
 * 智学题库学习系统 V1.0 —— 历年真题（上午卷）落库
 *
 * 数据来源：lib/data/real/am/*.json（每份一个场次的上午卷，75 道单选）
 * 由 tools/fetch_real.cjs 下载官方真题 PDF、tools/pdf_text.py 抽文本、
 * tools/parse_am.py 机械解析而来。每题带真题年份卷别，答案只取原文答案区，
 * 原文没答案的题在解析阶段就已被剔除（宁缺勿假）。
 *
 * 幂等：知识点按 (subject_id, code) 认，题目按题干认，试卷按标题认。
 */

const fs = require('fs');
const path = require('path');

const REAL_DIR = path.join(__dirname, 'data', 'real', 'am');

/** 读取目录下所有真题 JSON；坏文件跳过，不让单份脏数据挡住启动 */
function loadPapers() {
  if (!fs.existsSync(REAL_DIR)) return [];
  const out = [];
  for (const name of fs.readdirSync(REAL_DIR).sort()) {
    if (!name.endsWith('.json')) continue;
    try {
      const one = JSON.parse(fs.readFileSync(path.join(REAL_DIR, name), 'utf8'));
      if (one && Array.isArray(one.questions) && one.questions.length) out.push(one);
    } catch (e) {
      console.warn('真题 JSON 解析失败，已跳过：' + name + '（' + e.message + '）');
    }
  }
  return out;
}

/** 年份 → 中文卷别，例如 2023 + 上 → 2023 年 5 月（上半年） */
function titleOf(one) {
  const half = one.session === '上' ? '上半年' : '下半年';
  return `网络工程师（中级）${one.year} 年${half}上午卷 · 真题 ${one.count} 题`;
}

function topicNameOf(one) {
  const half = one.session === '上' ? '上' : '下';
  return `真题·${one.year}年${half}半年上午卷`;
}

/** 取或建真题知识点（每份卷一个知识点，掌握度按卷统计） */
function ensureTopic(db, subjectId, one) {
  const code = 'ne-real-' + one.slug;
  const hit = db.prepare('SELECT id FROM topics WHERE subject_id = ? AND code = ?').get(subjectId, code);
  if (hit) return Number(hit.id);
  const ord = Number(db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM topics WHERE subject_id = ?')
    .get(subjectId).m) + 1;
  const info = db.prepare(
    'INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)'
  ).run(subjectId, topicNameOf(one), code, 10, ord, Date.now());
  return Number(info.lastInsertRowid);
}

/**
 * 取或建题目，返回题目 id 列表（按 JSON 里的顺序）
 *
 * 去重键必须是「题干 + 选项 + 答案」三元组，不能只用题干：
 * 真题里一题多空的题（如 2005 下 #10/#11/#12 共用一段树型目录题干）
 * 早被拆成多道独立题，题干完全相同只有答案不同，只用题干当键会把
 * 它们并成一道题，导致卷面第二、三空指向第一空的答案（判分错的）。
 */
function ensureQuestions(db, subjectId, topicId, one) {
  const ids = [];
  const find = db.prepare(
    `SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE t.subject_id = ? AND q.stem = ? AND q.options = ? AND q.answer = ?`
  );
  const ins = db.prepare(
    `INSERT INTO questions (topic_id, type, stem, options, answer, analysis, figure, difficulty, score, created_at)
     VALUES (?, 'single', ?, ?, ?, ?, '', 3, 1, ?)`
  );
  for (const q of one.questions) {
    // 真题选项统一按 A/B/C/D 顺序落库，答案直接存字母
    const opts = JSON.stringify((q.options || []).slice(0, 4));
    const ans = JSON.stringify([q.answer]);
    const hit = find.get(subjectId, q.stem, opts, ans);
    if (hit) { ids.push(Number(hit.id)); continue; }
    const info = ins.run(topicId, q.stem, opts, ans, q.why || '', Date.now());
    ids.push(Number(info.lastInsertRowid));
  }
  return ids;
}

/** 取或建试卷（按标题认），重建卷面题目 */
function ensurePaper(db, subjectId, one, ids) {
  const title = titleOf(one);
  let paperId = Number((db.prepare('SELECT id FROM papers WHERE subject_id = ? AND title = ?')
    .get(subjectId, title) || {}).id || 0);
  const scoreTotal = ids.length; // 每题 1 分
  if (!paperId) {
    const info = db.prepare(
      `INSERT INTO papers (title, subject_id, mode, config, total, score_total, created_by, created_at)
       VALUES (?, ?, 'manual', ?, ?, ?, NULL, ?)`
    ).run(title, subjectId, JSON.stringify({
      desc: `历年真题原文（${one.source || one.slug}），每题 1 分`,
      session: 'am',
      real: true,
      slug: one.slug
    }), ids.length, scoreTotal, Date.now());
    paperId = Number(info.lastInsertRowid);
  } else {
    db.prepare('UPDATE papers SET total = ?, score_total = ? WHERE id = ?').run(ids.length, scoreTotal, paperId);
    db.prepare('DELETE FROM paper_items WHERE paper_id = ?').run(paperId);
  }
  const insItem = db.prepare('INSERT INTO paper_items (paper_id, question_id, ord, score) VALUES (?, ?, ?, ?)');
  ids.forEach((qid, i) => insItem.run(paperId, qid, i + 1, 1));
  return paperId;
}

/** 入口：把 lib/data/real/am 下的真题全部落库，返回统计 */
function ensureRealPapers(db, subjectId) {
  const papers = [];
  let questions = 0;
  for (const one of loadPapers()) {
    const topicId = ensureTopic(db, subjectId, one);
    const ids = ensureQuestions(db, subjectId, topicId, one);
    questions += ids.length;
    papers.push(ensurePaper(db, subjectId, one, ids));
  }
  return { papers, questions, count: papers.length };
}

module.exports = { ensureRealPapers, loadPapers, REAL_DIR };
