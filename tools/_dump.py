"""临时调试：打印指定 txt 的块结构，自行写 UTF-8 文件（可删）

用法：python tools/_dump.py <输出路径> <txt名>[:块号,块号|tail:N] ...
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import parse_am as P

out_path = sys.argv[1]
specs = sys.argv[2:]
buf = []
for spec in specs:
    name, _, sel = spec.partition(':')
    with open(os.path.join(P.ROOT, name), encoding='utf-8') as fh:
        lines = P.clean_text(fh.read())
    blocks = P.split_blocks(lines)
    if sel.startswith('tail:'):
        chosen = blocks[-int(sel[5:]):]
    elif sel:
        want = set(int(x) for x in sel.split(',') if x)
        chosen = [b for b in blocks if b['num'] in want or b['end'] in want]
    else:
        chosen = blocks
    buf.append(f'##### {name} blocks={len(blocks)} selected={len(chosen)}')
    for b in chosen:
        p = P.parse_block(b)
        gs = ['/'.join(t[0] for t in g) + f'({len(g)})' for g in p['groups']]
        buf.append(f"--- block {b['num']}-{b['end']} groups={len(p['groups'])} {gs} answers={p['answers']}")
        buf.append('STEM: ' + p['stem'][:220])
        for g in p['groups'][:6]:
            buf.append('  G: ' + ' | '.join(f'{a}={t[:40]}' for a, t in g))
with open(out_path, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(buf))
print('wrote', out_path, len(buf), 'lines')
