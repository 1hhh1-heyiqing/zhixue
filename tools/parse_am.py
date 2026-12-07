"""机械解析软考网络工程师上午卷 PDF 文本层 -> JSON（只读 var/pdf/*.txt，写 var/real/am 与 report）

用法：python tools/parse_am.py [文件名关键字...]
"""
import json
import os
import re
import sys

ROOT = r'D:\deepseek\zhixue\var\pdf'
OUT = r'D:\deepseek\zhixue\var\real\am'
DEBUG = r'D:\deepseek\zhixue\var\_debug'
REPORT = r'D:\deepseek\zhixue\var\real\report.md'

BLOCK_DI_RE = re.compile(r'^第\s*(\d{1,3})\s*题(?:\s*[-－—~]\s*第?\s*(\d{1,3})\s*题)?\s*')
BLOCK_NUM_RE = re.compile(r'^(\d{1,3})(?:\s*[-－—~]\s*(\d{1,3}))?\s*[、．.]\s*')
GROUP_RE = re.compile(r'(?m)^\s*(?:[（(]\s*\d{1,3}\s*[）)]|问题\s*\d{1,3}\s*[：:])\s*')
ANS_LINE_RE = re.compile(r'参考答案|【答案】')
PUNC_OPT_RE = re.compile(r'(?<![A-Za-z0-9０-９\.])([A-Da-dＡ-Ｄ])\s*[\.、．，,•·]\s*')
SPACE_OPT_RE = re.compile(r'^([A-Da-d])\s+(?=\S)')


def space_opt(ln):
    """`A text` / `a text` 每行一项。小写字母更易误吞散文（如 `c 连接多个以太网。…`），
    故小写只接受「短、且不含句末标点」的选项文本。"""
    m = SPACE_OPT_RE.match(ln)
    if not m:
        return None
    rest = ln[m.end():].strip()
    if m.group(1).islower():
        if not rest or len(rest) > 40 or re.search(r'[。！？；;]', rest):
            return None
    return (m.group(1), rest)
WHY_RE = re.compile(r'【\s*summer解析\s*】|【解析】|【试题解析】')

DROP_SUBSTR = ['查看解析', 'cnitpm.com/st', '本资料由信管网', '信管网是专业', '信管网提供了',
               '信管网——', '信管网考试中心', '信管网培训中心', '信管网 APP', '信管网微信',
               '信管网客服', '整理发布', '在线答题服务', '如果有侵犯版权',
               '报名、考试、培训、真题发布、证书领取网站']


def clean_text(txt):
    txt = re.sub(r'\n?===== PAGE \d+ =====\n?', '\n', txt)
    lines = []
    for raw in txt.split('\n'):
        s = raw.strip()
        if not s:
            continue
        if any(k in s for k in DROP_SUBSTR):
            continue
        if re.fullmatch(r'\d{1,3}', s):
            continue
        if re.fullmatch(r'[，,．.。；;：:]+', s):
            continue
        lines.append(s)
    return lines


def join_lines(parts):
    out = ''
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if not out:
            out = p
            continue
        a, b = out[-1], p[0]
        if a.isascii() and a.isalnum() and b.isascii() and b.isalnum():
            out += ' ' + p
        else:
            out += p
    return out


def split_blocks(lines):
    blocks = []
    cur = None
    for ln in lines:
        m = BLOCK_DI_RE.match(ln) or BLOCK_NUM_RE.match(ln)
        if m:
            if cur:
                blocks.append(cur)
            num = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else num
            cur = {'num': num, 'end': end, 'lines': [ln[m.end():].strip()]}
        elif cur is not None:
            cur['lines'].append(ln)
    if cur:
        blocks.append(cur)
    return blocks


def parse_answer_line(line):
    """返回 (labeled dict{num:letter}, letters list) 或 None"""
    if not ANS_LINE_RE.search(line):
        return None
    m = re.search(r'[：:]\s*(.*)$', line)
    if m:
        tail = m.group(1).strip()
    else:
        tail = re.sub(r'^.*?【\s*参考答案\s*】\s*', '', line).strip()
    if not tail:
        return None
    labeled = {}
    rng = re.search(r'[（(]\s*(\d{1,3})\s*[）)]\s*[-－—~]\s*[（(]?\s*(\d{1,3})\s*[）)]?\s*([A-Da-d]{2,})', tail)
    if rng:
        a, b, letters = int(rng.group(1)), int(rng.group(2)), rng.group(3)
        for i, ch in enumerate(letters):
            labeled[a + i] = ch.upper()
        return labeled, list(letters.upper())
    pairs = re.findall(r'[（(]\s*(\d{1,3})\s*[）)]\s*([A-Da-d])', tail)
    if pairs:
        letters = []
        for num, ch in pairs:
            labeled[int(num)] = ch.upper()
            letters.append(ch.upper())
        return labeled, letters
    letters = [c.upper() for c in tail if c.upper() in ('A', 'B', 'C', 'D')]
    return {}, letters


