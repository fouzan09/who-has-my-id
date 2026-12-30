/*
 * Core logic: no DOM, no network, no dependencies.
 * Runs in the browser as `Core`, and in Node or JavaScriptCore for tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------- codes

  // No 0/O, 1/I/L: a code has to survive being read off a blurry photo.
  const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const CODE_LENGTH = 6;

  /**
   * Make a copy code such as "K7Q-2MX".
   * @param {(n:number)=>Uint8Array} randomBytes cryptographic byte source
   * @param {Set<string>} [taken] codes already in use
   */
  function makeCode(randomBytes, taken) {
    const limit = 256 - (256 % ALPHABET.length); // reject above this, or some letters come up more often
    for (;;) {
      let raw = '';
      while (raw.length < CODE_LENGTH) {
        for (const b of randomBytes(16)) {
          if (b < limit && raw.length < CODE_LENGTH) raw += ALPHABET[b % ALPHABET.length];
        }
      }
      const code = raw.slice(0, 3) + '-' + raw.slice(3);
      if (!taken || !taken.has(code)) return code;
    }
  }

  function plainCode(text) {
    return String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  }

  // ------------------------------------------------------- stamp wording

  const LANGUAGES = {
    en: { name: 'English', only: 'COPY ONLY FOR', until: 'valid until',
      purposes: ['Rental application', 'Hotel check-in', 'Job application', 'Bank account', 'Car hire', 'Phone contract'] },
    es: { name: 'Español', only: 'COPIA SOLO PARA', until: 'válida hasta',
      purposes: ['Solicitud de alquiler', 'Registro de hotel', 'Solicitud de empleo', 'Cuenta bancaria', 'Alquiler de coche', 'Contrato telefónico'] },
    fr: { name: 'Français', only: 'COPIE UNIQUEMENT POUR', until: 'valable jusqu’au',
      purposes: ['Dossier de location', 'Arrivée à l’hôtel', 'Candidature', 'Compte bancaire', 'Location de voiture', 'Contrat téléphonique'] },
    de: { name: 'Deutsch', only: 'KOPIE NUR FÜR', until: 'gültig bis',
      purposes: ['Mietbewerbung', 'Hotel-Check-in', 'Bewerbung', 'Bankkonto', 'Mietwagen', 'Handyvertrag'] },
    it: { name: 'Italiano', only: 'COPIA SOLO PER', until: 'valida fino al',
      purposes: ['Richiesta di affitto', 'Check-in in hotel', 'Candidatura di lavoro', 'Conto bancario', 'Noleggio auto', 'Contratto telefonico'] },
    pt: { name: 'Português', only: 'CÓPIA APENAS PARA', until: 'válida até',
      purposes: ['Pedido de arrendamento', 'Check-in no hotel', 'Candidatura a emprego', 'Conta bancária', 'Aluguer de carro', 'Contrato de telemóvel'] },
    nl: { name: 'Nederlands', only: 'KOPIE ALLEEN VOOR', until: 'geldig tot',
      purposes: ['Huuraanvraag', 'Inchecken hotel', 'Sollicitatie', 'Bankrekening', 'Autohuur', 'Telefoonabonnement'] },
    id: { name: 'Bahasa Indonesia', only: 'SALINAN HANYA UNTUK', until: 'berlaku hingga',
      purposes: ['Pengajuan sewa', 'Check-in hotel', 'Lamaran kerja', 'Rekening bank', 'Sewa mobil', 'Kontrak telepon'] },
  };

  function isDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
    const d = new Date(iso + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === iso;
  }

  function formatDate(iso, lang) {
    if (!isDate(iso)) return '';
    return new Intl.DateTimeFormat(lang || 'en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }).format(new Date(iso + 'T00:00:00Z'));
  }

  function clean(text, max) {
    // Control and direction-override characters could make the stamp read as something else.
    return String(text == null ? '' : text)
      .normalize('NFC')
      .replace(/[\u0000-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max || 60);
  }

  /** The wording for the two kinds of row. The code is printed after every phrase in `long`. */
  function stampLines(s) {
    const lang = LANGUAGES[s.lang] ? s.lang : 'en';
    const words = LANGUAGES[lang];
    const locale = lang === 'en' ? 'en-GB' : lang;
    const who = clean(s.who) || '…';
    const why = [clean(s.purpose), formatDate(s.date, locale)].filter(Boolean).join(' · ');
    const end = isDate(s.until) ? words.until + ' ' + formatDate(s.until, locale) : '';
    return { long: [words.only + ' ' + who, why, end].filter(Boolean), code: s.code };
  }

  // ---------------------------------------------------------- randomness

  /** Small seeded generator, so the preview and the exported file match exactly. */
  function seeded(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return function () {
      h = (h + 0x6D2B79F5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // -------------------------------------------------------- stamp layout

  const RTL_RUN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC][\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\s]*/;
  const SIMPLE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{N}\p{P}\p{S}\s]+$/u;

  /**
   * Split text into pieces that can be drawn one at a time along a curve.
   * Letters that join or stack (Arabic, Devanagari, Thai...) stay whole, or they'd be misdrawn.
   */
  function pieces(text) {
    const out = [];
    let rest = text;
    while (rest) {
      const m = RTL_RUN.exec(rest);
      const before = m ? rest.slice(0, m.index) : rest;
      for (const word of before.split(/(\s+)/)) {
        if (!word) continue;
        if (SIMPLE.test(word)) out.push(...Array.from(word));
        else out.push(word);
      }
      if (!m) break;
      out.push(m[0]);
      rest = rest.slice(m.index + m[0].length);
    }
    return out;
  }

  /**
   * Place every piece of the stamp on a page.
   * Rows are tilted and wavy, and each copy code gives a different pattern, so there
   * is no repeating tile to subtract and no edge to crop the stamp off.
   *
   * @param {{width:number,height:number,lines:{long:string[],code:string},
   *          seed:string,measure:(piece:string)=>number}} o  measure() returns width at font size 1
   * @returns {{size:number, glyphs:Array<{t:string,x:number,y:number,r:number,s:number,code:number}>}}
   *          code is 0, or a number shared by the pieces of one printed copy code
   */
  function layoutStamp(o) {
    const rnd = seeded(o.seed);
    const { width, height } = o;
    const size = Math.sqrt(width * height) * 0.031;
    const tilt = -(20 + rnd() * 12) * Math.PI / 180;
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    const reach = Math.sqrt(width * width + height * height) / 2 + size * 2;
    const rowGap = size * 2.15;
    const glyphs = [];
    let codeRun = 0;

    const parts = (text, isCode) => pieces(text).map((t) => ({ t, w: o.measure(t), isCode }));
    const gap = { t: '  ', w: o.measure('  '), isCode: false };
    const code = [gap, ...parts(o.lines.code, true), gap];
    const longRow = o.lines.long.flatMap((phrase) => [...parts(phrase), ...code]);
    // Every second row is only the code. Its spacing can't depend on how long the name is.
    const codeRow = code.slice(1);
    const stagger = [rnd(), rnd()];
    // A code of wide letters (WWW-MMM) is printed smaller, so it still fits whole in a small cut.
    const codeWidth = parts(o.lines.code, true).reduce((n, p) => n + p.w, 0);
    const codeSize = Math.min(size, (Math.sqrt(width * height) * 0.135) / codeWidth);

    let row = 0;
    for (let v = -reach; v <= reach; v += rowGap, row++) {
      const kind = row % 2;
      const seq = kind ? codeRow : longRow;
      const s = (kind ? codeSize : size) * (0.92 + rnd() * 0.16);
      const amp = size * (0.25 + rnd() * 0.35);
      const k = (Math.PI * 2) / (size * (16 + rnd() * 12));
      const phase = rnd() * Math.PI * 2;
      const total = seq.reduce((n, p) => n + p.w * s, 0);
      // Step each kind of row along by the golden ratio, so codes never line up and leave a gap.
      stagger[kind] = (stagger[kind] + 0.382 + (rnd() - 0.5) * 0.06) % 1;
      let u = -reach - stagger[kind] * total;
      let wasCode = false;
      for (let i = 0; u < reach; i++) {
        const p = seq[i % seq.length];
        const w = p.w * s;
        if (p.isCode && !wasCode) codeRun++;
        wasCode = p.isCode;
        const mid = u + w / 2;
        const lift = v + amp * Math.sin(mid * k + phase);
        const x = width / 2 + mid * cos - lift * sin;
        const y = height / 2 + mid * sin + lift * cos;
        const margin = w / 2 + s;
        if (p.t.trim() && x > -margin && x < width + margin && y > -margin && y < height + margin) {
          glyphs.push({
            t: p.t, x, y, s,
            r: tilt + Math.atan(amp * k * Math.cos(mid * k + phase)),
            code: p.isCode ? codeRun : 0,
          });
        }
        u += w;
      }
    }
    return { size, glyphs };
  }

  /** Fine crossing lines, like the background of a banknote. Returns arrays of [x, y]. */
  function layoutLines(width, height, seed) {
    const rnd = seeded(seed + '/lines');
    const lines = [];
    const size = Math.sqrt(width * height);
    for (let b = 0; b < 7; b++) {
      const base = height * ((b + rnd()) / 7);
      const amp = size * (0.05 + rnd() * 0.07);
      const k = (Math.PI * 2) / (size * (0.5 + rnd() * 0.6));
      const phase = rnd() * Math.PI * 2;
      const slope = (rnd() - 0.5) * 0.5;
      for (let strand = 0; strand < 4; strand++) {
        const pts = [];
        for (let i = 0; i <= 90; i++) {
          const x = (width * i) / 90;
          pts.push([x, base + slope * (x - width / 2) + amp * Math.sin(x * k + phase + strand * 0.28) * (1 - strand * 0.12)]);
        }
        lines.push(pts);
      }
    }
    return lines;
  }

  // ---------------------------------------------------------- hidden areas

  /** Turn a hidden area (fractions of the page) into whole pixels, always rounding outwards. */
  function boxToPixels(box, width, height) {
    const x = Math.max(0, Math.floor(box.x * width));
    const y = Math.max(0, Math.floor(box.y * height));
    return {
      x, y,
      w: Math.min(width, Math.ceil((box.x + box.w) * width)) - x,
      h: Math.min(height, Math.ceil((box.y + box.h) * height)) - y,
    };
  }

  /** Rotate a hidden area with the page, a quarter turn clockwise. */
  function rotateBox(b) {
    return { x: 1 - b.y - b.h, y: b.x, w: b.h, h: b.w };
  }

  /** Re-express a hidden area after cropping. Returns null if it is now outside the page. */
  function cropBox(b, crop) {
    const x0 = Math.max(0, (b.x - crop.x) / crop.w);
    const y0 = Math.max(0, (b.y - crop.y) / crop.h);
    const x1 = Math.min(1, (b.x + b.w - crop.x) / crop.w);
    const y1 = Math.min(1, (b.y + b.h - crop.y) / crop.h);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  // ------------------------------------------------------------------ PDF

  function latin1(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xFF;
    return bytes;
  }

  /**
   * Build a PDF from JPEG pages. Only the flattened pictures go in: no text layer,
   * no original image, no author, no dates.
   * @param {Array<{jpeg:Uint8Array,width:number,height:number}>} images
   */
  function buildPdf(images) {
    const PAGE_W = 595, PAGE_H = 842, MARGIN = 36, GAP = 24;
    const sheets = [[]];
    let top = PAGE_H - MARGIN;
    images.forEach((im, i) => {
      const scale = Math.min((PAGE_W - 2 * MARGIN) / im.width, (PAGE_H - 2 * MARGIN) / im.height);
      const w = im.width * scale, h = im.height * scale;
      if (sheets[sheets.length - 1].length && top - h < MARGIN) { sheets.push([]); top = PAGE_H - MARGIN; }
      sheets[sheets.length - 1].push({ i, x: (PAGE_W - w) / 2, y: top - h, w, h });
      top -= h + GAP;
    });

    const chunks = [];
    const offsets = [];
    let length = 0;
    const put = (part) => {
      const bytes = typeof part === 'string' ? latin1(part) : part;
      chunks.push(bytes);
      length += bytes.length;
    };
    const object = (n, ...body) => { offsets[n] = length; put(n + ' 0 obj\n'); body.forEach(put); put('\nendobj\n'); };
    const f = (n) => n.toFixed(2);

    const imageAt = (i) => 3 + i;
    const pageAt = (p) => 3 + images.length + p * 2;

    put('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Count ' + sheets.length + ' /Kids [' + sheets.map((_, p) => pageAt(p) + ' 0 R').join(' ') + '] >>');
    images.forEach((im, i) => {
      object(imageAt(i),
        '<< /Type /XObject /Subtype /Image /Width ' + im.width + ' /Height ' + im.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.jpeg.length + ' >>\nstream\n',
        im.jpeg, '\nendstream');
    });
    sheets.forEach((sheet, p) => {
      const draw = sheet.map((b) => 'q ' + f(b.w) + ' 0 0 ' + f(b.h) + ' ' + f(b.x) + ' ' + f(b.y) + ' cm /I' + b.i + ' Do Q').join('\n');
      object(pageAt(p),
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] /Contents ' + (pageAt(p) + 1) + ' 0 R' +
        ' /Resources << /XObject << ' + sheet.map((b) => '/I' + b.i + ' ' + imageAt(b.i) + ' 0 R').join(' ') + ' >> >> >>');
      object(pageAt(p) + 1, '<< /Length ' + draw.length + ' >>\nstream\n' + draw + '\nendstream');
    });

    const xref = length;
    const count = offsets.length;
    let table = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (let n = 1; n < count; n++) table += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
    put(table + 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');

    const pdf = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) { pdf.set(c, at); at += c.length; }
    return pdf;
  }

  function fileName(who, code, extension) {
    const slug = clean(who, 40).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
    return ['id-copy', slug, code].filter(Boolean).join('-') + '.' + extension;
  }

  // ----------------------------------------------------- the list of copies

  const STATUSES = ['out', 'asked', 'deleted'];

  /** Validate one saved record. Anything malformed is dropped rather than half-trusted. */
  function readEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const who = clean(raw.who);
    const id = typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : null;
    if (!who || !id) return null;
    const p = plainCode(raw.code);
    return {
      id, who,
      code: p.length === CODE_LENGTH && [...p].every((c) => ALPHABET.includes(c)) ? p.slice(0, 3) + '-' + p.slice(3) : '',
      purpose: clean(raw.purpose),
      date: isDate(raw.date) ? raw.date : '',
      until: isDate(raw.until) ? raw.until : '',
      status: STATUSES.includes(raw.status) ? raw.status : 'out',
    };
  }

  function readList(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(readEntry).filter((e) => {
      if (!e || seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    });
  }

  /** Merge a backup into the current list. What is already on this device wins. */
  function mergeLists(current, incoming) {
    const have = new Set(current.map((e) => e.id));
    return current.concat(incoming.filter((e) => !have.has(e.id)));
  }

  function isPastDate(entry, today) {
    return entry.status !== 'deleted' && !!entry.until && entry.until < today;
  }

  /** Needs-attention first, then newest. Copies confirmed deleted go last. */
  function sortList(list, today) {
    const rank = (e) => (e.status === 'deleted' ? 2 : isPastDate(e, today) ? 0 : 1);
    return list.slice().sort((a, b) => rank(a) - rank(b) || (b.date || '').localeCompare(a.date || '') || a.who.localeCompare(b.who));
  }

  /** Search by name, purpose, or any 3+ readable characters of a copy code. */
  function searchList(list, query) {
    const q = clean(query).toLowerCase();
    if (!q) return list;
    const code = plainCode(query);
    return list.filter((e) =>
      e.who.toLowerCase().includes(q) || e.purpose.toLowerCase().includes(q) ||
      (code.length >= 3 && plainCode(e.code).includes(code)));
  }

  function deletionRequest(e) {
    const when = e.date ? 'On ' + formatDate(e.date, 'en-GB') + ' I gave ' : 'I gave ';
    const forWhat = e.purpose ? ' for this purpose: ' + e.purpose + '.' : '.';
    const mark = e.code ? ' The copy is marked with the code ' + e.code + '.' : '';
    return 'Hello,\n\n' + when + e.who + ' a copy of my identity document' + forWhat + mark +
      '\n\nThe copy is no longer needed for that purpose. Please delete it, along with any duplicates and backups, ' +
      'and confirm in writing when this is done. If you are legally required to keep it, please tell me which law ' +
      'applies and when the copy will be deleted.\n\nThank you.';
  }

  return {
    ALPHABET, LANGUAGES, STATUSES,
    makeCode, plainCode, isDate, formatDate, clean, stampLines,
    seeded, pieces, layoutStamp, layoutLines,
    boxToPixels, rotateBox, cropBox,
    buildPdf, fileName,
    readList, mergeLists, isPastDate, sortList, searchList, deletionRequest,
  };
});
