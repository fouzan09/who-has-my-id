// Run with:  node tests/core.test.js
// or on a Mac with nothing installed:
//   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc js/core.js js/i18n.js tests/core.test.js
const inNode = typeof module === 'object' && module.exports;
const C = inNode ? require('../js/core.js') : globalThis.Core;
const I = inNode ? require('../js/i18n.js') : globalThis.I18n;
const log = typeof console === 'object' && console.log ? (m) => console.log(m) : print;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(name + '\n    ' + (e && e.message)); }
}
function ok(value, message) { if (!value) throw new Error(message || 'expected something truthy, got ' + value); }
function same(a, b, message) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((message ? message + ': ' : '') + 'expected ' + y + ', got ' + x);
}

// A repeatable stand-in for crypto.getRandomValues.
function bytes(seed) {
  const r = C.seeded(seed);
  return (n) => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
}
// Rough letter widths, good enough for layout.
const measure = (t) => Array.from(t).length * 0.58;

// ------------------------------------------------------------------ codes

test('codes have the right shape and no look-alike characters', () => {
  const rnd = bytes('shape');
  for (let i = 0; i < 2000; i++) ok(/^[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/.test(C.makeCode(rnd)), 'bad code');
  for (const c of '01ILO') ok(!C.ALPHABET.includes(c), c + ' is easy to misread');
});

test('every character is equally likely', () => {
  const rnd = bytes('even'), count = {};
  const N = 31000;
  for (let i = 0; i < N; i++) for (const c of C.plainCode(C.makeCode(rnd))) count[c] = (count[c] || 0) + 1;
  same(Object.keys(count).length, 31);
  const expected = (N * 6) / 31;
  for (const c in count) ok(Math.abs(count[c] - expected) / expected < 0.06, c + ' came up ' + count[c] + ' times, expected about ' + expected);
});

test('a code already on the list is never handed out again', () => {
  const first = C.makeCode(bytes('clash'));
  ok(C.makeCode(bytes('clash'), new Set([first])) !== first);
});

// ------------------------------------------------------------------- text

test('the stamp says who, why, when and until when', () => {
  const l = C.stampLines({ who: 'Harbour Rentals', purpose: 'Rental application', date: '2026-12-30', until: '2027-01-31', lang: 'en', code: 'K7Q-2MX' });
  same(l.long, ['COPY ONLY FOR Harbour Rentals', 'Rental application · 30 Dec 2026', 'valid until 31 Jan 2027']);
});

test('empty fields leave no stray separators', () => {
  same(C.stampLines({ who: 'Acme', purpose: ' ', date: '', until: '', lang: 'en', code: 'x' }).long, ['COPY ONLY FOR Acme']);
});

test('every stamp language is complete', () => {
  const n = C.LANGUAGES.en.purposes.length;
  for (const k in C.LANGUAGES) {
    const l = C.LANGUAGES[k];
    ok(l.name && l.only && l.until, k);
    same(l.purposes.length, n, k);
    ok(C.formatDate('2026-12-30', k).includes('2026'), k);
  }
});

test('impossible dates are refused, not shifted', () => {
  ok(!C.isDate('2026-02-30')); ok(!C.isDate('2026-13-01')); ok(!C.isDate('')); ok(!C.isDate(null)); ok(C.isDate('2028-02-29'));
});

test('hidden direction-control characters cannot change how a stamp reads', () => {
  same(C.clean('Acme\u202Eevil\u200B\n Ltd'), 'Acme evil Ltd');
  same(C.clean('x'.repeat(500)).length, 60);
});

test('joined scripts are kept whole, simple scripts are split', () => {
  same(C.pieces('ab c'), ['a', 'b', ' ', 'c']);
  same(C.pieces('José'), ['J', 'o', 's', 'é']);
  same(C.pieces('शर्मा होटल'), ['शर्मा', ' ', 'होटल']);
  same(C.pieces('A مكتب الإيجار'), ['A', ' ', 'مكتب الإيجار']);
  for (const t of ['日本ホテル', 'Hotel مرحبا 5', 'กรุงเทพ hotel']) same(C.pieces(t).join(''), t);
});

// ----------------------------------------------------------------- layout

const lines = C.stampLines({ who: 'Harbour Rentals', purpose: 'Rental application', date: '2026-12-30', until: '2027-01-31', lang: 'en', code: 'K7Q-2MX' });

const wordy = C.stampLines({ who: 'W'.repeat(60), purpose: 'P'.repeat(60), date: '2026-12-30', until: '2027-01-31', lang: 'fr', code: 'K7Q-2MX' });

test('the same code gives the same pattern, another code gives another', () => {
  const at = (seed) => C.layoutStamp({ width: 1600, height: 1010, lines, seed, measure });
  same(at('a'), at('a'));
  ok(JSON.stringify(at('a')) !== JSON.stringify(at('b')));
});

test('cropping cannot remove the code: any 40% x 40% cut still has a whole one', () => {
  for (const [width, height] of [[1600, 1010], [1010, 1600], [1200, 1200], [640, 404]]) {
    for (let s = 0; s < 12; s++) {
      const { glyphs } = C.layoutStamp({ width, height, lines: s % 2 ? lines : wordy, seed: 'crop' + s, measure });
      const runs = new Map();
      for (const g of glyphs) if (g.code) (runs.get(g.code) || runs.set(g.code, []).get(g.code)).push(g);
      const whole = [...runs.values()].filter((r) => r.length === 7);
      const w = width * 0.4, h = height * 0.4;
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
        const x = ((width - w) * i) / 6, y = ((height - h) * j) / 6;
        ok(whole.some((r) => r.every((g) => g.x - g.s / 2 > x && g.x + g.s / 2 < x + w && g.y - g.s / 2 > y && g.y + g.s / 2 < y + h)),
          width + 'x' + height + ' seed ' + s + ': no whole code in the cut at ' + Math.round(x) + ',' + Math.round(y));
      }
    }
  }
});

