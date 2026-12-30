/*
 * Drawing: turns a photo, its hidden areas and a stamp into the finished picture.
 * The finished canvas is the only thing that is ever exported.
 */
(function (root) {
  'use strict';
  const Core = root.Core;
  const FONT = '700 1px "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif';
  const LUMA = 48;

  function makeCanvas(width, height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  const fontAt = (px) => FONT.replace('1px', px.toFixed(2) + 'px');

  /** Brightness across the page, so the stamp can be dark on light areas and light on dark ones. */
  function brightness(canvas) {
    // Halve step by step: one big jump would sample single pixels, and a thin dark line would
    // make a light area look dark.
    let from = canvas, g;
    for (let side = LUMA * 16; side >= LUMA; side /= 2) {
      const to = makeCanvas(side, side);
      g = to.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(from, 0, 0, side, side);
      from = to;
    }
    const d = g.getImageData(0, 0, LUMA, LUMA).data;
    return function (x, y) {
      const cx = Math.max(0, Math.min(LUMA - 1, Math.floor((x / canvas.width) * LUMA)));
      const cy = Math.max(0, Math.min(LUMA - 1, Math.floor((y / canvas.height) * LUMA)));
      const i = (cy * LUMA + cx) * 4;
      return (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    };
  }

  /**
   * @param {HTMLCanvasElement} out
   * @param {{source:HTMLCanvasElement, boxes:Array}} page
   * @param {{who,purpose,date,until,lang,code}} stamp
   * @param {number} strength 0..1
   */
  function render(out, page, stamp, strength) {
    const width = page.source.width, height = page.source.height;
    out.width = width;
    out.height = height;
    const g = out.getContext('2d', { alpha: false });
    g.fillStyle = '#fff';
    g.fillRect(0, 0, width, height);
    g.drawImage(page.source, 0, 0);

    // Hide first. Everything after this only ever sees the covered picture.
    g.fillStyle = '#000';
    for (const b of page.boxes) {
      const p = Core.boxToPixels(b, width, height);
      g.fillRect(p.x, p.y, p.w, p.h);
    }

    const light = brightness(out);
    const unit = Math.sqrt(width * height);
    const seed = stamp.code + '/' + (page.side || 0);

    g.lineWidth = Math.max(1, unit * 0.0011);
    for (const pts of Core.layoutLines(width, height, seed)) {
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        g.strokeStyle = light(x1, y1) > 0.5 ? 'rgba(20,30,60,' + strength * 0.55 + ')' : 'rgba(255,255,255,' + strength * 0.55 + ')';
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
    }

    g.font = fontAt(100);
    const widths = new Map();
    const measure = (t) => {
      if (!widths.has(t)) widths.set(t, g.measureText(t).width / 100);
      return widths.get(t);
    };
    const { glyphs } = Core.layoutStamp({ width, height, lines: Core.stampLines(stamp), seed, measure });
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    let current = 0;
    for (const q of glyphs) {
      if (q.s !== current) { g.font = fontAt(q.s); g.lineWidth = q.s * 0.09; current = q.s; }
      const bright = light(q.x, q.y) > 0.5;
      const a = Math.min(1, strength * (q.code ? 1.25 : 1));
      // The outline is in the opposite ink, so a letter still shows where it crosses from light to dark.
      g.strokeStyle = bright ? 'rgba(255,255,255,' + a * 0.55 + ')' : 'rgba(60,5,25,' + a * 0.55 + ')';
      g.fillStyle = bright ? 'rgba(150,10,60,' + a + ')' : 'rgba(255,235,242,' + a + ')';
      g.setTransform(Math.cos(q.r), Math.sin(q.r), -Math.sin(q.r), Math.cos(q.r), q.x, q.y);
      g.strokeText(q.t, 0, 0);
      g.fillText(q.t, 0, 0);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    return out;
  }

  function toJpeg(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser could not save the picture.'))), 'image/jpeg', 0.9);
    });
  }

  /** Rotate a quarter turn clockwise. */
  function rotate(source) {
    const c = makeCanvas(source.height, source.width);
    const g = c.getContext('2d');
    g.translate(c.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(source, 0, 0);
    return c;
  }

  function crop(source, box) {
    const p = Core.boxToPixels(box, source.width, source.height);
    const c = makeCanvas(p.w, p.h);
    c.getContext('2d').drawImage(source, p.x, p.y, p.w, p.h, 0, 0, p.w, p.h);
    return c;
  }

  /** An invented card from an invented country, for trying the app without a real ID. */
  function sample() {
    const W = 1600, H = 1010;
    const c = makeCanvas(W, H);
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#DDEBE4');
    bg.addColorStop(0.55, '#EDF1E4');
    bg.addColorStop(1, '#D5E3EC');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(31,111,107,.16)';
    g.lineWidth = 2;
    for (let n = 0; n < 34; n++) {
      g.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = 560 + Math.sin(x / 170 + n * 0.19) * (60 + n * 11);
        if (x) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    }
    g.fillStyle = '#1F5C63';
    g.fillRect(0, 0, W, 138);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.font = '700 54px "Helvetica Neue", Arial, sans-serif';
    g.fillText('REPUBLIC OF UTOPIA', 60, 56);
    g.font = '500 30px "Helvetica Neue", Arial, sans-serif';
    g.fillText('IDENTITY CARD  ·  SPECIMEN', 60, 106);

    g.fillStyle = '#B9CDD3';
    g.fillRect(70, 200, 400, 500);
    g.save();
    g.beginPath();
    g.rect(70, 200, 400, 500);
    g.clip();
    g.fillStyle = '#2C4A63';
    g.beginPath(); g.ellipse(270, 735, 205, 190, 0, 0, 7); g.fill();
    g.fillStyle = '#C98F6B';
    g.fillRect(228, 500, 84, 90);
    g.beginPath(); g.ellipse(270, 420, 98, 124, 0, 0, 7); g.fill();
    g.fillStyle = '#3A2A24';
    g.beginPath(); g.ellipse(270, 338, 112, 78, 0, Math.PI, 0); g.fill();
    g.fillRect(158, 334, 26, 74);
    g.fillRect(356, 334, 26, 74);
    g.beginPath(); g.ellipse(232, 420, 9, 9, 0, 0, 7); g.ellipse(308, 420, 9, 9, 0, 0, 7); g.fill();
    g.strokeStyle = '#8A4B3A'; g.lineWidth = 6;
    g.beginPath(); g.arc(270, 462, 30, 0.25, Math.PI - 0.25); g.stroke();
    g.restore();

    const field = (x, y, label, value) => {
      g.fillStyle = '#4B6470';
      g.font = '500 24px "Helvetica Neue", Arial, sans-serif';
      g.fillText(label, x, y);
      g.fillStyle = '#14233B';
      g.font = '700 42px "Helvetica Neue", Arial, sans-serif';
      g.fillText(value, x, y + 42);
    };
    field(540, 220, 'Surname', 'SAMPLE');
    field(540, 340, 'Given names', 'ALEX JORDAN');
    field(540, 460, 'Date of birth', '01 JAN 1990');
    field(540, 580, 'Expires', '31 DEC 2032');
    field(1080, 220, 'Card number', 'X0000000');
    field(1080, 340, 'Nationality', 'UTOPIAN');
    g.strokeStyle = '#14233B'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.moveTo(1090, 610);
    g.bezierCurveTo(1130, 500, 1170, 690, 1210, 590);
    g.bezierCurveTo(1240, 530, 1270, 660, 1310, 590);
    g.bezierCurveTo(1350, 560, 1380, 620, 1470, 570);
    g.stroke();

    g.fillStyle = 'rgba(255,255,255,.72)';
    g.fillRect(0, 780, W, 230);
    g.fillStyle = '#14233B';
    g.font = '600 50px Menlo, Consolas, monospace';
    g.fillText('IDUTOX00000000<<<<<<<<<<<<<<<<<<<<<', 60, 850);
    g.fillText('SAMPLE<<ALEX<JORDAN<<<<<<<<<<<<<<<<', 60, 930);
    return c;
  }

  root.Render = { makeCanvas, render, toJpeg, rotate, crop, sample };
})(typeof globalThis !== 'undefined' ? globalThis : this);
