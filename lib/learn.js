'use strict';
/**
 * 智学题库学习系统 V1.0 —— 学习闭环
 *
 * 交卷后由 applyAttempt() 一口气完成三件事：
 *   1. 逐题写 answers（含每题得分与判分方式）
 *   2. 汇总错题进 wrong_book（同题再错只累加次数）
 *   3. 刷新 mastery：把知识点正确率折成 0..1 掌握度，并按记忆曲线
 *      推下一次复习日（stage 越大间隔越长，答错立即回落）
 *
 * 记忆曲线间隔（天）：1 / 2 / 4 / 7 / 15 / 30
 */

const { get } = require('./db');

const STAGE_DAYS = [1, 2, 4, 7, 15, 30];
const DAY_MS = 24 * 60 * 60 * 1000;

/** 下一次复习时间：掌握越好间隔越长；答错回到第 1 阶段 */
function nextReview(stage, ratio) {
  if (ratio < 0.6) return { stage: 0, review_at: Date.now() + STAGE_DAYS[0] * DAY_MS };
  const next = Math.min(STAGE_DAYS.length - 1, Number(stage || 0) + 1);
  return { stage: next, review_at: Date.now() + STAGE_DAYS[next] * DAY_MS };
}

/**
 * 交卷结算
 * @param {number} attemptId
 * @param {Array<{question_id:number, topic_id:number, reply:string[], correct:number, score:number, graded_by:string}>} items
 * @returns {{score:number, score_total:number, correct:number, wrong:number, pending:number}}
 */
function applyAttempt(attemptId, items) {
  const db = get();
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt) throw new Error('作答记录不存在');

  let score = 0;
  let scoreTotal = 0;
  let correct = 0;
  let wrong = 0;
  let pending = 0;

  const insAnswer = db.prepare(
    `INSERT INTO answers (attempt_id, question_id, reply, correct, score, graded_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(attempt_id, question_id) DO UPDATE SET
       reply = excluded.reply, correct = excluded.correct,
       score = excluded.score, graded_by = excluded.graded_by`
  );

  for (const it of items) {
    const q = db.prepare('SELECT id, topic_id, type, answer FROM questions WHERE id = ?').get(it.question_id);
    if (!q) continue;
    const full = Number(it.full != null ? it.full : it.score) || 0;
    scoreTotal += full;
    score += Number(it.score) || 0;
    if (it.graded_by === 'manual' && !it.correct && !it.score) pending += 1;
    if (Number(it.correct) === 1) correct += 1;
    else if (!(it.graded_by === 'manual' && !it.score)) wrong += 1;
    insAnswer.run(attemptId, q.id, JSON.stringify(it.reply || []), Number(it.correct) || 0, Number(it.score) || 0, it.graded_by || 'auto');
  }

  // 更新时间与成绩（score_total 以卷面分计）
  const paperTotal = db.prepare(
    'SELECT COALESCE(SUM(score), 0) AS t FROM paper_items WHERE paper_id = ?'
  ).get(attempt.paper_id);
  const finalTotal = Number(paperTotal.t) || scoreTotal;
  db.prepare(
    `UPDATE attempts SET status = 'done', score = ?, score_total = ?, correct = ?, wrong = ?,
       submitted_at = ?, duration_ms = ? WHERE id = ?`
  ).run(Math.round(score * 100) / 100, finalTotal, correct, wrong, Date.now(),
    Date.now() - Number(attempt.started_at || Date.now()), attemptId);

  refreshWrongBook(attempt.user_id, attemptId);
  refreshMastery(attempt.user_id, attemptId);

  return { score: Math.round(score * 100) / 100, score_total: finalTotal, correct, wrong, pending };
}

/** 按本次作答重建错题本增量 */
function refreshWrongBook(userId, attemptId) {
  const db = get();
  const rows = db.prepare(
    `SELECT a.question_id, a.correct, a.graded_by FROM answers a WHERE a.attempt_id = ?`
  ).all(attemptId);
  const up = db.prepare(
    `INSERT INTO wrong_book (user_id, question_id, times, last_wrong_at, mastered)
     VALUES (?, ?, 1, ?, 0)
     ON CONFLICT(user_id, question_id) DO UPDATE SET
       times = wrong_book.times + 1, last_wrong_at = excluded.last_wrong_at, mastered = 0`
  );
  const del = db.prepare('DELETE FROM wrong_book WHERE user_id = ? AND question_id = ?');
  for (const r of rows) {
    if (r.graded_by === 'manual' && Number(r.correct) === 0) continue; // 未批改不算错
    if (Number(r.correct) === 1) del.run(userId, r.question_id);
    else up.run(userId, r.question_id, Date.now());
  }
}