test('no large unstamped patch anywhere on the page', () => {
  const width = 1600, height = 1010;
  for (let s = 0; s < 12; s++) {
    const { glyphs, size } = C.layoutStamp({ width, height, lines, seed: 'gap' + s, measure });
    for (let x = 0; x <= width; x += 40) for (let y = 0; y <= height; y += 40) {
      let best = Infinity;
      for (const g of glyphs) best = Math.min(best, Math.hypot(g.x - x, g.y - y));
      ok(best < size * 3.2, 'nearest letter to ' + x + ',' + y + ' is ' + Math.round(best) + 'px away');
    }
  }
});

test('a very long name still leaves the code all over the page', () => {
  const { glyphs } = C.layoutStamp({ width: 1600, height: 1010, lines: wordy, seed: 'long', measure });
  const quadrant = new Set(glyphs.filter((g) => g.code).map((g) => (g.x < 800 ? 'L' : 'R') + (g.y < 505 ? 'T' : 'B')));
  same(quadrant.size, 4);
  ok(glyphs.length < 5000, 'too many letters to draw quickly: ' + glyphs.length);
});

// ----------------------------------------------------------- hidden areas

test('hidden areas round outwards and stay on the page', () => {
  same(C.boxToPixels({ x: 0.101, y: 0.101, w: 0.1, h: 0.1 }, 100, 100), { x: 10, y: 10, w: 11, h: 11 });
  same(C.boxToPixels({ x: -0.1, y: 0.95, w: 0.3, h: 0.3 }, 100, 100), { x: 0, y: 95, w: 20, h: 5 });
});

test('four quarter turns bring a hidden area back', () => {
  const b = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
  let r = b;
  for (let i = 0; i < 4; i++) r = C.rotateBox(r);
  for (const k of ['x', 'y', 'w', 'h']) ok(Math.abs(r[k] - b[k]) < 1e-9, k);
  const once = C.rotateBox(b);
  ok(Math.abs(once.x - 0.4) < 1e-9 && Math.abs(once.y - 0.1) < 1e-9);
});

