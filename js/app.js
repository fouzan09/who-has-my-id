/* Screens and buttons. All logic worth testing lives in core.js. */
(function () {
  'use strict';
  const { Core, I18n, Pdf, Render } = window;
  const { t, count } = I18n;
  const $ = (id) => document.getElementById(id);
  const MAX_SIDE = 2000;
  const MAX_PDF_PAGES = 10;
  const SAMPLE_BOXES = [{ x: 0.67, y: 0.235, w: 0.17, h: 0.055 }, { x: 0.03, y: 0.8, w: 0.94, h: 0.17 }];
  const STORE = 'who-has-my-id/v1';

  const today = () => {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, '0')).join('');

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  let toastTimer;
  function toast(text) {
    clearTimeout(toastTimer);
    $('toast').textContent = text;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
  }

  function confirmFirst(title, body, action) {
    const dialog = $('confirm');
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = body;
    $('confirm-yes').textContent = action;
    dialog.returnValue = 'no';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
  }

  // -------------------------------------------------------------- the list

  let list = [];
  function loadList() {
    try { list = Core.readList(JSON.parse(localStorage.getItem(STORE) || '[]')); } catch { list = []; }
  }
  function saveList() {
    let kept = true;
    try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { kept = false; }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    drawList();
    return kept;
  }

  const shortDate = (iso) => Core.formatDate(iso, I18n.locale);

  function drawList() {
    const active = list.filter((e) => e.status !== 'deleted').length;
    $('count').hidden = !active;
    $('count').textContent = active;
    $('backup').disabled = !list.length;

    const query = $('search').value;
    const found = Core.sortList(Core.searchList(list, query), today());
    const asCode = Core.plainCode(query);
    const byCode = asCode.length >= 3 ? found.filter((e) => Core.plainCode(e.code).includes(asCode)) : [];
    $('result').textContent = !query.trim() ? ''
      : byCode.length === 1 ? t('madeFor', { who: byCode[0].who })
      : found.length ? count('matches', found.length)
      : t('noMatch');

    const rows = found.map((e) => {
      const about = [e.purpose, e.date && shortDate(e.date)].filter(Boolean).join(' · ');
      const text = el('div', {}, el('p', { className: 'who', textContent: e.who }), el('p', { className: 'about', textContent: about }));
      if (Core.isPastDate(e, today())) text.append(el('p', { className: 'past', textContent: t('wasValid', { date: shortDate(e.until) }) }));

      const status = el('select', { onchange: () => { e.status = status.value; saveList(); } });
      status.setAttribute('aria-label', t('statusFor', { who: e.who }));
      for (const s of Core.STATUSES) status.append(el('option', { value: s, textContent: t(s), selected: s === e.status }));
      const buttons = el('div', { className: 'buttons' }, status);
      if (e.status !== 'deleted') buttons.append(el('button', { type: 'button', className: 'plain', textContent: t('askToDelete'), onclick: () => openAsk(e) }));
      const remove = el('button', { type: 'button', className: 'plain', textContent: t('remove'), onclick: async () => {
        if (!(await confirmFirst(t('removeTitle', { who: e.who }), t('removeBody'), t('remove')))) return;
        list = list.filter((x) => x.id !== e.id);
        saveList();
      } });
      remove.setAttribute('aria-label', t('removeNamed', { who: e.who }));
      buttons.append(remove);
      return el('li', { className: e.status === 'deleted' ? 'gone' : '' }, text, el('span', { className: 'code', textContent: e.code || '' }), buttons);
    });
    if (!list.length) rows.push(el('li', { className: 'empty', textContent: t('empty') }));
    $('list').replaceChildren(...rows);
  }

  let asking = null;
  function openAsk(e) {
    asking = e;
    $('ask-text').value = I18n.letter(e, e.date && shortDate(e.date));
    $('ask').showModal();
  }
  $('ask-close').onclick = () => $('ask').close();
  $('ask-copy').onclick = async () => {
    const box = $('ask-text');
    let copied = true;
    try { await navigator.clipboard.writeText(box.value); } catch { box.select(); copied = document.execCommand('copy'); }
    if (!copied) { toast(t('copyFailed')); return; }
    if (asking.status === 'out') { asking.status = 'asked'; saveList(); }
    $('ask').close();
    toast(t('copied', { who: asking.who }));
  };

  $('search').oninput = drawList;
  $('add-past').onclick = () => { $('past-form').reset(); showError('p-who', 'p-error', false); $('past').showModal(); };
  $('p-cancel').onclick = () => $('past').close();
  $('past-form').onsubmit = (ev) => {
    const who = Core.clean($('p-who').value);
    if (!who) { ev.preventDefault(); showError('p-who', 'p-error', true); return; }
    list.push({ id: newId(), code: '', who, purpose: Core.clean($('p-purpose').value), date: $('p-date').value, until: '', status: 'out' });
    $('search').value = '';
    toast(saveList() ? t('added', { who }) : t('listNotSaved'));
  };

  $('backup').onclick = () => {
    const text = JSON.stringify({ app: 'who-has-my-id', version: 1, copies: list }, null, 2);
    deliver([new File([text], 'who-has-my-id-backup-' + today() + '.json', { type: 'application/json' })]).catch((e) => toast(e.message));
  };
  $('restore').onclick = () => $('restore-file').click();
  $('restore-file').onchange = async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    let incoming = [];
    try { incoming = Core.readList(JSON.parse(await file.text()).copies); } catch { /* reported below */ }
    if (!incoming.length) { toast(t('notABackup')); return; }
    const before = list.length;
    list = Core.mergeLists(list, incoming);
    saveList();
    const added = list.length - before;
    toast(added ? count('restored', added) : t('nothingNew'));
  };

  // ------------------------------------------------------------- the editor

  const pages = []; // { source: canvas, boxes: [{x,y,w,h}], side: number }
  let current = 0;
  let tool = 'hide';
  let code = '';
  let saved = null; // the list entry for this code, once it has been saved
  let isSample = false;
  let sideCounter = 0;

  const freshCode = () => {
    code = Core.makeCode((n) => crypto.getRandomValues(new Uint8Array(n)), new Set(list.map((e) => e.code)));
    $('code').textContent = code;
  };
  const stamp = () => ({ who: $('who').value, purpose: $('purpose').value, date: $('date').value, until: $('until').value, lang: $('lang').value, code });
  const strength = () => Number($('strength').value) / 100;

  function showError(input, message, on) {
    $(message).hidden = !on;
    if (on) { $(input).setAttribute('aria-invalid', 'true'); $(input).focus(); } else $(input).removeAttribute('aria-invalid');
  }

  let queued = false;
  function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (pages[current]) Render.render($('canvas'), pages[current], stamp(), strength());
    });
  }

  function drawEditor() {
    const page = pages[current];
    $('start').hidden = !!page;
    $('editor').hidden = !page;
    if (!page) return;
    $('tool-hide').setAttribute('aria-pressed', String(tool === 'hide'));
    $('tool-crop').setAttribute('aria-pressed', String(tool === 'crop'));
    $('hint').textContent = t(tool === 'crop' ? 'hintCrop' : 'hintHide');
    $('pages').replaceChildren(
      ...pages.map((_, i) => {
        const b = el('button', { type: 'button', textContent: t('page', { n: i + 1 }), onclick: () => { current = i; drawEditor(); } });
        b.setAttribute('aria-pressed', String(i === current));
        return b;
      }),
      el('button', { type: 'button', textContent: t('addPage'), onclick: () => $('file').click() }),
    );
    drawBoxes();
    redraw();
  }

  function drawBoxes() {
    const page = pages[current];
    const nodes = [];
    page.boxes.forEach((b, i) => {
      const box = el('button', { type: 'button', className: 'box' });
      box.dataset.box = i;
      box.setAttribute('aria-label', t('boxLabel', { n: i + 1 }));
      const x = el('button', { type: 'button', className: 'box-x', textContent: '×', onclick: () => { page.boxes.splice(i, 1); drawBoxes(); redraw(); } });
      x.setAttribute('aria-label', t('boxRemove', { n: i + 1 }));
      nodes.push(box, x);
    });
    $('overlay').replaceChildren(...nodes);
    placeBoxes();
  }
  function placeBoxes() {
    pages[current].boxes.forEach((b, i) => {
      const box = $('overlay').children[i * 2], x = $('overlay').children[i * 2 + 1];
      for (const [k, v] of [['left', b.x], ['top', b.y], ['width', b.w], ['height', b.h]]) box.style[k] = v * 100 + '%';
      x.style.left = 'clamp(0px, calc(' + (b.x + b.w) * 100 + '% - 14px), calc(100% - 28px))';
      x.style.top = 'clamp(0px, calc(' + b.y * 100 + '% - 14px), calc(100% - 28px))';
    });
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function pointAt(ev) {
    const r = $('wrap').getBoundingClientRect();
    return { x: clamp((ev.clientX - r.left) / r.width, 0, 1), y: clamp((ev.clientY - r.top) / r.height, 0, 1) };
  }
  let drag = null;
  $('wrap').addEventListener('pointerdown', (ev) => {
    if (ev.button || ev.target.classList.contains('box-x') || !pages[current]) return;
    const start = pointAt(ev);
    const onBox = tool === 'hide' && ev.target.dataset.box !== undefined ? pages[current].boxes[ev.target.dataset.box] : null;
    drag = { start, onBox, from: onBox && { ...onBox } };
    if (!onBox) {
      ev.preventDefault();
      drag.draft = el('div', { className: 'draft' + (tool === 'crop' ? ' crop' : '') });
      $('overlay').append(drag.draft);
    }
    $('wrap').setPointerCapture(ev.pointerId);
  });
  $('wrap').addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = pointAt(ev);
    if (drag.onBox) {
      drag.onBox.x = clamp(drag.from.x + p.x - drag.start.x, 0, 1 - drag.from.w);
      drag.onBox.y = clamp(drag.from.y + p.y - drag.start.y, 0, 1 - drag.from.h);
      placeBoxes();
      redraw();
      return;
    }
    drag.area = { x: Math.min(p.x, drag.start.x), y: Math.min(p.y, drag.start.y), w: Math.abs(p.x - drag.start.x), h: Math.abs(p.y - drag.start.y) };
    for (const [k, v] of [['left', 'x'], ['top', 'y'], ['width', 'w'], ['height', 'h']]) drag.draft.style[k] = drag.area[v] * 100 + '%';
  });
  function endDrag(ev) {
    if (!drag) return;
    const { area, draft } = drag;
    drag = null;
    if (draft) draft.remove();
    if (ev.type === 'pointercancel' || !area || area.w < 0.01 || area.h < 0.01) return;
    const page = pages[current];
    if (tool === 'crop') {
      if (area.w < 0.1 || area.h < 0.1) { toast(t('cropTooSmall')); return; }
      page.source = Render.crop(page.source, area);
      page.boxes = page.boxes.map((b) => Core.cropBox(b, area)).filter(Boolean);
      tool = 'hide';
      drawEditor();
    } else {
      page.boxes.push(area);
      drawBoxes();
      redraw();
    }
  }
  $('wrap').addEventListener('pointerup', endDrag);
  $('wrap').addEventListener('pointercancel', endDrag);

  $('overlay').addEventListener('keydown', (ev) => {
    const i = Number(ev.target.dataset.box);
    const b = ev.target.dataset.box !== undefined && pages[current].boxes[i];
    if (!b) return;
    const step = 0.01;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (ev.key === 'Delete' || ev.key === 'Backspace') { pages[current].boxes.splice(i, 1); drawBoxes(); $('add-box').focus(); }
    else if (move && ev.shiftKey) { b.w = clamp(b.w + move[0], 0.02, 1 - b.x); b.h = clamp(b.h + move[1], 0.02, 1 - b.y); placeBoxes(); }
    else if (move) { b.x = clamp(b.x + move[0], 0, 1 - b.w); b.y = clamp(b.y + move[1], 0, 1 - b.h); placeBoxes(); }
    else return;
    ev.preventDefault();
    redraw();
  });

  $('tool-hide').onclick = () => { tool = 'hide'; drawEditor(); };
  $('tool-crop').onclick = () => { tool = 'crop'; drawEditor(); };
  $('add-box').onclick = () => {
    tool = 'hide';
    pages[current].boxes.push({ x: 0.35, y: 0.42, w: 0.3, h: 0.12 });
    drawEditor();
    $('overlay').children[(pages[current].boxes.length - 1) * 2].focus();
  };
  $('rotate').onclick = () => {
    const page = pages[current];
    page.source = Render.rotate(page.source);
    page.boxes = page.boxes.map(Core.rotateBox);
    drawEditor();
  };
  $('remove-page').onclick = () => {
    pages.splice(current, 1);
    current = Math.max(0, current - 1);
    drawEditor();
  };
  $('start-over').onclick = async () => {
    if (!saved && !isSample && !(await confirmFirst(t('startTitle'), t('startBody'), t('startYes')))) return;
    pages.length = 0;
    current = 0;
    resetForm();
    drawEditor();
    window.scrollTo(0, 0);
  };

  // --------------------------------------------------------- opening photos

  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* try the slower way */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }

  /** Copy the pixels to a canvas. Location, camera and every other hidden tag stay behind. */
  function toSource(image) {
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    if (!w || !h) throw new Error('empty');
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const c = Render.makeCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(image, 0, 0, c.width, c.height);
    if (image.close) image.close();
    return c;
  }

  function addPage(source) {
    if (!pages.length) freshCode();
    pages.push({ source, boxes: [], side: sideCounter++ });
    current = pages.length - 1;
    tool = 'hide';
    show('make');
    drawEditor();
  }

  async function openFiles(files) {
    for (const file of files) {
      const isPdf = /pdf$/i.test(file.type || file.name);
      try {
        let sources, total = 0;
        if (isPdf) {
          const pdf = await Pdf.read(new Uint8Array(await file.arrayBuffer()), { maxSide: MAX_SIDE, maxPages: MAX_PDF_PAGES });
          sources = pdf.pages;
          total = pdf.total;
        } else sources = [toSource(await decode(file))];
        if (isSample) { pages.length = 0; resetForm(); }
        const first = pages.length;
        sources.forEach(addPage);
        if (first !== current) { current = first; drawEditor(); }
        if (total > sources.length) toast(t('pdfTooLong', { n: sources.length, total }));
      } catch (e) {
        const why = { locked: 'pdfLocked', complex: 'pdfComplex', damaged: 'pdfDamaged' }[e && e.reason];
        toast(t(why || 'cantOpen', { name: file.name }));
      }
    }
  }
  $('pick').onclick = () => $('file').click();
  $('file').onchange = (ev) => { const files = [...ev.target.files]; ev.target.value = ''; openFiles(files); };
  document.addEventListener('paste', (ev) => {
    const files = [...ev.clipboardData.files];
    if (files.length) { ev.preventDefault(); openFiles(files); }
  });
  document.addEventListener('dragover', (ev) => ev.preventDefault());
  document.addEventListener('drop', (ev) => { ev.preventDefault(); if (ev.dataTransfer.files.length) openFiles([...ev.dataTransfer.files]); });

  $('try').onclick = () => {
    addPage(Render.sample());
    isSample = true;
    pages[0].boxes.push(...SAMPLE_BOXES.map((b) => ({ ...b })));
    $('who').value = 'Harbour Rentals';
    $('purpose').value = Core.LANGUAGES[$('lang').value].purposes[0];
    drawEditor();
    window.scrollTo(0, 0);
  };

  // ----------------------------------------------------------------- saving

  // Safari on iPhone and iPad opens a saved PDF in place of this page, losing the work in progress.
  // Its share sheet has "Save to Files", so everything goes through that instead.
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /** Hand files over to the person. Returns false if they closed the share sheet. */
  async function deliver(files, sharing) {
    if (!(sharing || IOS) || !canShare(files)) { files.forEach(download); return true; }
    try { await navigator.share({ files }); return true; } catch (e) {
      if (e.name === 'AbortError') return false; // nothing was sent
      if (e.name === 'NotAllowedError') throw Object.assign(new Error(t('shareAgain')), { say: true });
      throw Object.assign(new Error(t('shareFailed')), { say: true });
    }
  }
  function canShare(files) { try { return !!navigator.canShare && navigator.canShare({ files }); } catch { return false; } }

  function download(file) {
    const url = URL.createObjectURL(file);
    const a = el('a', { href: url, download: file.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /** One code must mean one recipient, so changing the details after saving makes a new code. */
  function ensureOwnCode() {
    if (!saved) return;
    const s = stamp();
    const unchanged = saved.who === Core.clean(s.who) && saved.purpose === Core.clean(s.purpose) && saved.date === s.date && saved.until === s.until;
    if (!unchanged) { saved = null; freshCode(); redraw(); }
  }

  function record() {
    if (isSample) return t('sampleSaved');
    const s = stamp();
    if (!saved) {
      saved = { id: newId(), code, who: Core.clean(s.who), purpose: Core.clean(s.purpose), date: s.date, until: s.until, status: 'out' };
      list.push(saved);
      if (!saveList()) return t('savedNoList', { code });
    }
    return t('saved', { code, who: saved.who });
  }

  // Browsers only open the share sheet straight after a tap. If drawing took too long for that,
  // the second tap reuses the finished pictures and is instant.
  let ready = { key: '', files: null };
  async function finished() {
    const key = JSON.stringify([stamp(), strength(), pages.map((p) => [p.side, p.source.width, p.source.height, p.boxes])]);
    if (ready.key === key) return ready.files;
    const out = [];
    for (const page of pages) {
      const canvas = Render.render(document.createElement('canvas'), page, stamp(), strength());
      out.push({ blob: await Render.toJpeg(canvas), width: canvas.width, height: canvas.height });
    }
    ready = { key, files: out };
    return out;
  }
  async function pdfFile() {
    const images = await Promise.all((await finished()).map(async (p) => ({ jpeg: new Uint8Array(await p.blob.arrayBuffer()), width: p.width, height: p.height })));
    return new File([Core.buildPdf(images)], Core.fileName($('who').value, code, 'pdf'), { type: 'application/pdf' });
  }

  async function exporting(work) {
    const missing = !Core.clean($('who').value);
    showError('who', 'who-error', missing);
    if (missing) return;
    ensureOwnCode();
    try {
      if ((await work()) !== false) toast(record());
    } catch (e) {
      toast(e && e.say ? e.message : t('saveFailed'));
    }
  }
  $('save-pdf').onclick = () => exporting(async () => deliver([await pdfFile()]));
  $('share').onclick = () => exporting(async () => deliver([await pdfFile()], true));
  $('save-jpg').onclick = () => exporting(async () => {
    const done = await finished();
    return deliver(done.map((p, i) => new File([p.blob], Core.fileName($('who').value, code + (done.length > 1 ? '-' + (i + 1) : ''), 'jpg'), { type: 'image/jpeg' })));
  });

  // --------------------------------------------------------------- the form

  function drawChips() {
    $('chips').replaceChildren(...Core.LANGUAGES[$('lang').value].purposes.map((p) =>
      el('button', { type: 'button', textContent: p, onclick: () => { $('purpose').value = p; changed(); } })));
  }
  function changed() {
    if ($('who').value.trim()) showError('who', 'who-error', false);
    ensureOwnCode();
    redraw();
  }
  function resetForm() {
    $('who').value = '';
    $('purpose').value = '';
    $('until').value = '';
    $('date').value = today();
    showError('who', 'who-error', false);
    saved = null;
    isSample = false;
  }
  $('form').addEventListener('input', changed);
  $('form').addEventListener('submit', (ev) => ev.preventDefault());
  $('lang').addEventListener('change', () => {
    remember('/lang', $('lang').value);
    drawChips();
    changed();
  });

  function show(name) {
    for (const v of ['make', 'list']) {
      $('view-' + v).hidden = v !== name;
      if (v === name) $('tab-' + v).setAttribute('aria-current', 'page'); else $('tab-' + v).removeAttribute('aria-current');
    }
    if (name === 'list') drawList();
  }
  $('tab-make').onclick = () => show('make');
  $('tab-list').onclick = () => show('list');

  // ------------------------------------------------------------------ start

  function remember(key, value) { try { localStorage.setItem(STORE + key, value); } catch { /* only a convenience */ } }
  function recall(key) { try { return localStorage.getItem(STORE + key); } catch { return null; } }

  /** Put every word on the page into the chosen language. */
  function translate(next) {
    I18n.lang = next;
    document.documentElement.lang = I18n.lang;
    for (const [attribute, apply] of [
      ['data-t', (n, words) => { n.textContent = words; }],
      ['data-t-label', (n, words) => n.setAttribute('aria-label', words)],
      ['data-t-placeholder', (n, words) => { n.placeholder = words; }],
    ]) for (const n of document.querySelectorAll('[' + attribute + ']')) apply(n, t(n.getAttribute(attribute)));
    if (IOS) {
      $('share').textContent = t('shareOrSave');
      $('save-jpg').textContent = t('shareOrSavePicture');
    }
    $('ui-lang').value = I18n.lang;
    // The stamp follows the app's language until you pick one for it yourself.
    if (!Core.LANGUAGES[recall('/lang')] && Core.LANGUAGES[I18n.lang]) $('lang').value = I18n.lang;
    Render.render($('demo'), { source: Render.sample(), boxes: SAMPLE_BOXES, side: 0 },
      { who: 'Harbour Rentals', purpose: Core.LANGUAGES[I18n.lang].purposes[0], date: '2026-12-30', until: '', lang: I18n.lang, code: 'K7Q-2MX' }, 0.4);
    drawChips();
    drawList();
    if (pages.length) { ensureOwnCode(); drawEditor(); }
  }
  for (const k in I18n.NAMES) $('ui-lang').append(el('option', { value: k, textContent: I18n.NAMES[k], lang: k }));
  $('ui-lang').onchange = () => { remember('/ui', $('ui-lang').value); translate($('ui-lang').value); };

  for (const k in Core.LANGUAGES) $('lang').append(el('option', { value: k, textContent: Core.LANGUAGES[k].name }));
  const system = (navigator.language || 'en').slice(0, 2);
  $('lang').value = [recall('/lang'), system, 'en'].find((k) => Core.LANGUAGES[k]);
  resetForm();
  loadList();
  translate(recall('/ui') || system);

  if (matchMedia('(pointer: coarse)').matches && canShare([new File(['x'], 'x.pdf', { type: 'application/pdf' })])) {
    $('share').hidden = false;
    $('save-pdf').className = 'plain';
    if (IOS) $('save-pdf').hidden = true;
  }

  window.addEventListener('beforeunload', (ev) => { if (pages.length && !saved && !isSample) ev.preventDefault(); });
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
