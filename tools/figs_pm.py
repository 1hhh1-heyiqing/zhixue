# -*- coding: utf-8 -*-
"""工具脚本：从下午卷 PDF 里裁切案例配图（真实原图），产出 assets/figs/pm/<slug>-c<n>.png

思路：
  1) 用 JSON 里每道案例的首行标题（如「试题一（共 20 分）」）到 PDF 各页文本里定位，
     得到该案例占用的页范围；
  2) 在这些页上收集两类图形证据：
     - 位图对象 page.get_images()（老卷子的拓扑图基本都是贴图）
     - 矢量绘画 page.get_drawings()，按纵向邻近聚类，剔除页眉细线与纯表格线框
  3) 取面积最大的合格区域裁切，按 180dpi 渲染成 PNG；
  4) 一个图都没找到时，按题干是否提到「如图 N-N」判定 needs_figure。
输出 var/real/pm-figs.json 供 tools/parse_pm.cjs 回填 JSON。
"""
import os, re, json, sys
import pymupdf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'lib', 'data', 'real', 'pm')
PDFD = os.path.join(ROOT, 'var', 'pdf', 'pm')
FIGD = os.path.join(ROOT, 'assets', 'figs', 'pm')
OVER = os.path.join(ROOT, 'var', 'real', 'pm-figs.json')

CJK = re.compile(r'[\u4e00-\u9fff]')
def squash(s):
    return re.sub(r'\s+', '', s)

def page_texts(doc):
    out = []
    for p in doc:
        try:
            out.append(p.get_text() or '')
        except Exception:
            out.append('')
    return out

def find_pages(texts, key, start=0):
    """返回 key（去空白后）首次出现的页号（0 起），找不到返回 -1"""
    k = squash(key)
    if not k:
        return -1
    for i in range(start, len(texts)):
        if k[:24] in squash(texts[i]):
            return i
    # 退化：只匹配前 8 个字
    for i in range(start, len(texts)):
        if k[:8] in squash(texts[i]):
            return i
    return -1

def clusters(rects, gap=16):
    """把矢量块按纵向邻近合并成候选图区"""
    if not rects:
        return []
    rs = sorted(rects, key=lambda r: (r.y0, r.x0))
    out = [pymupdf.Rect(rs[0])]
    for r in rs[1:]:
        last = out[-1]
        # 与当前簇在纵向上重叠或间距很小，且横向有交集 → 并入
        if r.y0 <= last.y1 + gap and not (r.x1 < last.x0 - 20 or r.x0 > last.x1 + 20):
            last |= r
        else:
            out.append(pymupdf.Rect(r))
    return out

def candidates(page):
    """返回该页所有候选图区 [(rect, 来源)]"""
    cand = []
    pw, ph = page.rect.width, page.rect.height
    for im in page.get_images(full=True):
        xref = im[0]
        try:
            rects = page.get_image_rects(xref)
        except Exception:
            continue
        for r in rects:
            if r.width < 90 or r.height < 60:
                continue
            if r.y1 < 105 and r.height < 90:   # 页眉装饰
                continue
            cand.append((pymupdf.Rect(r), 'image'))
    drs = []
    for d in page.get_drawings():
        r = d['rect']
        if r.width > 515 and r.height < 5:     # 页眉横线/分隔线
            continue
        if r.height < 3 or r.width < 3:
            continue
        drs.append(r)
    for c in clusters(drs):
        if c.width < 90 or c.height < 50:
            continue
        # 覆盖整页宽且很高的块多半是表格框或页面底纹，交给文本密度判据过滤
        cand.append((c, 'draw'))
    return cand

def text_ratio(page, rect):
    """图区内的文字字数（表格文字多、拓扑图文字少）"""
    try:
        t = page.get_text('text', clip=rect) or ''
    except Exception:
        return 0, 0
    return len(squash(t)), len(t)

def pick(page, rects_used):
    best = None
    for rect, kind in candidates(page):
        if rect.y1 < 105:
            continue
        area = rect.width * rect.height
        if area < 6000:
            continue
        n_chars, _ = text_ratio(page, rect)
        density = n_chars / max(area / 1000.0, 1.0)   # 每 1000 平方磅的字数
        # 表格：文字密度高（>12 字/千磅²）且占满页宽
        if density > 12 and rect.width > page.rect.width * 0.8:
            continue
        score = area * (1.0 if kind == 'image' else 0.8)
        if best is None or score > best[0]:
            best = (score, rect, kind)
    return best

def main():
    os.makedirs(FIGD, exist_ok=True)
    os.makedirs(os.path.dirname(OVER), exist_ok=True)
    overlay = {}
    report = []
    for name in sorted(os.listdir(DATA)):
        if not name.endswith('.json'):
            continue
        one = json.load(open(os.path.join(DATA, name), encoding='utf-8'))
        pdf = os.path.join(PDFD, one['source'])
        if not os.path.exists(pdf):
            report.append(f"- {one['slug']}：找不到 PDF {one['source']}")
            continue
        doc = pymupdf.open(pdf)
        texts = page_texts(doc)
        # 每个案例的首行标题 → 起始页
        starts = []
        cursor = 0
        for c in one['cases']:
            head = (c['stem'].split('\n') or [''])[0]
            pg = find_pages(texts, head, cursor)
            if pg < 0:
                pg = find_pages(texts, '试题' + '一二三四五'[c['n'] - 1], cursor)
            starts.append(pg if pg >= 0 else cursor)
            cursor = max(cursor, starts[-1])
        entry = {}
        for k, c in enumerate(one['cases']):
            p0 = starts[k]
            p1 = starts[k + 1] - 1 if k + 1 < len(starts) and starts[k + 1] >= p0 else len(doc) - 1
            best = None
            for pi in range(max(0, p0), min(p1, len(doc) - 1) + 1):
                b = pick(doc[pi], None)
                if b and (best is None or b[0] > best[0]):
                    best = (b[0], b[1], b[2], pi)
            slug_case = f"{one['slug']}-c{c['n']}"
            mentions = bool(re.search(r'如图|图\s*\d+\s*[-－]\s*\d+|下图|拓扑', c['stem']))
            if best:
                _, rect, kind, pi = best
                rect = pymupdf.Rect(rect.x0 - 10, rect.y0 - 10, rect.x1 + 10, rect.y1 + 10)
                rect &= doc[pi].rect
                pix = doc[pi].get_pixmap(dpi=180, clip=rect)
                dst = os.path.join(FIGD, slug_case + '.png')
                pix.save(dst)
                entry[str(c['n'])] = {
                    'figure': f"/assets/figs/pm/{slug_case}.png",
                    'figure_kind': '原图',
                    'needs_figure': False,
                    'page': pi + 1,
                }
                report.append(f"- {slug_case}：原图（第 {pi+1} 页，{kind}，{pix.width}x{pix.height}px）")
            elif mentions:
                entry[str(c['n'])] = {'figure': '', 'figure_kind': '', 'needs_figure': True}
                report.append(f"- {slug_case}：未裁出图，题干确实提到图 → 标记需看图")
            else:
                entry[str(c['n'])] = {'figure': '', 'figure_kind': '', 'needs_figure': False}
                report.append(f"- {slug_case}：该案例无图")
        overlay[one['slug']] = entry
        doc.close()
    json.dump(overlay, open(OVER, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('\n'.join(report))
    print('---- 合计：', sum(1 for k in overlay for v in overlay[k].values() if v['figure']), '张原图')

if __name__ == '__main__':
    main()
