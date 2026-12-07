'use strict';
/**
 * 工具脚本：从 GitHub 真题仓库下载「网络工程师 下午卷（案例分析）」PDF 到 var/pdf/pm/
 *
 * 与 tools/fetch_real.cjs 同款取法：本机直连 raw.githubusercontent.com 会被重置，
 * 所以走 api.github.com 的 blob 接口（JSON + base64），带 3 次重试。
 *
 * 只认仓库里名字含「下午」且含「案例分析 / 应用技术」的 PDF —— 这就是下午卷本体；
 * 「上午+下午 答案详解」合订本留给解析阶段做答案兜底。
 *
 * 用法：node tools/fetch_pm.cjs          下载全部
 *       node tools/fetch_pm.cjs 2012     只下名字含 2012 的
 */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'var', 'pdf', 'pm');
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

/** 下午卷判定：名字带「下午」，且是案例分析的题本/应用技术题本 */
function isPmPdf(name) {
  if (!name.endsWith('.pdf')) return false;
  if (!name.includes('下午')) return false;
  return name.includes('案例分析') || name.includes('应用技术');
}

async function main() {
  const args = process.argv.slice(2);
  fs.mkdirSync(OUT, { recursive: true });
  const files = await withRetry(async () => {
    const r = await fetch(LIST, { headers: HDRS });
    if (!r.ok) throw new Error('list ' + r.status);
    return r.json();
  }, '目录列表');
  let want = files.filter((f) => isPmPdf(f.name));
  if (args.length) want = want.filter((f) => args.some((k) => f.name.includes(k)));
  console.log('匹配到', want.length, '个下午卷 PDF');
  for (const f of want) {
    // 原文件名尾部可能带空格（2021 的两份就是），本地落盘时去掉，避免路径尾巴踩坑
    const clean = f.name.replace(/\s+\.pdf$/, '.pdf');
    const dest = path.join(OUT, clean);
    if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) { console.log('跳过（已存在）', clean); continue; }
    try {
      const buf = await withRetry(async () => {
        const r = await fetch(`https://api.github.com/repos/${REPO}/git/blobs/${f.sha}`, { headers: HDRS });
        if (!r.ok) throw new Error('blob ' + r.status);
        const j = await r.json();
        return Buffer.from(j.content, 'base64');
      }, f.name);
      fs.writeFileSync(dest, buf);
      console.log('下载', clean, Math.round(buf.length / 1024) + 'KB', buf.length === f.size ? '大小一致' : '大小不一致!');
    } catch (e) {
      console.log('失败', clean, e.message);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
