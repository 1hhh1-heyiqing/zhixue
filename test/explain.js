'use strict';
/**
 * 错题讲解：提示词、缓存表、模型回退、超时与日志。不访问真实 xAI。
 */

const fs = require('node:fs');
const path = require('node:path');
const explain = require('../lib/explain');
const dbMod = require('../lib/db');
const V = require('../views/pages');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

function jsonRes(status, obj) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(obj)
  };
}

const sample = {
  stem: 'TCP 三次握手的第一步是？',
  options: JSON.stringify(['SYN', 'ACK', 'FIN']),
  answer: JSON.stringify(['A']),
  reply: JSON.stringify(['B'])
};

const user = { nick: '自检', role: 'student' };
function row(extra) {
  return Object.assign({
    question_id: 9,
    times: 2,
    last_wrong_at: 1700000000000,
    stem: '题干<script>',
    type: 'single',
    answer: '["B"]',
    analysis: '',
    figure: '',
    topic_name: '传输层',
    explanation: null
  }, extra);
}

(async () => {
  console.log('\n[讲解] 提示词与页面');
  const prevKey = process.env.XAI_API_KEY;
  process.env.XAI_API_KEY = '';
  ok('空密钥时功能关闭', explain.enabled() === false);
  process.env.XAI_API_KEY = '  ';
  ok('空白密钥同样关闭', explain.enabled() === false);
  process.env.XAI_API_KEY = 'super-secret-key';
  ok('有密钥时功能开启', explain.enabled() === true);

  const messages = explain.buildMessages(sample);
  ok('系统提示是讲师说明', messages[0].content === explain.SYSTEM_PROMPT);
  ok('用户消息带题干', messages[1].content.includes('TCP 三次握手的第一步是？'));
  ok('用户消息带选项', messages[1].content.includes('A. SYN') && messages[1].content.includes('C. FIN'));
  ok('用户消息带正确答案和选择', messages[1].content.includes('正确答案：A') && messages[1].content.includes('用户的选择：B'));

  const hidden = V.wrongbookPage({ user, rows: [row()], explainOn: false });
  ok('无密钥不渲染按钮', !hidden.includes('让 Grok 讲讲') && !hidden.includes('super-secret-key'));
  const ask = V.wrongbookPage({ user, rows: [row()], explainOn: true });
  ok('有密钥时渲染讲解按钮', ask.includes('action="/wrongbook/9/explain"') && ask.includes('让 Grok 讲讲'));
  ok('题干被转义', ask.includes('题干&lt;script&gt;') && !ask.includes('题干<script>'));
  const cached = V.wrongbookPage({ user, rows: [row({ explanation: '<b>先发 SYN</b>' })], explainOn: true });
  ok('已有缓存时展示讲解并转义', cached.includes('&lt;b&gt;先发 SYN&lt;/b&gt;') && !cached.includes('让 Grok 讲讲'));
  ok('页面不出现密钥', !cached.includes('super-secret-key'));

  console.log('\n[讲解] 缓存表');
  const file = path.join(dbMod.VAR_DIR, 'test-explain-' + Date.now() + '.db');
  const database = dbMod.open(file);
  const cols = database.prepare('PRAGMA table_info(question_explanations)').all().map((c) => c.name);
  ok('缓存表字段齐全', ['question_id', 'body', 'model', 'created_at'].every((n) => cols.includes(n)));
  explain.saveCached(database, 7, '先发 SYN', 'grok-4');
  const saved = explain.getCached(database, 7);
  ok('缓存可回读', saved && saved.body === '先发 SYN' && saved.model === 'grok-4' && saved.created_at > 0);
  explain.saveCached(database, 7, '改写后的讲解', 'grok-3');
  ok('同题再次写入覆盖', explain.getCached(database, 7).body === '改写后的讲解');
  database.close();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(file + suffix, { force: true }); } catch { /* 忽略 */ }
  }

  console.log('\n[讲解] 接口调用');
  const calls = [];
  const fake = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, model: body.model, auth: opts.headers.authorization, messages: body.messages });
    if (body.model === 'grok-4') {
      return jsonRes(404, { error: { message: 'The model grok-4 does not exist. Try grok-3 instead.' } });
    }
    return jsonRes(200, { choices: [{ message: { content: '这是讲解' } }] });
  };
  let result = await explain.generate(sample, { apiKey: 'super-secret-key', fetchImpl: fake });
  ok('模型不存在时改用错误信息里的模型', result.ok && result.model === 'grok-3' && result.body === '这是讲解', result.reason);
  ok('只请求了两个模型', calls.map((c) => c.model).join(',') === 'grok-4,grok-3', calls.map((c) => c.model).join(','));
  ok('请求打到 xAI 且带 Bearer', calls[0].url === explain.API_URL && calls[0].auth === 'Bearer super-secret-key');
  ok('请求体含系统提示', calls[0].messages[0].content === explain.SYSTEM_PROMPT);

  const tried = [];
  const alwaysMissing = async (url, opts) => {
    const model = JSON.parse(opts.body).model;
    tried.push(model);
    return jsonRes(400, { error: { message: 'model ' + model + ' does not exist' } });
  };
  result = await explain.generate(sample, { apiKey: 'super-secret-key', fetchImpl: alwaysMissing });
  ok('猜模型不超过三次', tried.length === 3 && tried[0] === 'grok-4', tried.join(','));
  ok('失败结果不含密钥', !result.ok && !String(result.reason).includes('super-secret-key'));

  const log = fs.readFileSync(explain.LOG_FILE, 'utf8');
  ok('日志记下状态码和原因', /status=400 reason=/.test(log));
  ok('日志不含密钥', !log.includes('super-secret-key'));

  let once = 0;
  const badRequest = async () => {
    once += 1;
    return jsonRes(401, { error: { message: 'Incorrect API key provided: super-secret-key' } });
  };
  result = await explain.generate(sample, { apiKey: 'super-secret-key', fetchImpl: badRequest });
  ok('非模型错误不再换模型', once === 1 && !result.ok);
  const log2 = fs.readFileSync(explain.LOG_FILE, 'utf8');
  ok('密钥样例被从原因里抹掉', !log2.includes('super-secret-key'));

  const slow = (url, opts) => new Promise((resolve, reject) => {
    opts.signal.addEventListener('abort', () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });
  result = await explain.generate(sample, { apiKey: 'k', fetchImpl: slow, timeoutMs: 40 });
  ok('超时记为可读原因', !result.ok && result.status === 0 && result.reason.includes('超时'));

  if (prevKey == null) delete process.env.XAI_API_KEY;
  else process.env.XAI_API_KEY = prevKey;

  console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项。\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('讲解自检异常：', e);
  process.exit(1);
});
