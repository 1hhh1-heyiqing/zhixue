'use strict';
/**
 * 工具脚本：把「网络工程师 下午卷（案例分析）」题本 + 答案详解 解析成
 * lib/data/real/pm/<slug>.json（每份 4~5 道案例题）
 *
 * 输入：
 *   var/pdf/pm/*.txt   下午卷题本（tools/pdf_text.py 抽的文本层）—— 出题干
 *   var/pdf/ans/*.txt  「上午+下午 答案详解」合订本 —— 出参考答案与解析
 * 输出：
 *   lib/data/real/pm/pm-YYYY-MM.json
 *   var/real/pm-report.md（跳过的 PDF 与原因，追加写）
 *
 * 铁律：答案只从 PDF 原文抄，原文没有就留空串；解析不出 5 道案例的整份跳过并记一行原因。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PM_DIR = path.join(ROOT, 'var', 'pdf', 'pm');
const ANS_DIR = path.join(ROOT, 'var', 'pdf', 'ans');
const OUT_DIR = path.join(ROOT, 'lib', 'data', 'real', 'pm');
const REPORT = path.join(ROOT, 'var', 'real', 'pm-report.md');
const FIGS_OVERLAY = path.join(ROOT, 'var', 'real', 'pm-figs.json');

const CN = '一二三四五六七八九十';
const cnNum = (s) => {
  if (/^\d+$/.test(s)) return Number(s);
  const i = CN.indexOf(s);
  return i >= 0 ? i + 1 : NaN;
};

// 版式噪声：页码行、来源广告、抽页分隔符
const NOISE = [
  /^=+\s*PAGE\s*\d+\s*=+$/,
  /信管网参考答案/,
  /^查看解析[:：]/,
  /软考达人/,
  /^手机端题库/,
  /^\d{4}年[上|下]半年\s*网络工程师\s*(上午|下午)试卷\s*第\s*\d+\s*页/,
  /^\s*$/,
];
const isNoise = (l) => NOISE.some((r) => r.test(l)) || /第\s*\d+\s*页\s*[（(]共\s*\d+\s*页[）)]/.test(l);

/** 「试题一」「1、试题二」「案例三」「1、试题一、阅读以下说明」都算案例头 */
const CASE_RE = /(?:试\s*题|案\s*例)\s*([一二三四五六七八九十]|\d)/;
/** 连「试题」字样都没有的版式：「1、阅读以下说明」「一、阅读下列说明，回答问题 1 至问题 4」 */
const CASE_PLAIN_RE = /^\s*([一二三四五六七八九十]|\d{1,2})\s*[、.．]\s*阅读(?:以[下上]|下列|下面)的?(?:说明|叙述)/;
/** 问题头：全角【问题 1】与半角 [问题 1] 都要认（2021 年那批题本是半角） */
const PROB_RE = /[【[]\s*问\s*题\s*([0-9０-９一二三四五六七八九十]+)\s*[】\]]/;

/** 取一行的案例编号，认不出返回 null */
function caseNumOf(line) {
  const m = line.match(CASE_RE);
  if (m) return cnNum(m[1]);
  const p = line.match(CASE_PLAIN_RE);
  return p ? cnNum(p[1]) : null;
}
/** 答案编号行：（1）xxx / (1) xxx / （12）：xxx */
const ANS_LINE_RE = /^\s*[（(]\s*(\d{1,2})\s*[）)]\s*[:：]?\s*(\S.*)$/;

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => !isNoise(l));
}

/**
 * 按案例头切段：只认从「一」开始、编号连续递增的那一串头，
 * 这样题干正文里偶尔出现的「试题二」字样不会被当成新案例开头。
 */
function splitCases(lines, startAt = 0) {
  const heads = [];
  let expect = 1;
  for (let i = startAt; i < lines.length; i += 1) {
    const n = caseNumOf(lines[i]);
    if (n === null || n !== expect) continue;
    heads.push({ idx: i, n });
    expect += 1;
    if (expect > 10) break;
  }
  // 下午卷每份都是 4~5 道案例，切出 3 道说明漏了案例头（常见于「4、」这种只有编号的行），改走兜底
  if (heads.length < 4) return [];
  return heads.map((h, k) => ({
    n: h.n,
    lines: lines.slice(h.idx, k + 1 < heads.length ? heads[k + 1].idx : lines.length),
  }));
}