def option_tokens(seg):
    """返回 [(letter, text)]"""
    seg = seg.strip()
    if not seg:
        return []
    if PUNC_OPT_RE.search(seg):
        toks = []
        marks = list(PUNC_OPT_RE.finditer(seg))
        for i, m in enumerate(marks):
            end = marks[i + 1].start() if i + 1 < len(marks) else len(seg)
            body = seg[m.end():end].strip()
            if body:
                toks.append((m.group(1).upper(), body))
        return toks
    toks = []
    for ln in seg.split('\n'):
        m = space_opt(ln.strip())
        if m:
            toks.append((m[0], m[1]))
        elif toks:
            toks[-1] = (toks[-1][0], toks[-1][1] + ' ' + ln.strip())
    return toks


def parse_block(block):
    lines = block['lines']
    ans = None
    ans_idx = None
    why_idx = None
    for i, ln in enumerate(lines):
        if ans is None:
            a = parse_answer_line(ln)
            if a:
                ans, ans_idx = a, i
                continue
        if WHY_RE.search(ln):
            why_idx = i
            break
    opt_end = len(lines)
    for i in (ans_idx, why_idx):
        if i is not None:
            opt_end = min(opt_end, i)
    body = lines[:opt_end]
    if ans_idx is not None:
        # 最后一个选项常与答案挤在同一行（d.6 信管网参考答案…：C），保留答案标记前的选项文本
        am = ANS_LINE_RE.search(lines[ans_idx])
        if am:
            prefix = re.sub(r'信管网\s*$', '', lines[ans_idx][:am.start()]).strip()
            if prefix:
                body = body + [prefix]
    start_idx = None
    for i, ln in enumerate(body):
        if GROUP_RE.match(ln) or PUNC_OPT_RE.search(ln) or space_opt(ln):
            if i == 0 and not re.search(r'[A-Da-d]\s*[\.、．]', ln):
                continue
            start_idx = i
            break
    stem_lines = body[:start_idx] if start_idx is not None else body
    opt_region = '\n'.join(body[start_idx:]) if start_idx is not None else ''
    groups = []
    if opt_region:
        for seg in GROUP_RE.split(opt_region):
            toks = option_tokens(seg)
            if toks:
                groups.append(toks)
    why = ''
    if why_idx is not None:
        why = join_lines([WHY_RE.sub('', lines[why_idx])] + lines[why_idx + 1:])
    stem = join_lines(stem_lines)
    stem = re.sub(r'^[\s、．.]+', '', stem)
    # 选项标记误切：首个“选项”其实是一整段题干散文（如 b 和 c 都包含…），归还题干
    if groups and len(groups[0]) >= 5:
        first = groups[0][0][1]
        if len(first) > 60 and re.search(r'[。？！]', first):
            stem = (first + stem).strip()
            groups[0] = groups[0][1:]
    return {'num': block['num'], 'end': block['end'], 'stem': stem, 'groups': groups,
            'answers': ans[1] if ans else [], 'labeled': ans[0] if ans else {}, 'why': why}


def build_items(blocks):
    items, issues = [], []
    pending_passage = None
    cluster = []
    next_n = 1

    def emit(n, stem, options, answer, why):
        items.append({'n': n, 'stem': stem, 'options': options, 'answer': answer, 'why': why})

    for b in blocks:
        p = parse_block(b)
        has_opt, has_ans = bool(p['groups']), bool(p['answers'])
        if not has_opt and not has_ans:
            pending_passage = p['stem'] or pending_passage
            continue
        if has_opt and not has_ans:
            cluster.append(p)
            continue
        if has_ans and not has_opt:
            issues.append(f'块{b["num"]}: 有答案无选项 {p["answers"]}')
            continue
        if cluster:
            cluster.append(p)
            if len(cluster) == len(p['answers']):
                for i, cb in enumerate(cluster):
                    opts = [t[1] for t in cb['groups'][0]]
                    emit(next_n, pending_passage or cb['stem'], opts, p['answers'][i], p['why'])
                    next_n += 1
                cluster = []
                pending_passage = None
                continue
            issues.append(f'块{p["num"]}: 悬挂选项块 {len(cluster)} 个，答案 {len(p["answers"])} 个')
            cluster = []
        if len(p['groups']) != len(p['answers']):
            issues.append(f'块{p["num"]}: 选项组 {len(p["groups"])} / 答案 {len(p["answers"])} 不一致')
        if (len(p['groups']) == 1 and len(p['answers']) > 1
                and len(p['groups'][0]) == 4 * len(p['answers'])):
            # 选项组分隔符缺失（多空题/完形填空连续 4 项一组）：按答案数均分
            toks = p['groups'][0]
            p['groups'] = [toks[i * 4:(i + 1) * 4] for i in range(len(p['answers']))]
            issues.append(f'块{p["num"]}: 按答案数均分选项组 {len(p["answers"])} 组')
        for i, letter in enumerate(p['answers']):
            if i < len(p['groups']):
                opts = [t[1] for t in p['groups'][i]]
            elif len(p['groups']) == 1:
                opts = [t[1] for t in p['groups'][0]]
            else:
                opts = []
            emit(next_n, p['stem'], opts, letter, p['why'])
            next_n += 1
    if cluster:
        issues.append(f'结尾悬挂选项块 {len(cluster)} 个')
    return items, issues