test('cropping moves hidden areas with the picture', () => {
  same(C.cropBox({ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), { x: 0, y: 0, w: 0.5, h: 0.5 });
  same(C.cropBox({ x: 0, y: 0, w: 0.2, h: 0.2 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), null);
  same(C.cropBox({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }).x, 0);
});

// -------------------------------------------------------------------- PDF

const text = (u8) => Array.from(u8, (b) => String.fromCharCode(b)).join('');

test('PDF offsets, lengths and page count are right', () => {
  const jpeg = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255);
  const pdf = text(C.buildPdf([{ jpeg: jpeg(500), width: 1600, height: 1010 }, { jpeg: jpeg(333), width: 1600, height: 1010 }, { jpeg: jpeg(77), width: 1000, height: 1500 }]));
  ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  same(pdf.slice(start, start + 4), 'xref');
  const rows = pdf.slice(start).match(/\d{10} 00000 n /g);
  rows.forEach((r, i) => ok(pdf.startsWith(i + 1 + ' 0 obj', Number(r.slice(0, 10))), 'object ' + (i + 1) + ' is not where the table says'));
  same(Number(/\/Size (\d+)/.exec(pdf)[1]), rows.length + 1);
  same(/\/Count (\d+)/.exec(pdf)[1], '2', 'two cards share a page, the tall page gets its own');
  let at = 0, streams = 0;
  for (;;) {
    const m = /\/Length (\d+) >>\nstream\n/.exec(pdf.slice(at));
    if (!m) break;
    at += m.index + m[0].length + Number(m[1]);
    same(pdf.slice(at, at + 10), '\nendstream');
    streams++;
  }
  same(streams, 5);
});

test('a PDF carries no author, date or software name', () => {
  const pdf = text(C.buildPdf([{ jpeg: new Uint8Array(10), width: 10, height: 10 }]));
  ok(!/Author|Producer|Creator|CreationDate|Metadata|\/Info/.test(pdf));
});

test('file names are safe', () => {
  same(C.fileName('Crédit / Agricole: "Paris"', 'K7Q-2MX', 'pdf'), 'id-copy-credit-agricole-paris-K7Q-2MX.pdf');
  same(C.fileName('../../etc', 'K7Q-2MX', 'jpg'), 'id-copy-etc-K7Q-2MX.jpg');
  same(C.fileName('***', 'K7Q-2MX', 'jpg'), 'id-copy-K7Q-2MX.jpg');
});

// --------------------------------------------------------------- the list

const entry = (o) => Object.assign({ id: 'a1', code: 'K7Q-2MX', who: 'Acme', purpose: 'Rental', date: '2026-12-01', until: '', status: 'out' }, o);

test('damaged backups cannot damage the list', () => {
  same(C.readList(null), []);
  same(C.readList([null, 5, {}, { id: 'x' }, { id: '<img>', who: 'A' }, entry(), entry()]).length, 1);
  const e = C.readList([entry({ status: 'hacked', date: '2026-99-99', code: 'O0O-111', extra: 1 })])[0];
  same(e, { id: 'a1', who: 'Acme', code: '', purpose: 'Rental', date: '', until: '', status: 'out' });
});

test('restoring a backup never overwrites what is here', () => {
  const merged = C.mergeLists([entry({ status: 'deleted' })], [entry(), entry({ id: 'b2', who: 'Beta' })]);
  same(merged.map((e) => e.id + e.status), ['a1deleted', 'b2out']);
});

test('copies past their date come first, deleted ones last', () => {
  const list = [entry({ id: '1', status: 'deleted', until: '2026-01-01' }), entry({ id: '2', date: '2026-12-20' }), entry({ id: '3', date: '2026-01-01', until: '2026-06-01' })];
  same(C.sortList(list, '2026-12-30').map((e) => e.id), ['3', '2', '1']);
  ok(!C.isPastDate(entry({ until: '2026-12-30' }), '2026-12-30'), 'the last valid day is still valid');
});

test('a partly readable code still finds the leaker', () => {
  const list = [entry(), entry({ id: 'b', who: 'Beta', code: 'ZZZ-999' })];
  for (const q of ['K7Q-2MX', 'k7q2mx', 'K7Q 2MX', '7Q-2', 'acm']) same(C.searchList(list, q).map((e) => e.who), ['Acme'], q);
  same(C.searchList(list, '2M').length, 0, 'two characters are not enough to accuse anyone');
  same(C.searchList(list, '').length, 2);
});

// --------------------------------------------------------------- languages

test('every language has every phrase, with the same blanks to fill', () => {
  const blanks = (s) => (s.match(/\{\w+\}/g) || []).sort();
  for (const lang in I.TEXT) {
    ok(I.NAMES[lang], lang + ' needs a name');
    same(Object.keys(I.TEXT[lang]).sort(), Object.keys(I.TEXT.en).sort(), lang);
    for (const key in I.TEXT.en) {
      ok(I.TEXT[lang][key].trim(), lang + '.' + key + ' is empty');
      same(blanks(I.TEXT[lang][key]), blanks(I.TEXT.en[key]), lang + '.' + key);
    }
  }
});

test('the deletion request names the copy, in every language', () => {
  for (const lang in I.TEXT) {
    I.lang = lang;
    const letter = I.letter(entry(), C.formatDate('2026-12-01', I.locale));
    for (const part of ['Acme', '2026', 'K7Q-2MX', 'Rental']) ok(letter.includes(part), lang + ': ' + part);
    const bare = I.letter(entry({ code: '', date: '', purpose: '' }), '');
    ok(!/undefined|null|[{}]|\n\n\n/.test(bare), lang + ': ' + bare);
  }
  I.lang = 'en';
});

test('names that look like blanks are left alone', () => {
  same(I.t('madeFor', { who: '{date} $& $1' }), 'That copy was made for {date} $& $1.');
});

test('an unknown language falls back to English', () => {
  I.lang = 'xx';
  same(I.lang, 'en');
  same(I.count('matches', 1), '1 match');
  same(I.count('matches', 0), '0 matches');
});

for (const f of failures) log('FAIL  ' + f);
log(passed + ' passed, ' + failures.length + ' failed');
if (failures.length) { if (typeof process === 'object') process.exitCode = 1; else quit(1); }
