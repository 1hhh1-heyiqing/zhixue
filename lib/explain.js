'use strict';
/**
 * 智学题库学习系统 V1.0 —— 错题讲解
 *
 * 用 Node 内置 fetch 调 xAI 的 OpenAI 兼容接口，不引 SDK。
 * 密钥只从环境变量 XAI_API_KEY 读；为空时 enabled() 为 false，
 * 页面不渲染按钮，路由直接 404。密钥绝不写进页面或日志。
 *
 * 同一道题的讲解落在 question_explanations，命中缓存就不再请求。
 * 模型先用 grok-4；只有接口明确说模型不存在时才换，最多再试两次。
 */

const fs = require('node:fs');
const path = require('node:path');
const { VAR_DIR } = require('./db');

const API_URL = 'https://api.x.ai/v1/chat/completions';
const SYSTEM_PROMPT = '你是软考网络工程师讲师，用中文解释，200 字以内';
const FIRST_MODEL = 'grok-4';
const GUESSES = ['grok-3', 'grok-2'];
const TIMEOUT_MS = 20_000;
const LOG_FILE = path.join(VAR_DIR, 'explain.log');
const LETTERS = 'ABCDEFGH';

function apiKey() {
  return String(process.env.XAI_API_KEY || '').trim();
}

function enabled() {
  return apiKey().length > 0;
}

function safeList(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

function formatOptions(options) {
  const list = safeList(options);
  if (!list.length) return '（无选项）';
  return list.map((text, i) => (LETTERS[i] || String(i + 1)) + '. ' + text).join('\n');
}

/** 发给模型的用户消息：题干、选项、正确答案、用户的选择 */
function buildUserContent({ stem, options, answer, reply }) {
  const ans = safeList(answer).join(' / ') || '（无）';
  const mine = safeList(reply).join(' / ') || '（未记录）';
  return [
    '请说明这个知识点、为什么选错了、正确思路是什么。',
    '',
    '题干：' + String(stem || ''),
    '选项：',
    formatOptions(options),
    '正确答案：' + ans,
    '用户的选择：' + mine
  ].join('\n');
}

function buildMessages(q) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserContent(q) }
  ];
}

function shortReason(text) {
  return String(text || '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || '接口没有给出原因';
}

/** 原因句里如果夹带了密钥，先抠掉再截断。短密钥不替换，避免误伤正文。 */
function scrub(text, key) {
  let s = String(text || '');
  if (key && String(key).length >= 8) s = s.split(String(key)).join('[redacted]');
  return shortReason(s);
}

function errorText(data, status) {
  if (!data || typeof data !== 'object') return 'HTTP ' + status;
  const err = data.error;
  if (typeof err === 'string' && err.trim()) return err;
  if (err && typeof err.message === 'string' && err.message.trim()) return err.message;
  if (typeof data.message === 'string' && data.message.trim()) return data.message;
  return 'HTTP ' + status;
}

function messageText(data) {
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  if (!msg) return '';
  const content = msg.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      return (part && part.text) || '';
    }).join('').trim();
  }
  return '';
}

function modelMissing(status, reason) {
  const s = String(reason || '');
  if (status === 404) return true;
  return /model/i.test(s) && /(not found|does not exist|unknown|不存在|invalid|no access|not available)/i.test(s);
}

function suggestedModel(reason, tried) {
  const used = new Set(tried.map((name) => name.toLowerCase()));
  const found = String(reason || '').match(/grok-[a-z0-9._-]+/gi) || [];
  for (const name of found) {
    const clean = name.replace(/\.+$/g, '');
    if (clean && !used.has(clean.toLowerCase())) return clean;
  }
  return '';
}

function nextModel(reason, tried) {
  return suggestedModel(reason, tried) || GUESSES.find((name) => !tried.includes(name)) || '';
}

function logFailure(status, reason) {
  const line = new Date().toISOString() + ' status=' + Number(status) + ' reason=' + shortReason(reason) + '\n';
  try {
    fs.mkdirSync(VAR_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, line);
  } catch (e) {
    console.error('[zhixue] 讲解日志写入失败：', e && e.message);
  }
}

async function callOnce({ key, model, messages, fetchImpl, timeoutMs }) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + key
      },
      body: JSON.stringify({ model, messages }),
      signal: ac.signal
    });
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { data = null; }
    if (!res.ok) {
      const reason = scrub(errorText(data, res.status), key);
      return { ok: false, status: res.status, reason, modelMissing: modelMissing(res.status, reason) };
    }
    const body = messageText(data).slice(0, 2000);
    if (!body) return { ok: false, status: res.status, reason: '接口没有返回讲解正文', modelMissing: false };
    return { ok: true, status: res.status, body, model };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
    return {
      ok: false,
      status: 0,
      reason: aborted ? '请求超时（20 秒）' : scrub(e && e.message || '网络错误', key),
      modelMissing: false
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 调 xAI 生成讲解。失败时只把状态码和一句短原因写入 var/explain.log。
 * @param {{stem:string, options:string|string[], answer:string|string[], reply:string|string[]}} q
 * @param {{apiKey?:string, fetchImpl?:Function, timeoutMs?:number}} [opts]
 */
async function generate(q, opts) {
  const key = (opts && opts.apiKey) || apiKey();
  const fetchImpl = (opts && opts.fetchImpl) || fetch;
  const timeoutMs = (opts && opts.timeoutMs) || TIMEOUT_MS;
  const messages = buildMessages(q);
  const tried = [];
  let model = FIRST_MODEL;
  let last = { ok: false, status: 0, reason: '没有可用模型' };
  while (model && tried.length < 3) {
    tried.push(model);
    const result = await callOnce({ key, model, messages, fetchImpl, timeoutMs });
    if (result.ok) return result;
    last = result;
    if (!result.modelMissing) break;
    model = nextModel(result.reason, tried);
  }
  logFailure(last.status, last.reason + '（已试模型 ' + tried.join(', ') + '）');
  return last;
}

function getCached(db, questionId) {
  return db.prepare(
    'SELECT question_id, body, model, created_at FROM question_explanations WHERE question_id = ?'
  ).get(questionId) || null;
}

function saveCached(db, questionId, body, model) {
  db.prepare(
    `INSERT INTO question_explanations (question_id, body, model, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(question_id) DO UPDATE SET
       body = excluded.body, model = excluded.model, created_at = excluded.created_at`
  ).run(questionId, String(body || ''), String(model || ''), Date.now());
}

module.exports = {
  API_URL,
  SYSTEM_PROMPT,
  LOG_FILE,
  apiKey,
  enabled,
  buildUserContent,
  buildMessages,
  generate,
  getCached,
  saveCached,
  logFailure
};
