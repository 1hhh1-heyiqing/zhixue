"""打印某份试卷某个块的原始行与解析结果：python tools/_blk.py <txt关键字> <块号> [行数]"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import parse_am as P

kw, num = sys.argv[1], int(sys.argv[2])
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 40
names = [n for n in sorted(os.listdir(P.ROOT)) if n.endswith('.txt') and '上午' in n
         and '答案详解' not in n and kw in n]
for name in names:
    txt = open(os.path.join(P.ROOT, name), encoding='utf-8').read()
    blocks = P.split_blocks(P.clean_text(txt))
    for b in blocks:
        if b['num'] == num:
            print('==', name, 'block', num, 'end', b['end'])
            for ln in b['lines'][:limit]:
                print('  |', ln)
            p = P.parse_block(b)
            print('  stem:', p['stem'][:120])
            print('  groups:', [[t[1][:30] for t in g] for g in p['groups']])
            print('  answers:', p['answers'], p['labeled'])
