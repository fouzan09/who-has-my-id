(async function () {
  'use strict';
  const results = [];
  const show = (last) => { document.getElementById('log').textContent = results.concat(last || []).join('\n'); };
  const STORE = 'who-has-my-id/v1';
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { show('Open this on localhost.'); return; }

  const frame = document.getElementById('app');
  let win, doc, saved; // saved = files the app tried to save
  const $ = (id) => doc.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(check, what) {
    for (let i = 0; i < 200; i++) { const v = await check(); if (v) return v; await wait(20); }
    throw new Error('timed out waiting for ' + what);
  }
  const ok = (v, m) => { if (!v) throw new Error(m); };
  const same = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), (m || '') + ' expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a));

  async function open(keepList) {
    if (!keepList) localStorage.removeItem(STORE);
    localStorage.setItem(STORE + '/ui', 'en');
    localStorage.removeItem(STORE + '/lang');
    if (win) win.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);
    await new Promise((r) => { frame.onload = r; frame.src = '../index.html?' + Math.random(); });
    win = frame.contentWindow;
    doc = frame.contentDocument;
    saved = [];
    const click = win.HTMLAnchorElement.prototype.click;
    const made = new Map();
    const create = win.URL.createObjectURL.bind(win.URL);
    win.URL.createObjectURL = (b) => { const u = create(b); made.set(u, b); return u; };
    if (win.navigator.share) win.navigator.share = async ({ files }) => { files.forEach((f) => saved.push({ name: f.name, blob: f })); };
    win.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: made.get(this.href) }); else click.call(this); };
  }
  function type(id, value) { $(id).value = value; $(id).dispatchEvent(new win.Event('input', { bubbles: true })); }
  function choose(id, ...files) {
    const t = new DataTransfer();
    files.forEach((f) => t.items.add(f));
    $(id).files = t.files;
    $(id).dispatchEvent(new win.Event('change', { bubbles: true }));
  }
  const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
  const asText = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return s; };
  const stored = () => JSON.parse(localStorage.getItem(STORE) || '[]');
  const savedFile = async (id) => { const n = saved.length; $(id).click(); return until(() => saved[n], 'a saved file'); };

  /** A photo with a location written inside it, and optionally the "turn me sideways" flag phones use. */
  const SECRET = 'GPS 51.5007 -0.1246';
  async function photo(orientation, width = 800, height = 500) {
    const c = Render.makeCanvas(width, height);
    const g = c.getContext('2d');
    g.fillStyle = '#cfe0d8'; g.fillRect(0, 0, width, height);
    g.fillStyle = '#123'; g.font = '40px sans-serif'; g.fillText('PHOTO', 40, 90);
    const jpeg = await bytesOf(await Render.toJpeg(c));
    const text = SECRET + '\0';
    const tiff = new Uint8Array(38 + text.length);
    const v = new DataView(tiff.buffer);
    v.setUint16(0, 0x4949); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, 2, true);
    v.setUint16(10, 0x010E, true); v.setUint16(12, 2, true); v.setUint32(14, text.length, true); v.setUint32(18, 38, true);
    v.setUint16(22, 0x0112, true); v.setUint16(24, 3, true); v.setUint32(26, 1, true); v.setUint16(30, orientation || 1, true);
    for (let i = 0; i < text.length; i++) tiff[38 + i] = text.charCodeAt(i);
    const len = tiff.length + 8;
    const head = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]);
    return new File([head, tiff, jpeg.slice(2)], 'id.jpg', { type: 'image/jpeg' });
  }
  async function ready(...files) {
    choose('file', ...files);
    await until(() => !$('editor').hidden && $('pages').children.length === files.length + 1, 'the editor');
  }

  // ----------------------------------------------------------------- PDFs

  /** Put a PDF together by hand. A body is text, or [dictionary, bytes] for a stream. */
  async function makePdf(objects, trailer = '/Root 1 0 R') {
    const parts = ['%PDF-1.7\n'];
    for (const n in objects) {
      const o = objects[n];
      if (Array.isArray(o)) parts.push(n + ' 0 obj\n<< ' + o[0] + ' /Length ' + (o[1].length || o[1].size) + ' >>\nstream\n', o[1], '\nendstream\nendobj\n');
      else parts.push(n + ' 0 obj\n' + o + '\nendobj\n');
    }
    if (trailer) parts.push('trailer\n<< ' + trailer + ' >>\n');
    return bytesOf(new Blob(parts));
  }
  const deflate = async (data) => bytesOf(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))).blob());

  /** A one-page PDF: a red picture covering a 100 x 100 page, plus whatever a test adds. */
  async function redPage({ after = '', page = '', resources = '', trailer } = {}) {
    const c = Render.makeCanvas(64, 64);
    const g = c.getContext('2d');
    g.fillStyle = '#e00000';
    g.fillRect(0, 0, 64, 64);
    return makePdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 100 100] >>',
      3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /XObject << /P 5 0 R >> /Font << /F << /Type /Font >> >> ' + resources + ' >> ' + page + ' >>',
      4: ['', new TextEncoder().encode('q 100 0 0 100 0 0 cm /P Do Q\n' + after)],
      5: ['/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', await bytesOf(await Render.toJpeg(c))],
    }, trailer);
  }
  /** Colour at a point given as fractions of the page, from the top left. */
  const colourAt = (canvas, x, y) => {
    const [r, g, b] = canvas.getContext('2d').getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data;
    return r > 180 && g < 60 && b < 60 ? 'red' : r + g + b < 60 ? 'black' : r + g + b > 700 ? 'white' : [r, g, b].join();
  };

  const tests = {
    'a scanned PDF opens page by page and comes out stamped': async () => {
      await open();
      const card = Render.sample();
      const tall = Render.rotate(card);
      const jpeg = async (c) => ({ jpeg: await bytesOf(await Render.toJpeg(c)), width: c.width, height: c.height });
      const pdf = Core.buildPdf([await jpeg(card), await jpeg(tall)]);
      choose('file', new File([pdf], 'scan.pdf', { type: 'application/pdf' }));
      await until(() => !$('editor').hidden && $('pages').children.length === 3, 'two pages and the add button');
      same($('pages').children[0].getAttribute('aria-pressed'), 'true', 'starts on the first page');
      type('who', 'Acme');
      const out = await savedFile('save-pdf');
      const again = await Pdf.read(await bytesOf(out.blob));
      same(again.total, 2);
    },
    'a black box drawn over a scan stays black': async () => {
      const { pages: [page] } = await Pdf.read(await redPage({ after: '0 g 20 60 40 20 re f' }));
      same([colourAt(page, 0.4, 0.3), colourAt(page, 0.1, 0.3), colourAt(page, 0.4, 0.7)], ['black', 'red', 'red']);
    },
    'turned and cropped PDF pages look the way they should': async () => {
      const mark = { after: '0 g 0 0 50 50 re f' }; // bottom left corner
      const corners = async (page) => {
        const { pages: [c] } = await Pdf.read(await redPage({ ...mark, page }));
        return [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]].map(([x, y]) => (colourAt(c, x, y) === 'black' ? 1 : 0)).join('');
      };
      same(await corners(''), '0001');
      same(await corners('/Rotate 90'), '1000');
      same(await corners('/Rotate 180'), '0100');
      same(await corners('/Rotate -90'), '0010');
      same(await corners('/CropBox [0 0 50 50]'), '1111');
    },
    'a PDF that can’t be drawn exactly is refused, never guessed at': async () => {
      const cases = {
        'visible text': [{ after: 'BT /F 12 Tf 10 10 Td (secret) Tj ET' }, 'complex'],
        'a note drawn on top': [{ page: '/Annots [<< /Type /Annot /Subtype /Square /Rect [0 0 50 50] >>]' }, 'complex'],
        'a layer that may be hidden': [{ after: '/OC /L BDC 0 g 0 0 9 9 re f EMC' }, 'complex'],
        'a blend mode': [{ resources: '/ExtGState << /G << /BM /Multiply >> >>', after: '/G gs 0 g 0 0 9 9 re f' }, 'complex'],
        'an unknown instruction': [{ after: '0 0 9 9 blorp' }, 'complex'],
        'a missing picture': [{ after: '/Nope Do' }, 'damaged'],
        'a password': [{ trailer: '/Root 1 0 R /Encrypt << /Filter /Standard >>' }, 'locked'],
      };
      for (const name in cases) {
        const got = await Pdf.read(await redPage(cases[name][0])).then(() => 'opened', (e) => e.reason);
        same(got, cases[name][1], name);
      }
      const fine = { 'invisible searchable text': { after: 'BT 3 Tr /F 12 Tf (words) Tj ET' }, 'a web link': { page: '/Annots [<< /Subtype /Link /Rect [0 0 9 9] >>]' } };
      for (const name in fine) same((await Pdf.read(await redPage(fine[name]))).total, 1, name);
    },
    'compressed PDFs open, with every kind of row prediction': async () => {
      // 5 rows of 4 grey pixels, each row using a different PNG predictor, plus objects packed in a stream
      const want = [[10, 20, 30, 40], [15, 25, 35, 45], [90, 80, 70, 60], [1, 2, 3, 250], [200, 100, 50, 25]];
      const rows = [];
      want.forEach((row, y) => {
        const up = y ? want[y - 1] : [0, 0, 0, 0];
        rows.push(y);
        row.forEach((v, x) => {
          const a = x ? row[x - 1] : 0, b = up[x], c = x ? up[x - 1] : 0, p = a + b - c;
          const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
          rows.push((v - [0, a, b, (a + b) >> 1, paeth][y] + 256) & 255);
        });
      });
      const packed = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /MediaBox [0 0 4 5] /Contents 4 0 R /Resources << /XObject << /P 5 0 R >> >> >>'];
      let at = 0;
      const index = packed.map((o, i) => { const s = i + 1 + ' ' + at; at += o.length + 1; return s; }).join(' ') + ' ';
      const pdf = await makePdf({
        4: ['/Filter /FlateDecode', await deflate('4 0 0 5 0 0 cm /P Do')],
        5: ['/Subtype /Image /Width 4 /Height 5 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Columns 4 >>', await deflate(Uint8Array.from(rows))],
        6: ['/Type /ObjStm /N 3 /First ' + index.length + ' /Filter /FlateDecode', await deflate(index + packed.join(' '))],
        7: ['/Type /XRef /Root 1 0 R /W [1 1 1] /Size 8', Uint8Array.of(0, 0, 0)],
      }, '');
      const { pages: [page] } = await Pdf.read(pdf, { maxSide: 5 }); // one to one, so nothing is smoothed
      same([page.width, page.height], [4, 5]);
      want.forEach((row, y) => row.forEach((v, x) => {
        const got = page.getContext('2d').getImageData(x, y, 1, 1).data[0];
        ok(Math.abs(got - v) <= 3, 'pixel ' + x + ',' + y + ' should be ' + v + ', got ' + got);
      }));
    },
    'badly damaged PDFs are turned away without crashing or hanging': async () => {
      const good = await redPage({ after: '0 g 20 60 40 20 re f' });
      const rnd = Core.seeded('damage');
      const tally = {};
      for (let i = 0; i < 200; i++) {
        let bad = good.slice(0, rnd() < 0.3 ? Math.floor(rnd() * good.length) : good.length);
        for (let k = 0; k < 1 + rnd() * 12; k++) bad[Math.floor(rnd() * bad.length)] = Math.floor(rnd() * 256);
        const result = await Promise.race([Pdf.read(bad).then(() => 'opened', (e) => (e instanceof Pdf.Refused ? 'refused' : 'crashed: ' + e)), wait(3000).then(() => 'hung')]);
        tally[result] = (tally[result] || 0) + 1;
      }
      same(Object.keys(tally).sort().filter((k) => k !== 'opened' && k !== 'refused'), [], JSON.stringify(tally));
    },
    'every language fits on a phone and leaves nothing in English': async () => {
      frame.style.width = '360px';
      try {
        for (const lang in I18n.TEXT) {
          await open();
          $('ui-lang').value = lang;
          $('ui-lang').dispatchEvent(new win.Event('change'));
          same(doc.documentElement.lang, lang);
          for (const n of doc.querySelectorAll('[data-t]')) {
            const allowed = [n.dataset.t, 'shareOrSave', 'shareOrSavePicture'].map((k) => I18n.TEXT[lang][k]);
            ok(allowed.includes(n.textContent), lang + ': “' + n.textContent + '” is not translated');
          }
          const fits = (where) => {
            ok(doc.documentElement.scrollWidth <= 360, lang + ', ' + where + ': ' + doc.documentElement.scrollWidth + 'px wide');
            for (const b of doc.querySelectorAll('button:not(.box-x)')) if (b.offsetParent) ok(b.scrollWidth <= b.clientWidth + 1, lang + ', ' + where + ': “' + b.textContent + '” is cut off');
          };
          fits('start');
          same($('lang').value, lang, 'the stamp follows');
          $('try').click();
          await wait(30);
          fits('editor');
          $('tab-list').click();
          $('add-past').click();
          $('p-who').value = 'Hotel Meridian and Conference Centre';
          $('past-form').requestSubmit();
          await until(() => stored().length === 1, 'the entry');
          fits('list');
          [...doc.querySelectorAll('.buttons .plain')][0].click();
          ok($('ask-text').value.startsWith(I18n.TEXT[lang].letterHello), lang + ' letter');
          fits('message');
        }
      } finally { frame.style.width = ''; localStorage.removeItem(STORE + '/ui'); }
    },
    'location data in the photo is gone from the picture and the PDF': async () => {
      await open();
      const file = await photo();
      ok(asText(await bytesOf(file)).includes(SECRET), 'the test photo should contain a location');
      await ready(file);
      type('who', 'Acme');
      for (const button of ['save-jpg', 'save-pdf']) {
        const out = asText(await bytesOf((await savedFile(button)).blob));
        ok(!out.includes(SECRET) && !out.includes('GPS'), button + ' still has the location');
        ok(!/Exif\0\0MM|Exif\0\0II/.test(out) || !out.includes('0.1246'), button + ' still has camera data');
      }
    },
    'what is under a hidden area leaves no trace at all in the file': async () => {
      const box = { x: 0.3, y: 0.3, w: 0.4, h: 0.2 };
      const make = async (secret) => {
        const c = Render.sample();
        const g = c.getContext('2d');
        const p = Core.boxToPixels(box, c.width, c.height);
        g.save(); g.beginPath(); g.rect(p.x, p.y, p.w, p.h); g.clip();
        g.fillStyle = secret; g.fillRect(p.x, p.y, p.w, p.h);
        g.fillStyle = '#000'; g.font = '80px sans-serif'; g.fillText(secret, p.x + 9, p.y + 90); g.restore();
        const out = Render.render(document.createElement('canvas'), { source: c, boxes: [box], side: 0 }, { who: 'Acme', lang: 'en', code: 'K7Q-2MX' }, 0.45);
        return bytesOf(await Render.toJpeg(out));
      };
      const [a, b] = [await make('#ff0000'), await make('#ffffff')];
      same(a.length, b.length, 'file size');
      ok(a.every((v, i) => v === b[i]), 'the two files should be identical byte for byte');
    },
    'every stamped letter is visible, on any background': async () => {
      const stamp = { who: 'Acme', purpose: 'Rental', date: '2026-12-30', lang: 'en', code: 'K7Q-2MX' };
      const paint = {
        light: (g) => { g.fillStyle = '#eee'; g.fillRect(0, 0, 1600, 1010); },
        dark: (g) => { g.fillStyle = '#111'; g.fillRect(0, 0, 1600, 1010); },
        grey: (g) => { g.fillStyle = '#7f7f7f'; g.fillRect(0, 0, 1600, 1010); },
        stripes: (g) => { for (let x = 0; x < 1600; x += 50) { g.fillStyle = x % 100 ? '#000' : '#fff'; g.fillRect(x, 0, 50, 1010); } },
        card: (g) => { g.drawImage(Render.sample(), 0, 0); },
      };
      for (const name in paint) {
        const c = Render.makeCanvas(1600, 1010);
        paint[name](c.getContext('2d'));
        const before = c.getContext('2d').getImageData(0, 0, 1600, 1010).data;
        const out = Render.render(document.createElement('canvas'), { source: c, boxes: [], side: 0 }, stamp, 0.45);
        const g = out.getContext('2d');
        const after = g.getImageData(0, 0, 1600, 1010).data;
        g.font = '700 100px "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif';
        const { glyphs } = Core.layoutStamp({ width: 1600, height: 1010, lines: Core.stampLines(stamp), seed: 'K7Q-2MX/0', measure: (t) => g.measureText(t).width / 100 });
        for (const q of glyphs) {
          if (/[·\-]/.test(q.t) || q.x < 30 || q.x > 1570 || q.y < 30 || q.y > 980) continue;
          const r = Math.round(q.s / 2);
          let changed = 0;
          for (let y = Math.round(q.y) - r; y <= q.y + r; y++) for (let x = Math.round(q.x) - r; x <= q.x + r; x++) {
            const i = (y * 1600 + x) * 4;
            if (Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]) > 60) changed++;
          }
          const share = changed / ((2 * r + 1) ** 2);
          ok(share > 0.06, name + ': “' + q.t + '” at ' + Math.round(q.x) + ',' + Math.round(q.y) + ' barely shows (' + (share * 100).toFixed(1) + '%)');
        }
      }
    },
    'sideways phone photos are turned the right way up': async () => {
      await open();
      await ready(await photo(6));
      await until(() => $('canvas').width === 500 && $('canvas').height === 800, 'a 500 x 800 page, got ' + $('canvas').width + ' x ' + $('canvas').height);
    },
    'the browser refuses to let the page send anything': async () => {
      await open();
      const blocked = [];
      doc.addEventListener('securitypolicyviolation', (e) => blocked.push(e.effectiveDirective));
      let refused = 0;
      await win.fetch('/').catch(() => refused++);
      await win.fetch('https://example.com/').catch(() => refused++);
      same(refused, 2, 'fetch');
      new win.Image().src = 'https://example.com/x.png';
      if (win.navigator.sendBeacon) win.navigator.sendBeacon('/x', 'data');
      try { new win.WebSocket('wss://example.com'); } catch { /* refused outright */ }
      const form = Object.assign(doc.createElement('form'), { action: '/x', method: 'post' });
      doc.body.append(form); form.submit();
      await until(() => blocked.includes('img-src') && blocked.includes('form-action') && blocked.filter((d) => d === 'connect-src').length >= 3, 'blocks, got ' + blocked);
    },
    'nothing is saved until you say who it is for': async () => {
      await open();
      await ready(await photo());
      $('save-pdf').click();
      await wait(200);
      same(saved.length, 0); same(stored().length, 0);
      ok(!$('who-error').hidden, 'an explanation is shown');
      same(doc.activeElement.id, 'who');
    },
    'a saved copy is listed once, without its picture': async () => {
      await open();
      await ready(await photo(), await photo());
      type('who', 'Acme'); type('purpose', 'Rental');
      const pdf = await savedFile('save-pdf');
      ok(asText(await bytesOf(pdf.blob)).startsWith('%PDF-1.4'), 'is a PDF');
      await savedFile('save-pdf');
      const n = saved.length; $('save-jpg').click(); await until(() => saved.length === n + 2, 'two pictures');
      await until(() => stored().length, 'the list');
      const list = stored();
      same(list.length, 1); same(list[0].who, 'Acme'); same(list[0].code, $('code').textContent);
      ok(pdf.name.includes(list[0].code), 'the code is in the file name');
      ok(localStorage.getItem(STORE).length < 400, 'only the details are kept');
    },
    'a different recipient always gets a different code': async () => {
      await open();
      await ready(await photo());
      type('who', 'Acme');
      await savedFile('save-pdf');
      await until(() => stored().length === 1, 'first entry');
      type('who', 'Beta');
      await savedFile('save-pdf');
      await until(() => stored().length === 2, 'second entry');
      const [a, b] = stored();
      ok(a.code !== b.code, 'codes differ'); same([a.who, b.who], ['Acme', 'Beta']);
      ok(saved[1].name.includes(b.code), 'the second file carries the second code');
    },
    'part of a leaked code names who had it': async () => {
      $('tab-list').click();
      const beta = stored()[1];
      type('search', beta.code.slice(1, 5));
      same($('result').textContent, 'That copy was made for Beta.');
    },
    'a backup restores the list on another device': async () => {
      const file = await savedFile('backup');
      const before = stored();
      await open();
      same(stored().length, 0);
      choose('restore-file', new File([file.blob], 'b.json'));
      await until(() => stored().length === 2, 'restored list');
      same(stored(), Core.readList(before));
      choose('restore-file', new File(['{"copies":"nope"}'], 'b.json'));
      await until(() => $('toast').textContent.includes('isn’t a backup'), 'an explanation');
      same(stored().length, 2);
    },
    'names are shown as text, never run as code': async () => {
      await open();
      $('tab-list').click();
      $('add-past').click();
      $('p-who').value = '<img src=x onerror="window.hacked=1">';
      $('past-form').requestSubmit();
      await until(() => stored().length === 1, 'the entry');
      ok($('list').textContent.includes('<img src=x'), 'shown literally');
      same($('list').querySelectorAll('img').length, 0);
      ok(!win.hacked, 'did not run');
    },
    'the sample card never goes on your list': async () => {
      await open();
      $('try').click();
      await savedFile('save-pdf');
      await wait(100);
      same(stored().length, 0);
    },
    'a file that is not a picture is explained, not crashed on': async () => {
      await open();
      choose('file', new File(['hello'], 'notes.txt', { type: 'text/plain' }));
      await until(() => $('toast').textContent.includes('notes.txt'), 'an explanation');
      choose('file', new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }));
      await until(() => $('toast').textContent.includes('“scan.pdf” looks damaged'), 'an explanation');
      ok($('editor').hidden, 'still on the start screen');
    },
    'dragging hides an area, and keys move and remove it': async () => {
      await open();
      await ready(await photo());
      const r = $('wrap').getBoundingClientRect();
      const at = (k, x, y, target) => (target || $('wrap')).dispatchEvent(new win.PointerEvent(k, { bubbles: true, cancelable: true, pointerId: 1, clientX: r.left + r.width * x, clientY: r.top + r.height * y }));
      win.Element.prototype.setPointerCapture = () => {};
      at('pointerdown', 0.2, 0.2); at('pointermove', 0.5, 0.6); at('pointerup', 0.5, 0.6);
      const box = await until(() => doc.querySelector('.box'), 'a box');
      ok(Math.abs(parseFloat(box.style.left) - 20) < 1 && Math.abs(parseFloat(box.style.width) - 30) < 1, box.style.cssText);
      const dark = () => { const d = $('canvas').getContext('2d').getImageData(200, 150, 100, 60).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
      await until(() => dark() < 90, 'the area to go dark');
      box.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      ok(Math.abs(parseFloat(doc.querySelector('.box').style.left) - 21) < 1, 'moved');
      doc.querySelector('.box').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      ok(!doc.querySelector('.box'), 'removed');
      await until(() => dark() > 90, 'the area to come back');
    },
    'with real fonts, any 40% x 40% cut still holds a whole code': async () => {
      const g = document.createElement('canvas').getContext('2d');
      g.font = '700 100px "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif';
      const measure = (t) => g.measureText(t).width / 100;
      const wide = Core.stampLines({ who: 'W'.repeat(60), purpose: 'M'.repeat(60), date: '2026-12-30', until: '2027-01-31', lang: 'de', code: 'WWW-MMM' });
      for (const [W, H] of [[1600, 1010], [1010, 1600]]) for (let s = 0; s < 15; s++) {
        const runs = new Map();
        for (const q of Core.layoutStamp({ width: W, height: H, lines: wide, seed: 'f' + s, measure }).glyphs) if (q.code) runs.set(q.code, (runs.get(q.code) || []).concat(q));
        const whole = [...runs.values()].filter((r) => r.length === 7);
        for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
          const x = W * 0.1 * i, y = H * 0.1 * j;
          ok(whole.some((r) => r.every((q) => q.x - q.s / 2 > x && q.x + q.s / 2 < x + W * 0.4 && q.y - q.s / 2 > y && q.y + q.s / 2 < y + H * 0.4)), 'gap in ' + W + 'x' + H + ' seed ' + s);
        }
      }
    },
  };

  let failed = 0;
  for (const name in tests) {
    show('…     ' + name);
    try { await tests[name](); results.push('ok    ' + name); } catch (e) { failed++; results.push('FAIL  ' + name + '\n      ' + e.message); }
  }
  for (const k of ['', '/ui', '/lang']) localStorage.removeItem(STORE + k);
  results.push('', Object.keys(tests).length - failed + ' passed, ' + failed + ' failed');
  show();
  document.title = failed ? 'FAILED' : 'PASSED';
  if (new URLSearchParams(location.search).has('report')) await fetch('/report', { method: 'POST', body: results.join('\n') });
})();
