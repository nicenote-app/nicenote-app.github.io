// Goodnotes のファイル（.goodnotes）を読む試験的な部品。
// 形式は公開されていないため、実際のファイルを調べてわかった範囲だけを読む：
//   ・ページの並び順、背景（元のPDFのどのページか）、ページの大きさ
//   ・手書きの線と蛍光ペン（位置・色・太さ）
// 読めないもの：文字ボックス、貼り付けた画像、図形の一部など。Goodnotes の更新で読めなくなることがある。
var GN = (function () {
  // ---------- inflate（zipの展開。tiny-inflate の方式） ----------
  function Tree() { this.table = new Uint16Array(16); this.trans = new Uint16Array(288); }
  var sltree = new Tree(), sdtree = new Tree(), codeTree = new Tree();
  var lengthBits = new Uint8Array(30), lengthBase = new Uint16Array(30), distBits = new Uint8Array(30), distBase = new Uint16Array(30);
  var clcidx = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var lengths = new Uint8Array(288 + 32), offs = new Uint16Array(16);
  function bitsBase(bits, base, delta, first) {
    var i, sum;
    for (i = 0; i < delta; ++i) bits[i] = 0;
    for (i = 0; i < 30 - delta; ++i) bits[i + delta] = (i / delta) | 0;
    for (sum = first, i = 0; i < 30; ++i) { base[i] = sum; sum += 1 << bits[i]; }
  }
  function fixedTrees(lt, dt) {
    var i;
    for (i = 0; i < 7; ++i) lt.table[i] = 0;
    lt.table[7] = 24; lt.table[8] = 152; lt.table[9] = 112;
    for (i = 0; i < 24; ++i) lt.trans[i] = 256 + i;
    for (i = 0; i < 144; ++i) lt.trans[24 + i] = i;
    for (i = 0; i < 8; ++i) lt.trans[24 + 144 + i] = 280 + i;
    for (i = 0; i < 112; ++i) lt.trans[24 + 144 + 8 + i] = 144 + i;
    for (i = 0; i < 5; ++i) dt.table[i] = 0;
    dt.table[5] = 32;
    for (i = 0; i < 32; ++i) dt.trans[i] = i;
  }
  function buildTree(t, len, off, num) {
    var i, sum;
    for (i = 0; i < 16; ++i) t.table[i] = 0;
    for (i = 0; i < num; ++i) t.table[len[off + i]]++;
    t.table[0] = 0;
    for (sum = 0, i = 0; i < 16; ++i) { offs[i] = sum; sum += t.table[i]; }
    for (i = 0; i < num; ++i) if (len[off + i]) t.trans[offs[len[off + i]]++] = i;
  }
  function getBit(d) {
    if (!d.bitcount--) { d.tag = d.src[d.si++]; d.bitcount = 7; }
    var bit = d.tag & 1; d.tag >>>= 1; return bit;
  }
  function readBits(d, num, base) {
    if (!num) return base;
    while (d.bitcount < 24) { d.tag |= d.src[d.si++] << d.bitcount; d.bitcount += 8; }
    var val = d.tag & (0xffff >>> (16 - num));
    d.tag >>>= num; d.bitcount -= num;
    return val + base;
  }
  function decodeSymbol(d, t) {
    while (d.bitcount < 24) { d.tag |= d.src[d.si++] << d.bitcount; d.bitcount += 8; }
    var sum = 0, cur = 0, len = 0, tag = d.tag;
    do { cur = 2 * cur + (tag & 1); tag >>>= 1; ++len; sum += t.table[len]; cur -= t.table[len]; } while (cur >= 0);
    d.tag = tag; d.bitcount -= len;
    return t.trans[sum + cur];
  }
  function decodeTrees(d, lt, dt) {
    var hlit = readBits(d, 5, 257), hdist = readBits(d, 5, 1), hclen = readBits(d, 4, 4), i, num, length;
    for (i = 0; i < 19; ++i) lengths[i] = 0;
    for (i = 0; i < hclen; ++i) lengths[clcidx[i]] = readBits(d, 3, 0);
    buildTree(codeTree, lengths, 0, 19);
    for (num = 0; num < hlit + hdist;) {
      var sym = decodeSymbol(d, codeTree);
      if (sym === 16) { var prev = lengths[num - 1]; for (length = readBits(d, 2, 3); length; --length) lengths[num++] = prev; }
      else if (sym === 17) { for (length = readBits(d, 3, 3); length; --length) lengths[num++] = 0; }
      else if (sym === 18) { for (length = readBits(d, 7, 11); length; --length) lengths[num++] = 0; }
      else lengths[num++] = sym;
    }
    buildTree(lt, lengths, 0, hlit); buildTree(dt, lengths, hlit, hdist);
  }
  function blockData(d, lt, dt) {
    for (;;) {
      var sym = decodeSymbol(d, lt);
      if (sym === 256) return;
      if (sym < 256) d.dest[d.di++] = sym;
      else {
        sym -= 257;
        var length = readBits(d, lengthBits[sym], lengthBase[sym]);
        var dist = decodeSymbol(d, dt);
        var o = d.di - readBits(d, distBits[dist], distBase[dist]);
        for (var i = o; i < o + length; ++i) d.dest[d.di++] = d.dest[i];
      }
    }
  }
  function storedBlock(d) {
    while (d.bitcount >= 8) { d.si--; d.bitcount -= 8; } // 先読みしていたバイトを戻す（ちょうど1バイト分残っている場合も戻す）
    var length = d.src[d.si + 1] * 256 + d.src[d.si];
    var inv = d.src[d.si + 3] * 256 + d.src[d.si + 2];
    if (length !== (~inv & 0xffff)) throw new Error('zip のデータが壊れています');
    d.si += 4;
    for (var i = length; i; --i) d.dest[d.di++] = d.src[d.si++];
    d.bitcount = 0;
  }
  fixedTrees(sltree, sdtree);
  bitsBase(lengthBits, lengthBase, 4, 3); bitsBase(distBits, distBase, 2, 1);
  lengthBits[28] = 0; lengthBase[28] = 258;
  function inflate(src, usize) {
    var d = { src: src, si: 0, tag: 0, bitcount: 0, dest: new Uint8Array(usize), di: 0, lt: new Tree(), dt: new Tree() }, bfinal;
    do {
      bfinal = getBit(d);
      var btype = readBits(d, 2, 0);
      if (btype === 0) storedBlock(d);
      else if (btype === 1) blockData(d, sltree, sdtree);
      else if (btype === 2) { decodeTrees(d, d.lt, d.dt); blockData(d, d.lt, d.dt); }
      else throw new Error('zip のデータが壊れています');
    } while (!bfinal);
    return d.dest;
  }

  // ---------- zip ----------
  function utf8(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096));
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }
  function openZip(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), i = u8.length - 22, files = {};
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error('zip ファイルではありません');
    var count = dv.getUint16(i + 10, true), p = dv.getUint32(i + 16, true);
    for (var k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      files[utf8(u8.subarray(p + 46, p + 46 + nl))] = { method: method, csize: csize, usize: usize, lo: lo };
      p += 46 + nl + el + cl;
    }
    return {
      names: Object.keys(files),
      has: function (n) { return !!files[n]; },
      read: function (n) {
        var f = files[n];
        if (!f) return null;
        var start = f.lo + 30 + dv.getUint16(f.lo + 26, true) + dv.getUint16(f.lo + 28, true);
        var raw = u8.subarray(start, start + f.csize);
        if (f.method === 0) return new Uint8Array(raw);
        if (f.method === 8) return inflate(raw, f.usize);
        throw new Error('対応していない圧縮方式です');
      }
    };
  }

  // ---------- protobuf（必要な分だけ） ----------
  function varint(b, st) {
    var r = 0, m = 1, c;
    do { c = b[st.i++]; r += (c & 0x7f) * m; m *= 128; } while (c & 0x80);
    return r;
  }
  // メッセージを {番号: [値…]} にする。値は数値か Uint8Array。読めなければ null
  function msg(b) {
    var st = { i: 0 }, out = {};
    try {
      while (st.i < b.length) {
        var k = varint(b, st), f = Math.floor(k / 8), w = k & 7, v;
        if (f === 0) return null;
        if (w === 0) v = varint(b, st);
        else if (w === 1) { v = b.subarray(st.i, st.i + 8); st.i += 8; }
        else if (w === 5) { v = new DataView(b.buffer, b.byteOffset + st.i, 4).getFloat32(0, true); st.i += 4; }
        else if (w === 2) { var l = varint(b, st); if (st.i + l > b.length) return null; v = b.subarray(st.i, st.i + l); st.i += l; }
        else return null;
        (out[f] = out[f] || []).push(v);
      }
    } catch (e) { return null; }
    return out;
  }
  function records(b, fn) { // 「長さ＋メッセージ」が並んだファイル
    var st = { i: 0 };
    while (st.i < b.length) {
      var l = varint(b, st);
      if (st.i + l > b.length) break;
      fn(b.subarray(st.i, st.i + l)); st.i += l;
    }
  }
  function str(m, k) { return (m && m[k] && m[k][0] instanceof Uint8Array) ? utf8(m[k][0]) : null; }
  function sub(m, k) { return (m && m[k] && m[k][0] instanceof Uint8Array) ? msg(m[k][0]) : null; }
  function num(m, k, d) { return (m && m[k] && typeof m[k][0] === 'number') ? m[k][0] : d; }
  // 図形（線の記録の9番）を点の並びに直す。1：折れ線、2：3点を通る曲線、3：だ円（中心と大きさ）
  function shapePath(sh) {
    if (!sh) return null;
    function pt(b) { var m = (b instanceof Uint8Array) ? msg(b) : null; return [num(m, 1, 0), num(m, 2, 0)]; }
    var path = [], m, i, a, b, c;
    if (sh[1] && sh[1][0] instanceof Uint8Array) {
      m = msg(sh[1][0]);
      var prev = null;
      if (m && m[1]) m[1].forEach(function (q) { // 辺の途中にも点を置く（部分消しゴムで一部だけ消せるように）
        var v = pt(q);
        if (prev) { var n = Math.max(1, Math.ceil(Math.hypot(v[0] - prev[0], v[1] - prev[1]) / 6)); for (i = 1; i < n; i++) path.push(prev[0] + (v[0] - prev[0]) * i / n, prev[1] + (v[1] - prev[1]) * i / n); }
        path.push(v[0], v[1]); prev = v;
      });
    } else if (sh[3] && sh[3][0] instanceof Uint8Array) {
      m = msg(sh[3][0]);
      if (m && m[1] && m[2]) {
        a = pt(m[1][0]); b = pt(m[2][0]);
        for (i = 0; i <= 72; i++) path.push(a[0] + b[0] / 2 * Math.cos(i * Math.PI / 36), a[1] + b[1] / 2 * Math.sin(i * Math.PI / 36));
      }
    } else if (sh[2] && sh[2][0] instanceof Uint8Array) {
      m = msg(sh[2][0]);
      if (m && m[1] && m[2] && m[3]) {
        a = pt(m[1][0]); b = pt(m[2][0]); c = pt(m[3][0]);
        var kx = 2 * b[0] - (a[0] + c[0]) / 2, ky = 2 * b[1] - (a[1] + c[1]) / 2; // 真ん中の点を通る曲線
        for (i = 0; i <= 16; i++) { var t = i / 16, u = 1 - t; path.push(u * u * a[0] + 2 * u * t * kx + t * t * c[0], u * u * a[1] + 2 * u * t * ky + t * t * c[1]); }
      }
    }
    return path.length >= 4 ? { path: path, width: num(sh, 15, 0) } : null;
  }
  function index(b) {
    var o = {};
    if (b) records(b, function (r) { var m = msg(r); if (m) o[str(m, 1)] = str(m, 2); });
    return o;
  }

  // ---------- LZ4（Apple の bv41 形式） ----------
  function bv4(b) {
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), i = 0, chunks = [], total = 0;
    while (i + 4 <= b.length) {
      var magic = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
      if (magic === 'bv41') {
        var us = dv.getUint32(i + 4, true), cs = dv.getUint32(i + 8, true), out = new Uint8Array(us), s = i + 12, e = s + cs, o = 0;
        while (s < e) {
          var t = b[s++], ll = t >> 4, c;
          if (ll === 15) do { c = b[s++]; ll += c; } while (c === 255);
          while (ll--) out[o++] = b[s++];
          if (s >= e) break;
          var off = b[s] | (b[s + 1] << 8); s += 2;
          var ml = t & 15;
          if (ml === 15) do { c = b[s++]; ml += c; } while (c === 255);
          ml += 4;
          for (var p = o - off; ml--; ) out[o++] = out[p++];
        }
        chunks.push(out); total += us; i += 12 + cs;
      } else if (magic === 'bv4-') {
        var n = dv.getUint32(i + 4, true);
        chunks.push(b.subarray(i + 8, i + 8 + n)); total += n; i += 8 + n;
      } else break; // 'bv4$' で終わり
    }
    if (chunks.length === 1) return chunks[0];
    var all = new Uint8Array(total), q = 0;
    chunks.forEach(function (ch) { all.set(ch, q); q += ch.length; });
    return all;
  }

  // ---------- 線1本のデータ ----------
  // 中身： [u16][f32 太さ][u32 n][n個の命令 u16：0=書き始め、1=曲線][u32 K][K個の始点][u32 M][M個の（制御点・終点）] …
  function strokePaths(blob) {
    var d = bv4(blob);
    if (d[0] !== 0x74 || d[1] !== 0x70 || d[2] !== 0x6c) return null; // 'tpl'
    var z = 8;
    while (z < d.length && d[z]) z++;
    var dv = new DataView(d.buffer, d.byteOffset + z + 1, d.length - z - 1), o = 2;
    var width = dv.getFloat32(o, true); o += 4;
    var n = dv.getUint32(o, true); o += 4;
    if (!n) return { width: width, paths: [] };
    var ops = o; o += 2 * n;
    var K = dv.getUint32(o, true); o += 4;
    var starts = o; o += 8 * K;
    var M = dv.getUint32(o, true); o += 4;
    var segs = o, paths = [], cur = null, si = 0, gi = 0;
    for (var k = 0; k < n; k++) {
      var op = dv.getUint16(ops + 2 * k, true);
      if (op === 0) {
        if (si >= K) break;
        cur = [dv.getFloat32(starts + 8 * si, true), dv.getFloat32(starts + 8 * si + 4, true)]; si++;
        paths.push(cur);
      } else if (cur) {
        if (gi >= M) break;
        // 曲線は短いので、終点だけをつないだ折れ線で十分に近い
        cur.push(dv.getFloat32(segs + 16 * gi + 8, true), dv.getFloat32(segs + 16 * gi + 12, true)); gi++;
      }
    }
    return { width: width, paths: paths };
  }
  function hex(v) { var x = Math.max(0, Math.min(255, Math.round(v * 255))).toString(16); return x.length < 2 ? '0' + x : x; }
  // ページ番号のIDに1を足す（線のファイルのIDは、ページのIDの次の番号になっている）
  function nextId(u) {
    var h = u.replace(/-/g, '').split(''), i = h.length - 1;
    for (; i >= 0; i--) {
      var v = parseInt(h[i], 16) + 1;
      if (v < 16) { h[i] = v.toString(16).toUpperCase(); break; }
      h[i] = '0';
    }
    var s = h.join('');
    return [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20)].join('-');
  }

  // ---------- 全体を読む ----------
  function read(buf) {
    var zip = openZip(buf);
    if (!zip.has('index.events.pb') || !zip.has('index.notes.pb')) throw new Error('Goodnotes のファイルとして読めませんでした');
    var notes = index(zip.read('index.notes.pb')), atts = index(zip.read('index.attachments.pb'));
    var bgs = {}, pageMap = {}, title = null;
    records(zip.read('index.events.pb'), function (r) {
      var top = msg(r);
      if (!top) return;
      var d;
      if (top[30]) { d = sub(top, 30); var t = d && sub(d, 2); if (t && str(t, 1)) title = str(t, 1); }
      if (top[2]) {
        d = sub(top, 2);
        if (d && str(d, 2)) {
          var sz = sub(d, 8);
          bgs[str(d, 2)] = { att: str(d, 4), page: num(d, 5, 1), w: num(sz, 1, 0), h: num(sz, 2, 0) };
        }
      }
      if (top[54]) {
        d = sub(top, 54);
        if (d && str(d, 2)) pageMap[str(d, 2)] = { id: str(d, 2), bg: str(sub(d, 3), 1), order: str(sub(d, 4), 1) || '' }; // 同じページの記録が複数あれば、後のものを使う
      }
    });
    var pages = Object.keys(pageMap).map(function (k) { return pageMap[k]; });
    pages.sort(function (a, b) { return a.order < b.order ? -1 : a.order > b.order ? 1 : 0; });
    var stats = { pages: pages.length, strokes: 0, noStrokeFile: 0, unreadable: 0 };
    pages.forEach(function (p) {
      var bg = bgs[p.bg] || null;
      p.w = (bg && bg.w) || 595; p.h = (bg && bg.h) || 842;
      p.att = bg && bg.att && atts[bg.att] ? atts[bg.att] : null;
      p.pdfPage = bg ? bg.page : 1;
      p.noteFile = notes[nextId(p.id)] || null;
      if (!p.noteFile) stats.noStrokeFile++;
    });
    return {
      title: title, pages: pages, stats: stats,
      attachment: function (name) { return zip.read(name); },
      // 1ページ分の線を、ナイスノートの形（ページに対する割合の座標）にして返す
      strokes: function (p) {
        var out = [];
        if (!p.noteFile || !zip.has(p.noteFile)) return out;
        var latest = {}, order = [];
        records(zip.read(p.noteFile), function (r) {
          var top = msg(r);
          if (!top || !top[7]) return;
          top[7].forEach(function (v) {
            var d = (v instanceof Uint8Array) && msg(v), id = d && str(d, 1);
            if (!d || !id || !d[2]) return;
            if (!latest[id]) order.push(id);
            latest[id] = d; // 同じ線の記録が複数あれば、後のものを使う
          });
        });
        order.forEach(function (id) {
          var d = latest[id];
          if (d[14]) return; // 消された線
          var st;
          try { st = strokePaths(d[2][0]); } catch (e) { stats.unreadable++; return; }
          if (st && !st.paths.length && d[9]) { // 図形ツールで描いた図形：線の点は空で、形は9番に入っている
            var shp = shapePath(sub(d, 9));
            if (shp) { st.paths = [shp.path]; if (shp.width) st.width = shp.width; }
          }
          if (!st || !st.paths.length) return;
          var c = sub(d, 4) || {}, a = num(c, 4, 1);
          var color = '#' + hex(num(c, 1, 0)) + hex(num(c, 2, 0)) + hex(num(c, 3, 0));
          var hl = !!d[5] || a < 1;
          // なげなわで動かした線は、元の位置と「動かした量」が別々に入っている
          var mv = (d[6] && d[6][0] instanceof Uint8Array && d[6][0].length) ? msg(d[6][0]) : null;
          var dx = num(mv, 1, 0), dy = num(mv, 2, 0);
          st.paths.forEach(function (path) {
            var pts = [], lx = -1e9, ly = -1e9;
            for (var k = 0; k < path.length; k += 2) {
              var x = path[k] + dx, y = path[k + 1] + dy, last = (k >= path.length - 2);
              if (!last && k > 0 && Math.abs(x - lx) + Math.abs(y - ly) < 0.7) continue; // 近すぎる点は省く（軽くするため）
              lx = x; ly = y;
              pts.push([Math.round(x / p.w * 1e5) / 1e5, Math.round(y / p.h * 1e5) / 1e5]);
            }
            if (!pts.length) return;
            out.push({ type: 'pen', color: color, w: Math.round(st.width * 2 / p.w * 1e6) / 1e6, alpha: hl ? 0.35 : 1, pts: pts });
            stats.strokes++;
          });
        });
        return out;
      },
      // 1ページ分の文字の箱（種類21）を、ナイスノートの文字にして返す
      //   箱の左上には余白10があるので、その分を足して文字の位置に合わせる（書き出しと同じ決まり）
      texts: function (p) {
        var out = [];
        if (!p.noteFile || !zip.has(p.noteFile)) return out;
        var latest = {}, order = [];
        records(zip.read(p.noteFile), function (r) {
          var top = msg(r);
          if (!top || !top[21]) return;
          top[21].forEach(function (v) {
            var d = (v instanceof Uint8Array) && msg(v), id = d && str(d, 1);
            if (!d || !id || !d[32]) return;
            if (!latest[id]) order.push(id);
            latest[id] = d;
          });
        });
        order.forEach(function (id) {
          var d = latest[id];
          if (d[14]) return; // 消された文字
          var pos = sub(sub(d, 20), 1), tb = sub(d, 32), inner = sub(tb, 1), raw = null, pl = null, x = null, fs, style, col, text, c;
          try {
            raw = (inner && inner[2] && inner[2][0] instanceof Uint8Array) ? inner[2][0] : null;
            pl = raw ? msg(bv4(raw)) : null;     // {1: X}。X の中に、文字（1番）と書式（2番）がある
            x = sub(pl, 1);
          } catch (e) { stats.unreadable++; return; }
          text = str(x, 1);
          style = sub(x, 2);
          fs = num(style, 40, 0);
          if (text === null || !(fs > 0) || !pos) return;
          col = sub(style, 3) || {};
          c = '#' + hex(num(col, 1, 0)) + hex(num(col, 2, 0)) + hex(num(col, 3, 0));
          out.push({
            type: 'text', color: c, size: fs / p.w,
            x: (num(pos, 1, 0) + 10) / p.w, y: (num(pos, 2, 0) + 10) / p.h, text: text
          });
          stats.texts = (stats.texts || 0) + 1;
        });
        return out;
      }
    };
  }
  return { read: read, _inflate: inflate, _bv4: bv4 };
})();
