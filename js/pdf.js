/*
 * A small reader for scanned PDFs: pages made of pictures and simple shapes.
 *
 * The rule is draw it exactly or refuse. Anything this file doesn't fully understand
 * (visible text, notes drawn on top, unusual compression) stops with a clear message.
 * It never skips something and carries on, because the thing it skipped could be a
 * black box that someone drew over their document number.
 */
(function (root) {
  'use strict';

  class Refused extends Error {
    /** @param {'locked'|'complex'|'damaged'} reason */
    constructor(reason, detail) { super(detail || reason); this.reason = reason; }
  }
  const complex = (detail) => new Refused('complex', detail);
  const damaged = (detail) => new Refused('damaged', detail);

  // --------------------------------------------------------------- objects

  class Name { constructor(name) { this.name = name; } }
  class Ref { constructor(num) { this.num = num; } }
  class Word { constructor(word) { this.word = word; } }
  class Stream { constructor(dict, bytes) { this.dict = dict; this.bytes = bytes; } }
  const END = new Word('');
  const nameOf = (v) => (v instanceof Name ? v.name : '');

  const SPACE = new Set([0, 9, 10, 12, 13, 32]);
  const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

  class Reader {
    constructor(bytes, at) { this.b = bytes; this.at = at || 0; }

    skip() {
      const b = this.b;
      for (;;) {
        while (this.at < b.length && SPACE.has(b[this.at])) this.at++;
        if (b[this.at] !== 37) return;
        while (this.at < b.length && b[this.at] !== 10 && b[this.at] !== 13) this.at++; // % comment
      }
    }

    regular() {
      let s = '';
      while (this.at < this.b.length && !SPACE.has(this.b[this.at]) && !DELIMITER.has(this.b[this.at])) s += String.fromCharCode(this.b[this.at++]);
      return s;
    }

    /** Next object, or a Word for operators and keywords. */
    next(depth) {
      if ((depth || 0) > 60) throw damaged('nested too deeply');
      this.skip();
      const b = this.b, c = b[this.at];
      if (c === undefined) return END;
      if (c === 47) { // /Name
        this.at++;
        return new Name(this.regular().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
      }
      if (c === 40) return this.string();
      if (c === 60 && b[this.at + 1] === 60) {
        this.at += 2;
        const dict = new Map();
        for (;;) {
          this.skip();
          if (b[this.at] === 62 && b[this.at + 1] === 62) { this.at += 2; return dict; }
          const key = this.next((depth || 0) + 1);
          if (!(key instanceof Name)) throw damaged('dictionary key');
          dict.set(key.name, this.value((depth || 0) + 1));
        }
      }
      if (c === 60) { // <hex string>
        let hex = '';
        for (this.at++; this.at < b.length && b[this.at] !== 62; this.at++) if (!SPACE.has(b[this.at])) hex += String.fromCharCode(b[this.at]);
        this.at++;
        if (hex.length % 2) hex += '0';
        return Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));
      }
      if (c === 91) {
        this.at++;
        const list = [];
        for (;;) {
          this.skip();
          if (b[this.at] === 93) { this.at++; return list; }
          if (this.at >= b.length) throw damaged('array');
          list.push(this.value((depth || 0) + 1));
        }
      }
      if (DELIMITER.has(c)) { this.at++; return new Word(String.fromCharCode(c)); }
      const word = this.regular();
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return Number(word);
      if (word === 'true') return true;
      if (word === 'false') return false;
      if (word === 'null') return null;
      return new Word(word);
    }

    /** Next object, understanding "12 0 R". */
    value(depth) {
      const v = this.next(depth);
      if (v === END) throw damaged('unexpected end');
      if (!Number.isInteger(v) || v < 0) return v;
      const back = this.at;
      const gen = this.next(depth);
      if (Number.isInteger(gen) && gen >= 0) {
        const r = this.next(depth);
        if (r instanceof Word && r.word === 'R') return new Ref(v);
      }
      this.at = back;
      return v;
    }

    string() {
      const out = [];
      const b = this.b;
      let open = 1;
      for (this.at++; this.at < b.length; this.at++) {
        let c = b[this.at];
        if (c === 92) {
          c = b[++this.at];
          const plain = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[c];
          if (plain !== undefined) out.push(plain);
          else if (c >= 48 && c <= 55) {
            let n = 0;
            for (let i = 0; i < 3 && b[this.at] >= 48 && b[this.at] <= 55; i++) n = n * 8 + b[this.at++] - 48;
            this.at--;
            out.push(n & 255);
          } else if (c === 13) { if (b[this.at + 1] === 10) this.at++; } else if (c !== 10) out.push(c);
          continue;
        }
        if (c === 40) open++;
        if (c === 41 && --open === 0) { this.at++; return Uint8Array.from(out); }
        out.push(c);
      }
      throw damaged('string');
    }
  }

  // ----------------------------------------------------------- compression

  async function inflate(bytes, limit) {
    const chunks = [];
    let total = 0;
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > limit) { reader.cancel().catch(() => {}); throw complex('too large'); }
        chunks.push(value);
      }
    } catch (e) {
      // Some writers leave a stray byte after the data. Keep what came out; lengths are checked later.
      if (e instanceof Refused || !total) throw e instanceof Refused ? e : damaged('compressed data');
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  function ascii85(bytes) {
    const out = [];
    let group = [];
    for (const c of bytes) {
      if (SPACE.has(c)) continue;
      if (c === 126) break;
      if (c === 122 && !group.length) { out.push(0, 0, 0, 0); continue; }
      if (c < 33 || c > 117) throw damaged('ascii85');
      group.push(c - 33);
      if (group.length === 5) {
        const n = group.reduce((a, d) => a * 85 + d, 0);
        out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
        group = [];
      }
    }
    if (group.length > 1) {
      const keep = group.length - 1;
      while (group.length < 5) group.push(84);
      const n = group.reduce((a, d) => a * 85 + d, 0);
      out.push(...[(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].slice(0, keep));
    }
    return Uint8Array.from(out);
  }

  /** Undo the row-by-row prediction that PDFs borrow from PNG and TIFF. */
  function unpredict(data, parms, get) {
    const kind = get(parms, 'Predictor') || 1;
    if (kind === 1) return data;
    const colors = get(parms, 'Colors') || 1, bits = get(parms, 'BitsPerComponent') || 8, columns = get(parms, 'Columns') || 1;
    const step = Math.max(1, (colors * bits) >> 3);
    const row = Math.ceil((colors * bits * columns) / 8);
    if (kind === 2) {
      if (bits !== 8) throw complex('predictor');
      const out = data.slice();
      for (let r = 0; r + row <= out.length; r += row) for (let i = step; i < row; i++) out[r + i] = (out[r + i] + out[r + i - step]) & 255;
      return out;
    }
    if (kind < 10) throw complex('predictor');
    const rows = Math.floor(data.length / (row + 1));
    const out = new Uint8Array(rows * row);
    for (let r = 0; r < rows; r++) {
      const from = r * (row + 1), to = r * row, type = data[from];
      if (type > 4) throw damaged('predictor');
      for (let i = 0; i < row; i++) {
        const a = i >= step ? out[to + i - step] : 0;
        const b = r ? out[to + i - row] : 0;
        const c = r && i >= step ? out[to + i - row - step] : 0;
        let add = 0;
        if (type === 1) add = a;
        else if (type === 2) add = b;
        else if (type === 3) add = (a + b) >> 1;
        else if (type === 4) {
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        out[to + i] = (data[from + 1 + i] + add) & 255;
      }
    }
    return out;
  }

  // -------------------------------------------------------------- document

  const MAX_BYTES = 400e6; // one unpacked stream

  class Document {
    static async open(bytes) {
      const doc = new Document();
      doc.objects = new Map();
      doc.trailer = new Map();
      await doc.scan(bytes);
      if (doc.trailer.has('Encrypt')) throw new Refused('locked');
      if (!(doc.get(doc.trailer, 'Root') instanceof Map)) throw damaged('no catalogue');
      return doc;
    }

    resolve(v) {
      for (let i = 0; v instanceof Ref; i++) {
        if (i > 20) throw damaged('reference loop');
        v = this.objects.has(v.num) ? this.objects.get(v.num) : null;
      }
      return v;
    }
    get(dict, key) { return dict instanceof Map ? this.resolve(dict.get(key)) : undefined; }

    /**
     * Walk the file from start to end instead of trusting its index. Later versions of an
     * object replace earlier ones, which is how PDFs record edits.
     */
    async scan(bytes) {
      const head = String.fromCharCode(...bytes.subarray(0, 1024));
      if (!head.includes('%PDF-')) throw damaged('not a PDF');
      const r = new Reader(bytes, head.indexOf('%PDF-'));
      const packed = [];
      let order = 0;
      const when = new Map();
      const put = (num, value, at) => { if (!(when.get(num) > at)) { when.set(num, at); this.objects.set(num, value); } };
      for (;;) {
        r.skip();
        if (r.at >= bytes.length) break;
        const start = r.at;
        let v;
        try { v = r.next(); } catch { r.at = start + 1; continue; }
        if (v instanceof Word && v.word === 'trailer') {
          const t = r.value();
          if (t instanceof Map) for (const [k, x] of t) this.trailer.set(k, x);
          continue;
        }
        if (!Number.isInteger(v)) continue;
        const back = r.at;
        const gen = r.next(), word = r.next();
        if (!Number.isInteger(gen) || !(word instanceof Word) || word.word !== 'obj') { r.at = back; continue; }
        let value = r.value();
        const after = r.at;
        const w = r.next();
        if (w instanceof Word && w.word === 'stream' && value instanceof Map) {
          let from = r.at;
          if (bytes[from] === 13) from++;
          if (bytes[from] === 10) from++;
          value = new Stream(value, this.streamBytes(bytes, from, value));
          r.at = from + value.bytes.length;
          const type = nameOf(value.dict.get('Type'));
          if (type === 'XRef') for (const k of ['Root', 'Encrypt']) if (value.dict.has(k)) this.trailer.set(k, value.dict.get(k));
          if (type === 'ObjStm') packed.push([value, order]);
        } else if (!(w instanceof Word && w.word === 'endobj')) r.at = after;
        put(v, value, order++);
      }
      if (this.trailer.has('Encrypt')) return;
      for (const [stream, at] of packed) {
        const data = await this.unpack(stream);
        const first = this.get(stream.dict, 'First'), n = this.get(stream.dict, 'N');
        const index = new Reader(data);
        for (let i = 0; i < n; i++) {
          const num = index.next(), offset = index.next();
          if (!Number.isInteger(num) || !Number.isInteger(offset)) throw damaged('object stream');
          put(num, new Reader(data, first + offset).value(), at);
        }
      }
    }

    streamBytes(bytes, from, dict) {
      const endsAt = (at) => {
        const r = new Reader(bytes, at);
        const w = r.next();
        return w instanceof Word && w.word === 'endstream';
      };
      let length = dict.get('Length');
      if (length instanceof Ref) length = this.resolve(length); // known only if it came earlier in the file
      if (Number.isInteger(length) && from + length <= bytes.length && endsAt(from + length)) return bytes.subarray(from, from + length);
      const mark = [...'endstream'].map((c) => c.charCodeAt(0));
      for (let i = from; (i = bytes.indexOf(101, i)) !== -1; i++) {
        if (mark.every((c, k) => bytes[i + k] === c)) {
          let end = i;
          if (bytes[end - 1] === 10) end--;
          if (bytes[end - 1] === 13) end--;
          return bytes.subarray(from, end);
        }
      }
      throw damaged('stream');
    }

    filters(stream) {
      const list = (v) => (v == null ? [] : Array.isArray(v) ? v.map((x) => this.resolve(x)) : [v]);
      const names = list(this.get(stream.dict, 'Filter')).map(nameOf);
      const parms = list(this.get(stream.dict, 'DecodeParms'));
      return names.map((name, i) => ({ name, parms: parms[i] }));
    }

    /** Undo every filter. Stops before a picture format, and says which one it was. */
    async unpackTo(stream) {
      let data = stream.bytes;
      if (stream.dict.has('F')) throw complex('external file');
      for (const { name, parms } of this.filters(stream)) {
        if (name === 'FlateDecode' || name === 'Fl') data = unpredict(await inflate(data, MAX_BYTES), parms, (d, k) => this.get(d, k));
        else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data);
        else if (name === 'DCTDecode' || name === 'DCT') return { data, picture: 'jpeg' };
        else throw complex(name);
      }
      return { data, picture: '' };
    }
    async unpack(stream) {
      const { data, picture } = await this.unpackTo(stream);
      if (picture) throw damaged('unexpected picture');
      return data;
    }

    /** Every page, with the settings it inherits. */
    pages() {
      const found = [];
      const seen = new Set();
      const walk = (node, inherited, depth) => {
        if (!(node instanceof Map) || seen.has(node) || depth > 40) throw damaged('page list');
        seen.add(node);
        const own = new Map(inherited);
        for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node.has(k)) own.set(k, node.get(k));
        const kids = this.get(node, 'Kids');
        if (Array.isArray(kids)) for (const k of kids) walk(this.resolve(k), own, depth + 1);
        else found.push(new Map([...node, ...own]));
      };
      walk(this.get(this.get(this.trailer, 'Root'), 'Pages'), new Map(), 0);
      return found;
    }
  }

  // --------------------------------------------------------------- colours

  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  function css(space, values) {
    if (space === 1) return 'rgb(' + [values[0], values[0], values[0]].map(byte) + ')';
    if (space === 3) return 'rgb(' + values.slice(0, 3).map(byte) + ')';
    throw complex('colour');
  }

  /** How many numbers make a colour: 1 for grey, 3 for RGB. */
  function components(doc, space) {
    space = doc.resolve(space);
    const name = nameOf(space) || (Array.isArray(space) ? nameOf(doc.resolve(space[0])) : '');
    if (name === 'DeviceGray' || name === 'CalGray' || name === 'G') return 1;
    if (name === 'DeviceRGB' || name === 'CalRGB' || name === 'RGB') return 3;
    if (name === 'ICCBased') {
      const profile = doc.resolve(space[1]);
      const n = profile instanceof Stream && doc.get(profile.dict, 'N');
      if (n === 1 || n === 3) return n;
    }
    throw complex('colour space ' + name);
  }

  // -------------------------------------------------------------- pictures

  /** Photos inside PDFs ignore the phone's "turn me sideways" flag, so take it out before decoding. */
  function withoutExif(jpeg) {
    if (jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) throw damaged('jpeg');
    const keep = [jpeg.subarray(0, 2)];
    let at = 2;
    while (at + 4 <= jpeg.length && jpeg[at] === 0xFF && jpeg[at + 1] !== 0xDA) {
      if (jpeg[at + 1] === 0xFF) { at++; continue; }
      const end = at + 2 + ((jpeg[at + 2] << 8) | jpeg[at + 3]);
      if (jpeg[at + 1] !== 0xE1) keep.push(jpeg.subarray(at, end));
      at = end;
    }
    keep.push(jpeg.subarray(at));
    return new Blob(keep, { type: 'image/jpeg' });
  }

  function defaultDecode(decode, n) {
    return decode == null || (decode.length === n * 2 && decode.every((v, i) => v === i % 2));
  }

  async function readImage(doc, stream, asMask) {
    const d = stream.dict;
    const width = doc.get(d, 'Width'), height = doc.get(d, 'Height');
    if (!(width > 0 && height > 0)) throw damaged('picture size');
    if (width * height > 120e6) throw complex('too large');
    if (doc.get(d, 'ImageMask') === true) throw complex('stencil');
    if (d.has('Mask') && doc.get(d, 'Mask') !== null) throw complex('mask');
    const { data, picture } = await doc.unpackTo(stream);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    const decode = doc.get(d, 'Decode');

    if (picture === 'jpeg') {
      if (asMask) throw complex('mask');
      const n = d.has('ColorSpace') ? components(doc, d.get('ColorSpace')) : 3;
      if (!defaultDecode(decode, n)) throw complex('decode');
      let bitmap;
      try { bitmap = await createImageBitmap(withoutExif(data)); } catch (e) { throw e instanceof Refused ? e : damaged('jpeg'); }
      if (bitmap.width !== width || bitmap.height !== height) throw damaged('jpeg size');
      g.drawImage(bitmap, 0, 0);
      bitmap.close();
    } else {
      const bits = doc.get(d, 'BitsPerComponent') || 8;
      if (![1, 2, 4, 8].includes(bits)) throw complex('bit depth');
      let space = doc.resolve(d.get('ColorSpace'));
      let palette = null, n;
      if (Array.isArray(space) && /^(Indexed|I)$/.test(nameOf(doc.resolve(space[0])))) {
        const table = doc.resolve(space[3]);
        const base = components(doc, space[1]);
        const raw = table instanceof Stream ? await doc.unpack(table) : table;
        if (!(raw instanceof Uint8Array)) throw damaged('palette');
        palette = (v) => (base === 1 ? [raw[v], raw[v], raw[v]] : [raw[v * 3], raw[v * 3 + 1], raw[v * 3 + 2]]);
        if (decode != null) throw complex('decode');
        n = 1;
      } else n = components(doc, space);
      const flipped = !palette && n === 1 && Array.isArray(decode) && decode[0] === 1 && decode[1] === 0;
      if (!palette && !flipped && !defaultDecode(decode, n)) throw complex('decode');
      const row = Math.ceil((width * n * bits) / 8);
      if (data.length < row * height) throw damaged('picture data');
      const image = g.createImageData(width, height);
      const px = image.data;
      const top = (1 << bits) - 1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (i) => {
          if (bits === 8) return data[y * row + x * n + i];
          const bit = (x * n + i) * bits;
          return (data[y * row + (bit >> 3)] >> (8 - bits - (bit & 7))) & top;
        };
        const o = (y * width + x) * 4;
        if (palette) { const c = palette(at(0)); px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; }
        else if (n === 1) { const v = Math.round((at(0) * 255) / top); px[o] = px[o + 1] = px[o + 2] = flipped ? 255 - v : v; }
        else for (let i = 0; i < 3; i++) px[o + i] = Math.round((at(i) * 255) / top);
        px[o + 3] = 255;
      }
      g.putImageData(image, 0, 0);
    }

    const soft = doc.get(d, 'SMask');
    if (soft instanceof Stream) {
      if (asMask || soft.dict.has('Matte')) throw complex('mask');
      const mask = await readImage(doc, soft, true);
      const fit = document.createElement('canvas');
      fit.width = width;
      fit.height = height;
      const m = fit.getContext('2d');
      m.drawImage(mask, 0, 0, width, height);
      const alpha = m.getImageData(0, 0, width, height).data;
      const image = g.getImageData(0, 0, width, height);
      for (let i = 0; i < alpha.length; i += 4) image.data[i + 3] = alpha[i];
      g.putImageData(image, 0, 0);
    }
    return canvas;
  }

  // ----------------------------------------------------------------- pages

  function applyState(doc, setting, state) {
    if (!(setting instanceof Map)) throw damaged('graphics state');
    for (const [k, to] of [['ca', 'fillA'], ['CA', 'strokeA']]) {
      if (!setting.has(k)) continue;
      const alpha = doc.get(setting, k);
      if (!(alpha >= 0 && alpha <= 1)) throw damaged('see-through');
      state[to] = alpha;
    }
    const blend = doc.get(setting, 'BM'), mask = doc.get(setting, 'SMask');
    if (blend !== undefined && nameOf(blend) !== 'Normal' && nameOf(blend) !== 'Compatible') throw complex('blending');
    if (mask !== undefined && nameOf(mask) !== 'None') throw complex('mask');
    if (setting.has('Font')) throw complex('text');
  }

  const IGNORED = new Set(['ri', 'i', 'MP', 'BMC', 'EMC', 'BX', 'EX', 'BT', 'ET', 'Tf', 'Td', 'TD', 'Tm', 'T*', 'Tc', 'Tw', 'Tz', 'TL', 'Ts']);

  /** Run a page's drawing instructions on a canvas. */
  async function draw(doc, g, bytes, resources, images, state, depth) {
    if (depth > 12) throw damaged('forms nested too deeply');
    const r = new Reader(bytes);
    const from = (group, name) => doc.get(doc.get(resources, group), nameOf(name));
    const stack = [];
    let args = [];
    let path = new Path2D(), clip = null, pen = [0, 0];
    const finish = () => {
      if (clip) g.clip(path, clip);
      clip = null;
      path = new Path2D();
    };
    const colour = (key, n, values) => { state[key + 'N'] = n; state[key] = css(n, values.length ? values : [0, 0, 0]); };

    for (;;) {
      const v = r.next();
      if (v === END) break;
      if (!(v instanceof Word)) { args.push(v); if (args.length > 5000) throw damaged('instructions'); continue; }
      const a = args;
      args = [];
      const op = v.word;
      const need = (n) => { if (a.length < n || a.slice(0, n).some((x) => typeof x !== 'number')) throw damaged(op); };
      switch (op) {
        case 'q': stack.push({ ...state }); g.save(); break;
        case 'Q': if (stack.length) { Object.assign(state, stack.pop()); g.restore(); } break;
        case 'cm': need(6); g.transform(...a.slice(0, 6)); break;
        case 'w': need(1); g.lineWidth = a[0] || 0.001; break;
        case 'J': need(1); g.lineCap = ['butt', 'round', 'square'][a[0]] || 'butt'; break;
        case 'j': need(1); g.lineJoin = ['miter', 'round', 'bevel'][a[0]] || 'miter'; break;
        case 'M': need(1); g.miterLimit = a[0]; break;
        case 'd': g.setLineDash(Array.isArray(a[0]) ? a[0] : []); g.lineDashOffset = a[1] || 0; break;
        case 'gs': applyState(doc, from('ExtGState', a[0]), state); break;

        case 'm': need(2); path.moveTo(a[0], a[1]); pen = [a[0], a[1]]; break;
        case 'l': need(2); path.lineTo(a[0], a[1]); pen = [a[0], a[1]]; break;
        case 'c': need(6); path.bezierCurveTo(...a.slice(0, 6)); pen = [a[4], a[5]]; break;
        case 'v': need(4); path.bezierCurveTo(pen[0], pen[1], ...a.slice(0, 4)); pen = [a[2], a[3]]; break;
        case 'y': need(4); path.bezierCurveTo(a[0], a[1], a[2], a[3], a[2], a[3]); pen = [a[2], a[3]]; break;
        case 'h': path.closePath(); break;
        case 're': need(4); path.rect(...a.slice(0, 4)); pen = [a[0], a[1]]; break;
        case 'W': clip = 'nonzero'; break;
        case 'W*': clip = 'evenodd'; break;
        case 'n': finish(); break;
        case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*':
          if (/[sb]/.test(op)) path.closePath();
          if (/[Bb]/.test(op) && (state.fillA < 1 || state.strokeA < 1)) throw complex('see-through'); // the two would mix
          if (/[fFBb]/.test(op)) { g.globalAlpha = state.fillA; g.fillStyle = state.fill; g.fill(path, op.endsWith('*') ? 'evenodd' : 'nonzero'); }
          if (/[SsBb]/.test(op)) { g.globalAlpha = state.strokeA; g.strokeStyle = state.stroke; g.stroke(path); }
          finish();
          break;

        case 'g': need(1); colour('fill', 1, a); break;
        case 'G': need(1); colour('stroke', 1, a); break;
        case 'rg': need(3); colour('fill', 3, a); break;
        case 'RG': need(3); colour('stroke', 3, a); break;
        case 'cs': case 'CS': {
          const named = from('ColorSpace', a[0]);
          colour(op === 'cs' ? 'fill' : 'stroke', components(doc, named === undefined || named === null ? a[0] : named), []);
          break;
        }
        case 'sc': case 'scn': need(state.fillN); colour('fill', state.fillN, a); break;
        case 'SC': case 'SCN': need(state.strokeN); colour('stroke', state.strokeN, a); break;

        case 'Tr': need(1); state.text = a[0]; break;
        case 'Tj': case 'TJ': case "'": case '"': {
          // Scanners put invisible, searchable text over the picture. Visible text would need the PDF's fonts.
          const shown = a.flat().some((x) => x instanceof Uint8Array && x.some((c) => c !== 32));
          // Fully see-through text is the other way of doing that.
          if (shown && state.text !== 3 && !(state.text === 0 && state.fillA === 0)) throw complex('text');
          break;
        }
        case 'BDC':
          if (nameOf(a[0]) === 'OC') throw complex('layers');
          break;

        case 'Do': {
          const x = from('XObject', a[0]);
          if (!(x instanceof Stream)) throw damaged('missing picture');
          if (x.dict.has('OC')) throw complex('layers');
          const kind = nameOf(doc.get(x.dict, 'Subtype'));
          if (kind === 'Image') {
            if (!images.has(x)) images.set(x, await readImage(doc, x));
            g.save();
            g.globalAlpha = state.fillA;
            g.transform(1, 0, 0, -1, 0, 1); // pictures fill a unit square, upside down
            g.drawImage(images.get(x), 0, 0, 1, 1);
            g.restore();
          } else if (kind === 'Form') {
            if (state.fillA < 1 || state.strokeA < 1) throw complex('see-through');
            g.save();
            const matrix = doc.get(x.dict, 'Matrix');
            if (Array.isArray(matrix)) g.transform(...matrix.map((n) => doc.resolve(n)));
            const box = doc.get(x.dict, 'BBox');
            if (Array.isArray(box)) {
              const [x0, y0, x1, y1] = box.map((n) => doc.resolve(n));
              const edge = new Path2D();
              edge.rect(x0, y0, x1 - x0, y1 - y0);
              g.clip(edge);
            }
            await draw(doc, g, await doc.unpack(x), doc.get(x.dict, 'Resources') || resources, images, { ...state }, depth + 1);
            g.restore();
          } else throw complex(kind);
          break;
        }
        default:
          if (!IGNORED.has(op)) throw complex('instruction ' + op);
      }
    }
    while (stack.length) { stack.pop(); g.restore(); }
  }

  /** The largest picture decides how sharp to draw, so scans keep their detail. */
  function sharpness(doc, page, pageWidth, pageHeight) {
    let most = 0;
    const look = (resources, depth) => {
      const group = doc.get(resources, 'XObject');
      if (!(group instanceof Map) || depth > 6) return;
      for (const v of group.values()) {
        const x = doc.resolve(v);
        if (!(x instanceof Stream)) continue;
        if (nameOf(doc.get(x.dict, 'Subtype')) === 'Image') most = Math.max(most, doc.get(x.dict, 'Width') || 0, doc.get(x.dict, 'Height') || 0);
        else look(doc.get(x.dict, 'Resources'), depth + 1);
      }
    };
    look(doc.get(page, 'Resources'), 0);
    return Math.max(1200, most) / Math.max(pageWidth, pageHeight);
  }

  function box(doc, page) {
    const read = (key) => {
      const v = doc.get(page, key);
      if (!Array.isArray(v) || v.length !== 4) return null;
      const [a, b, c, d] = v.map((n) => doc.resolve(n));
      if (![a, b, c, d].every(Number.isFinite)) return null;
      return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    };
    const media = read('MediaBox') || [0, 0, 612, 792];
    const crop = read('CropBox') || media;
    const out = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
    if (out[2] - out[0] < 1 || out[3] - out[1] < 1) throw damaged('page size');
    return out;
  }

  async function drawPage(doc, page, maxSide) {
    const annots = doc.get(page, 'Annots');
    for (const ref of Array.isArray(annots) ? annots : []) {
      const note = doc.resolve(ref);
      const hidden = note instanceof Map && (doc.get(note, 'F') & 2);
      if (note instanceof Map && !hidden && !['Link', 'Popup'].includes(nameOf(doc.get(note, 'Subtype')))) throw complex('notes on top');
    }
    const [x0, y0, x1, y1] = box(doc, page);
    const w = x1 - x0, h = y1 - y0;
    const turn = (((doc.get(page, 'Rotate') || 0) % 360) + 360) % 360;
    if (turn % 90) throw damaged('rotation');
    const scale = Math.min(maxSide / Math.max(w, h), sharpness(doc, page, w, h));
    const canvas = document.createElement('canvas');
    const across = turn % 180 ? h : w, down = turn % 180 ? w : h;
    canvas.width = Math.max(1, Math.round(across * scale));
    canvas.height = Math.max(1, Math.round(down * scale));
    const g = canvas.getContext('2d', { alpha: false });
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.scale(canvas.width / across, canvas.height / down);
    if (turn === 90) g.transform(0, 1, -1, 0, h, 0);
    if (turn === 180) g.transform(-1, 0, 0, -1, w, h);
    if (turn === 270) g.transform(0, -1, 1, 0, 0, w);
    g.transform(1, 0, 0, -1, -x0, y1); // PDFs measure upwards from the bottom left

    const contents = doc.get(page, 'Contents');
    const parts = [];
    for (const c of Array.isArray(contents) ? contents : [contents]) {
      const s = doc.resolve(c);
      if (s instanceof Stream) parts.push(await doc.unpack(s), Uint8Array.of(10));
    }
    const code = new Uint8Array(await new Blob(parts).arrayBuffer());
    const state = { fill: '#000', stroke: '#000', fillN: 1, strokeN: 1, fillA: 1, strokeA: 1, text: 0 };
    await draw(doc, g, code, doc.get(page, 'Resources'), new Map(), state, 0);
    return canvas;
  }

  /**
   * Turn a scanned PDF into pictures, one per page.
   * @returns {Promise<{pages: HTMLCanvasElement[], total: number}>}
   */
  async function read(bytes, options) {
    const { maxSide = 2000, maxPages = 10 } = options || {};
    if (typeof DecompressionStream === 'undefined') throw complex('old browser');
    try {
      const doc = await Document.open(bytes);
      const all = doc.pages();
      if (!all.length) throw damaged('no pages');
      const pages = [];
      for (const page of all.slice(0, maxPages)) pages.push(await drawPage(doc, page, maxSide));
      return { pages, total: all.length };
    } catch (e) {
      throw e instanceof Refused ? e : damaged(String(e && e.message));
    }
  }

  root.Pdf = { read, Refused };
})(typeof globalThis !== 'undefined' ? globalThis : this);