/** 按本次作答刷新相关知识点掌握度与复习计划 */
function refreshMastery(userId, attemptId) {
  const db = get();
  const rows = db.prepare(
    `SELECT q.topic_id, COUNT(*) AS answered, SUM(a.correct) AS correct
       FROM answers a JOIN questions q ON q.id = a.question_id
      WHERE a.attempt_id = ? AND a.graded_by = 'auto'
      GROUP BY q.topic_id`
  ).all(attemptId);

  for (const r of rows) {
    const topicId = Number(r.topic_id);
    const answered = Number(r.answered) || 0;
    const correct = Number(r.correct) || 0;
    if (!answered) continue;
    const old = db.prepare('SELECT * FROM mastery WHERE user_id = ? AND topic_id = ?').get(userId, topicId);
    const totalAnswered = (old ? Number(old.answered) : 0) + answered;
    const totalCorrect = (old ? Number(old.correct) : 0) + correct;
    // 掌握度用指数衰减的历史正确率，近期作答权重更高
    const prev = old ? Number(old.mastery) : 0;
    const ratio = correct / answered;
    const mastery = Math.max(0, Math.min(1, prev * 0.6 + ratio * 0.4));
    const stage = old ? Number(old.stage) : 0;
    const plan = nextReview(stage, ratio);
    if (old) {
      db.prepare(
        `UPDATE mastery SET answered = ?, correct = ?, mastery = ?, stage = ?, review_at = ?, updated_at = ?
          WHERE user_id = ? AND topic_id = ?`
      ).run(totalAnswered, totalCorrect, mastery, plan.stage, plan.review_at, Date.now(), userId, topicId);
    } else {
      db.prepare(
        `INSERT INTO mastery (user_id, topic_id, answered, correct, mastery, stage, review_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(userId, topicId, totalAnswered, totalCorrect, mastery, plan.stage, plan.review_at, Date.now());
    }
  }
}

/** 今日/逾期复习清单（按掌握度升序，薄弱知识点在前） */
function dueReview(userId, limit) {
  const db = get();
  return db.prepare(
    `SELECT m.*, t.name AS topic_name, t.code AS topic_code, t.subject_id AS subject_id, s.name AS subject_name
       FROM mastery m
       JOIN topics t ON t.id = m.topic_id
       JOIN subjects s ON s.id = t.subject_id
      WHERE m.user_id = ? AND m.review_at <= ?
      ORDER BY m.mastery ASC, m.review_at ASC
      LIMIT ?`
  ).all(userId, Date.now(), Number(limit) || 10);
}

/** 个人学习概览：作答场次、平均分、错题数、掌握度均值 */
function summary(userId) {
  const db = get();
  const att = db.prepare(
    `SELECT COUNT(*) AS n,
            COALESCE(AVG(CASE WHEN score_total > 0 THEN score * 100.0 / score_total END), 0) AS avg_pct,
            COALESCE(SUM(correct), 0) AS correct,
            COALESCE(SUM(wrong), 0) AS wrong
       FROM attempts WHERE user_id = ? AND status = 'done'`
  ).get(userId);
  const wb = db.prepare('SELECT COUNT(*) AS n FROM wrong_book WHERE user_id = ? AND mastered = 0').get(userId);
  const ms = db.prepare('SELECT COALESCE(AVG(mastery), 0) AS m, COUNT(*) AS n FROM mastery WHERE user_id = ?').get(userId);
  const due = db.prepare('SELECT COUNT(*) AS n FROM mastery WHERE user_id = ? AND review_at <= ?').get(userId, Date.now());
  return {
    attempts: Number(att.n) || 0,
    avg_pct: Math.round((Number(att.avg_pct) || 0) * 10) / 10,
    correct: Number(att.correct) || 0,
    wrong: Number(att.wrong) || 0,
    wrong_book: Number(wb.n) || 0,
    mastery: Math.round((Number(ms.m) || 0) * 100) / 100,
    topic_count: Number(ms.n) || 0,
    due: Number(due.n) || 0
  };
}

module.exports = {
  STAGE_DAYS,
  DAY_MS,
  nextReview,
  applyAttempt,
  refreshWrongBook,
  refreshMastery,
  dueReview,
  summary
};
