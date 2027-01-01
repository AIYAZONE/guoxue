#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成首页轻量金句池与各书目录清单 / 单章分片（保留原 data.json 不动）。

输出：
  - /daily-pool.json
  - /<book>/manifest.json
  - /<book>/chapters/ch-<n>.json

用法: python3 scripts/build_shards.py
"""
import html as html_mod
import json
import math
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
ORDER = ['daxue', 'zhongyong', 'zhixue', 'sushu', 'changduanjing', 'bingjian', 'daodejing']


def strip_html(raw: str) -> str:
    txt = re.sub(r'<rt>[\s\S]*?</rt>', '', str(raw or ''), flags=re.IGNORECASE)
    txt = re.sub(r'<[^>]+>', '', txt)
    txt = html_mod.unescape(txt)
    return re.sub(r'\s+', ' ', txt).strip()


def first_sentence(raw: str) -> str:
    t = strip_html(raw)
    if not t:
        return ''
    if len(t) <= 58:
        return t
    m = re.match(r'^.{16,64}?[。！？；]', t)
    return m.group(0) if m else (t[:56].rstrip() + '…')


def short_intro(raw: str) -> str:
    txt = strip_html(raw)
    if not txt:
        return ''
    return (txt[:114].rstrip() + '…') if len(txt) > 116 else txt


def chapter_char_count(ch: dict) -> int:
    total = 0
    for p in ch.get('paras') or []:
        clean = re.sub(r'\s+', '', strip_html(p))
        total += len(clean)
    return total


def estimate_read_minutes(char_count: int) -> int:
    # 沉浸深读节奏估算（保留内部数值供兼容使用，前端展示改用中文节奏标注）
    if char_count <= 0:
        return 5
    return max(5, int(math.ceil(char_count / 65.0)))


CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']


def cn_count(n: int) -> str:
    if n == 2:
        return '两'
    if 0 <= n <= 10:
        return CN_DIGITS[n]
    if n < 20:
        return '十' + (CN_DIGITS[n - 10] if n > 10 else '')
    if n < 100:
        tens, ones = divmod(n, 10)
        return CN_DIGITS[tens] + '十' + (CN_DIGITS[ones] if ones else '')
    return str(n)


def reading_rhythm(para_count: int, char_count: int) -> str:
    p = max(1, int(para_count or 0))
    if p <= 2 and char_count < 160:
        return f'宜静读 · 细品{cn_count(p)}段'
    if p <= 5 and char_count < 420:
        return f'宜慢读 · 细品{cn_count(p)}段'
    return f'宜分节深读 · 共{cn_count(p)}段'


def main():
    book_dirs = [d for d in REPO.iterdir() if d.is_dir() and (d / 'data.json').exists()]
    book_dirs.sort(key=lambda d: ORDER.index(d.name) if d.name in ORDER else 99)

    intros = {}
    daily_groups = []
    total_shards = 0
    total_raw_bytes = 0
    total_manifest_bytes = 0

    for d in book_dirs:
        dj = d / 'data.json'
        raw_size = dj.stat().st_size
        total_raw_bytes += raw_size
        book = json.loads(dj.read_text(encoding='utf-8'))
        key = book['key']
        meta = book.get('meta') or {}
        chapters = book.get('chapters') or []
        anshen = book.get('anshen') if isinstance(book.get('anshen'), list) else []

        intro_txt = short_intro(meta.get('intro') or meta.get('subtitle') or '')
        if intro_txt:
            intros[key] = intro_txt

        # 1) 每日金句候选：每本书按均匀步长抽取最多 6 章真实首句
        group = []
        picks = min(6, len(chapters))
        if picks > 0:
            step = max(1, len(chapters) // picks)
            used = set()
            for i in range(picks):
                ci = (i * step) % len(chapters)
                if ci in used:
                    continue
                used.add(ci)
                ch = chapters[ci]
                paras = ch.get('paras') or []
                q = first_sentence(paras[0]) if paras else ''
                if not q:
                    continue
                note = anshen[ci] if ci < len(anshen) else (anshen[i] if i < len(anshen) else '')
                r_obj = ch.get('reading') or {}
                r_paras = r_obj.get('paragraphs') or []
                rp0 = r_paras[0] if r_paras and isinstance(r_paras[0], dict) else {}
                yi_list = (ch.get('panels') or {}).get('yi') or []
                yi0 = yi_list[0].get('tr', '') if yi_list and isinstance(yi_list[0], dict) else ''
                tr_txt = strip_html(rp0.get('translation') or yi0 or '')
                if len(tr_txt) > 160:
                    m_tr = re.match(r'^.{40,156}?[。！？；]', tr_txt)
                    tr_txt = m_tr.group(0) if m_tr else (tr_txt[:154].rstrip() + '…')
                dao_list = (ch.get('panels') or {}).get('dao') or []
                guide_ol = (r_obj.get('guide') or {}).get('oneLine') or ''
                ins_txt = strip_html(rp0.get('insight') or guide_ol or (dao_list[0] if dao_list else '') or '')
                if len(ins_txt) > 150:
                    m_ins = re.match(r'^.{36,146}?[。！？；]', ins_txt)
                    ins_txt = m_ins.group(0) if m_ins else (ins_txt[:144].rstrip() + '…')
                group.append({
                    'bookKey': key,
                    'bookName': meta.get('book') or key,
                    'favchar': meta.get('favchar') or '',
                    'seal': ch.get('seal') or meta.get('favchar') or '',
                    'chapterN': ch.get('n') or (ci + 1),
                    'chapterLabel': ch.get('label') or ch.get('title') or f'第 {ci + 1} 章',
                    'paraIndex': 0,
                    'quote': q,
                    'note': note or '',
                    'translation': tr_txt,
                    'insight': ins_txt,
                    'readMinutes': estimate_read_minutes(chapter_char_count(ch)),
                    'rhythm': reading_rhythm(len(paras), chapter_char_count(ch)),
                })
        daily_groups.append(group)

        # 2) 单章分片 + 目录清单
        ch_dir = d / 'chapters'
        ch_dir.mkdir(exist_ok=True)
        # 清理可能残留的旧分片编号
        valid_names = set()
        stubs = []
        max_shard = 0
        min_shard = 10**9

        for idx, ch in enumerate(chapters):
            n = int(ch.get('n') or (idx + 1))
            fname = f'ch-{n}.json'
            valid_names.add(fname)
            ch_text = json.dumps(ch, ensure_ascii=False, separators=(',', ':'))
            ch_path = ch_dir / fname
            ch_path.write_text(ch_text, encoding='utf-8')
            sz = len(ch_text.encode('utf-8'))
            max_shard = max(max_shard, sz)
            min_shard = min(min_shard, sz)
            total_shards += 1

            chars = chapter_char_count(ch)
            guide = ((ch.get('reading') or {}).get('guide') or {})
            dao_list = (ch.get('panels') or {}).get('dao') or []
            guide_line = strip_html(guide.get('oneLine') or (dao_list[0] if dao_list else ''))
            if len(guide_line) > 120:
                guide_line = guide_line[:118].rstrip() + '…'

            stubs.append({
                'id': ch.get('id') or f'ch-{n}',
                'n': n,
                'title': ch.get('title') or ch.get('label') or '',
                'label': ch.get('label') or ch.get('title') or f'第{n}章',
                'seal': ch.get('seal') or '',
                'paras': [],
                'panels': {},
                'charCount': chars,
                'readMinutes': estimate_read_minutes(chars),
                'rhythm': reading_rhythm(len(ch.get('paras') or []), chars),
                'guideOneLine': guide_line,
                'hasZhu': bool((ch.get('panels') or {}).get('zhu')),
                'paraCount': len(ch.get('paras') or []),
                '_stub': True,
            })

        for stale in ch_dir.glob('ch-*.json'):
            if stale.name not in valid_names:
                stale.unlink()

        manifest = {
            'key': key,
            'sharded': True,
            'meta': meta,
            'vars': book.get('vars') or {},
            'anshen': anshen,
            'shengq': book.get('shengq') or {},
            'chapters': stubs,
            'extra': book.get('extra') or {},
        }
        m_text = json.dumps(manifest, ensure_ascii=False, separators=(',', ':'))
        (d / 'manifest.json').write_text(m_text, encoding='utf-8')
        m_size = len(m_text.encode('utf-8'))
        total_manifest_bytes += m_size

        print(
            f'[ok] {key}: data={raw_size/1024:.1f}KB -> '
            f'manifest={m_size/1024:.1f}KB, '
            f'{len(chapters)} shards ({min_shard/1024:.1f}-{max_shard/1024:.1f}KB)'
        )

    # 交错拼接每日金句池，保证连续点击「换一则」跨书轮换
    entries = []
    max_len = max((len(g) for g in daily_groups), default=0)
    for i in range(max_len):
        for g in daily_groups:
            if i < len(g):
                entries.append(g[i])

    pool = {
        'v': 1,
        'intros': intros,
        'entries': entries,
    }
    pool_text = json.dumps(pool, ensure_ascii=False, separators=(',', ':'))
    (REPO / 'daily-pool.json').write_text(pool_text, encoding='utf-8')
    pool_size = len(pool_text.encode('utf-8'))

    print(
        f'[ok] daily-pool.json: {len(entries)} entries, {pool_size/1024:.1f}KB '
        f'(vs 6 full data.json = {total_raw_bytes/1024:.1f}KB, '
        f'{total_raw_bytes/max(pool_size,1):.0f}x smaller)'
    )
    print(f'[ok] total shards: {total_shards}, total manifests: {total_manifest_bytes/1024:.1f}KB')


if __name__ == '__main__':
    main()
