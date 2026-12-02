/* Bauleiter App – Oberfläche und Abläufe */
(() => {
  const APP_VERSION = '1.0.0';
  const $ = sel => document.querySelector(sel);
  const app = $('#app'), overlayEl = $('#overlay'), toastEl = $('#toast');
  const camera = $('#camera'), bomfile = $('#bomfile');

  const S = {
    name: '', view: 'loading', projects: [], stats: {},
    project: null, items: [], deliveries: [], sums: new Map(),
    tab: 'material', filter: 'alle', sheet: 'alle', query: '',
    overlay: null, lastLs: '', ocrReady: null, installEvt: null,
  };

  /* ---------- Helfer ---------- */
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
  const fmt = n => nf.format(Math.round((n || 0) * 100) / 100);
  const parseQty = s => { const n = parseFloat(String(s).trim().replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const pad = n => String(n).padStart(2, '0');
  const dDate = ts => { const d = new Date(ts); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
  const dTime = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const isoDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const dayLabel = ts => {
    const today = isoDay(Date.now()), y = isoDay(Date.now() - 864e5), d = isoDay(ts);
    return d === today ? 'Heute' : d === y ? 'Gestern' : new Date(ts).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  const safeName = s => String(s).normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'x';

  const I = {
    camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
    home: '<svg viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 13h6M9 17h6"/></svg>',
    photo: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/></svg>',
  };

  function toast(msg, action) {
    clearTimeout(toast.t);
    toastEl.innerHTML = `<div class="toast"><span>${h(msg)}</span>${action ? `<button data-a="toast-action">${h(action.label)}</button>` : ''}</div>`;
    toast.fn = action ? action.fn : null;
    toast.t = setTimeout(() => { toastEl.innerHTML = ''; }, action ? 7000 : 3200);
  }

  /* ---------- Daten ---------- */
  function delivered(item) { return (item.initialDelivered || 0) + (S.sums.get(item.id) || 0); }
  function status(item) {
    const d = delivered(item);
    if (item.ordered <= 0) return d > 0 ? 'done' : 'none';
    if (d <= 0) return 'open';
    return d + 1e-9 >= item.ordered ? 'done' : 'part';
  }
  function recalc() {
    S.sums = new Map();
    for (const d of S.deliveries) S.sums.set(d.itemId, (S.sums.get(d.itemId) || 0) + d.qty);
  }
  function counts(items) {
    const c = { open: 0, part: 0, done: 0, total: 0 };
    for (const it of items) { const s = status(it); if (s === 'none') continue; c[s]++; c.total++; }
    return c;
  }
  const activeItems = () => S.items.filter(it => S.project.sheets.find(s => s.name === it.sheet && s.active));

  async function loadProjects() {
    S.projects = (await DB.all('projects')).sort((a, b) => b.createdAt - a.createdAt);
  }
  async function openProject(id, push = true) {
    S.project = await DB.get('projects', id);
    S.items = (await DB.byProject('items', id)).sort((a, b) => a.order - b.order);
    S.deliveries = await DB.byProject('deliveries', id);
    recalc();
    S.view = 'project'; S.tab = 'material'; S.filter = 'alle'; S.sheet = 'alle'; S.query = '';
    if (push) history.pushState({ lvl: 'project' }, '');
    render(); window.scrollTo(0, 0);
  }
  async function saveProjectStats() {
    const c = counts(activeItems());
    S.project.stats = c;
    await DB.put('projects', S.project);
  }

  /* ---------- Ansichten ---------- */
  function render() {
    if (S.view === 'welcome') app.innerHTML = viewWelcome();
    else if (S.view === 'projects') app.innerHTML = viewProjects();
    else if (S.view === 'project') app.innerHTML = viewProject();
    else app.innerHTML = '';
    renderOverlay();
  }

  function viewWelcome() {
    return `<div class="center">
      <img src="icons/logo.png" alt="greentech" style="height:44px">
      <h1 style="font-size:26px;margin-top:18px">Willkommen</h1>
      <p class="muted">Wie heißt du? Dein Name wird bei jeder Lieferung gespeichert.</p>
      <form data-form="welcome" style="width:100%;max-width:380px">
        <input class="input" name="name" placeholder="Vor- und Nachname" autocomplete="name" autocapitalize="words" required>
        <button class="btn" style="margin-top:14px">Los geht's</button>
      </form>
    </div>`;
  }

  function installBanner() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (standalone || localStorage.getItem('hideInstall')) return '';
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (S.installEvt) return `<div class="banner"><div class="grow"><b>App installieren</b><br>Für schnellen Zugriff auf den Startbildschirm legen.</div><button class="link" data-a="install">Installieren</button></div>`;
    if (ios) return `<div class="banner"><div class="grow"><b>App installieren:</b> unten auf „Teilen“ tippen, dann „Zum Home-Bildschirm“.</div><button class="icon-btn" data-a="hide-install" aria-label="Schließen">${I.close}</button></div>`;
    return '';
  }

  function viewProjects() {
    const cards = S.projects.map(p => {
      const c = p.stats || { done: 0, total: 0 };
      const pct = c.total ? Math.round(c.done / c.total * 100) : 0;
      return `<button class="card tap" data-a="open-project" data-id="${p.id}">
        <div class="row"><div class="grow"><div class="title ellipsis">${h(p.name)}</div>
        <div class="muted ellipsis">${c.done} von ${c.total} Positionen vollständig</div></div>${I.right}</div>
        <div class="bar"><i style="width:${pct}%"></i></div></button>`;
    }).join('');
    return `<header class="top"><img class="logo" src="icons/logo.png" alt="greentech"><div class="spacer"></div>
        <button class="icon-btn" data-a="settings" aria-label="Profil">${I.gear}</button></header>
      <main class="page">
        ${installBanner()}
        <div class="section">Meine Projekte</div>
        ${cards || `<div class="card" style="text-align:center;padding:28px 16px"><div class="title">Noch kein Projekt</div><p class="muted" style="margin-top:6px">Lege ein Projekt an und lade die BOM (Excel) dazu hoch.</p></div>`}
        <button class="btn" style="margin-top:16px" data-a="new-project">${I.plus} Neues Projekt</button>
      </main>`;
  }

  function viewProject() {
    const p = S.project;
    let body = '';
    if (S.tab === 'material') body = tabMaterial();
    else if (S.tab === 'verlauf') body = tabVerlauf();
    else body = tabExport();
    const tab = (id, icon, label) => `<button class="tab ${S.tab === id ? 'on' : ''}" data-a="tab" data-id="${id}">${icon}<span>${label}</span></button>`;
    return `<header class="top"><button class="icon-btn" data-a="home" aria-label="Projekte">${I.back}</button>
        <h1>${h(p.name)}<span class="sub">${h(S.name)}</span></h1></header>
      <main class="page with-nav">${body}</main>
      <nav class="nav"><div class="nav-in">
        <button class="btn scan-btn" data-a="scan">${I.camera} Lieferung erfassen</button>
        <div class="tabs">${tab('material', I.list, 'Material')}${tab('verlauf', I.clock, 'Verlauf')}${tab('export', I.down, 'Export')}</div>
      </div></nav>`;
  }

  function filteredItems() {
    const q = S.query.trim().toLowerCase();
    return activeItems().filter(it => {
      if (S.sheet !== 'alle' && it.sheet !== S.sheet) return false;
      if (S.filter !== 'alle') { const s = status(it); if (S.filter !== s) return false; }
      if (q && !(it.search.includes(q))) return false;
      return true;
    });
  }

  function itemRow(it, action = 'item') {
    const s = status(it), d = delivered(it);
    const sub = [it.art && 'Nr. ' + it.art, it.supplier].filter(Boolean).join(' · ');
    return `<button class="item" data-a="${action}" data-id="${it.id}"><i class="dot ${s}"></i>
      <div class="grow"><div class="name ellipsis">${h(it.name)}</div><div class="muted small ellipsis">${h(sub || it.cat)}</div></div>
      <div class="qty">${fmt(d)}${it.ordered > 0 ? ' / ' + fmt(it.ordered) : ''}<span>${h(it.unit)}</span></div></button>`;
  }

  function materialList() {
    const items = filteredItems();
    if (!items.length) return `<div class="card" style="text-align:center"><p class="muted">Keine Position gefunden.</p></div>`;
    let html = '', cat = null, open = false;
    for (const it of items) {
      const key = it.sheet + '|' + it.cat;
      if (key !== cat) {
        if (open) html += '</div>';
        html += `<div class="section">${h(it.cat)}</div><div class="list">`;
        cat = key; open = true;
      }
      html += itemRow(it);
    }
    return html + '</div>';
  }

  function tabMaterial() {
    const act = S.project.sheets.filter(s => s.active);
    const c = counts(activeItems().filter(it => S.sheet === 'alle' || it.sheet === S.sheet));
    const pct = c.total ? Math.round(c.done / c.total * 100) : 0;
    const chip = (id, label) => `<button class="chip ${S.filter === id ? 'on' : ''}" data-a="filter" data-id="${id}">${label}</button>`;
    const sheetChips = act.length > 1
      ? `<div class="chips" style="margin-bottom:10px"><button class="chip ${S.sheet === 'alle' ? 'on' : ''}" data-a="sheet" data-id="alle">Alle Blätter</button>${act.map(s => `<button class="chip ${S.sheet === s.name ? 'on' : ''}" data-a="sheet" data-id="${h(s.name)}">${h(s.name)}</button>`).join('')}</div>` : '';
    return `<div class="card"><div class="row"><div class="grow"><div class="title">${c.done} von ${c.total} Positionen vollständig</div>
        <div class="muted">${c.part} teilweise · ${c.open} offen</div></div><div class="title">${pct}%</div></div>
        <div class="bar"><i style="width:${pct}%"></i></div></div>
      <div style="margin:14px 0 10px" class="search">${I.search}<input class="input" id="q" type="search" placeholder="Material oder Artikel-Nr. suchen" value="${h(S.query)}" autocomplete="off"></div>
      ${sheetChips}
      <div class="chips">${chip('alle', 'Alle')}${chip('open', 'Offen ' + c.open)}${chip('part', 'Teilweise ' + c.part)}${chip('done', 'Vollständig ' + c.done)}</div>
      <div id="matlist" style="margin-top:14px">${materialList()}</div>`;
  }

  function deliveryRow(d) {
    const it = S.items.find(i => i.id === d.itemId);
    return `<button class="item" data-a="delivery" data-id="${d.id}">
      ${d.thumb ? `<img class="thumb" src="${d.thumb}" alt="">` : `<span class="thumb empty">${I.photo}</span>`}
      <div class="grow"><div class="name ellipsis">${h(it ? it.name : 'Gelöschte Position')}</div>
        <div class="muted small ellipsis">${dTime(d.ts)} · ${h(d.by)}${d.ls ? ' · LS ' + h(d.ls) : ''}</div>
        ${d.damaged ? '<span class="badge warn">Beschädigt / unvollständig</span>' : ''}</div>
      <div class="qty">+${fmt(d.qty)}<span>${h(it ? it.unit : '')}</span></div></button>`;
  }

  function tabVerlauf() {
    const list = S.deliveries.slice().sort((a, b) => b.ts - a.ts);
    if (!list.length) return `<div class="center"><div class="hero">${I.camera}</div><div class="title">Noch keine Lieferung erfasst</div>
      <p class="muted">Tippe unten auf „Lieferung erfassen“, fotografiere die Artikel-Nr. und gib die Menge ein.</p></div>`;
    let html = '', day = null, open = false;
    for (const d of list) {
      const k = isoDay(d.ts);
      if (k !== day) { if (open) html += '</div>'; html += `<div class="section">${dayLabel(d.ts)}</div><div class="list">`; day = k; open = true; }
      html += deliveryRow(d);
    }
    return html + '</div>';
  }

  function tabExport() {
    const c = counts(activeItems());
    return `<div class="stat3">
        <div class="card"><b>${c.done}</b><span class="muted small">vollständig</span></div>
        <div class="card"><b>${c.part}</b><span class="muted small">teilweise</span></div>
        <div class="card"><b>${c.open}</b><span class="muted small">offen</span></div></div>
      <div class="card" style="margin-top:12px"><div class="title">BOM mit Lieferstand</div>
        <p class="muted" style="margin:6px 0 14px">Deine Original-BOM als Excel: „Gelieferte Menge“ und „Anmerkung“ sind ausgefüllt, dazu ein neues Blatt „Lieferprotokoll“ mit allen ${S.deliveries.length} Buchungen (Datum, Bauleiter, Lieferschein).</p>
        <button class="btn" data-a="export-xlsx">${I.down} Excel exportieren</button></div>
      <div class="card"><div class="title">Fotos</div>
        <p class="muted" style="margin:6px 0 14px">Alle Belegfotos als ZIP-Datei. Die Dateinamen stehen im Lieferprotokoll.</p>
        <button class="btn ghost" data-a="export-zip">${I.photo} Fotos exportieren</button></div>
      <div class="card"><div class="title">Projekt</div>
        <p class="muted" style="margin:6px 0 14px">BOM: ${h(S.project.fileName)} · angelegt am ${dDate(S.project.createdAt)}</p>
        <button class="btn danger" data-a="ask-delete-project">Projekt löschen</button></div>`;
  }

  /* ---------- Vollbild-Ebenen ---------- */
  function openOverlay(o) {
    if (!S.overlay) history.pushState({ lvl: 'overlay' }, '');
    S.overlay = o; renderOverlay(); overlayEl.scrollTop = 0;
  }
  let popDone = null;
  function closeOverlay() {
    return new Promise(res => { if (!S.overlay) return res(); popDone = res; history.back(); });
  }

  function ovHead(title, sub) {
    return `<header class="top"><button class="icon-btn" data-a="close" aria-label="Schließen">${I.close}</button><h1>${h(title)}${sub ? `<span class="sub">${h(sub)}</span>` : ''}</h1></header>`;
  }

  function renderOverlay() {
    const o = S.overlay;
    overlayEl.classList.toggle('hidden', !o);
    document.body.style.overflow = o ? 'hidden' : '';
    if (!o) { overlayEl.innerHTML = ''; return; }
    const fn = { newProject: ovNewProject, settings: ovSettings, item: ovItem, scan: ovScan, pick: ovPick, qty: ovQty, delivery: ovDelivery, confirm: ovConfirm }[o.type];
    overlayEl.innerHTML = `<div class="wrap">${fn(o)}</div>`;
    const af = overlayEl.querySelector('[data-autofocus]');
    if (af) setTimeout(() => af.focus(), 60);
  }

  function ovNewProject(o) {
    const sheets = o.sheets ? `<div class="section">Blätter aus der BOM</div><div class="list">${o.sheets.map((s, i) =>
      `<button type="button" class="check-row ${s.active ? 'on' : ''}" data-a="toggle-sheet" data-id="${i}"><i>${I.check}</i><div class="grow"><div class="name">${h(s.name)}</div><div class="muted small">${s.items.length} Positionen${s.hidden ? ' · in der Excel ausgeblendet' : ''}</div></div></button>`).join('')}</div>
      <p class="muted small" style="margin:8px 4px 0">Wähle nur die Blätter, die für dieses Projekt gelten.</p>` : '';
    return `${ovHead('Neues Projekt')}
      <form class="page" data-form="new-project" style="padding-bottom:0">
        <label class="field" style="margin-top:0"><span>Projektname</span>
          <input class="input" name="pname" value="${h(o.pname || '')}" placeholder="z. B. Solarpark Musterstadt" autocomplete="off" required ${o.sheets ? '' : 'data-autofocus'}></label>
        <div class="field"><span>BOM (Excel-Datei)</span>
          <button type="button" class="btn ghost" data-a="choose-bom">${I.file} ${o.fileName ? h(o.fileName) : 'BOM auswählen'}</button></div>
        ${o.error ? `<p class="badge warn" style="margin-top:10px;border-radius:10px;padding:8px 10px">${h(o.error)}</p>` : ''}
        ${sheets}
      </form><div class="spacer"></div>
      <div class="foot"><button class="btn" data-a="create-project" ${o.sheets && o.sheets.some(s => s.active) ? '' : 'disabled'}>Projekt anlegen</button></div>`;
  }

  function ovSettings() {
    const ocr = S.ocrReady === true ? '<span class="badge done">bereit, auch ohne Internet</span>' : S.ocrReady === false ? '<span class="badge warn">nicht geladen – Internet nötig</span>' : '<span class="badge">wird geladen …</span>';
    return `${ovHead('Profil')}
      <form class="page" data-form="settings">
        <label class="field" style="margin-top:0"><span>Dein Name (Bauleiter)</span>
          <input class="input" name="name" value="${h(S.name)}" autocomplete="name" required></label>
        <button class="btn" style="margin-top:14px">Speichern</button>
        <div class="card" style="margin-top:20px"><div class="row"><div class="grow">Texterkennung</div>${ocr}</div></div>
        <p class="muted small" style="margin-top:14px;text-align:center">Alle Daten liegen nur auf diesem Gerät.<br>Bauleiter App ${APP_VERSION}</p>
      </form>`;
  }

  function itemCard(it) {
    const d = delivered(it), rest = Math.max(0, it.ordered - d), s = status(it);
    const badge = s === 'done' ? `<span class="badge done">${d > it.ordered && it.ordered > 0 ? 'Überliefert' : 'Vollständig'}</span>` : s === 'part' ? '<span class="badge part">Teilweise</span>' : s === 'open' ? '<span class="badge">Offen</span>' : '<span class="badge">Keine Bestellmenge</span>';
    return `<div class="card"><div class="row"><div class="grow"><div class="title">${h(it.name)}</div></div>${badge}</div>
      ${it.full && it.full !== it.name ? `<div class="muted" style="margin-top:2px">${h(it.full)}</div>` : ''}
      <div class="muted small" style="margin-top:6px">${[it.art && 'Artikel-Nr. ' + h(it.art), h(it.supplier), h(it.cat)].filter(Boolean).join(' · ')}</div>
      <div class="facts"><div><b>${fmt(it.ordered)}</b><span>bestellt</span></div><div><b>${fmt(d)}</b><span>geliefert</span></div><div><b>${fmt(rest)}</b><span>offen (${h(it.unit)})</span></div></div></div>`;
  }

  function ovItem(o) {
    const it = S.items.find(i => i.id === o.itemId);
    const list = S.deliveries.filter(d => d.itemId === it.id).sort((a, b) => b.ts - a.ts);
    return `${ovHead('Position', it.sheet)}
      <div class="page" style="padding-bottom:0">${itemCard(it)}
        ${it.comment ? `<p class="muted small" style="margin:10px 4px 0">Kommentar: ${h(it.comment)}</p>` : ''}
        ${it.initialDelivered ? `<p class="muted small" style="margin:10px 4px 0">Bereits in der BOM eingetragen: ${fmt(it.initialDelivered)} ${h(it.unit)}</p>` : ''}
        <div class="section">Lieferungen</div>
        ${list.length ? `<div class="list">${list.map(d => deliveryRow(d).replace('class="name ellipsis">' + h(it.name), 'class="name ellipsis">' + dDate(d.ts))).join('')}</div>` : '<p class="muted" style="margin:0 4px">Noch nichts geliefert.</p>'}
      </div><div class="spacer"></div>
      <div class="foot"><button class="btn" data-a="scan" data-id="${it.id}">${I.camera} Foto &amp; Menge erfassen</button>
        <button class="btn ghost" data-a="qty-nophoto" data-id="${it.id}">Ohne Foto buchen</button></div>`;
  }

  function ovScan(o) {
    return `${ovHead('Lieferung erfassen')}<div class="center">
      ${o.url ? `<img class="scan-photo" src="${o.url}" alt="">` : ''}
      <div class="spinner"></div><div class="title">Artikel-Nr. wird gelesen …</div>
      <p class="muted">${h(o.step || 'Einen Moment bitte.')}</p>
      <button class="btn ghost" style="max-width:320px" data-a="scan-skip">Artikel selbst auswählen</button></div>`;
  }

  function pickList(o) {
    const q = (o.query || '').trim().toLowerCase();
    if (!q && o.matches && o.matches.length) return '';
    const items = activeItems().filter(it => !q || it.search.includes(q)).slice(0, 60);
    return items.length ? `<div class="list">${items.map(it => itemRow(it, 'pick')).join('')}</div>` : '<p class="muted" style="margin:0 4px">Keine Position gefunden.</p>';
  }

  function ovPick(o) {
    const m = o.matches || [];
    const exact = m.filter(x => x.exact), guess = m.filter(x => !x.exact);
    let top;
    if (exact.length) top = `<div class="section">Erkannt – welcher Artikel ist es?</div><div class="list">${exact.map(x => itemRow(x.item, 'pick')).join('')}</div>`;
    else if (guess.length) top = `<div class="section">Mögliche Treffer</div><div class="list">${guess.map(x => itemRow(x.item, 'pick')).join('')}</div>`;
    else top = `<div class="card row">${o.url ? `<img class="thumb" src="${o.url}" alt="">` : ''}<div class="grow"><div class="title">${o.skipped ? 'Artikel auswählen' : 'Keine Artikel-Nr. erkannt'}</div><div class="muted small">${o.skipped ? 'Suche das Material unten.' : 'Suche das Material unten oder fotografiere noch einmal näher am Etikett.'}</div></div></div>`;
    return `${ovHead('Artikel auswählen')}
      <div class="page">${top}
        <div class="section">${m.length ? 'Nicht dabei? Suchen' : 'Suchen'}</div>
        <div class="search" style="margin-bottom:12px">${I.search}<input class="input" id="pq" type="search" placeholder="Material oder Artikel-Nr." autocomplete="off" value="${h(o.query || '')}"></div>
        <div id="picklist">${pickList(o)}</div>
        <button class="btn ghost" style="margin-top:16px" data-a="scan" data-keep="1">${I.camera} Neues Foto</button>
      </div>`;
  }

  function ovQty(o) {
    const it = S.items.find(i => i.id === o.itemId);
    const d = delivered(it), rest = Math.max(0, it.ordered - d);
    const quick = [];
    if (rest > 0) quick.push(`<button type="button" class="chip quick" data-a="qty-set" data-v="${rest}">${d > 0 ? 'Rest' : 'Komplett'}: ${fmt(rest)}</button>`);
    if (rest > 0 && rest / 2 >= 1) quick.push(`<button type="button" class="chip quick" data-a="qty-set" data-v="${Math.round(rest / 2 * 100) / 100}">Hälfte: ${fmt(rest / 2)}</button>`);
    return `${ovHead('Menge eingeben', o.auto ? 'Artikel-Nr. erkannt' : '')}
      <form class="page" data-form="qty" style="padding-bottom:0" novalidate>
        ${itemCard(it)}
        ${o.fromScan ? `<p style="margin:8px 4px 0" class="small"><button type="button" class="link" data-a="qty-change">Falscher Artikel? Ändern</button></p>` : ''}
        <div class="field"><span>Wie viel ist angekommen?</span>
          <div class="qty-box"><button type="button" class="step" data-a="qty-step" data-v="-1" aria-label="weniger">−</button>
            <input class="qty-input" name="qty" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(o.qty || '')}" data-autofocus>
            <button type="button" class="step" data-a="qty-step" data-v="1" aria-label="mehr">+</button></div>
          <div class="unit">${h(it.unit)}</div></div>
        ${quick.length ? `<div class="chips" style="justify-content:center;margin-top:8px">${quick.join('')}</div>` : ''}
        <label class="field"><span>Lieferschein-Nr. (optional)</span><input class="input" name="ls" value="${h(o.ls ?? S.lastLs)}" autocomplete="off"></label>
        <button type="button" class="toggle ${o.damaged ? 'on' : ''}" data-a="qty-damaged"><i>${I.check}</i>Beschädigt / unvollständig</button>
        <label class="field"><span>Bemerkung (optional)</span><textarea class="input" name="note" rows="2">${h(o.note || '')}</textarea></label>
        <div class="card row" style="margin-top:14px">${o.url ? `<img class="thumb" src="${o.url}" alt="">` : `<span class="thumb empty">${I.photo}</span>`}
          <div class="grow"><div class="name">${o.url ? 'Foto als Beleg gespeichert' : 'Kein Foto'}</div></div>
          <button type="button" class="link" data-a="qty-photo">${o.url ? 'Neu' : 'Foto'}</button></div>
        <p id="qty-err" class="badge warn hidden" style="margin-top:12px;border-radius:10px;padding:8px 10px"></p>
      </form><div class="spacer"></div>
      <div class="foot"><button class="btn" data-a="qty-save">${I.check} Buchen</button></div>`;
  }

  function ovDelivery(o) {
    const d = S.deliveries.find(x => x.id === o.id);
    if (!d) return ovHead('Buchung');
    const it = S.items.find(i => i.id === d.itemId);
    return `${ovHead('Buchung', dDate(d.ts) + ' · ' + dTime(d.ts))}
      <div class="page" style="padding-bottom:0">
        <div class="card"><div class="title">${h(it ? it.name : '')}</div>
          <div class="muted small">${it && it.art ? 'Artikel-Nr. ' + h(it.art) + ' · ' : ''}${h(it ? it.supplier : '')}</div>
          <div class="facts"><div><b>+${fmt(d.qty)}</b><span>${h(it ? it.unit : '')}</span></div><div><b class="ellipsis">${h(d.by)}</b><span>Bauleiter</span></div><div><b class="ellipsis">${h(d.ls || '–')}</b><span>Lieferschein</span></div></div>
          ${d.damaged ? '<p style="margin-top:10px"><span class="badge warn">Beschädigt / unvollständig</span></p>' : ''}
          ${d.note ? `<p style="margin-top:10px">${h(d.note)}</p>` : ''}</div>
        ${o.url ? `<img class="photo-full" style="margin-top:12px" src="${o.url}" alt="Belegfoto">` : (d.hasPhoto ? '' : '<p class="muted" style="margin:12px 4px">Kein Foto gespeichert.</p>')}
      </div><div class="spacer"></div>
      <div class="foot"><button class="btn danger" data-a="ask-delete-delivery" data-id="${d.id}">Buchung löschen</button></div>`;
  }

  function ovConfirm(o) {
    return `${ovHead(o.title)}<div class="center"><div class="title">${h(o.title)}</div><p class="muted">${h(o.text)}</p>
      <div style="width:100%;max-width:360px;margin-top:10px"><button class="btn danger" data-a="confirm-yes">${h(o.yes)}</button>
      <button class="btn ghost" data-a="close">Abbrechen</button></div></div>`;
  }

  /* ---------- Abläufe ---------- */
  let photoCtx = null; // wofür das nächste Kamerabild gedacht ist

  function startCamera(ctx) { photoCtx = ctx; camera.value = ''; camera.click(); }

  camera.addEventListener('change', async () => {
    const file = camera.files && camera.files[0];
    if (!file || !photoCtx) return;
    const ctx = photoCtx; photoCtx = null;
    let blob;
    try { blob = await OCR.compress(file); } catch (e) { toast('Foto konnte nicht gelesen werden.'); return; }
    const url = URL.createObjectURL(blob);
    if (ctx.mode === 'attach') { // Foto nur anhängen (Mengen-Ansicht)
      const o = S.overlay; if (!o || o.type !== 'qty') return;
      readQtyForm(o); o.blob = blob; o.url = url; renderOverlay(); return;
    }
    if (ctx.itemId) { openOverlay({ type: 'qty', itemId: ctx.itemId, blob, url }); return; }
    const token = uid();
    openOverlay({ type: 'scan', blob, url, token });
    let res = { matches: [] };
    try {
      res = await OCR.scan(blob, activeItems(), rot => {
        if (S.overlay && S.overlay.token === token) { S.overlay.step = rot ? 'Foto wird gedreht geprüft …' : 'Einen Moment bitte.'; const p = overlayEl.querySelector('.center p'); if (p) p.textContent = S.overlay.step; }
      });
    } catch (e) { console.error(e); }
    if (!S.overlay || S.overlay.token !== token || S.overlay.type !== 'scan') return; // abgebrochen
    const exact = res.matches.filter(m => m.exact);
    if (exact.length === 1) openOverlay({ type: 'qty', itemId: exact[0].item.id, blob, url, fromScan: true, auto: true, matches: res.matches });
    else openOverlay({ type: 'pick', blob, url, matches: res.matches });
  });

  function readQtyForm(o) {
    const f = overlayEl.querySelector('form[data-form="qty"]');
    if (!f) return;
    o.qty = f.qty.value; o.ls = f.ls.value; o.note = f.note.value;
  }

  async function saveDelivery() {
    const o = S.overlay; readQtyForm(o);
    const err = overlayEl.querySelector('#qty-err');
    const qty = parseQty(o.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      err.textContent = 'Bitte eine Menge größer als 0 eingeben.'; err.classList.remove('hidden');
      overlayEl.querySelector('[name=qty]').focus(); return;
    }
    const it = S.items.find(i => i.id === o.itemId);
    const d = { id: uid(), projectId: S.project.id, itemId: it.id, qty, by: S.name, ts: Date.now(), ls: (o.ls || '').trim(), note: (o.note || '').trim(), damaged: !!o.damaged, hasPhoto: !!o.blob, thumb: '' };
    if (o.blob) {
      try {
        const tb = await OCR.compress(o.blob, 160);
        d.thumb = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(tb); });
        await DB.put('photos', { projectId: S.project.id, type: 'image/jpeg', data: await o.blob.arrayBuffer() }, d.id);
      } catch (e) { d.hasPhoto = false; }
    }
    await DB.put('deliveries', d);
    S.deliveries.push(d); S.lastLs = d.ls; recalc(); await saveProjectStats();
    await closeOverlay();
    const rest = it.ordered - delivered(it);
    toast(`Gebucht: +${fmt(qty)} ${it.unit} ${it.name}` + (it.ordered > 0 && rest <= 0 ? ' – vollständig ✓' : ''), { label: 'Rückgängig', fn: () => deleteDelivery(d.id, true) });
  }

  async function deleteDelivery(id, silent) {
    await DB.del('deliveries', id); await DB.del('photos', id);
    S.deliveries = S.deliveries.filter(d => d.id !== id); recalc(); await saveProjectStats();
    render(); toast(silent ? 'Buchung rückgängig gemacht.' : 'Buchung gelöscht.');
  }

  async function chooseBom(file) {
    const o = S.overlay; if (!o || o.type !== 'newProject') return;
    const f = overlayEl.querySelector('form[data-form="new-project"]'); if (f) o.pname = f.pname.value;
    o.error = ''; o.sheets = null; o.fileName = file.name;
    try {
      o.buf = await file.arrayBuffer();
      const sheets = BOM.parse(o.buf);
      if (!sheets.length) throw new Error('In dieser Datei wurde kein Blatt mit der Spalte „Gelieferte Menge“ gefunden.');
      // In der BOM ausgeblendete Blätter (z. B. die nicht genutzte Variante) sind standardmäßig abgewählt
      const anyVisible = sheets.some(s => !s.hidden);
      sheets.forEach(s => { s.active = anyVisible ? !s.hidden : true; });
      o.sheets = sheets;
      if (!o.pname) o.pname = '';
    } catch (e) { o.error = e.message || 'Die Datei konnte nicht gelesen werden.'; o.fileName = ''; }
    renderOverlay();
  }

  async function createProject() {
    const o = S.overlay;
    const f = overlayEl.querySelector('form[data-form="new-project"]');
    o.pname = f.pname.value.trim();
    if (!o.pname) { o.error = 'Bitte einen Projektnamen eingeben.'; renderOverlay(); return; }
    const id = uid();
    const project = { id, name: o.pname, fileName: o.fileName, createdAt: Date.now(), stats: null,
      sheets: o.sheets.map(s => ({ name: s.name, path: s.path, cols: s.cols, active: !!s.active })) };
    const items = []; let order = 0;
    for (const s of o.sheets) for (const it of s.items) {
      items.push({ ...it, id: uid(), projectId: id, sheet: s.name, order: order++,
        search: [it.name, it.full, it.art, it.supplier, it.cat].join(' ').toLowerCase() });
    }
    await DB.put('files', o.buf, id);
    await DB.putMany('items', items);
    await DB.put('projects', project);
    S.project = project; S.items = items; S.deliveries = []; recalc(); await saveProjectStats();
    await loadProjects();
    S.overlay = null; // Ebene wird durch die Projektansicht ersetzt
    history.replaceState({ lvl: 'project' }, '');
    S.view = 'project'; S.tab = 'material'; S.filter = 'alle'; S.sheet = 'alle'; S.query = '';
    render(); window.scrollTo(0, 0);
    toast('Projekt angelegt.');
  }

  async function deliver(file) {
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (coarse && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Datei gespeichert: ' + file.name);
  }

  const photoName = (d, it) => `${isoDay(d.ts)}_${dTime(d.ts).replace(':', '')}_${safeName(it ? (it.art || it.name) : 'Position')}_${d.id.slice(0, 4)}.jpg`;

  async function buildExcel() {
    const buf = await DB.get('files', S.project.id);
    const sheetBy = new Map(S.project.sheets.map(s => [s.name, s]));
    const byItem = new Map();
    for (const d of S.deliveries.slice().sort((a, b) => a.ts - b.ts)) { if (!byItem.has(d.itemId)) byItem.set(d.itemId, []); byItem.get(d.itemId).push(d); }
    const updates = [];
    const log = [['Datum', 'Uhrzeit', 'Blatt', 'Kategorie', 'Kurzbezeichnung', 'Artikel Nr.', 'Lieferant', 'Menge', 'Einheit', 'Bauleiter', 'Lieferschein-Nr.', 'Beschädigt', 'Bemerkung', 'Foto']];
    for (const it of S.items) {
      const list = byItem.get(it.id); if (!list) continue;
      const sh = sheetBy.get(it.sheet);
      updates.push({ path: sh.path, row: it.row, col: sh.cols.delivered, value: delivered(it) });
      if (sh.cols.total) updates.push({ path: sh.path, row: it.row, col: sh.cols.total, value: delivered(it) + (it.container || 0), cacheOnly: true });
      if (sh.cols.note) {
        const parts = list.map(d => `${dDate(d.ts)}: +${fmt(d.qty)} ${it.unit} (${d.by}${d.ls ? ', LS-Nr. ' + d.ls : ''})${d.damaged ? ' BESCHÄDIGT/UNVOLLSTÄNDIG' : ''}${d.note ? ' – ' + d.note : ''}`);
        updates.push({ path: sh.path, row: it.row, col: sh.cols.note, value: [it.initialNote, ...parts].filter(Boolean).join('; ') });
      }
    }
    for (const d of S.deliveries.slice().sort((a, b) => a.ts - b.ts)) {
      const it = S.items.find(i => i.id === d.itemId); if (!it) continue;
      log.push([dDate(d.ts), dTime(d.ts), it.sheet, it.cat, it.name, it.art, it.supplier, d.qty, it.unit, d.by, d.ls, d.damaged ? 'Ja' : '', d.note, d.hasPhoto ? photoName(d, it) : '']);
    }
    const u8 = BOM.exportFile(buf, updates, log);
    const base = (S.project.fileName || 'BOM').replace(/\.xlsx$/i, '');
    return new File([u8], `${base}_Lieferstand_${isoDay(Date.now())}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  async function buildZip() {
    const photos = {};
    for (const d of S.deliveries) {
      if (!d.hasPhoto) continue;
      const p = await DB.get('photos', d.id); if (!p) continue;
      photos[photoName(d, S.items.find(i => i.id === d.itemId))] = new Uint8Array(p.data);
    }
    if (!Object.keys(photos).length) return null;
    return new File([fflate.zipSync(photos, { level: 0 })], `${safeName(S.project.name)}_Fotos_${isoDay(Date.now())}.zip`, { type: 'application/zip' });
  }

  /* ---------- Ereignisse ---------- */
  const actions = {
    'toast-action': () => { const fn = toast.fn; toastEl.innerHTML = ''; if (fn) fn(); },
    'install': async () => { if (S.installEvt) { S.installEvt.prompt(); S.installEvt = null; render(); } },
    'hide-install': () => { localStorage.setItem('hideInstall', '1'); render(); },
    'settings': () => openOverlay({ type: 'settings' }),
    'new-project': () => openOverlay({ type: 'newProject' }),
    'choose-bom': () => { bomfile.value = ''; bomfile.click(); },
    'toggle-sheet': el => { const o = S.overlay; const f = overlayEl.querySelector('form'); o.pname = f.pname.value; o.sheets[+el.dataset.id].active = !o.sheets[+el.dataset.id].active; const st = overlayEl.scrollTop; renderOverlay(); overlayEl.scrollTop = st; },
    'create-project': () => createProject(),
    'open-project': el => openProject(el.dataset.id),
    'home': () => history.back(),
    'tab': el => { S.tab = el.dataset.id; render(); window.scrollTo(0, 0); },
    'filter': el => { S.filter = el.dataset.id; render(); },
    'sheet': el => { S.sheet = el.dataset.id; render(); },
    'item': el => openOverlay({ type: 'item', itemId: el.dataset.id }),
    'close': () => closeOverlay(),
    'scan': el => startCamera({ itemId: el.dataset.id || null }),
    'scan-skip': () => openOverlay({ type: 'pick', blob: S.overlay.blob, url: S.overlay.url, matches: [], skipped: true }),
    'pick': el => { const o = S.overlay; openOverlay({ type: 'qty', itemId: el.dataset.id, blob: o.blob, url: o.url, fromScan: true, matches: o.matches }); },
    'qty-nophoto': el => openOverlay({ type: 'qty', itemId: el.dataset.id }),
    'qty-change': () => { const o = S.overlay; openOverlay({ type: 'pick', blob: o.blob, url: o.url, matches: o.matches || [], skipped: !(o.matches || []).length }); },
    'qty-set': el => { const i = overlayEl.querySelector('[name=qty]'); i.value = String(el.dataset.v).replace('.', ','); },
    'qty-step': el => { const i = overlayEl.querySelector('[name=qty]'); const n = parseQty(i.value); const v = Math.max(0, (Number.isFinite(n) ? n : 0) + +el.dataset.v); i.value = String(Math.round(v * 100) / 100).replace('.', ','); },
    'qty-damaged': el => { S.overlay.damaged = !S.overlay.damaged; el.classList.toggle('on', S.overlay.damaged); },
    'qty-photo': () => startCamera({ mode: 'attach' }),
    'qty-save': () => saveDelivery(),
    'delivery': async el => {
      const id = el.dataset.id; const d = S.deliveries.find(x => x.id === id); let url = '';
      if (d && d.hasPhoto) { const p = await DB.get('photos', id); if (p) url = URL.createObjectURL(new Blob([p.data], { type: p.type })); }
      openOverlay({ type: 'delivery', id, url });
    },
    'ask-delete-delivery': el => openOverlay({ type: 'confirm', title: 'Buchung löschen?', text: 'Die Menge wird wieder abgezogen und das Foto entfernt.', yes: 'Ja, löschen', run: () => deleteDelivery(el.dataset.id) }),
    'ask-delete-project': () => openOverlay({ type: 'confirm', title: 'Projekt löschen?', text: `„${S.project.name}“ mit allen Buchungen und Fotos wird von diesem Gerät gelöscht. Exportiere vorher die Excel-Datei.`, yes: 'Ja, Projekt löschen', run: async () => { await DB.deleteProject(S.project.id); history.back(); toast('Projekt gelöscht.'); } }),
    'confirm-yes': async () => { const run = S.overlay.run; await closeOverlay(); await run(); },
    'export-xlsx': async el => {
      el.disabled = true;
      try { await deliver(await buildExcel()); } catch (e) { console.error(e); toast('Export fehlgeschlagen: ' + (e.message || e)); }
      el.disabled = false;
    },
    'export-zip': async el => {
      el.disabled = true;
      try { const f = await buildZip(); if (f) await deliver(f); else toast('Es sind noch keine Fotos gespeichert.'); } catch (e) { console.error(e); toast('Export fehlgeschlagen.'); }
      el.disabled = false;
    },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-a]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.a];
    if (fn) { e.preventDefault(); fn(el); }
  });

  document.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, kind = f.dataset.form;
    if (kind === 'welcome' || kind === 'settings') {
      const name = f.name.value.trim(); if (!name) return;
      S.name = name; await DB.put('kv', name, 'name');
      if (kind === 'welcome') { S.view = 'projects'; render(); } else { closeOverlay(); toast('Gespeichert.'); }
    } else if (kind === 'qty') saveDelivery();
    else if (kind === 'new-project') { if (S.overlay.sheets) createProject(); }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'q') { S.query = e.target.value; $('#matlist').innerHTML = materialList(); }
    else if (e.target.id === 'pq') { S.overlay.query = e.target.value; $('#picklist').innerHTML = pickList(S.overlay); }
  });

  bomfile.addEventListener('change', () => { const f = bomfile.files && bomfile.files[0]; if (f) chooseBom(f); });

  window.addEventListener('popstate', () => {
    if (S.overlay) { S.overlay = null; render(); }
    else if (S.view === 'project') { S.view = 'projects'; S.project = null; loadProjects().then(render); }
    if (popDone) { const f = popDone; popDone = null; f(); }
  });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; if (S.view === 'projects') render(); });

  /* ---------- Start ---------- */
  (async () => {
    try {
      S.name = (await DB.get('kv', 'name')) || '';
      await loadProjects();
    } catch (e) {
      app.innerHTML = `<div class="center"><div class="title">Speicher nicht verfügbar</div><p class="muted">Bitte die App nicht im privaten Modus öffnen.</p></div>`;
      return;
    }
    history.replaceState({ lvl: 'root' }, '');
    S.view = S.name ? 'projects' : 'welcome';
    render();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; } catch (e) { /* ohne Offline-Modus */ } }
    // Texterkennung im Hintergrund vorbereiten, damit sie später auch ohne Netz funktioniert
    OCR.warmup().then(ok => { S.ocrReady = ok; if (S.overlay && S.overlay.type === 'settings') renderOverlay(); });
  })();
})();
