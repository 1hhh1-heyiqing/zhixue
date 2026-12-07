"""工具脚本：把 PDF 的文本层抽成 txt（用于真题入库前的机械解析）

用法：python tools/pdf_text.py <pdf目录> [文件名关键字]
输出：<pdf目录>/<同名>.txt
"""
import sys
import os
from pypdf import PdfReader

def dump(pdf_path):
    reader = PdfReader(pdf_path)
    chunks = []
    for i, page in enumerate(reader.pages, 1):
        try:
            txt = page.extract_text() or ''
        except Exception as exc:  # 个别损坏页跳过，不让整份失败
            txt = f'[[第{i}页抽取失败: {exc}]]'
        chunks.append(f'\n===== PAGE {i} =====\n' + txt)
    return ''.join(chunks)

def main():
    root = sys.argv[1]
    keys = sys.argv[2:]
    for name in sorted(os.listdir(root)):
        if not name.lower().endswith('.pdf'):
            continue
        if keys and not any(k in name for k in keys):
            continue
        src = os.path.join(root, name)
        dst = os.path.join(root, name[:-4] + '.txt')
        text = dump(src)
        with open(dst, 'w', encoding='utf-8') as fh:
            fh.write(text)
        cn = sum(1 for ch in text if '\u4e00' <= ch <= '\u9fff')
        print(f'{name} -> {len(text)} 字符，汉字 {cn}')

if __name__ == '__main__':
    main()
