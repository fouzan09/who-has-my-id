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

  const tests = {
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
      await until(() => $('toast').textContent.includes('PDFs can’t be opened yet'), 'an explanation');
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
  localStorage.removeItem(STORE);
  results.push('', Object.keys(tests).length - failed + ' passed, ' + failed + ' failed');
  show();
  document.title = failed ? 'FAILED' : 'PASSED';
  if (new URLSearchParams(location.search).has('report')) await fetch('/report', { method: 'POST', body: results.join('\n') });
})();