/**
 * 兜底切法：案例头抓不到时，用「问题 1」的重现当案例边界
 * （下午卷每个案例都从【问题 1】重新编号），再往前找「阅读以下说明 / 【说明】」把案由吞进来。
 */
function splitCasesByProblemReset(lines) {
  const starts = [];
  lines.forEach((l, i) => {
    const m = l.match(PROB_RE);
    if (m) {
      const n = cnNum(m[1].replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)));
      if (n === 1) starts.push(i);
    }
  });
  if (starts.length < 4) return [];
  const bounds = starts.map((s, k) => {
    const floor = k === 0 ? 0 : starts[k - 1] + 1;
    for (let j = s; j >= floor && j >= s - 14; j -= 1) {
      if (/阅读以[下上]说明|阅读下列说明|【\s*说明\s*】|^说\s*明/.test(lines[j])) return { idx: j, n: k + 1 };
    }
    return { idx: Math.max(floor, s - 6), n: k + 1 };
  });
  return bounds.map((b, k) => ({
    n: b.n,
    lines: lines.slice(b.idx, k + 1 < bounds.length ? bounds[k + 1].idx : lines.length),
  }));
}

/** 把一段案例文本按【问题N】切成问题块 */
function splitProblems(lines) {
  const hits = [];
  lines.forEach((l, i) => {
    const m = l.match(PROB_RE);
    if (m) hits.push({ idx: i, n: cnNum(m[1].replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))) });
  });
  if (!hits.length) return [];
  return hits.map((h, k) => ({ n: h.n, lines: lines.slice(h.idx, k + 1 < hits.length ? hits[k + 1].idx : lines.length) }));
}

/** 从「答案详解」的一段案例文本里抽出问题编号答案与解析 */
function answerFromCase(ansLines, stemLines) {
  const probs = splitProblems(ansLines);
  if (!probs.length) {
    // 没有【问题N】标记的旧版式：整段当答案，解析留空
    return { answer: ansLines.slice(1).join('\n').trim(), why: '' };
  }
  const aParts = [];
  const wParts = [];
  for (const p of probs) {
    const body = p.lines.slice(1); // 去掉【问题N】标题行
    const aIdx = [];
    body.forEach((l, i) => { if (ANS_LINE_RE.test(l)) aIdx.push(i); });
    if (aIdx.length) {
      const ans = aIdx.map((i) => body[i].trim()).join('\n');
      const why = body.filter((l, i) => !aIdx.includes(i)).join('\n').trim();
      aParts.push(`问题${p.n}：\n${ans}`);
      if (why) wParts.push(`问题${p.n}：\n${why}`);
    } else {
      // 简答题原文就是「答案 + 说明」连在一起，整体进答案，解析留空（不猜、不拆）
      const all = body.join('\n').trim();
      if (all) aParts.push(`问题${p.n}：\n${all}`);
    }
  }
  return { answer: aParts.join('\n\n').trim(), why: wParts.join('\n\n').trim() };
}

/** 从文件名取年份与上/下半年 */
function metaOf(name) {
  let m = name.match(/^(\d{4})年([上下])半年/);
  if (m) return { year: Number(m[1]), session: m[2], month: m[2] === '上' ? 5 : 11 };
  m = name.match(/^(\d{4})年(\d{1,2})月/);
  if (m) return { year: Number(m[1]), session: Number(m[2]) <= 6 ? '上' : '下', month: Number(m[2]) };
  return null;
}

/** 找同一场次的答案详解（合订本） */
function findAnswerFile(year, session) {
  if (!fs.existsSync(ANS_DIR)) return null;
  const half = session === '上' ? '上半年' : '下半年';
  const hit = fs.readdirSync(ANS_DIR).find((n) => n.endsWith('.txt') && n.startsWith(String(year) + '年' + half) && n.includes('答案详解'));
  return hit ? path.join(ANS_DIR, hit) : null;
}

function loadOverlay() {
  try { return JSON.parse(fs.readFileSync(FIGS_OVERLAY, 'utf8')); } catch (e) { return {}; }
}

