'use strict';
/**
 * 智学题库学习系统 V1.0 —— 把「网络工程师（中级）」题库落库
 *
 * 分上下午两条线，与真实考试一致：
 *   上午卷：A 卷 75 题 + B 卷 75 题，均为单选，每题 1 分，满分 75 分（交卷即判）
 *   下午卷：5 道案例分析拆成 10 问（填空可自动判 + 分析转人工），满分 75 分
 *
 * B 卷是第二遍巩固用：同一考纲、同一批知识点，换考点与问法，不与 A 卷撞题。
 *
 * 幂等：题库按 code='ne' 认，知识点按 (subject_id, code) 认，题目按题干认，
 * 试卷按标题认。重复执行只补缺，不会重复插数据。
 */

const AM = require('./bank_ne_am');
const AM2 = require('./bank_ne_am2');
const PM = require('./bank_ne_pm');

/** 上午卷全部题目（A 卷 + B 卷），题库与判重都按这个全集走 */
const AM_QUESTIONS = [...AM.QUESTIONS, ...AM2.QUESTIONS];

const SUBJECT = {
  code: 'ne',
  name: '网络工程师（中级）',
  descr: '软考中级·网络工程师：上午卷 75 道单选 + 下午卷 5 道案例分析，按考纲八章组织知识点',
  passScore: 45
};

const PAPER_AM = {
  title: '网络工程师（中级）上午卷 · 75 题 75 分',
  mode: 'manual',
  desc: '单项选择题，每题 1 分，考试时长 150 分钟（机考）'
};

const PAPER_AM_B = {
  title: '网络工程师（中级）上午卷 B 卷 · 巩固 75 题 75 分',
  mode: 'manual',
  desc: '单项选择题，每题 1 分。与 A 卷同一考纲、换考点与问法，用于第二遍巩固，不与 A 卷撞题'
};

const PAPER_PM = {
  title: '网络工程师（中级）下午卷 · 案例分析 5 大题 75 分',
  mode: 'manual',
  desc: '必做案例分析，每题 15 分，考试时长 150 分钟'
};

/** 取或建科目，返回 id */
function ensureSubject(db) {
  const hit = db.prepare('SELECT id FROM subjects WHERE code = ?').get(SUBJECT.code);
  if (hit) return Number(hit.id);
  const info = db.prepare(
    'INSERT INTO subjects (name, code, descr, pass_score, owner_id, visibility, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)'
  ).run(SUBJECT.name, SUBJECT.code, SUBJECT.descr, SUBJECT.passScore, 'public', Date.now());
  return Number(info.lastInsertRowid);
}

/** 取或建知识点，返回 code → id 映射 */
function ensureTopics(db, subjectId, topics) {
  const map = {};
  let ord = Number(db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM topics WHERE subject_id = ?').get(subjectId).m);
  for (const t of topics) {
    const hit = db.prepare('SELECT id FROM topics WHERE subject_id = ? AND code = ?').get(subjectId, t.code);
    if (hit) { map[t.code] = Number(hit.id); continue; }
    ord += 1;
    const info = db.prepare(
      'INSERT INTO topics (subject_id, parent_id, name, code, weight, ord, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)'
    ).run(subjectId, t.name, t.code, Number(t.weight) || 10, ord, Date.now());
    map[t.code] = Number(info.lastInsertRowid);
  }
  return map;
}

/** 取或建题目（题干相同即视为同一题），返回按题干索引的 id 映射 */
function ensureQuestions(db, topicMap, questions, defaults) {
  const map = new Map();
  for (const q of questions) {
    const topicId = topicMap[q.topic];
    if (!topicId) continue;
    const type = q.t || defaults.type;
    const options = JSON.stringify(q.options || (type === 'judge' ? ['对', '错'] : []));
    const answer = JSON.stringify(q.answer || (q.a ? [q.a] : []));
    const hit = db.prepare(
      'SELECT q.id FROM questions q JOIN topics t ON t.id = q.topic_id WHERE t.subject_id = ? AND q.stem = ?'
    ).get(defaults.subjectId, q.stem);
    if (hit) { map.set(q.stem, Number(hit.id)); continue; }
    const info = db.prepare(
      `INSERT INTO questions (topic_id, type, stem, options, answer, analysis, difficulty, score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(topicId, type, q.stem, options, answer, q.why || '', Number(q.d) || 3,
      Number(q.sc) || defaults.score, Date.now());
    map.set(q.stem, Number(info.lastInsertRowid));
  }
  return map;
}

/** 取或建试卷（按标题认），并补齐试卷题目与总分 */
function ensurePaper(db, subjectId, paper, ordered, qMap, scoreOf) {
  let paperId = Number((db.prepare('SELECT id FROM papers WHERE subject_id = ? AND title = ?')
    .get(subjectId, paper.title) || {}).id || 0);
  const items = ordered.map((q) => ({ id: qMap.get(q.stem), score: scoreOf(q) })).filter((x) => x.id);
  const scoreTotal = items.reduce((s, x) => s + x.score, 0);

  if (!paperId) {
    const info = db.prepare(
      `INSERT INTO papers (title, subject_id, mode, config, total, score_total, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    ).run(paper.title, subjectId, paper.mode, JSON.stringify({ desc: paper.desc, session: paper.session }), items.length, scoreTotal, Date.now());
    paperId = Number(info.lastInsertRowid);
  } else {
    db.prepare('UPDATE papers SET total = ?, score_total = ? WHERE id = ?').run(items.length, scoreTotal, paperId);
    db.prepare('DELETE FROM paper_items WHERE paper_id = ?').run(paperId);
  }
  const ins = db.prepare('INSERT INTO paper_items (paper_id, question_id, ord, score) VALUES (?, ?, ?, ?)');
  items.forEach((it, i) => ins.run(paperId, it.id, i + 1, it.score));
  return paperId;
}

/** 入口：幂等地把网络工程师题库灌进库 */
function ensureNetworkEngineer(db) {
  const subjectId = ensureSubject(db);
  const topicMap = ensureTopics(db, subjectId, [...AM.TOPICS, ...PM.TOPICS]);

  // 上午卷 A/B 两卷共用同一批知识点，一起建题（题干为键，天然去重）
  const amMap = ensureQuestions(db, topicMap, AM_QUESTIONS, { subjectId, type: 'single', score: 1 });
  const pmMap = ensureQuestions(db, topicMap, PM.QUESTIONS, { subjectId, type: 'short', score: 10 });

  const amPaper = ensurePaper(
    db, subjectId,
    Object.assign({}, PAPER_AM, { session: 'am' }),
    AM.QUESTIONS, amMap, () => 1
  );
  const amPaperB = ensurePaper(
    db, subjectId,
    Object.assign({}, PAPER_AM_B, { session: 'am' }),
    AM2.QUESTIONS, amMap, () => 1
  );
  const pmPaper = ensurePaper(
    db, subjectId,
    Object.assign({}, PAPER_PM, { session: 'pm' }),
    PM.QUESTIONS, pmMap, (q) => Number(q.sc) || 10
  );

  return {
    subjectId,
    topics: Object.keys(topicMap).length,
    questions: amMap.size + pmMap.size,
    papers: [amPaper, amPaperB, pmPaper]
  };
}

module.exports = {
  ensureNetworkEngineer,
  SUBJECT,
  PAPER_AM,
  PAPER_AM_B,
  PAPER_PM,
  TOPICS_AM: AM.TOPICS,
  TOPICS_PM: PM.TOPICS
};
