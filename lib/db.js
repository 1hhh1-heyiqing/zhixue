'use strict';
/**
 * 智学题库学习系统 V1.0 —— 数据访问层
 *
 * 用 Node 内置的 node:sqlite（DatabaseSync），不引原生扩展，一条命令起站。
 * 表结构按「学习闭环」组织：
 *   用户/会话 → 科目 → 知识点 → 题目 → 试卷（手工或自动组卷）→ 作答记录
 *   → 逐题判分 → 错题本 → 知识点掌握度（记忆曲线排复习）→ 错题讲解缓存
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const VAR_DIR = path.join(ROOT, 'var');
const DB_FILE = process.env.ZHIXUE_DB || path.join(VAR_DIR, 'zhixue.db');

const SCHEMA = `
PRAGMA foreign_keys = ON;

-- 用户：学生与管理员共表，用 role 区分
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT    NOT NULL UNIQUE,
  nick       TEXT    NOT NULL,
  pass_hash  TEXT    NOT NULL,
  pass_salt  TEXT    NOT NULL,
  role       TEXT    NOT NULL DEFAULT 'student',   -- student / admin
  goal       TEXT    NOT NULL DEFAULT '',          -- 学习目标（写进学习报告）
  status     TEXT    NOT NULL DEFAULT 'active',    -- active / banned（封禁=默认的“删除”，数据保留）
  disabled_at INTEGER,                             -- 封禁时间
  created_at INTEGER NOT NULL
);

-- 会话：HttpOnly Cookie 里只放随机 sid
CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

-- 科目（题库）：有归属与可见范围
--   owner_id 为空 = 系统/管理员建的公共题库；visibility=public 所有人可用，private 只有建者可用
CREATE TABLE IF NOT EXISTS subjects (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  code       TEXT    NOT NULL,
  descr      TEXT    NOT NULL DEFAULT '',
  pass_score INTEGER NOT NULL DEFAULT 60,   -- 及格线（百分制）
  owner_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT    NOT NULL DEFAULT 'public',   -- public / private
  created_at INTEGER NOT NULL
);

-- 知识点：两级树（parent_id 为空是章，否则是节），带组卷权重
CREATE TABLE IF NOT EXISTS topics (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES topics(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  code       TEXT    NOT NULL,
  weight     INTEGER NOT NULL DEFAULT 10,   -- 组卷权重，越大抽题越多
  ord        INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topics_subject ON topics(subject_id, parent_id);

-- 题目：五种题型共用一张表，选项与答案都存 JSON
-- type: single（单选）/ multi（多选）/ judge（判断）/ fill（填空）/ short（简答）
CREATE TABLE IF NOT EXISTS questions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id   INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  type       TEXT    NOT NULL,
  stem       TEXT    NOT NULL,
  options    TEXT    NOT NULL DEFAULT '[]',  -- ["选项A", "选项B", ...]
  answer     TEXT    NOT NULL DEFAULT '[]',  -- 单选 ["A"] / 多选 ["A","C"] / 判断 ["对"] / 填空 ["答案1","答案2"]
  analysis   TEXT    NOT NULL DEFAULT '',    -- 解析：交卷后展示
  figure     TEXT    NOT NULL DEFAULT '',    -- 配图（站内相对路径，如 assets/figs/ne-2022b-1.svg）；真题里的拓扑图放这里
  difficulty INTEGER NOT NULL DEFAULT 3,     -- 难度 1-5
  score      INTEGER NOT NULL DEFAULT 5,     -- 默认分值
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_questions_topic ON questions(topic_id, difficulty);

-- 试卷：mode=manual 手工选题，mode=auto 按知识点权重与难度自动组卷
CREATE TABLE IF NOT EXISTS papers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  mode       TEXT    NOT NULL DEFAULT 'auto',
  config     TEXT    NOT NULL DEFAULT '{}',  -- 组卷参数（题量、难度分布、知识点权重）
  total      INTEGER NOT NULL DEFAULT 0,     -- 题目数
  score_total INTEGER NOT NULL DEFAULT 0,    -- 卷面总分
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

-- 试卷题目：固定顺序与每题分值（分值可在组卷后调整）
CREATE TABLE IF NOT EXISTS paper_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id    INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  ord         INTEGER NOT NULL,
  score       INTEGER NOT NULL DEFAULT 5
);
CREATE INDEX IF NOT EXISTS idx_items_paper ON paper_items(paper_id, ord);

-- 一次作答（一张卷子的一次尝试）：交卷时间与用时都留痕
CREATE TABLE IF NOT EXISTS attempts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paper_id    INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  status      TEXT    NOT NULL DEFAULT 'doing',  -- doing / done
  score       INTEGER NOT NULL DEFAULT 0,
  score_total INTEGER NOT NULL DEFAULT 0,
  correct     INTEGER NOT NULL DEFAULT 0,
  wrong       INTEGER NOT NULL DEFAULT 0,
  started_at  INTEGER NOT NULL,
  submitted_at INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id, status);

-- 逐题作答：判分结果与人工批改痕迹都记在这里
CREATE TABLE IF NOT EXISTS answers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  reply      TEXT    NOT NULL DEFAULT '[]',  -- 学生作答（JSON）
  correct    INTEGER NOT NULL DEFAULT 0,
  score      INTEGER NOT NULL DEFAULT 0,
  graded_by  TEXT    NOT NULL DEFAULT 'auto', -- auto / manual
  UNIQUE (attempt_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id);

-- 错题本：同一道题反复错只累加次数，掌握后标记 mastered
CREATE TABLE IF NOT EXISTS wrong_book (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  times       INTEGER NOT NULL DEFAULT 1,
  last_wrong_at INTEGER NOT NULL,
  mastered    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, question_id)
);

-- 知识点掌握度：正确率折算掌握度，并用记忆曲线排下一次复习日
CREATE TABLE IF NOT EXISTS mastery (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id    INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  answered    INTEGER NOT NULL DEFAULT 0,
  correct     INTEGER NOT NULL DEFAULT 0,
  mastery     REAL    NOT NULL DEFAULT 0,   -- 0..1
  stage       INTEGER NOT NULL DEFAULT 0,   -- 记忆曲线复习阶段
  review_at   INTEGER NOT NULL DEFAULT 0,   -- 下次复习时间戳
  updated_at  INTEGER NOT NULL,
  UNIQUE (user_id, topic_id)
);
CREATE INDEX IF NOT EXISTS idx_mastery_user ON mastery(user_id, review_at);

-- 错题讲解缓存：同一道题只向接口要一次，下次直接回读
CREATE TABLE IF NOT EXISTS question_explanations (
  question_id INTEGER PRIMARY KEY,
  body        TEXT    NOT NULL,
  model       TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);
`;

let singleton = null;

/** 老库补列 */
function ensureColumn(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => String(c.name) === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
}

function migrate(db) {
  ensureColumn(db, 'users', 'goal', "goal TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'users', 'status', "status TEXT NOT NULL DEFAULT 'active'");
  ensureColumn(db, 'users', 'disabled_at', 'disabled_at INTEGER');
  ensureColumn(db, 'questions', 'score', 'score INTEGER NOT NULL DEFAULT 5');
  ensureColumn(db, 'questions', 'figure', "figure TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'mastery', 'stage', 'stage INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'subjects', 'owner_id', 'owner_id INTEGER');
  ensureColumn(db, 'subjects', 'visibility', "visibility TEXT NOT NULL DEFAULT 'public'");
}

function open(file) {
  const target = file || DB_FILE;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function get() {
  if (!singleton) singleton = open();
  return singleton;
}

module.exports = { get, open, DB_FILE, VAR_DIR, ROOT, SCHEMA };
