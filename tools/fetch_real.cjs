'use strict';
/**
 * 工具脚本：从 GitHub 真题仓库下载 PDF 到本地缓存目录（只下缺的）
 *
 * 说明：本机直连 raw.githubusercontent.com 会被重置，所以走 api.github.com 的
 * blob 接口（返回 JSON + base64），同一域名已验证可用。带 3 次重试。
 */
const fs = require('fs');
const path = require('path');

const OUT = 'D:/deepseek/zhixue/var/pdf';
const REPO = 'youdianniubi/ruankao-True-Questions';
const LIST = `https://api.github.com/repos/${REPO}/contents/`;
const HDRS = { 'user-agent': 'zhixue-ingest', accept: 'application/vnd.github+json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withRetry(fn, label, times = 3) {
  let last;
  for (let i = 1; i <= times; i += 1) {
    try { return await fn(); } catch (e) { last = e; console.log(`  重试 ${i}/${times} ${label}: ${e.message}`); await sleep(800 * i); }
  }
  throw last;
}

async function main() {
  const args = process.argv.slice(2);
  fs.mkdirSync(OUT, { recursive: true });
  const files = await withRetry(async () => {
    const r = await fetch(LIST, { headers: HDRS });
    if (!r.ok) throw new Error('list ' + r.status);
    return r.json();
  }, '目录列表');
  const want = args.length ? files.filter((f) => args.some((k) => f.name.includes(k))) : files;
  console.log('匹配到', want.length, '个文件');
  for (const f of want) {
    const dest = path.join(OUT, f.name);
    if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) { console.log('跳过（已存在）', f.name); continue; }
    try {
      const buf = await withRetry(async () => {
        const r = await fetch(`https://api.github.com/repos/${REPO}/git/blobs/${f.sha}`, { headers: HDRS });
        if (!r.ok) throw new Error('blob ' + r.status);
        const j = await r.json();
        return Buffer.from(j.content, 'base64');
      }, f.name);
      fs.writeFileSync(dest, buf);
      console.log('下载', f.name, Math.round(buf.length / 1024) + 'KB', buf.length === f.size ? '大小一致' : '大小不一致!');
    } catch (e) {
      console.log('失败', f.name, e.message);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
