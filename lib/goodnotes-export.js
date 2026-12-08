// Goodnotes のファイル（.goodnotes）を書き出す試験的な部品。
// 形式は公開されていないため、実際のファイルで確かめられた並びをそのままなぞっている：
//   ・背景は1つのPDF（ページごとにそのPDFの何ページ目かを指す）
//   ・手書きの線と蛍光ペン（位置・色・太さ）
// Goodnotes の更新で開けなくなることがある。
var GNX = (function () {
  var VER = 24; // 実物のファイルに入っていた形式の番号
  // 文字の箱（種類21）。実物のファイルに入っていたものをそのままなぞる。文字の箱だけは形式の番号が35
  var TXT_VER = 35;
  function hex(h) { var o = new Uint8Array(h.length / 2), i; for (i = 0; i < o.length; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; }
  var TXT_TAIL = hex('1a290a020a00120b08ffffffffffffffffff011a1608ffffffffffffffffff0110ffffffffffffffffff01');
  var TXT_30 = hex('0a110a0f0d0000803f150000803f1d0000803f'), TXT_31 = hex('12020a001a110a0f0d0000803f150000803f1d0000803f'), TXT_33 = hex('0a0525cdcc4c3e1a05150000a040');
  var TXT_STYLE = hex('0a301a05250000803ff2010e48656c766574696361204e657565c5020000c041e003c4ffffffffffffffff01b5040000a0c1121e0a020a0012001a1608ffffffffffffffffff0110ffffffffffffffffff01');
  var TXT_PAD = hex('0d0000204115000020411d000020412500002041');

  // ---------- バイト列を組み立てる道具 ----------
  function concat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  function utf8(s) {
    var e = unescape(encodeURIComponent(s)), u = new Uint8Array(e.length);
    for (var i = 0; i < e.length; i++) u[i] = e.charCodeAt(i);
    return u;
  }
  function varint(n) { // 2^53 までの整数
    var out = [];
    while (n >= 128) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return new Uint8Array(out);
  }
  // protobuf の1項目。値の種類：整数 / {f32:数} / {f64:数} / 文字列 / Uint8Array。null は書かない
  function F(num, val) {
    if (val === null || val === undefined) return new Uint8Array(0);
    if (typeof val === 'number') return concat([varint(num * 8), varint(val)]);
    var b;
    if (val.f32 !== undefined) { b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, val.f32, true); return concat([varint(num * 8 + 5), b]); }
    if (val.f64 !== undefined) { b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, val.f64, true); return concat([varint(num * 8 + 1), b]); }
    if (typeof val === 'string') val = utf8(val);
    return concat([varint(num * 8 + 2), varint(val.length), val]);
  }
  function M() { // M(番号, 値, 番号, 値, …)
    var parts = [];
    for (var i = 0; i < arguments.length; i += 2) parts.push(F(arguments[i], arguments[i + 1]));
    return concat(parts);
  }
  function rec(b) { return concat([varint(b.length), b]); }
  var EMPTY = new Uint8Array(0);

  function rand32() {
    var a = new Uint32Array(1);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return a[0];
  }
  function uid() { // ランダムなID（大文字のUUID）
    var b = new Uint8Array(16), h = '';
    (window.crypto || window.msCrypto).getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    for (var i = 0; i < 16; i++) h += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    h = h.toUpperCase();
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
  }
  function nextId(u) { // 線のファイルのIDは、ページのIDの次の番号にする
    var h = u.replace(/-/g, '').split(''), i = h.length - 1;
    for (; i >= 0; i--) {
      var v = parseInt(h[i], 16) + 1;
      if (v < 16) { h[i] = v.toString(16).toUpperCase(); break; }
      h[i] = '0';
    }
    var s = h.join('');
    return [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20)].join('-');
  }
  function lam(c) { return M(1, c || 1, 2, rand32()); } // 変更の順番を表す印

  // ---------- 線1本 ----------
  // LZ4（Apple の bv41 形式）。圧縮はせず、そのまま入れる形で書く
  function bv41(data) {
    var n = data.length, head = [];
    if (n >= 15) { head.push(0xF0); var r = n - 15; while (r >= 255) { head.push(255); r -= 255; } head.push(r); }
    else head.push(n << 4);
    var h = new Uint8Array(12), dv = new DataView(h.buffer);
    h.set([0x62, 0x76, 0x34, 0x31]); dv.setUint32(4, n, true); dv.setUint32(8, head.length + n, true);
    return concat([h, new Uint8Array(head), data, new Uint8Array([0x62, 0x76, 0x34, 0x24])]);
  }
  var SIG = utf8('vuA(v)A(S(uu))A(S(uuuu))vA(f)');
  // paths: [[x0,y0,x1,y1,…], …]（ページ上の座標）。点と点の間を、まっすぐな短い曲線として書く
  function strokeBlob(width, paths) {
    var nOps = 0, nSeg = 0, i, k;
    for (i = 0; i < paths.length; i++) { nOps += paths[i].length / 2; nSeg += paths[i].length / 2 - 1; }
    var bodyLen = 2 + 4 + 4 + 2 * nOps + 4 + 8 * paths.length + 4 + 16 * nSeg + 6;
    var total = 8 + SIG.length + 1 + bodyLen, out = new Uint8Array(total), dv = new DataView(out.buffer), o = 0;
    out.set([0x74, 0x70, 0x6c, 0x00]); dv.setUint32(4, total, true); out.set(SIG, 8); o = 8 + SIG.length + 1;
    dv.setUint16(o, 2, true); o += 2;
    dv.setFloat32(o, width, true); o += 4;
    dv.setUint32(o, nOps, true); o += 4;
    for (i = 0; i < paths.length; i++) for (k = 0; k < paths[i].length / 2; k++) { dv.setUint16(o, k ? 1 : 0, true); o += 2; }
    dv.setUint32(o, paths.length, true); o += 4;
    for (i = 0; i < paths.length; i++) { dv.setFloat32(o, paths[i][0], true); dv.setFloat32(o + 4, paths[i][1], true); o += 8; }
    dv.setUint32(o, nSeg, true); o += 4;
    for (i = 0; i < paths.length; i++) {
      var p = paths[i];
      for (k = 2; k < p.length; k += 2) {
        dv.setFloat32(o, (p[k - 2] + p[k]) / 2, true); dv.setFloat32(o + 4, (p[k - 1] + p[k + 1]) / 2, true); // 制御点＝中点
        dv.setFloat32(o + 8, p[k], true); dv.setFloat32(o + 12, p[k + 1], true); o += 16;
      }
    }
    dv.setUint32(o, 1, true); // 末尾の決まった6バイト（1, 0）
    return bv41(out);
  }

  // ---------- zip ----------
  var crcTable = null;
  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); crcTable[n] = c >>> 0; }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  // deflate の「無圧縮ブロック」で包む（実物と同じ deflate 方式の zip にするため。圧縮はしない）
  function deflateStored(u8) {
    var parts = [], i = 0;
    if (!u8.length) return new Uint8Array([1, 0, 0, 0xFF, 0xFF]);
    while (i < u8.length) {
      var n = Math.min(65535, u8.length - i), last = (i + n >= u8.length) ? 1 : 0;
      parts.push(new Uint8Array([last, n & 255, n >> 8, (~n) & 255, ((~n) >> 8) & 255]));
      parts.push(u8.subarray(i, i + n)); i += n;
    }
    return concat(parts);
  }
  function zip(files) { // files: [{name, data}]
    var parts = [], central = [], offset = 0, d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = utf8(f.name), comp = deflateStored(f.data), crc = crc32(f.data);
      var lh = new Uint8Array(30), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true); dv.setUint16(8, 8, true);
      dv.setUint16(10, time, true); dv.setUint16(12, date, true); dv.setUint32(14, crc, true);
      dv.setUint32(18, comp.length, true); dv.setUint32(22, f.data.length, true); dv.setUint16(26, name.length, true);
      var ch = new Uint8Array(46), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 0x0315, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0, true); cv.setUint16(10, 8, true);
      cv.setUint16(12, time, true); cv.setUint16(14, date, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, comp.length, true); cv.setUint32(24, f.data.length, true); cv.setUint16(28, name.length, true);
      cv.setUint32(38, (0x81A4 << 16) >>> 0, true); cv.setUint32(42, offset, true);
      parts.push(lh, name, comp); central.push(ch, name);
      offset += 30 + name.length + comp.length;
    });
    var cd = concat(central), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cd.length, true); ev.setUint32(16, offset, true);
    parts.push(cd, end);
    return concat(parts);
  }

  // ---------- 全体を組み立てる ----------
  // o = { title, thumb: Uint8Array（JPEG）,
  //       pdfs: [{ data: Uint8Array, count: ページ数 }]（背景のPDF。1つにつき100ページまで）,
  //       pages: [{ pdf: 何番目のPDFか, pdfPage: そのPDFの何ページ目か（1から）, w, h（Goodnotes上の大きさ）,
  //                 strokes: [{ r, g, b, hl, width, paths }] }] }
  function build(o) {
    var dev = 4503599627370496 + rand32() * 1024 + (rand32() & 1023); // 端末を表す番号（2^52台のランダムな値）
    var seq = Date.now(), ts = Date.now();
    function tick() { seq += 1; ts += 3.7; }
    var doc = uid(), atts = o.pdfs.map(function () { return uid(); }), afiles = o.pdfs.map(function () { return uid(); }), events = [], noteFiles = [], pageIds = [];
    tick();
    events.push(M(1, doc, 30, M(1, doc, 2, M(1, o.title, 2, lam()), 3, M(1, uid(), 2, lam(3)), 6, M(1, 'P', 2, lam()), 7, M(1, uid(), 2, lam(3)),
      9, 'auto', 10, { f64: ts }, 11, uid(), 13, dev, 14, seq, 17, EMPTY, 18, EMPTY, 19, M(2, lam()), 20, VER)));
    o.pdfs.forEach(function (f, i) {
      tick();
      // 2 番は「attachments/ の中のファイル名」。ここが実際のファイル名と違うと、GoodnotesはPDFを見つけられず背景が出ない
      events.push(M(1, atts[i], 6, M(1, atts[i], 2, afiles[i], 5, f.data.length, 6, doc, 10, { f64: ts }, 11, uid(), 12, M(1, 1, 2, f.count), 14, dev, 15, seq, 16, VER)));
    });
    var grey = M(1, { f32: 0.8666666746139526 }, 2, { f32: 0.8666666746139526 }, 3, { f32: 0.8666666746139526 }, 4, { f32: 1 });
    var white = M(1, { f32: 1 }, 2, { f32: 1 }, 3, { f32: 1 }, 4, { f32: 1 });
    o.pages.forEach(function (p, i) {
      var bg = uid(), pid = uid(), key = 'n' + ('00000' + (i + 1)).slice(-5); // 並び順のキー（文字として小さい順）
      pageIds.push(pid);
      tick();
      events.push(M(1, bg, 2, M(1, doc, 2, bg, 4, atts[p.pdf], 5, p.pdfPage, 8, M(1, { f32: p.w }, 2, { f32: p.h }), 10, { f64: ts }, 11, uid(),
        12, M(2, lam()), 13, M(2, lam()), 15, dev, 16, seq, 17, M(2, lam()), 19, M(2, lam()), 21, VER)));
      tick();
      events.push(M(1, pid, 54, M(1, doc, 2, pid, 3, M(1, bg, 2, lam()), 4, M(1, key, 2, lam()), 10, { f64: ts }, 11, uid(), 13, dev, 14, seq, 15, VER,
        17, M(1, M(2, M(1, grey, 2, white)), 2, lam()))));
    });
    o.pages.forEach(function (p, i) {
      var nid = nextId(pageIds[i]), parts = [], cnt = 1;
      tick();
      events.push(M(1, nid, 102, M(1, nid, 10, { f64: ts }, 11, uid(), 13, dev, 14, seq, 15, VER, 16, doc)));
      p.strokes.forEach(function (s) {
        var eid = uid(), l = M(1, 2, 2, rand32());
        tick(); cnt++;
        // 色：0 の成分は書かない（実物と同じ）
        var col = M(1, s.r ? { f32: s.r } : null, 2, s.g ? { f32: s.g } : null, 3, s.b ? { f32: s.b } : null, 4, { f32: s.hl ? 0.5 : 1 });
        parts.push(rec(M(1, eid, 2, l, 6, uid(), 8, dev, 9, seq, 14, 5381, 16, VER)));
        // 図形（s.shape）は、Goodnotesの図形として入れる：線の点は空にして、形を9番に書く（実物と同じ）
        //   折れ線 {1:{1:[点…]}, 5:{2:1}, 15:太さ} ／ だ円 {3:{1:中心, 2:大きさ}, 5:{2:1}, 15:太さ}
        var shp = EMPTY, k;
        if (s.shape && s.shape.poly) {
          var vs = [];
          for (k = 0; k < s.shape.poly.length; k += 2) vs.push(F(1, M(1, { f32: s.shape.poly[k] }, 2, { f32: s.shape.poly[k + 1] })));
          shp = M(1, concat(vs), 5, M(2, 1), 15, { f32: s.width });
        } else if (s.shape && s.shape.ellipse) {
          var el = s.shape.ellipse;
          shp = M(3, M(1, M(1, { f32: el[0] }, 2, { f32: el[1] }), 2, M(1, { f32: el[2] }, 2, { f32: el[3] })), 5, M(2, 1), 15, { f32: s.width });
        }
        parts.push(rec(M(7, M(1, eid, 2, strokeBlob(s.width, s.shape ? [] : s.paths), 4, col, 5, s.hl ? 1 : null, 6, EMPTY, 7, M(1, M(1, cnt, 2, rand32())), 9, shp, 15, l, 20, EMPTY, 21, VER))));
      });
      (p.texts || []).forEach(function (t) {
        var eid = uid(), l = M(1, 2, 2, rand32());
        tick(); cnt++;
        var col = M(1, t.r ? { f32: t.r } : null, 2, t.g ? { f32: t.g } : null, 3, t.b ? { f32: t.b } : null, 4, { f32: 1 });
        // 文字の中身：{1:{1: 文字, 2:{3: 色, 40: 字の大きさ}, 3: 決まった並び}} を bv41 で包む
        var payload = M(1, concat([M(1, t.text, 2, M(3, col, 40, { f32: t.size })), TXT_TAIL]));
        var rnd = new Uint8Array(8), a = rand32(), b = rand32(), k;
        for (k = 0; k < 4; k++) { rnd[k] = (a >>> (8 * k)) & 255; rnd[4 + k] = (b >>> (8 * k)) & 255; }
        parts.push(rec(M(1, eid, 2, l, 6, uid(), 8, dev, 9, seq, 14, 5381, 16, TXT_VER)));
        parts.push(rec(M(21, M(1, eid, 2, TXT_VER, 3, l, 7, M(1, M(1, cnt, 2, rand32())), 9, 1,
          20, M(1, M(1, { f32: t.x }, 2, { f32: t.y }), 3, { f32: 1 }),           // 位置（箱の左上）と倍率
          21, M(2, M(1, { f32: t.w }, 2, { f32: t.h }, 3, { f32: Infinity })),    // 箱の幅・高さ
          22, M(1, EMPTY), 30, TXT_30, 31, TXT_31,
          32, M(1, M(2, bv41(payload), 3, rnd, 4, 1), 2, M(1, { f32: t.w - 20 }, 2, { f32: 100 }), 5, TXT_STYLE, 10, TXT_PAD, 11, EMPTY),
          33, TXT_33))));
      });
      noteFiles.push({ name: 'notes/' + nid, id: nid, data: concat(parts) });
    });
    var files = [
      { name: 'schema.pb', data: new Uint8Array([0x08, VER]) },
      { name: 'document.info.pb', data: EMPTY },
      { name: 'index.attachments.pb', data: concat(atts.map(function (a, i) { return rec(M(1, a, 2, 'attachments/' + afiles[i])); })) },
      { name: 'index.events.pb', data: concat(events.map(rec)) },
      { name: 'index.notes.pb', data: concat(noteFiles.map(function (n) { return rec(M(1, n.id, 2, n.name)); })) },
      { name: 'index.search.pb', data: EMPTY }
    ];
    o.pdfs.forEach(function (f, i) { files.push({ name: 'attachments/' + afiles[i], data: f.data }); });
    noteFiles.forEach(function (n) { files.push({ name: n.name, data: n.data }); });
    files.push({ name: 'thumbnail.jpg', data: o.thumb });
    return zip(files);
  }
  return { build: build };
})();
