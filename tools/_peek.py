"""临时查看脚本：打印 txt 中某个关键字的上下文（可删）"""
import sys
import os

ROOT = r'D:\deepseek\zhixue\var\pdf'
name, key = sys.argv[1], sys.argv[2]
before = int(sys.argv[3]) if len(sys.argv) > 3 else 800
after = int(sys.argv[4]) if len(sys.argv) > 4 else 1200
pat = sys.argv[5] if len(sys.argv) > 5 else None

with open(os.path.join(ROOT, name), encoding='utf-8') as fh:
    t = fh.read()
i = t.find(key, int(pat) if pat else 0)
print(f'LEN={len(t)} idx={i}')
if i < 0:
    sys.exit(0)
print(t[max(0, i - before): i + after])
