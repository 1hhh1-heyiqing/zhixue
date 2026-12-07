'use strict';
/**
 * 给演示账号灌一批真实作答记录（幂等：每次先清空该账号的历史再重建）
 *
 * 用法：node tools/seed-demo-activity.js [用户名]
 * 做的事：挑 3 张上午卷真题，按设定的正确率逐题作答并交卷（走 lib/learn.applyAttempt，
 *         所以错题本、掌握度、复习计划都是系统自己算出来的，不是手写假数据），
 *         然后把交卷时间往前挪成「3 天前 / 8 天前 / 15 天前」，
 *         最后把一部分知识点的复习时间调到过去，让「今日复习」有到期项。
 */
const { get } = require('../lib/db');
const paper = require('../lib/paper');
const learn = require('../lib/learn');

const USERNAME = process.argv[2] || 'demo';
const db = get();

const user = db.prepare('SELECT id FROM users WHERE username = ?').get(USERNAME);
if (!user) {
  console.error(`找不到账号 ${USERNAME}`);
  process.exit(1);
}
const userId = Number(user.id);

// ── 清空这个账号的历史，保证可重复执行 ──
const attempts = db.prepare('SELECT id FROM attempts WHERE user_id = ?').all(userId).map((r) => Number(r.id));
for (const id of attempts) db.prepare('DELETE FROM answers WHERE attempt_id = ?').run(id);
db.prepare('DELETE FROM attempts WHERE user_id = ?').run(userId);
db.prepare('DELETE FROM wrong_book WHERE user_id = ?').run(userId);
db.prepare('DELETE FROM mastery WHERE user_id = ?').run(userId);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);

// ── 挑卷子：两张上午卷真题 + 一张自编巩固卷 ──
// 加一张自编卷是为了让掌握度覆盖到细知识点（真题卷的知识点就是整份卷子，粒度太粗）
const realPapers = db.prepare(
  `SELECT p.* FROM papers p
    WHERE p.title LIKE '%上午卷%' AND p.title LIKE '%真题%'
    ORDER BY p.id DESC LIMIT 2`
).all();
const drillPaper = db.prepare(
  `SELECT p.* FROM papers p
    WHERE p.title LIKE '%上午卷%' AND p.title NOT LIKE '%真题%' AND p.total >= 20
    ORDER BY p.id DESC LIMIT 1`
).all();
const papers = realPapers.concat(drillPaper);
if (papers.length < 3) {
  console.error('可用的上午卷不足 3 张，先确认题库已灌好');
  process.exit(1);
}

// 固定种子的伪随机，重复执行结果一致
let seed = 20261207;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

const plan = [
  { accuracy: 0.62, daysAgo: 15 },
  { accuracy: 0.78, daysAgo: 8 },
  { accuracy: 0.86, daysAgo: 3 }
];

for (const p of papers) {
  const step = plan[papers.indexOf(p)];
  const attemptId = paper.startAttempt(userId, Number(p.id));
  const data = paper.paperWithItems(Number(p.id));
  const items = [];

  for (const q of data.items) {
    const answer = Array.isArray(q.answer) ? q.answer : [];
    const right = rnd() < step.accuracy;
    let reply;
    if (right || q.type !== 'single') {
      reply = answer.slice();
    } else {
      // 答错就挑一个不等于正确答案的选项
      const opts = ['A', 'B', 'C', 'D'].filter((o) => !answer.includes(o));
      reply = [opts[Math.floor(rnd() * opts.length)] || 'A'];
    }
    const g = require('../lib/grade').gradeOne(q.type, answer, reply, q.item_score);
    items.push({
      question_id: Number(q.id),
      topic_id: Number(q.topic_id),
      reply,
      correct: g.correct,
      score: g.score,
      graded_by: g.graded_by,
      full: q.item_score
    });
  }

  learn.applyAttempt(attemptId, items);

  // 把这场往前挪，学习台与成绩单的日期才有层次
  const when = Date.now() - step.daysAgo * 24 * 60 * 60 * 1000;
  db.prepare('UPDATE attempts SET started_at = ?, submitted_at = ?, duration_ms = ? WHERE id = ?')
    .run(when - 42 * 60 * 1000, when, 42 * 60 * 1000, attemptId);

  const row = db.prepare('SELECT score, score_total, correct, wrong FROM attempts WHERE id = ?').get(attemptId);
  console.log(`  ${p.title}：${row.score}/${row.score_total} 分，对 ${row.correct} 错 ${row.wrong}（${step.daysAgo} 天前）`);
}

// ── 让今日复习有到期项：把一部分知识点的复习时间调到过去 ──
const mastered = db.prepare('SELECT topic_id FROM mastery WHERE user_id = ? ORDER BY mastery ASC').all(userId);
const dueCount = Math.min(9, mastered.length);
const stmt = db.prepare('UPDATE mastery SET review_at = ? WHERE user_id = ? AND topic_id = ?');
for (let i = 0; i < dueCount; i++) {
  stmt.run(Date.now() - (i + 1) * 6 * 60 * 60 * 1000, userId, Number(mastered[i].topic_id));
}

const stat = learn.summary(userId);
const due = learn.dueReview(userId, 5);
console.log(`\n完成：已交 ${stat.attempts} 场，平均 ${stat.avg_pct}%，掌握度 ${Math.round(stat.mastery * 100)}%，` +
  `错题 ${stat.wrong_book} 道，到期复习 ${stat.due} 个知识点`);
console.log('到期清单前 3 条：' + due.slice(0, 3).map((d) => d.topic_name).join(' / '));
