#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""合并译文 patch 到 changduanjing/data.json。

patch 约定：
  - 存放目录：scripts/.gen_translations/patches/*.json
  - 每份 patch 格式：{"n": 章号, "start": 起始段落下标(默认0), "translations": [...]}
  - start + len(translations) <= 该章 paras 数量
合并规则：
  - 将 translations[i] 写入 reading.translations[start+i]
  - 同步写入 reading.paragraphs[start+i]["translation"]
  - 幂等：重复执行只覆盖对应下标，不累积

用法：
  python3 scripts/apply_translations.py            # 应用全部 patch
  python3 scripts/apply_translations.py --check    # 仅报告覆盖情况，不写回
"""
import argparse
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / 'changduanjing' / 'data.json'
PATCH_DIR = REPO / 'scripts' / '.gen_translations' / 'patches'


def load_data():
    return json.loads(DATA.read_text(encoding='utf-8'))


def iter_patches():
    if not PATCH_DIR.exists():
        return
    for f in sorted(PATCH_DIR.glob('*.json')):
        try:
            p = json.loads(f.read_text(encoding='utf-8'))
        except json.JSONDecodeError as e:
            print(f'[ERR] {f.name} JSON 解析失败: {e}')
            sys.exit(1)
        yield f.name, p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='只检查覆盖，不写回')
    args = ap.parse_args()

    book = load_data()
    chapters = book['chapters']
    by_n = {int(c.get('n')): c for c in chapters}

    covered = {}   # n -> set(covered indices)
    applied = 0
    for fname, p in iter_patches():
        n = int(p.get('n'))
        start = int(p.get('start') or 0)
        trs = p.get('translations') or []
        c = by_n.get(n)
        if not c:
            print(f'[ERR] {fname} 章 {n} 不存在')
            sys.exit(1)
        nparas = len(c.get('paras') or [])
        if start < 0 or start + len(trs) > nparas:
            print(f'[ERR] {fname} 范围越界: start={start} len={len(trs)} paras={nparas}')
            sys.exit(1)
        if not all(isinstance(t, str) and t.strip() for t in trs):
            print(f'[ERR] {fname} 存在空译文')
            sys.exit(1)
        covered.setdefault(n, set()).update(range(start, start + len(trs)))
        if not args.check:
            r = c['reading']
            r.setdefault('translations', [''] * nparas)
            r.setdefault('paragraphs', [{} for _ in range(nparas)])
            for i, t in enumerate(trs):
                r['translations'][start + i] = t
                r['paragraphs'][start + i]['translation'] = t
            applied += len(trs)

    # 覆盖率报告
    missing = []
    for n, c in by_n.items():
        nparas = len(c.get('paras') or [])
        cov = covered.get(n, set())
        if len(cov) != nparas:
            miss = sorted(set(range(nparas)) - cov)
            missing.append((n, len(miss), miss[:5]))
    if missing:
        print('[COVERAGE FAIL] 以下章节未全覆盖:')
        for n, k, ex in missing:
            print(f'   ch-{n} 缺 {k} 段，示例下标 {ex}')
    else:
        print(f'[COVERAGE OK] 全部 {len(by_n)} 章覆盖完整')

    if args.check:
        return

    if missing:
        print('[ABORT] 存在未覆盖段落，未写回。')
        sys.exit(1)

    DATA.write_text(json.dumps(book, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'[OK] 已应用 {applied} 段译文 -> {DATA.name}')


if __name__ == '__main__':
    main()