'use strict';
/**
 * 智学题库学习系统 V1.0 —— 判分引擎
 *
 * 五种题型：
 *   single 单选 → 选项完全一致得满分
 *   judge  判断 → 同单选（答案存 "对"/"错"）
 *   multi  多选 → 全对满分；只对不错漏选给一半；含错选得 0
 *   fill   填空 → 逐空比对（归一化后），对几空给几分之几
 *   short  简答 → 不自动判分，交人工批改（graded_by='manual'）
 *
 * 所有比较都先经过 normalize()：去首尾空白、压缩内部空白、全角转半角、
 * 英文统一小写、去掉常见中英文标点，避免「  printf  」这种因书写习惯失分。
 */

const AUTO_TYPES = ['single', 'multi', 'judge', 'fill'];
const MANUAL_TYPES = ['short'];
const TYPE_LABEL = {
  single: '单选题',
  multi: '多选题',
  judge: '判断题',
  fill: '填空题',
  short: '简答题'
};

/** 全角转半角 */
function toHalfWidth(s) {
  return s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

/** 归一化：全角→半角、去空白与标点、英文小写 */
function normalize(v) {
  return toHalfWidth(String(v == null ? '' : v))
    .replace(/[\s]+/g, '')
    .replace(/[，。；、！？“”‘’（）【】《》,.;:!?"'()\[\]{}<>\-_/\\|]/g, '')
    .toLowerCase();
}

/** 单选/判断：选项字母或文字完全一致 */
function gradeChoice(answer, reply) {
  const a = normalize((answer || [])[0]);
  const r = normalize((reply || [])[0]);
  return { correct: !!a && a === r ? 1 : 0, ratio: a && a === r ? 1 : 0, manual: false };
}

/** 多选：全对 1；无错选但漏选 0.5；有错选 0 */
function gradeMulti(answer, reply) {
  const want = new Set((answer || []).map(normalize).filter(Boolean));
  const got = new Set((reply || []).map(normalize).filter(Boolean));
  if (!want.size) return { correct: 0, ratio: 0, manual: false };
  if (!got.size) return { correct: 0, ratio: 0, manual: false };
  const wrongPick = [...got].some((g) => !want.has(g));
  const missed = [...want].some((w) => !got.has(w));
  if (wrongPick) return { correct: 0, ratio: 0, manual: false };
  if (!missed && got.size === want.size) return { correct: 1, ratio: 1, manual: false };
  return { correct: 0, ratio: 0.5, partial: true, manual: false };
}

/** 填空：逐空比对，按命中比例给分 */
function gradeFill(answer, reply) {
  const want = (answer || []).map(normalize);
  const got = (reply || []).map(normalize);
  if (!want.length) return { correct: 0, ratio: 0, manual: false };
  let hit = 0;
  for (let i = 0; i < want.length; i++) {
    if (want[i] && got[i] === want[i]) hit += 1;
  }
  const ratio = hit / want.length;
  return { correct: ratio === 1 ? 1 : 0, ratio, hit, blank: want.length, manual: false };
}

/**
 * 主入口：判一道题
 * @param {string} type  题型
 * @param {string[]} answer 标准答案（已解 JSON）
 * @param {string[]} reply  学生作答
 * @param {number} score 本题满分
 * @returns {{correct:number, score:number, ratio:number, graded_by:string, manual:boolean}}
 */
function gradeOne(type, answer, reply, score) {
  const full = Number(score) || 0;
  if (MANUAL_TYPES.includes(type)) {
    return { correct: 0, score: 0, ratio: 0, graded_by: 'manual', manual: true };
  }
  let r;
  if (type === 'multi') r = gradeMulti(answer, reply);
  else if (type === 'fill') r = gradeFill(answer, reply);
  else r = gradeChoice(answer, reply);
  const got = Math.round(full * r.ratio * 100) / 100;
  return {
    correct: r.correct ? 1 : 0,
    score: r.correct ? full : got,
    ratio: r.ratio,
    graded_by: 'auto',
    manual: false,
    partial: !!r.partial
  };
}

/** 把 form 里的作答字段还原成数组：q12 表示第 12 题，多选用 q12[] 或逗号分隔 */
function collectReply(body, question) {
  const key = 'q' + question.id;
  // 填空走独立字段名 q12_0 / q12_1……，必须先于「无作答」判断处理
  if (question.type === 'fill') {
    const blanks = [];
    let i = 0;
    while (body[key + '_' + i] !== undefined) {
      blanks.push(String(body[key + '_' + i]));
      i += 1;
    }
    if (blanks.length) return blanks;
    return [];
  }
  let raw = body[key];
  if (raw === undefined) raw = body[key + '[]'];
  if (raw === undefined) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  if (question.type === 'multi' && list.length === 1) {
    return String(list[0]).split(',').map((s) => s.trim()).filter(Boolean);
  }
  return list.map((s) => String(s));
}

/** 类型中文名 */
function typeLabel(type) {
  return TYPE_LABEL[type] || type;
}

module.exports = {
  AUTO_TYPES,
  MANUAL_TYPES,
  TYPE_LABEL,
  normalize,
  toHalfWidth,
  gradeChoice,
  gradeMulti,
  gradeFill,
  gradeOne,
  collectReply,
  typeLabel
};
