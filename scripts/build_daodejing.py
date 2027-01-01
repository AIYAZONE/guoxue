#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""组装《道德经》data.json：从 daodejing/src/ 的分章源文件合并。

源文件布局：
  daodejing/src/meta.json    书级 { key, meta, vars }
  daodejing/src/ch-NN.json   每章 { n, chapter:{...}, anshen:"…", shengq:["…"] }
  daodejing/src/study.html   研读页源（复制到 daodejing/study.html）

输出：
  daodejing/data.json
  daodejing/study.html

用法: python3 scripts/build_daodejing.py [--partial]
  --partial  允许缺章（仅校验重复/越界），用于分批撰写期间的本地冒烟
"""
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / 'daodejing' / 'src'
OUT = REPO / 'daodejing'
EXPECT_TOTAL = 81


def main():
    partial = '--partial' in sys.argv[1:]
    meta_path = SRC / 'meta.json'
    if not meta_path.exists():
        sys.exit(f'[FAIL] 缺少 {meta_path}')

    head = json.loads(meta_path.read_text(encoding='utf-8'))
    key = head['key']

    ch_files = sorted(SRC.glob('ch-*.json'))
    if not ch_files:
        sys.exit(f'[FAIL] {SRC} 下没有 ch-*.json')

    chapters = []
    anshen = []
    shengq = {}
    errs = []

    for f in ch_files:
        try:
            rec = json.loads(f.read_text(encoding='utf-8'))
        except Exception as e:
            errs.append(f'{f.name} 解析失败：{e}')
            continue
        n = int(rec.get('n') or 0)
        ch = rec.get('chapter')
        if not ch:
            errs.append(f'{f.name} 缺 chapter')
            continue
        if int(ch.get('n') or 0) != n:
            errs.append(f'{f.name} 章号不一致（{n} vs {ch.get("n")}）')
        chapters.append(ch)
        anshen.append(rec.get('anshen') or '')
        shengq[str(n)] = rec.get('shengq') or []

    chapters.sort(key=lambda c: int(c.get('n') or 0))
    nums = [int(c.get('n') or 0) for c in chapters]
    dup = sorted({x for x in nums if nums.count(x) > 1})
    if dup:
        errs.append(f'章号重复：{dup}')
    missing = sorted(set(range(1, EXPECT_TOTAL + 1)) - set(nums))
    if missing and not partial:
        errs.append(f'缺章：{missing}')
    extra = sorted(set(nums) - set(range(1, EXPECT_TOTAL + 1)))
    if extra:
        errs.append(f'越界章号：{extra}')

    if errs:
        print(f'[FAIL] 组装前校验未通过（{len(errs)} 项）：')
        for e in errs[:30]:
            print('   -', e)
        sys.exit(1)

    if missing:
        print(f'[warn] 分批模式：尚缺 {len(missing)} 章（{missing[0]}–{missing[-1]}）')

    data = {
        'key': key,
        'meta': head['meta'],
        'vars': head.get('vars') or {},
        'anshen': anshen,
        'shengq': shengq,
        'chapters': chapters,
        'extra': {},
    }
    out_path = OUT / 'data.json'
    out_path.write_text(
        json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')

    study_src = SRC / 'study.html'
    if study_src.exists():
        (OUT / 'study.html').write_text(
            study_src.read_text(encoding='utf-8'), encoding='utf-8')

    size_kb = out_path.stat().st_size / 1024
    print(f'[ok] {key}: {len(chapters)} 章 -> data.json {size_kb:.1f}KB')


if __name__ == '__main__':
    main()
