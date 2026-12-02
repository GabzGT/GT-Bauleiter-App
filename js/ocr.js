/* Texterkennung direkt auf dem Gerät (Tesseract, kein Konto, kein Internet nötig)
   und Abgleich des erkannten Textes mit den Artikel-Nr. der BOM. */
const OCR = (() => {
  let workerP = null;
  const base = new URL('vendor/tesseract/', document.baseURI).href;

  function worker() {
    if (!workerP) {
      workerP = (async () => {
        const w = await Tesseract.createWorker('eng', 1, {
          workerPath: base + 'worker.min.js',
          corePath: base,
          langPath: base + 'lang',
          gzip: true,
          workerBlobURL: false,
        });
        await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
        return w;
      })();
      workerP.catch(() => { workerP = null; });
    }
    return workerP;
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht gelesen werden.')); };
      img.src = url;
    });
  }

  /* Skaliert (und dreht) ein Bild auf eine Leinwand. */
  function toCanvas(img, maxSide, rotate = 0) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const w = Math.round((img.naturalWidth || img.width) * scale), h = Math.round((img.naturalHeight || img.height) * scale);
    const c = document.createElement('canvas');
    const swap = rotate % 180 !== 0;
    c.width = swap ? h : w; c.height = swap ? w : h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(rotate * Math.PI / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    return c;
  }
  const canvasBlob = (c, q = 0.8) => new Promise(res => c.toBlob(res, 'image/jpeg', q));

  async function recognize(img, rotate) {
    const w = await worker();
    const blob = await canvasBlob(toCanvas(img, 2000, rotate), 0.92);
    const { data } = await w.recognize(blob);
    return data.text || '';
  }

  /* ---------- Abgleich ---------- */
  const norm = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const CONF = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
  const soft = s => s.replace(/[OQDILSBZG]/g, ch => CONF[ch]);

  function editDist1(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
    }
    return true;
  }

  const STOP = new Set(['MIT', 'OHNE', 'FÜR', 'UND', 'TYP', 'SCHWARZ', 'KABEL', 'STK']);
  const words = s => String(s).toUpperCase().split(/[^A-ZÄÖÜß0-9]+/).filter(w => w.length >= 4 && /[A-ZÄÖÜ]/.test(w) && !STOP.has(w));

  /* Liefert passende Positionen, beste zuerst: [{item, score, exact}] */
  function match(text, items) {
    const lines = String(text).split(/\n+/);
    const tokens = new Set(), softTokens = new Set();
    const joined = [];
    for (const line of lines) {
      for (const t of line.split(/\s+/)) {
        const n = norm(t);
        if (n) { tokens.add(n); softTokens.add(soft(n)); }
        // Teile wie "UVK37048SPA12-C/100" zusätzlich an Trennzeichen aufspalten
        for (const part of t.split(/[\/:;,()=]+/)) { const pn = norm(part); if (pn) { tokens.add(pn); softTokens.add(soft(pn)); } }
      }
      joined.push(norm(line));
    }
    const textWords = new Set(words(text));
    const out = [];
    for (const item of items) {
      let score = 0;
      const a = norm(item.art || '');
      if (a.length >= 3) {
        if (tokens.has(a)) score = 100;
        else if (a.length >= 5) {
          const digits = /^\d+$/.test(a);
          const re = digits ? new RegExp('(^|\\D)' + a + '(\\D|$)') : null;
          if (joined.some(l => (digits ? re.test(l) : l.includes(a)))) score = 85;
          else if (softTokens.has(soft(a))) score = 75;
          else if (a.length >= 6) {
            const sa = soft(a);
            for (const t of softTokens) if (Math.abs(t.length - sa.length) <= 1 && editDist1(t, sa)) { score = 55; break; }
          }
        }
      }
      const exact = score >= 75;
      if (!score) {
        const w = new Set([...words(item.name), ...words(item.full || '')]);
        let hits = 0;
        for (const x of w) if (textWords.has(x)) hits++;
        if (hits >= 2 || (hits === 1 && w.size === 1)) score = Math.min(40, 10 + hits * 8);
      }
      if (score) out.push({ item, score, exact });
    }
    out.sort((x, y) => y.score - x.score);
    return out.slice(0, 8);
  }

  /* Foto -> Treffer. Versucht bei Bedarf auch gedrehte Fotos (Etikett quer fotografiert). */
  async function scan(blob, items, onStep) {
    const img = await loadImage(blob);
    let best = [], allText = '';
    for (const rot of [0, 90, 270]) {
      if (onStep) onStep(rot);
      const text = await recognize(img, rot);
      allText += '\n' + text;
      const m = match(text, items);
      if (m.length && m[0].exact) return { matches: m, text: allText };
      if (m.length > best.length) best = m;
    }
    return { matches: best, text: allText };
  }

  /* Verkleinertes Foto als Beleg (JPEG) */
  async function compress(blob, maxSide = 1600) {
    const img = await loadImage(blob);
    return canvasBlob(toCanvas(img, maxSide), 0.78);
  }

  return { scan, match, compress, warmup: () => worker().then(() => true, () => false) };
})();