def meta_from_name(name):
    m = re.search(r'(\d{4})年(上|下)半年', name)
    if m:
        year, sess = int(m.group(1)), m.group(2)
        return year, sess, '05' if sess == '上' else '11'
    m = re.search(r'(\d{4})年(\d{1,2})月', name)
    if m:
        year, month = int(m.group(1)), int(m.group(2))
        return year, ('上' if month <= 6 else '下'), f'{month:02d}'
    return None, None, None


def answer_source(txt):
    if '信管网参考答案' in txt:
        return '内嵌（信管网参考答案）'
    if '参考答案' in txt:
        return '答案区（参考答案）'
    return '没有'


def main():
    args = sys.argv[1:]
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(DEBUG, exist_ok=True)
    names = [n for n in sorted(os.listdir(ROOT)) if n.endswith('.txt') and '上午' in n and '答案详解' not in n]
    if args:
        names = [n for n in names if any(k in n for k in args)]
    rows = []
    for name in names:
        with open(os.path.join(ROOT, name), encoding='utf-8') as fh:
            txt = fh.read()
        cn = sum(1 for ch in txt if '\u4e00' <= ch <= '\u9fff')
        blocks = split_blocks(clean_text(txt))
        items, issues = build_items(blocks)
        nums = [it['n'] for it in items]
        missing = [i for i in range(1, 76) if i not in nums]
        bad_opt = [it['n'] for it in items if len(it['options']) != 4]
        bad_stem = [it['n'] for it in items if len(it['stem'].strip()) < 8]
        empty_ans = [it['n'] for it in items if not it['answer']]
        year, sess, month = meta_from_name(name)
        slug = f'am-{year}-{month}'
        ok = (year and len(items) == 75 and not bad_opt and not empty_ans and not bad_stem
              and len(nums) == len(set(nums)) and len(missing) == 0)
        reason = ''
        if not year:
            reason = '文件名无法判定年份/卷别'
        elif len(items) != 75:
            reason = f'解析出 {len(items)} 题（需 75）'
        elif missing:
            reason = '缺题号 ' + ','.join(map(str, missing))
        elif empty_ans:
            reason = '空答案 ' + ','.join(map(str, empty_ans))
        elif bad_stem:
            reason = '题干为空/过短：' + ','.join(map(str, bad_stem))
            if bad_opt:
                reason += '；同时选项数≠4：' + ','.join(map(str, bad_opt))
        elif bad_opt:
            reason = '选项数≠4：' + ','.join(map(str, bad_opt))
        elif cn < 1500:
            reason = f'汉字仅 {cn}，疑扫描件'
            ok = False
        if ok:
            payload = {
                'slug': slug,
                'year': year,
                'session': sess,
                'title': f'{year}年{month}月 网络工程师 上午卷（综合知识）真题',
                'source': name.replace('.txt', '.pdf'),
                'count': 75,
                'questions': items,
            }
            with open(os.path.join(OUT, slug + '.json'), 'w', encoding='utf-8') as fh:
                json.dump(payload, fh, ensure_ascii=False, indent=1)
        with open(os.path.join(DEBUG, slug + '.json'), 'w', encoding='utf-8') as fh:
            json.dump({'name': name, 'items': items, 'issues': issues, 'missing': missing}, fh, ensure_ascii=False, indent=1)
        rows.append({'name': name, 'year': year, 'sess': sess, 'cn': cn, 'count': len(items),
                     'missing': missing, 'bad': bad_opt, 'empty': empty_ans, 'src': answer_source(txt),
                     'ok': bool(ok), 'reason': reason, 'issues': issues, 'slug': slug})
        print(f'{slug} 汉字={cn} 题={len(items)} 缺={missing} 非4选项={bad_opt} 空答={empty_ans} -> {"入库" if ok else reason}')

    lines = ['# 软考网络工程师 上午卷真题 PDF 机械解析报告', '',
             '| 文件名 | 年份/卷别 | 汉字数 | 题数 | 缺失题号 | 答案来源 | 结论 |',
             '| --- | --- | ---: | ---: | --- | --- | --- |']
    for r in rows:
        miss = ','.join(map(str, r['missing'])) if r['missing'] else '无'
        verdict = '入库' if r['ok'] else '跳过：' + r['reason']
        lines.append(f"| {r['name']} | {r['year']}年{r['sess']}半年 | {r['cn']} | {r['count']} | {miss} | {r['src']} | {verdict} |")
    okc = sum(1 for r in rows if r['ok'])
    lines.append('')
    lines.append(f'汇总：入库 {okc} 份、跳过 {len(rows) - okc} 份。')
    with open(REPORT, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')


if __name__ == '__main__':
    main()
