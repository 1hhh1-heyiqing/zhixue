'use strict';
/**
 * 智学题库学习系统 V1.0 —— 组卷引擎
 *
 * 两种组卷方式：
 *   auto   按知识点权重 + 题型配比 + 难度适中自动抽题（缺题时用同科目其余题兜底）
 *   manual 管理端逐题挑选后固定顺序与分值
 *
 * 抽题打分：题目分 = 知识点权重 × 10 + (6 − 难度) × 6
 * 即优先抽「权重高、难度中等」的题，避免整卷过难或过易。
 */

const { get } = require('./db');

/** 默认题型配比（合起来是 1） */
const TYPE_MIX = { single: 0.45, multi: 0.2, judge: 0.15, fill: 0.12, short: 0.08 };
const TYPE_ORDER = ['single', 'multi', 'judge', 'fill', 'short'];

/** 题型展示顺序 */
function orderIndex(type) {
  const i = TYPE_ORDER.indexOf(type);
  return i < 0 ? TYPE_ORDER.length : i;
}

/**
 * 最大余数法把题量分给各题型，保证总数精确等于 total
 * @returns {Object<string, number>}
 */
function allocate(total, types) {
  const keys = (types && types.length ? types : TYPE_ORDER).filter((t) => TYPE_MIX[t]);
  const sumMix = keys.reduce((s, k) => s + TYPE_MIX[k], 0) || 1;
  const raw = keys.map((k) => ({ k, v: (TYPE_MIX[k] / sumMix) * total }));
  const out = {};
  let used = 0;
  for (const it of raw) {
    out[it.k] = Math.floor(it.v);
    used += out[it.k];
  }
  const rest = raw.map((it) => ({ k: it.k, rem: it.v - Math.floor(it.v) })).sort((a, b) => b.rem - a.rem);
  let i = 0;
  while (used < total && rest.length) {
    out[rest[i % rest.length].k] += 1;
    used += 1;
    i += 1;
  }
  return out;
}

/** 抽题打分：权重高、难度适中者优先 */
function scoreOf(q) {
  const weight = Number(q.weight) || 10;
  const diff = Number(q.difficulty) || 3;
  return weight * 10 + (6 - diff) * 6;
}

/**
 * 自动组卷
 * @param {{subjectId:number, title:string, total:number, createdBy?:number, types?:string[]}} opt
 * @returns {number} 新试卷 id
 */
function createAutoPaper(opt) {
  const db = get();
  const subjectId = Number(opt.subjectId);
  const total = Math.max(1, Math.min(100, Number(opt.total) || 20));
  const pool = db.prepare(
    `SELECT q.*, t.weight AS weight FROM questions q
       JOIN topics t ON t.id = q.topic_id
      WHERE t.subject_id = ?`
  ).all(subjectId);
  if (!pool.length) throw new Error('该科目下还没有题目，无法组卷');

  const quota = allocate(total, opt.types);
  const picked = [];
  const used = new Set();

  // 第一轮：按题型配额抽
  for (const [type, n] of Object.entries(quota)) {
    if (n <= 0) continue;
    const cands = pool.filter((q) => q.type === type && !used.has(q.id)).sort((a, b) => scoreOf(b) - scoreOf(a));
    for (const q of cands.slice(0, n)) {
      picked.push(q);
      used.add(q.id);
    }
  }
  // 第二轮：题量不足时用全科目剩余题兜底（按同一打分顺序）
  if (picked.length < total) {
    const rest = pool.filter((q) => !used.has(q.id)).sort((a, b) => scoreOf(b) - scoreOf(a));
    for (const q of rest) {
      if (picked.length >= total) break;
      picked.push(q);
      used.add(q.id);
    }
  }
  // 卷面顺序：题型分组 → 知识点 → 难度递增
  picked.sort((a, b) => orderIndex(a.type) - orderIndex(b.type) || a.topic_id - b.topic_id || a.difficulty - b.difficulty);

  const scoreTotal = picked.reduce((s, q) => s + (Number(q.score) || 5), 0);
  const config = {
    total,
    reached: picked.length,
    types: opt.types || TYPE_ORDER,
    quota,
    algorithm: 'weight10+(6-difficulty)*6'
  };
  const info = db.prepare(
    `INSERT INTO papers (title, subject_id, mode, config, total, score_total, created_by, created_at)
     VALUES (?, ?, 'auto', ?, ?, ?, ?, ?)`
  ).run(String(opt.title || '自动组卷'), subjectId, JSON.stringify(config), picked.length, scoreTotal,
    opt.createdBy || null, Date.now());
  const paperId = Number(info.lastInsertRowid);

  const ins = db.prepare('INSERT INTO paper_items (paper_id, question_id, ord, score) VALUES (?, ?, ?, ?)');
  picked.forEach((q, i) => ins.run(paperId, q.id, i + 1, Number(q.score) || 5));
  return paperId;
}

