'use strict';
/**
 * 智学题库学习系统 V1.0 —— 题库可见性与归属
 *
 * 规则（一句话）：公共题库所有人可用，私有题库只有建者可用；管理员额外可看可管全部。
 *   · subjects.visibility = 'public'  → 出现在所有人的题库列表里
 *   · subjects.visibility = 'private' → 只出现在 owner_id 本人的列表里
 *   · 管理员在后台能看全部题库；练习时也按同一条规则（公共 + 自己的），
 *     这样「管理员的私有题库」才真的是私有，不会因为他是管理员就漏出去。
 *
 * 归属只落在科目（题库）这一层，知识点与题目跟着科目走，避免逐条维护归属。
 */

const { get } = require('./db');

const VISIBILITY = ['public', 'private'];

/** 是否管理员 */
function isAdmin(user) {
  return !!user && user.role === 'admin';
}

/** 当前用户可见的题库（公共 + 自己的） */
function listVisibleSubjects(user) {
  const db = get();
  if (isAdmin(user)) {
    // 管理员用练习视角时同样只取「公共 + 自己的」，避免私有题库串味
    return db.prepare(
      "SELECT * FROM subjects WHERE visibility = 'public' OR owner_id = ? ORDER BY owner_id IS NOT NULL, id"
    ).all(user.id);
  }
  return db.prepare(
    "SELECT * FROM subjects WHERE visibility = 'public' OR owner_id = ? ORDER BY owner_id IS NOT NULL, id"
  ).all(user.id);
}

/** 我这一个人建的题库（含私有与已公开的） */
function listOwnSubjects(userId) {
  return get().prepare('SELECT * FROM subjects WHERE owner_id = ? ORDER BY id DESC').all(userId);
}

/** 取一个题库 */
function subjectById(id) {
  return get().prepare('SELECT * FROM subjects WHERE id = ?').get(Number(id) || 0) || null;
}

/** 可见性判断：能不能拿它练习/看题 */
function canView(user, subject) {
  if (!user || !subject) return false;
  if (subject.visibility === 'public') return true;
  return Number(subject.owner_id) === Number(user.id) || isAdmin(user);
}

/** 编辑权：只有建者本人或管理员能改题库内容 */
function canEdit(user, subject) {
  if (!user || !subject) return false;
  return Number(subject.owner_id) === Number(user.id) || isAdmin(user);
}

/** 校验后返回题库，越权时抛错（路由里统一 try/catch） */
function requireViewable(user, subjectId) {
  const s = subjectById(subjectId);
  if (!s) throw new Error('题库不存在');
  if (!canView(user, s)) throw new Error('无权访问该题库');
  return s;
}

function requireEditable(user, subjectId) {
  const s = subjectById(subjectId);
  if (!s) throw new Error('题库不存在');
  if (!canEdit(user, s)) throw new Error('无权修改该题库（只有建者或管理员可以）');
  return s;
}

/** 题库可见性选项文案 */
function visibilityLabel(v) {
  return v === 'private' ? '私有' : '公开';
}

/** 新建题库：学生与管理员都可以选公开或私有；未指定时，管理员默认公开、学生默认私有 */
function createSubject(user, { name, code, descr, passScore, visibility }) {
  const db = get();
  const n = String(name || '').trim();
  const c = String(code || '').trim() || 'bank' + Date.now().toString(36);
  if (!n) throw new Error('题库名称不能为空');
  if (db.prepare('SELECT id FROM subjects WHERE code = ?').get(c)) throw new Error('题库编码「' + c + '」已存在，换一个');
  const vis = visibility === 'public' ? 'public'
    : visibility === 'private' ? 'private'
      : (isAdmin(user) ? 'public' : 'private');
  const info = db.prepare(
    'INSERT INTO subjects (name, code, descr, pass_score, owner_id, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(n, c, String(descr || '').trim(), Math.max(1, Math.min(100, Number(passScore) || 60)), user.id, vis, Date.now());
  return { id: Number(info.lastInsertRowid), visibility: vis };
}

/** 改可见性（仅建者或管理员）：建者可以自由在私有与公开之间切换，即“我的库可以分享出去” */
function setVisibility(user, subjectId, visibility) {
  const s = requireEditable(user, subjectId);
  const v = VISIBILITY.includes(visibility) ? visibility : 'private';
  get().prepare('UPDATE subjects SET visibility = ? WHERE id = ?').run(v, s.id);
  return v;
}

/** 删题库：级联删掉其下知识点、题目、试卷（外键 ON DELETE CASCADE） */
function deleteSubject(user, subjectId) {
  const s = requireEditable(user, subjectId);
  get().prepare('DELETE FROM subjects WHERE id = ?').run(s.id);
  return s;
}

module.exports = {
  VISIBILITY,
  isAdmin,
  listVisibleSubjects,
  listOwnSubjects,
  subjectById,
  canView,
  canEdit,
  requireViewable,
  requireEditable,
  visibilityLabel,
  createSubject,
  setVisibility,
  deleteSubject
};
