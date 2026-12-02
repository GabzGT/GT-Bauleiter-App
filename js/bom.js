/* BOM (Excel) lesen und die gelieferten Mengen zurück in die Originaldatei schreiben.
   Die Originaldatei wird nur an den nötigen Zellen geändert – Formatierung, Formeln
   und alle anderen Blätter bleiben unverändert. Benötigt fflate (vendor/fflate.js). */
const BOM = (() => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  const colToNum = s => { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };
  const numToCol = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; };
  const splitRef = ref => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return m ? { col: colToNum(m[1]), row: +m[2] } : null; };
  const kids = (el, name) => Array.from(el.children).filter(c => c.localName === name);
  const kid = (el, name) => Array.from(el.children).find(c => c.localName === name) || null;
  const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  function parseXml(files, path) {
    const u8 = files[path];
    if (!u8) throw new Error('Teil fehlt in der Excel-Datei: ' + path);
    const doc = new DOMParser().parseFromString(fflate.strFromU8(u8), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Excel-Datei ist beschädigt (' + path + ')');
    return doc;
  }
  const serialize = doc => fflate.strToU8(XML_HEAD + new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, ''));

  function open(buf) {
    let files;
    try { files = fflate.unzipSync(new Uint8Array(buf)); }
    catch (e) { throw new Error('Die Datei ist keine gültige Excel-Datei (.xlsx).'); }
    if (!files['xl/workbook.xml']) throw new Error('Die Datei ist keine gültige Excel-Datei (.xlsx).');
    const wb = parseXml(files, 'xl/workbook.xml');
    const rels = parseXml(files, 'xl/_rels/workbook.xml.rels');
    const target = {};
    for (const r of Array.from(rels.documentElement.children)) {
      let t = r.getAttribute('Target');
      t = t.startsWith('/') ? t.slice(1) : 'xl/' + t;
      target[r.getAttribute('Id')] = t;
    }
    const sheetsEl = kid(wb.documentElement, 'sheets');
    const sheets = kids(sheetsEl, 'sheet').map(s => ({
      name: s.getAttribute('name'),
      hidden: (s.getAttribute('state') || 'visible') !== 'visible',
      path: target[s.getAttributeNS(NS_R, 'id') || s.getAttribute('r:id')],
    })).filter(s => s.path && /worksheets\//.test(s.path));
    return { files, wb, rels, sheets };
  }

  function sharedStrings(files) {
    if (!files['xl/sharedStrings.xml']) return [];
    const doc = parseXml(files, 'xl/sharedStrings.xml');
    return kids(doc.documentElement, 'si').map(siText);
  }
  function siText(si) {
    let out = '';
    for (const c of Array.from(si.children)) {
      if (c.localName === 't') out += c.textContent;
      else if (c.localName === 'r') { const t = kid(c, 't'); if (t) out += t.textContent; }
    }
    return out;
  }

  /* Liest ein Blatt als Map: Zeile -> Map(Spalte -> Wert) */
  function readSheet(files, path, sst) {
    const doc = parseXml(files, path);
    const data = kid(doc.documentElement, 'sheetData');
    const rows = new Map();
    if (!data) return rows;
    let rowIdx = 0;
    for (const rowEl of kids(data, 'row')) {
      rowIdx = +rowEl.getAttribute('r') || rowIdx + 1;
      const cells = new Map();
      let colIdx = 0;
      for (const c of kids(rowEl, 'c')) {
        const ref = splitRef(c.getAttribute('r') || '');
        colIdx = ref ? ref.col : colIdx + 1;
        const t = c.getAttribute('t');
        const vEl = kid(c, 'v');
        let v = null;
        if (t === 'inlineStr') { const is = kid(c, 'is'); v = is ? siText(is) : null; }
        else if (vEl) {
          const raw = vEl.textContent;
          if (t === 's') v = sst[+raw] ?? null;
          else if (t === 'str') v = raw;
          else if (t === 'b') v = raw === '1';
          else if (t === 'e') v = null;
          else { const n = parseFloat(raw); v = Number.isFinite(n) ? n : null; }
        }
        if (v !== null && v !== '') cells.set(colIdx, v);
      }
      if (cells.size) rows.set(rowIdx, cells);
    }
    return rows;
  }

  const normHead = v => String(v).replace(/\s+/g, ' ').trim().toLowerCase();
  const toNum = v => {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      const n = parseFloat(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };

  /* Sucht die Kopfzeile (enthält "Gelieferte Menge") und ordnet die Spalten zu. */
  function mapColumns(rows) {
    for (let r = 1; r <= 15; r++) {
      const cells = rows.get(r);
      if (!cells) continue;
      const heads = new Map();
      for (const [c, v] of cells) if (typeof v === 'string') heads.set(c, normHead(v));
      const find = (...tests) => {
        for (const t of tests) for (const [c, h] of heads) if (typeof t === 'string' ? h === t : t.test(h)) return c;
        return null;
      };
      const delivered = find('gelieferte menge');
      if (!delivered) continue;
      const name = find('kurzbezeichnung', 'produkt', 'bezeichnung', 'komponenten', /bezeichnung/);
      if (!name) continue;
      let ordered = find('finale bestellmenge', /^bestellmenge/, 'anzahl', 'menge');
      if (!ordered) { const g = find('gesamtmenge'); if (g && g < delivered) ordered = g; }
      return {
        headerRow: r,
        cols: {
          name, delivered, ordered,
          cat: find('kategorie'),
          full: find(/^vollständige/),
          art: find(/^artikel/, /identifier/),
          supplier: find('lieferant'),
          unit: find('einheit', 'bestell-einheit', /einheit/),
          note: find('anmerkung'),
          comment: find('kommentare'),
          batch: find('batch'),
          drum: find(/^trommel/),
          container: find(/bl container/),
          total: (() => { const g = find('gesamtmenge'); return g && g > delivered ? g : null; })(),
        },
      };
    }
    return null;
  }

  /* Liest eine BOM-Datei und liefert alle Blätter, in denen der Bauleiter Liefermengen einträgt. */
  function parse(buf) {
    const { files, sheets } = open(buf);
    const sst = sharedStrings(files);
    const out = [];
    for (const s of sheets) {
      const rows = readSheet(files, s.path, sst);
      const map = mapColumns(rows);
      if (!map) continue;
      const { headerRow, cols } = map;
      const items = [];
      let cat = '';
      const rowNums = Array.from(rows.keys()).filter(r => r > headerRow).sort((a, b) => a - b);
      for (const r of rowNums) {
        const cells = rows.get(r);
        const get = c => (c ? cells.get(c) : undefined);
        const str = c => { const v = get(c); return v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim(); };
        if (str(cols.cat)) cat = str(cols.cat);
        const name = str(cols.name);
        if (!name || normHead(name) === normHead(rows.get(headerRow).get(cols.name))) continue;
        const extra = [str(cols.drum) && 'Trommel ' + str(cols.drum), str(cols.batch) && 'Batch ' + str(cols.batch)].filter(Boolean).join(' · ');
        items.push({
          row: r,
          cat: cat || 'Ohne Kategorie',
          name: extra ? name + ' (' + extra + ')' : name,
          full: str(cols.full),
          art: str(cols.art),
          supplier: str(cols.supplier),
          unit: str(cols.unit) || 'Stk.',
          comment: str(cols.comment),
          ordered: toNum(get(cols.ordered)) || 0,
          initialDelivered: toNum(get(cols.delivered)) || 0,
          initialNote: str(cols.note),
          container: toNum(get(cols.container)) || 0,
        });
      }
      if (items.length) out.push({ name: s.name, path: s.path, hidden: s.hidden, headerRow, cols, items });
    }
    return out;
  }

  /* ---------- Schreiben ---------- */

  function setCell(doc, data, rowNum, colNum, value, cacheOnly) {
    let rowEl = null, before = null;
    for (const r of kids(data, 'row')) {
      const n = +r.getAttribute('r');
      if (n === rowNum) { rowEl = r; break; }
      if (n > rowNum) { before = r; break; }
    }
    if (!rowEl) {
      rowEl = doc.createElementNS(NS, 'row');
      rowEl.setAttribute('r', String(rowNum));
      data.insertBefore(rowEl, before);
    }
    const ref = numToCol(colNum) + rowNum;
    let c = null, cBefore = null;
    for (const x of kids(rowEl, 'c')) {
      const pos = splitRef(x.getAttribute('r') || '');
      if (!pos) continue;
      if (pos.col === colNum) { c = x; break; }
      if (pos.col > colNum) { cBefore = x; break; }
    }
    if (cacheOnly) { // Formel behalten, nur das gespeicherte Ergebnis aktualisieren
      if (!c || !kid(c, 'f')) return;
      let v = kid(c, 'v');
      if (!v) { v = doc.createElementNS(NS, 'v'); c.appendChild(v); }
      c.removeAttribute('t');
      v.textContent = String(Math.round(value * 1000) / 1000);
      return;
    }
    if (!c) {
      c = doc.createElementNS(NS, 'c');
      c.setAttribute('r', ref);
      rowEl.insertBefore(c, cBefore);
    }
    while (c.firstChild) c.removeChild(c.firstChild);
    if (typeof value === 'number') {
      c.removeAttribute('t');
      const v = doc.createElementNS(NS, 'v');
      v.textContent = String(Math.round(value * 1000) / 1000);
      c.appendChild(v);
    } else {
      c.setAttribute('t', 'inlineStr');
      const is = doc.createElementNS(NS, 'is');
      const t = doc.createElementNS(NS, 't');
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      t.textContent = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
      is.appendChild(t); c.appendChild(is);
    }
  }

  function forceRecalc(wb) {
    const root = wb.documentElement;
    let calc = kid(root, 'calcPr');
    if (!calc) {
      calc = wb.createElementNS(NS, 'calcPr');
      const after = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'];
      const before = Array.from(root.children).find(c => after.includes(c.localName)) || null;
      root.insertBefore(calc, before);
    }
    calc.setAttribute('fullCalcOnLoad', '1');
  }

  function logSheetXml(rows) {
    const widths = [12, 8, 20, 30, 34, 18, 16, 10, 8, 20, 16, 12, 40, 26];
    let x = XML_HEAD + `<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>`;
    widths.forEach((w, i) => { x += `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`; });
    x += '</cols><sheetData>';
    rows.forEach((row, ri) => {
      x += `<row r="${ri + 1}">`;
      row.forEach((v, ci) => {
        if (v === null || v === undefined || v === '') return;
        const ref = numToCol(ci + 1) + (ri + 1);
        x += typeof v === 'number'
          ? `<c r="${ref}"><v>${v}</v></c>`
          : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
      });
      x += '</row>';
    });
    x += `</sheetData><autoFilter ref="A1:${numToCol(rows[0].length)}${Math.max(rows.length, 2)}"/></worksheet>`;
    return fflate.strToU8(x);
  }

  /* updates: [{path, row, col, value}]  ·  logRows: Tabelle für das Blatt "Lieferprotokoll" */
  function exportFile(buf, updates, logRows) {
    const { files, wb, rels, sheets } = open(buf);
    const byPath = new Map();
    for (const u of updates) { if (!byPath.has(u.path)) byPath.set(u.path, []); byPath.get(u.path).push(u); }
    for (const [path, list] of byPath) {
      const doc = parseXml(files, path);
      const data = kid(doc.documentElement, 'sheetData');
      for (const u of list) setCell(doc, data, u.row, u.col, u.value, u.cacheOnly);
      files[path] = serialize(doc);
    }
    forceRecalc(wb);

    if (logRows && logRows.length > 1) {
      let name = 'Lieferprotokoll', n = 2;
      const taken = new Set(sheets.map(s => s.name.toLowerCase()));
      while (taken.has(name.toLowerCase())) name = 'Lieferprotokoll ' + n++;
      let part = 'xl/worksheets/lieferprotokoll_app.xml', k = 2;
      while (files[part]) part = `xl/worksheets/lieferprotokoll_app${k++}.xml`;
      files[part] = logSheetXml(logRows);

      const relIds = new Set(Array.from(rels.documentElement.children).map(r => r.getAttribute('Id')));
      let rid = 'rIdApp1', i = 2;
      while (relIds.has(rid)) rid = 'rIdApp' + i++;
      const rel = rels.createElementNS(NS_REL, 'Relationship');
      rel.setAttribute('Id', rid);
      rel.setAttribute('Type', NS_R + '/worksheet');
      rel.setAttribute('Target', part.replace(/^xl\//, ''));
      rels.documentElement.appendChild(rel);
      files['xl/_rels/workbook.xml.rels'] = serialize(rels);

      const sheetsEl = kid(wb.documentElement, 'sheets');
      const maxId = Math.max(0, ...kids(sheetsEl, 'sheet').map(s => +s.getAttribute('sheetId') || 0));
      const sh = wb.createElementNS(NS, 'sheet');
      sh.setAttribute('name', name);
      sh.setAttribute('sheetId', String(maxId + 1));
      sh.setAttributeNS(NS_R, (wb.documentElement.lookupPrefix(NS_R) || 'r') + ':id', rid);
      sheetsEl.appendChild(sh);

      const ct = parseXml(files, '[Content_Types].xml');
      const ov = ct.createElementNS(NS_CT, 'Override');
      ov.setAttribute('PartName', '/' + part);
      ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');
      ct.documentElement.appendChild(ov);
      files['[Content_Types].xml'] = serialize(ct);
    }
    files['xl/workbook.xml'] = serialize(wb);
    return fflate.zipSync(files, { level: 6 });
  }

  return { parse, exportFile };
})();
