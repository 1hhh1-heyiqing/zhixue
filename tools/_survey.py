"""临时统计脚本 v2：不删除答案行，按行分类统计（可删）"""
import re
import os

ROOT = r'D:\deepseek\zhixue\var\pdf'
NOISE = re.compile(r'查看解析|www\.cnitpm\.com|summer解析|===== PAGE \d+ =====')
ANS = re.compile(r'参考答案|参考答?案')


def main():
    names = [n for n in sorted(os.listdir(ROOT)) if n.endswith('.txt') and '上午' in n and '答案详解' not in n]
    for name in names:
        with open(os.path.join(ROOT, name), encoding='utf-8') as fh:
            txt = fh.read()
        lines = [ln for ln in txt.split('\n') if not NOISE.search(ln)]
        # 答案行：含"答案"且含至少一个 ABCD 字母
        ans_lines = []
        for ln in lines:
            if '答案' in ln or '【答案】' in ln:
                letters = re.findall(r'[A-Da-dＡ-Ｄ]', re.sub(r'答案|参考答案|信管网|最终|题库|为准|查看解析', '', ln))
                ans_lines.append(letters)
        total_letters = sum(len(a) for a in ans_lines)
        q_comma = len(re.findall(r'(?m)^(\d+)、', '\n'.join(lines)))
        q_dot = len(re.findall(r'(?m)^(\d+)\.', '\n'.join(lines)))
        q_di = len(re.findall(r'(?m)^第(\d+)题', '\n'.join(lines)))
        q_range = len(re.findall(r'(?m)^(\d+)-(\d+)、', '\n'.join(lines)))
        opt_first = len(re.findall(r'(?m)^\s*[Aａ][\.、．]', '\n'.join(lines)))
        grp = len(re.findall(r'（(\d+)）\s*[Aａ][\.、．]', '\n'.join(lines)))
        # 选项行一行多选项
        multi_opt = len([1 for ln in lines if len(re.findall(r'[A-Da-d][\.、．]', ln)) >= 3])
        print(f'{name}\n  blocks: q、={q_comma} q.={q_dot} 第N题={q_di} range={q_range} | ansLines={len(ans_lines)} letters={total_letters} | optA={opt_first} grp={grp} multiOpt={multi_opt}')


if __name__ == '__main__':
    main()
