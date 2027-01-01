#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""逐章校验《道德经》源文件 daodejing/src/ch-*.json（不组装 data.json）。

供分批撰写期间自检；全量校验仍以 scripts/validate.py 为准。
用法:
  python3 scripts/check_daodejing.py                 # 校验 src 下全部 ch-*.json
  python3 scripts/check_daodejing.py ch-02.json ...  # 只校验指定文件
"""
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / 'daodejing' / 'src'
META = json.loads((SRC / 'meta.json').read_text(encoding='utf-8'))['meta']
DD_LABELS = META.get('requiredDeepDiveLabels', [])


def check(path: Path):
    errs = []
    try:
        rec = json.loads(path.read_text(encoding='utf-8'))
    except Exception as e:
        return [f'解析失败：{e}']

    n = rec.get('n')
    ch = rec.get('chapter') or {}
    if not isinstance(n, int):
        errs.append('顶层缺 n（整数）')
        n = ch.get('n') if isinstance(ch.get('n'), int) else None
    if n is not None:
        if ch.get('n') != n:
            errs.append(f'章号不一致 {n} vs {ch.get("n")}')
        if ch.get('id') != f'ch-{n}':
            errs.append(f'id 应为 ch-{n}（不是 ch-0{n} 之类）')
    for f in ('title', 'label', 'seal'):
        if not ch.get(f):
            errs.append(f'chapter 缺 {f}')
    paras = ch.get('paras') or []
    if not paras:
        errs.append('缺原文段落 paras')

    tabs = {t.get('id') for t in (ch.get('tabs') or [])}
    pan = ch.get('panels') or {}
    if not pan.get('yi'):
        errs.append('缺译文 panels.yi')
    if 'chuan' in tabs and not (pan.get('chuan') or {}).get('paras'):
        errs.append('chuan 为空但存在 tab')
    if 'sheng' in tabs and not pan.get('sheng'):
        errs.append('sheng 为空但存在 tab')

    reading = ch.get('reading') or {}
    if not reading:
        errs.append('缺 reading 伴读结构')
    else:
        for k in ('guide', 'paragraphs', 'deepDive',
                  'commentaries', 'practice', 'resonance'):
            if k not in reading:
                errs.append(f'伴读结构缺 {k}')
        tr = reading.get('translations') or []
        if len(tr) != len(paras):
            errs.append(f'translations {len(tr)} != paras {len(paras)}')
        nt = reading.get('notes') or []
        if len(nt) != len(paras):
            errs.append(f'notes {len(nt)} != paras {len(paras)}')

        g = reading.get('guide') or {}
        if not g.get('oneLine'):
            errs.append('guide 缺 oneLine')
        if not g.get('map'):
            errs.append('guide 缺 map')
        for a in g.get('anchors') or []:
            if not isinstance(a, int) or a < 0 or a >= len(paras):
                errs.append('guide 锚点越界')

        ps = reading.get('paragraphs') or []
        if len(ps) != len(paras):
            errs.append(f'paragraphs {len(ps)} != paras {len(paras)}')
        for i, p in enumerate(ps):
            if not p.get('translation'):
                errs.append(f'第{i + 1}段缺 translation')
            for ref in p.get('refs') or []:
                if not ref.get('label') or not ref.get('href'):
                    errs.append(f'第{i + 1}段互参缺 label/href')

        secs = (reading.get('deepDive') or {}).get('sections') or []
        if not secs:
            errs.append('deepDive 无 sections')
        titles = []
        for s in secs:
            if not s.get('title') or not s.get('paras'):
                errs.append('deepDive 某节缺 title/paras')
            titles.append(s.get('title') or '')
            if s.get('para') is not None and not (0 <= s['para'] < len(paras)):
                errs.append('deepDive 段落锚点越界')
        for lbl in DD_LABELS:
            if not any(t.startswith(lbl) for t in titles):
                errs.append(f'deepDive 缺「{lbl}」小节')

        for topic in reading.get('commentaries') or []:
            if not topic.get('title') or not topic.get('intro') or not topic.get('voices'):
                errs.append('注家异说缺 title/intro/voices')
            if topic.get('para') is not None and not (0 <= topic['para'] < len(paras)):
                errs.append('注家异说段落锚点越界')
            for v in topic.get('voices') or []:
                if not all(v.get(k) for k in ('author', 'quote', 'source', 'explanation')):
                    errs.append('注家引文缺 author/quote/source/explanation')
                if not str(v.get('url', '')).startswith('https://'):
                    errs.append('注家引文 url 非 https://')

        pr = reading.get('practice') or []
        if not pr:
            errs.append('省察问题 practice 为空')
        for p in pr:
            if not p.get('question'):
                errs.append('省察问题缺 question')
            if p.get('para') is not None and not (0 <= p['para'] < len(paras)):
                errs.append('省察问题段落锚点越界')

        rz = reading.get('resonance') or []
        if not rz:
            errs.append('现代处境 resonance 为空')
        for x in rz:
            if not x.get('title') or not x.get('scene'):
                errs.append('现代处境卡缺 title/scene')

    if not rec.get('anshen'):
        errs.append('缺放心签 anshen')
    sq = rec.get('shengq') or []
    if len(sq) != len(pan.get('sheng') or []):
        errs.append(f'shengq {len(sq)} != panels.sheng {len(pan.get("sheng") or [])}')
    return errs


def main():
    args = sys.argv[1:]
    files = [SRC / f for f in args] if args else sorted(SRC.glob('ch-*.json'))
    if not files:
        print('[FAIL] 没有可校验的文件')
        sys.exit(1)
    fail = 0
    for f in files:
        if not f.exists():
            print(f'[FAIL] {f.name}: 文件不存在')
            fail += 1
            continue
        errs = check(f)
        if errs:
            fail += 1
            print(f'[FAIL] {f.name}: {len(errs)} 项')
            for e in errs[:20]:
                print('   -', e)
        else:
            print(f'[ok] {f.name}')
    print(f'-- {len(files) - fail}/{len(files)} ok')
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