function main() {
  const overlay = loadOverlay();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  const skipped = [];
  const stat = [];

  const files = fs.readdirSync(PM_DIR).filter((n) => n.endsWith('.txt') && !n.includes('答案详解')).sort();
  for (const name of files) {
    const meta = metaOf(name);
    if (!meta) { skipped.push([name, '文件名解析不出年份/场次', '全卷']); continue; }
    const slug = `pm-${meta.year}-${String(meta.month).padStart(2, '0')}`;
    const stemLines = readLines(path.join(PM_DIR, name));

    // 题干：题本里从「试题一」起的第一串案例
    let cases = splitCases(stemLines);
    if (!cases.length) cases = splitCasesByProblemReset(stemLines);
    if (!cases.length) { skipped.push([name, '题本里找不到「试题一…试题五」的案例头', '全卷']); continue; }

    // 答案：优先取合订本答案详解里的下午卷段落
    const ansFile = findAnswerFile(meta.year, meta.session);
    let ansCases = null;
    if (ansFile) {
      const al = readLines(ansFile);
      // 答案详解=上午卷+下午卷，下午卷段落在最后一个「试题一」处开始
      let start = -1;
      for (let i = 0; i < al.length; i += 1) if (/试\s*题\s*一/.test(al[i]) && !/答案/.test(al[i])) start = i;
      if (start >= 0) ansCases = splitCases(al, start);
    }

    const outCases = [];
    cases.forEach((c, k) => {
      // 题干首行是「1、试题一（共 15 分）」这类标题，保留它的分值信息，去掉序号包装
      const head = c.lines[0].replace(/^\s*\d+\s*[、.．]\s*/, '').trim();
      const body = [head, ...c.lines.slice(1)].join('\n').trim();
      const ansCase = ansCases && ansCases[k];
      const aa = ansCase ? answerFromCase(ansCase.lines, c.lines) : { answer: '', why: '' };
      const fig = (overlay[slug] && overlay[slug][String(c.n)]) || {};
      outCases.push({
        n: c.n,
        name: '案例' + CN[c.n - 1],
        stem: body,
        figure: fig.figure || '',
        figure_kind: fig.figure_kind || '',
        needs_figure: Boolean(fig.needs_figure),
        answer: aa.answer || '',
        why: aa.why || '',
      });
    });

    if (outCases.length < 4) { skipped.push([name, `只切出 ${outCases.length} 道案例（应为 4~5 道）`, '全卷']); continue; }

    const title = `网络工程师（中级）${meta.year} 年${meta.session === '上' ? '上半年' : '下半年'}下午卷 · 真题 ${outCases.length} 大题 75 分`;
    const one = {
      slug,
      year: meta.year,
      session: meta.session,
      title,
      source: name.replace(/\.txt$/, '.pdf'),
      count: outCases.length,
      cases: outCases,
    };
    fs.writeFileSync(path.join(OUT_DIR, slug + '.json'), JSON.stringify(one, null, 1), 'utf8');
    const withAns = outCases.filter((c) => c.answer).length;
    stat.push({ slug, cases: outCases.length, withAns, ans: ansFile ? path.basename(ansFile) : '（无答案详解）' });
  }

  // 报告：跳过原因 + 汇总
  const lines = [];
  lines.push('# 下午卷真题采集报告（自动生成，勿手改）');
  lines.push('');
  lines.push(`生成时间：${new Date().toISOString()}`);
  lines.push('');
  lines.push('| 卷 | 案例数 | 有答案 | 答案来源 |');
  lines.push('| --- | --- | --- | --- |');
  for (const s of stat) lines.push(`| ${s.slug} | ${s.cases} | ${s.withAns} | ${s.ans} |`);
  lines.push('');
  lines.push('## 跳过的 PDF');
  if (!skipped.length) lines.push('（无）');
  for (const [f, why, gap] of skipped) lines.push(`- ${f} —— ${why}；缺口：${gap}`);
  fs.writeFileSync(REPORT, lines.join('\n') + '\n', 'utf8');

  console.log('入库', stat.length, '份');
  for (const s of stat) console.log('  ', s.slug, '案例', s.cases, '有答案', s.withAns);
  if (skipped.length) { console.log('跳过', skipped.length, '份：'); skipped.forEach(([f, w]) => console.log('  -', f, '→', w)); }
}

main();
