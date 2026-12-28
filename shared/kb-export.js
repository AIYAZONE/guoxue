/* 国学经典共读 · 双链知识库导出（多文件 Obsidian 库 · zip 打包）
   纯前端零依赖：构建 笔记/母题/典籍/索引 多文件 Markdown，并打包为 STORE-only ZIP。
   暴露：window.GuoxueKbExport.buildVaultFiles(input) / downloadVaultZip(files, filename) */
(function () {
  'use strict';

  var ROOT = '国学共读知识库';

  // ------------------------------------------------------------ 通用工具 ----
  function sanitizeName(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u001f\\/:*?"<>|#^\[\]]/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 80) || '未命名';
  }

  function sanitizeTag(t) {
    return String(t == null ? '' : t)
      .replace(/[\u0000-\u001f#^\[\],]/g, '-')
      .replace(/\s+/g, '-')
      .replace(/\/{2,}/g, '/')
      .replace(/^[-/]+|[-/]+$/g, '') || 'tag';
  }

  function yamlScalar(v) {
    var s = String(v == null ? '' : v);
    if (/[:#\[\]{},&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s)) {
      return '"' + s.replace(/"/g, '\\"') + '"';
    }
    return s;
  }

  function oneLine(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  function quoteBlockLines(prefix, text) {
    return String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(function (ln) { return prefix + ln; });
  }

  function bookPageLink(bookName) {
    return '[[典籍/' + sanitizeName(bookName) + ']]';
  }
  function chapterPageLink(bookName, chN) {
    return '[[典籍/' + sanitizeName(bookName) + '-第' + chN + '章]]';
  }
  function themeLink(themeName) {
    return '[[母题/' + sanitizeName(themeName) + ']]';
  }

  // ------------------------------------------------------- 库文件构建 ----
  function buildVaultFiles(input) {
    input = input || {};
    var notes = Array.isArray(input.notes) ? input.notes : [];
    var shengList = Array.isArray(input.shengList) ? input.shengList : [];
    var reflects = input.reflects || {};
    var idx = input.crossIndex || {};
    var sampleOnly = !!input.sampleOnly;

    var conceptMap = {};
    var conceptByName = {};
    (idx.concepts || []).forEach(function (c) {
      if (c && c.id) conceptMap[c.id] = c;
      if (c && c.name) conceptByName[c.name] = c;
    });
    var passageConcepts = {};
    (idx.passages || []).forEach(function (p) { if (p && p.id) passageConcepts[p.id] = p.concepts || []; });

    var bookMeta = {};
    var themeMeta = {};
    var noteFiles = [];
    var usedPaths = {};

    function uniquePath(base, ext) {
      var p = base + ext;
      var n = 2;
      while (usedPaths[p]) { p = base + '-' + n + ext; n += 1; }
      usedPaths[p] = true;
      return p;
    }

    function ensureChapter(bookKey, bookName, chN, label) {
      if (!bookMeta[bookKey]) bookMeta[bookKey] = { name: bookName, chapters: {} };
      var meta = bookMeta[bookKey];
      if (bookName) meta.name = bookName;
      if (!meta.chapters[chN]) {
        meta.chapters[chN] = { n: chN, label: label || ('第' + chN + '章'), sheng: '', notes: [] };
      } else if (label && /^第\d+章$/.test(meta.chapters[chN].label)) {
        meta.chapters[chN].label = label;
      }
      return meta.chapters[chN];
    }

    // 一、逐条笔记 → 笔记文件，并聚合母题 / 章节
    notes.forEach(function (c) {
      var chN = c.chapterN;
      var label = c.chapterLabel || ('第' + chN + '章');
      var ch = ensureChapter(c.bookKey, c.bookName, chN, label);
      var pid = c.bookKey + ':' + c.chapterN + ':' + c.paraIndex;
      var matchedNames = (passageConcepts[pid] || []).map(function (id) {
        return (conceptMap[id] && conceptMap[id].name) || id;
      });

      var relPath = uniquePath('笔记/' + sanitizeName(c.bookName + '-第' + chN + '章-第' + ((c.paraIndex || 0) + 1) + '段'), '.md');
      var noteLink = '[[' + relPath.replace(/\.md$/, '') + ']]';
      var chapterLink = chapterPageLink(c.bookName, chN);
      var bookLink = bookPageLink(c.bookName);

      var lines = [];
      lines.push('---');
      lines.push('title: ' + yamlScalar('《' + c.bookName + '》' + label + ' 第' + ((c.paraIndex || 0) + 1) + '段'));
      lines.push('source: guoxue');
      lines.push('type: 笔记');
      lines.push('book: ' + yamlScalar(c.bookName));
      lines.push('chapter: ' + yamlScalar(label));
      var tagList = ['国学共读', '典籍/' + sanitizeTag(c.bookName)];
      matchedNames.forEach(function (n) { tagList.push('母题/' + sanitizeTag(n)); });
      (c.tags || []).forEach(function (t) { tagList.push(sanitizeTag(t)); });
      lines.push('tags: [' + tagList.map(yamlScalar).join(', ') + ']');
      if (c.createdAt) lines.push('created: ' + String(c.createdAt).slice(0, 10));
      lines.push('---');
      lines.push('');
      lines.push('# ' + chapterLink + ' · 第' + ((c.paraIndex || 0) + 1) + '段');
      lines.push('');
      lines.push('> [!quote] 原文 · ' + bookLink);
      quoteBlockLines('> ', c.quote).forEach(function (l) { lines.push(l); });
      lines.push('');
      lines.push('> [!note] 思考札记');
      quoteBlockLines('> ', c.note).forEach(function (l) { lines.push(l); });
      var refObj = reflects[pid];
      if (refObj && refObj.answer && String(refObj.answer).trim()) {
        lines.push('');
        lines.push('> [!question] 本段自省');
        quoteBlockLines('> ', String(refObj.answer).trim()).forEach(function (l) { lines.push(l); });
      }
      lines.push('');
      if (matchedNames.length) {
        lines.push('- 所属母题：' + matchedNames.map(function (n) { return themeLink(n); }).join(' · '));
      }
      if (c.tags && c.tags.length) {
        lines.push('- 标签：' + c.tags.map(function (t) { return '#' + sanitizeTag(t); }).join(' '));
      }
      if (c.compareRef) {
        lines.push('- 跨书互参：《' + c.compareRef.bookName + '》' + (c.compareRef.chapterLabel || ''));
      }
      if (c.createdAt) lines.push('- 记录日期：' + String(c.createdAt).slice(0, 10));
      lines.push('');
      lines.push('（返回）[[索引/典籍导航]] · [[索引/母题导航]]');

      noteFiles.push({ path: ROOT + '/' + relPath, content: lines.join('\n') });

      var snippet = oneLine(c.note).slice(0, 60);
      ch.notes.push({ link: noteLink, snippet: snippet });
      matchedNames.forEach(function (n) {
        if (!themeMeta[n]) themeMeta[n] = { desc: (conceptByName[n] || {}).desc || '', items: [] };
        themeMeta[n].items.push({
          link: noteLink,
          label: '《' + c.bookName + '》' + label,
          snippet: snippet,
        });
      });
    });

    // 二、章节省察手记
    shengList.forEach(function (s) {
      var chN = parseInt(s.chN, 10);
      if (!isFinite(chN)) chN = s.chN;
      var ch = ensureChapter(s.bookKey, s.bookName, chN, '第' + chN + '章');
      var text = String(s.text || '').trim();
      if (text) ch.sheng = ch.sheng ? ch.sheng + '\n\n' + text : text;
    });

    // 三、母题文件
    var themeFiles = [];
    Object.keys(themeMeta).sort(function (a, b) { return a.localeCompare(b, 'zh'); }).forEach(function (name) {
      var meta = themeMeta[name];
      var lines = [];
      lines.push('---');
      lines.push('title: ' + yamlScalar('母题：' + name));
      lines.push('type: 母题');
      lines.push('tags: [国学共读, 母题]');
      lines.push('---');
      lines.push('');
      lines.push('# 母题：' + name);
      lines.push('');
      if (meta.desc) { lines.push(meta.desc); lines.push(''); }
      lines.push('## 相关札记');
      meta.items.forEach(function (it) {
        lines.push('- ' + it.link + '：' + it.label + (it.snippet ? ' · ' + it.snippet : ''));
      });
      lines.push('');
      lines.push('（返回）[[索引/母题导航]]');
      themeFiles.push({ path: ROOT + '/母题/' + sanitizeName(name) + '.md', content: lines.join('\n') });
    });

    // 四、典籍与章节文件
    var bookFiles = [];
    var bookKeys = Object.keys(bookMeta).sort(function (a, b) {
      return String(bookMeta[a].name).localeCompare(String(bookMeta[b].name), 'zh');
    });
    bookKeys.forEach(function (bk) {
      var meta = bookMeta[bk];
      var chNs = Object.keys(meta.chapters).sort(function (a, b) { return Number(a) - Number(b); });

      var bookLines = [];
      bookLines.push('# 《' + meta.name + '》');
      bookLines.push('');
      bookLines.push('> 共 ' + chNs.length + ' 章有内容');
      bookLines.push('');
      bookLines.push('## 章节');
      chNs.forEach(function (n) {
        var ch = meta.chapters[n];
        bookLines.push('- ' + chapterPageLink(meta.name, ch.n) + ' ' + ch.label);
      });
      bookLines.push('');
      bookLines.push('（返回）[[索引/典籍导航]]');
      bookFiles.push({ path: ROOT + '/典籍/' + sanitizeName(meta.name) + '.md', content: bookLines.join('\n') });

      chNs.forEach(function (n) {
        var ch = meta.chapters[n];
        var lines = [];
        lines.push('---');
        lines.push('title: ' + yamlScalar('《' + meta.name + '》' + ch.label));
        lines.push('type: 典籍章节');
        lines.push('book: ' + yamlScalar(meta.name));
        lines.push('tags: [国学共读, 典籍/' + sanitizeTag(meta.name) + ']');
        lines.push('---');
        lines.push('');
        lines.push('# ' + bookPageLink(meta.name) + ' · ' + ch.label);
        lines.push('');
        lines.push('## 本段札记');
        if (ch.notes.length) {
          ch.notes.forEach(function (nt) {
            lines.push('- ' + nt.link + (nt.snippet ? '：' + nt.snippet : ''));
          });
        } else {
          lines.push('> 本章暂无札记。');
        }
        if (ch.sheng) {
          lines.push('');
          lines.push('## 章节省察手记');
          lines.push(ch.sheng);
        }
        lines.push('');
        lines.push('（返回）[[索引/典籍导航]]');
        bookFiles.push({ path: ROOT + '/典籍/' + sanitizeName(meta.name + '-第' + ch.n + '章') + '.md', content: lines.join('\n') });
      });
    });

    // 五、索引与 README
    var bookIndexLines = ['# 典籍导航', ''];
    bookKeys.forEach(function (bk) {
      var meta = bookMeta[bk];
      var chCount = Object.keys(meta.chapters).length;
      var noteCount = 0;
      Object.keys(meta.chapters).forEach(function (n) { noteCount += meta.chapters[n].notes.length; });
      bookIndexLines.push('- ' + bookPageLink(meta.name) + '（' + chCount + ' 章 · ' + noteCount + ' 条札记）');
    });
    bookIndexLines.push('');

    var themeIndexLines = ['# 母题导航', ''];
    Object.keys(themeMeta).sort(function (a, b) { return a.localeCompare(b, 'zh'); }).forEach(function (name) {
      var meta = themeMeta[name];
      themeIndexLines.push('- ' + themeLink(name) + (meta.desc ? '：' + meta.desc : ''));
    });
    themeIndexLines.push('');

    var readmeLines = [];
    readmeLines.push('---');
    readmeLines.push('title: ' + yamlScalar('国学共读知识库'));
    readmeLines.push('format: obsidian-notion-kb');
    readmeLines.push('mode: ' + (sampleOnly ? 'sample' : 'full'));
    readmeLines.push('exported_at: ' + new Date().toISOString());
    readmeLines.push('notes_count: ' + notes.length);
    readmeLines.push('---');
    readmeLines.push('');
    readmeLines.push('# 国学共读知识库' + (sampleOnly ? '（前 3 条示例）' : ''));
    readmeLines.push('');
    readmeLines.push(sampleOnly
      ? '> 本文件为**示例版**，仅含前 3 条札记。激活「修身智囊 Pro」后可导出完整双链知识库。'
      : '> 本文件为**完整双链知识库**，可在 Obsidian 中生成反向链接与关系图谱。');
    readmeLines.push('');
    readmeLines.push('## 如何使用');
    readmeLines.push('1. **Obsidian**：解压后「打开文件夹作为库」，即可看到 `[[双链]]`、反向链接与关系图谱。');
    readmeLines.push('2. **Notion**：逐个文件导入，或将 Markdown 内容粘贴为页面。');
    readmeLines.push('3. **飞书文档**：支持直接导入 Markdown。');
    readmeLines.push('');
    readmeLines.push('## 目录');
    readmeLines.push('- [[索引/典籍导航]]：按典籍浏览');
    readmeLines.push('- [[索引/母题导航]]：按 13 大母题浏览');
    readmeLines.push('- 笔记/：每条札记一张卡片');
    readmeLines.push('- 母题/：母题聚合页');
    readmeLines.push('- 典籍/：典籍与章节页');
    readmeLines.push('');

    var files = [];
    files.push({ path: ROOT + '/README.md', content: readmeLines.join('\n') });
    files.push({ path: ROOT + '/索引/典籍导航.md', content: bookIndexLines.join('\n') });
    files.push({ path: ROOT + '/索引/母题导航.md', content: themeIndexLines.join('\n') });
    themeFiles.forEach(function (f) { files.push(f); });
    noteFiles.forEach(function (f) { files.push(f); });
    bookFiles.forEach(function (f) { files.push(f); });

    return files;
  }

  // ------------------------------------------------------------- ZIP ----
  var crcTable = (function () {
    var t = [];
    for (var n = 0; n < 256; n += 1) {
      var c = n;
      for (var k = 0; k < 8; k += 1) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i += 1) {
      c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZip(files) {
    var encoder = new TextEncoder();
    var d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

    var parts = [];
    var central = [];
    var offset = 0;

    files.forEach(function (f) {
      var nameBytes = encoder.encode(String(f.path));
      var dataBytes = encoder.encode(String(f.content == null ? '' : f.content));
      var crc = crc32(dataBytes);

      var local = new Uint8Array(30 + nameBytes.length);
      var ldv = new DataView(local.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 文件名标志位
      ldv.setUint16(8, 0, true);      // 存储（无压缩）
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataBytes.length, true);
      ldv.setUint32(22, dataBytes.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      parts.push(local, dataBytes);

      var cd = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(cd.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataBytes.length, true);
      cdv.setUint32(24, dataBytes.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);

      offset += local.length + dataBytes.length;
    });

    var centralSize = central.reduce(function (s, c) { return s + c.length; }, 0);

    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true);

    var total = offset + centralSize + eocd.length;
    var out = new Uint8Array(total);
    var pos = 0;
    parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    central.forEach(function (c) { out.set(c, pos); pos += c.length; });
    out.set(eocd, pos);
    return out;
  }

  function downloadVaultZip(files, filename) {
    var bytes = buildZip(files || []);
    var blob = new Blob([bytes], { type: 'application/zip' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename || '国学共读-知识库.zip';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  window.GuoxueKbExport = {
    buildVaultFiles: buildVaultFiles,
    buildZip: buildZip,
    downloadVaultZip: downloadVaultZip,
  };
})();
