// Reads text from an image with the bundled Tesseract.js engine.
// Runs in an extension page: Chrome's offscreen document (offscreen.html) or
// Firefox's background page. Everything loads from the extension itself
// (vendor/tesseract/), so nothing is downloaded and no image leaves the device.
(() => {
  'use strict';
  if (globalThis.CopycatOCR) return;
  const base = chrome.runtime.getURL('vendor/tesseract/');
  const IDLE_MS = 60 * 1000; // Free the engine's memory a minute after the last use.
  const GOOD = 85; // Mean word confidence that needs no second try.
  const WEAK = 40; // A word below this suggests a misread worth a second try.
  const MAX_SIDE = 4000; // Keep upscaled images within a sane memory budget.
  let worker = null;
  let idle = 0;
  let reading = 0; // Reads in flight share the worker; it is freed after the last one.

  async function engine() {
    clearTimeout(idle);
    worker ??= globalThis.Tesseract.createWorker('eng', 1 /* LSTM only */, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}core/tesseract-core-simd-lstm.wasm.js`,
      langPath: `${base}lang`,
      workerBlobURL: false, // Extension pages may not run blob: workers.
      cacheMethod: 'none', // The model is already local; don't copy it into IndexedDB.
      gzip: true
    }).then(async created => {
      // Automatic page layout: finds columns and separate blocks instead of
      // reading everything as one block of lines.
      await created.setParameters({ tessedit_pageseg_mode: '3', preserve_interword_spaces: '0' });
      return created;
    }).catch(error => { worker = null; throw error; });
    return worker;
  }
  function release() {
    clearTimeout(idle);
    idle = setTimeout(async () => {
      const current = worker;
      worker = null;
      try { await (await current)?.terminate(); } catch { /* already gone */ }
    }, IDLE_MS);
  }

  // Tidy Tesseract's output: join hyphen-broken words, keep paragraph breaks.
  function tidy(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .replace(/-\n(?=[a-z])/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const luminance = (data, i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  // Draws the image for the engine at the given scale, with a margin: text
  // that touches the edge of a tight crop loses letters otherwise. The margin
  // takes the colour of the image's own border. See-through images (logos,
  // stickers) go on a backdrop that contrasts with their pixels: white text
  // would vanish on the engine's default white.
  async function prepare(source, scale = 1) {
    const bitmap = await createImageBitmap(source);
    const { width: w, height: h } = bitmap;
    // Colours are judged on a copy of modest size: a large photo's pixels
    // would take hundreds of megabytes.
    const shrink = Math.min(1, 1000 / Math.max(w, h));
    const pw = Math.max(1, Math.round(w * shrink)), ph = Math.max(1, Math.round(h * shrink));
    const probe = new OffscreenCanvas(pw, ph).getContext('2d', { willReadFrequently: true });
    probe.drawImage(bitmap, 0, 0, pw, ph);
    const { data } = probe.getImageData(0, 0, pw, ph);
    let clear = 0, opaque = 0, light = 0;
    const step = Math.max(1, Math.floor(pw * ph / 40000)) * 4;
    for (let i = 0; i < data.length; i += step) {
      if (data[i + 3] < 128) { clear++; continue; }
      opaque++;
      if (luminance(data, i) > 140) light++;
    }
    let backdrop = null;
    if (clear > (clear + opaque) * 0.05) backdrop = opaque && light / opaque > 0.5 ? [0, 0, 0] : [255, 255, 255];
    else {
      // Average colour of the outermost pixels.
      const edge = [0, 0, 0];
      let count = 0;
      const add = (x, y) => { const i = (y * pw + x) * 4; edge[0] += data[i]; edge[1] += data[i + 1]; edge[2] += data[i + 2]; count++; };
      for (let x = 0; x < pw; x += Math.max(1, pw >> 7)) { add(x, 0); add(x, ph - 1); }
      for (let y = 0; y < ph; y += Math.max(1, ph >> 7)) { add(0, y); add(pw - 1, y); }
      backdrop = edge.map(sum => Math.round(sum / count));
    }
    scale = Math.max(0.1, Math.min(scale, MAX_SIDE / Math.max(w, h)));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    const pad = Math.round(Math.min(64, Math.max(12, Math.min(width, height) * 0.15)));
    const canvas = new OffscreenCanvas(width + pad * 2, height + pad * 2);
    const context = canvas.getContext('2d');
    context.fillStyle = `rgb(${backdrop.join(',')})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, pad, pad, width, height);
    bitmap.close?.();
    return canvas;
  }

  // Rebuilds the text from the layout, dropping specks the engine read as
  // short low-confidence "words" (noise, borders, icons). Anything that looks
  // like a real word stays, however unsure the engine was.
  function fromBlocks(blocks, fallback) {
    if (!Array.isArray(blocks) || !blocks.length) return { text: tidy(fallback), confidence: 0, weakest: 0 };
    const parts = [];
    let sum = 0, weight = 0, weakest = 100;
    for (const block of blocks) {
      const paragraphs = [];
      for (const paragraph of block.paragraphs || []) {
        const lines = [];
        for (const line of paragraph.lines || []) {
          const words = (line.words || []).filter(word => {
            const text = word.text.trim();
            if (!text) return false;
            // Real words rarely score this low; specks of noise do.
            return word.confidence >= 30 || /[A-Za-z]{3}|\d{2}/.test(text);
          });
          for (const word of words) {
            sum += word.confidence * word.text.length;
            weight += word.text.length;
            weakest = Math.min(weakest, word.confidence);
          }
          if (words.length) lines.push(words.map(word => word.text).join(' '));
        }
        if (lines.length) paragraphs.push(lines.join('\n'));
      }
      if (paragraphs.length) parts.push(paragraphs.join('\n\n'));
    }
    return { text: tidy(parts.join('\n\n')), confidence: weight ? Math.round(sum / weight) : 0, weakest: weight ? Math.round(weakest) : 0 };
  }

  async function read(engineWorker, canvas) {
    const { data } = await engineWorker.recognize(canvas, {}, { text: true, blocks: true });
    return fromBlocks(data.blocks, data.text);
  }

  // image: a data URL, Blob or ImageBitmap-compatible source.
  async function recognize(image) {
    reading++;
    try {
      const source = typeof image === 'string' ? await (await fetch(image)).blob() : image;
      const engineWorker = await engine();
      // Overall confidence, held back by the least certain word.
      const score = result => result.confidence * 0.7 + result.weakest * 0.3;
      const fine = result => result.confidence >= GOOD && result.weakest >= WEAK;
      let best = await read(engineWorker, await prepare(source, 1));
      // Small or blurry text reads better bigger; keep whichever scored higher.
      for (const scale of [2, 3]) {
        if (fine(best)) break;
        const next = await read(engineWorker, await prepare(source, scale));
        if (score(next) > score(best) + 1) best = next;
      }
      return { text: best.text, confidence: best.confidence };
    } finally {
      if (--reading === 0) release();
    }
  }

  globalThis.CopycatOCR = Object.freeze({ recognize, tidy });
})();