/**
 * 手工组卷：题号顺序即卷面顺序，分值默认取题目自带分值
 * @param {{subjectId:number, title:string, questionIds:number[], createdBy?:number}} opt
 */
function createManualPaper(opt) {
  const db = get();
  const ids = (opt.questionIds || []).map(Number).filter(Boolean);
  if (!ids.length) throw new Error('请至少选择一道题');
  const questions = ids.map((id) => db.prepare('SELECT * FROM questions WHERE id = ?').get(id)).filter(Boolean);
  if (!questions.length) throw new Error('所选题目不存在');
  const scoreTotal = questions.reduce((s, q) => s + (Number(q.score) || 5), 0);
  const config = { questionIds: ids };
  if (opt.kind) config.kind = String(opt.kind);
  const info = db.prepare(
    `INSERT INTO papers (title, subject_id, mode, config, total, score_total, created_by, created_at)
     VALUES (?, ?, 'manual', ?, ?, ?, ?, ?)`
  ).run(String(opt.title || '手工组卷'), Number(opt.subjectId), JSON.stringify(config),
    questions.length, scoreTotal, opt.createdBy || null, Date.now());
  const paperId = Number(info.lastInsertRowid);
  const ins = db.prepare('INSERT INTO paper_items (paper_id, question_id, ord, score) VALUES (?, ?, ?, ?)');
  questions.forEach((q, i) => ins.run(paperId, q.id, i + 1, Number(q.score) || 5));
  return paperId;
}

/** 取试卷及其题目（按卷面顺序），题目字段已解 JSON */
function paperWithItems(paperId) {
  const db = get();
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(Number(paperId));
  if (!paper) return null;
  const items = db.prepare(
    `SELECT i.id AS item_id, i.ord, i.score AS item_score,
            q.id, q.type, q.stem, q.options, q.answer, q.analysis, q.figure, q.difficulty,
            q.topic_id, t.name AS topic_name, t.code AS topic_code
       FROM paper_items i
       JOIN questions q ON q.id = i.question_id
       JOIN topics t ON t.id = q.topic_id
      WHERE i.paper_id = ?
      ORDER BY i.ord`
  ).all(Number(paperId));
  return {
    paper,
    items: items.map((r) => ({
      ...r,
      options: safeJson(r.options, []),
      answer: safeJson(r.answer, []),
      item_score: Number(r.item_score)
    }))
  };
}

/** 安全解 JSON 数组 */
function safeJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/** 开始作答：同一张卷未交的旧记录直接复用，避免重复刷场次 */
function startAttempt(userId, paperId) {
  const db = get();
  const paper = db.prepare('SELECT * FROM papers WHERE id = ?').get(Number(paperId));
  if (!paper) throw new Error('试卷不存在');
  const doing = db.prepare(
    "SELECT * FROM attempts WHERE user_id = ? AND paper_id = ? AND status = 'doing' ORDER BY id DESC LIMIT 1"
  ).get(Number(userId), Number(paperId));
  if (doing) return Number(doing.id);
  const info = db.prepare(
    `INSERT INTO attempts (user_id, paper_id, status, score_total, started_at)
     VALUES (?, ?, 'doing', ?, ?)`
  ).run(Number(userId), Number(paperId), Number(paper.score_total) || 0, Date.now());
  return Number(info.lastInsertRowid);
}

module.exports = {
  TYPE_MIX,
  TYPE_ORDER,
  allocate,
  scoreOf,
  createAutoPaper,
  createManualPaper,
  paperWithItems,
  startAttempt,
  safeJson,
  orderIndex
};
