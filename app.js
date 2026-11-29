/* ===========================================================
   Escribiendo mi historia — una máquina de escribir en el navegador
   Todo funciona sin servidor: ideal para GitHub Pages.
   Los manuscritos se guardan en localStorage del navegador.
   =========================================================== */
(() => {
  'use strict';

  // ---------- Constantes de la "máquina" ----------
  const COLS = 60;            // columnas por línea
  const LINES = 30;           // líneas por hoja
  const BELL_AT = COLS - 7;   // la campanilla suena aquí
  const TAB = 5;              // tope del tabulador
  const LS_LIB = 'tintatecla.biblioteca.v1';
  const LS_SET = 'tintatecla.ajustes.v1';
  const BREAK_MARK = '[[salto de página]]';
  const SENT = '  '; // centinela dentro del textarea oculto

  const $ = (s) => document.querySelector(s);
  const els = {
    body: document.body,
    stage: $('#stage'), sheet: $('#carriage'), paper: $('#paper-face'), lines: $('#lines'),
    keyboard: $('#keyboard'), scale: $('#scale'), guide: $('#guide'), lever: $('#lever'),
    pageNo: $('#page-no'), status: $('#status'), ta: $('#typist'),
    title: $('#doc-title'), read: $('#read-pages'), editor: $('#editor'),
    toast: $('#toast'), libList: $('#lib-list'),
    dlgLib: $('#dlg-lib'), dlgSet: $('#dlg-settings'), dlgHelp: $('#dlg-help'),
  };

  // ---------- Utilidades ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
  function loadJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
  function saveJSON(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch { toast('No se pudo guardar: el almacenamiento del navegador está lleno. Descarga una copia.'); return false; }
  }
  function hash(i) { // pseudo-aleatorio estable por posición: la tinta no "baila" al redibujar
    let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }
  let toastT;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => els.toast.classList.remove('show'), 2600);
  }
  function countWords(t) { const m = t.match(/[^\s]+/g); return m ? m.length : 0; }
  function fmtDate(ms) {
    return new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function slug(s) {
    return (s || 'manuscrito').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'manuscrito';
  }
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function cleanText(s) {
    return s.normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, '    ')
      .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '');
  }

  // ---------- Datos ----------
  function newDoc(title) {
    const now = Date.now();
    return { id: uid(), title: title || 'Manuscrito sin título', text: '', created: now, updated: now };
  }
  let firstVisit = false;
  let lib = loadJSON(LS_LIB);
  if (!lib || !Array.isArray(lib.docs) || !lib.docs.length) {
    const d = newDoc('Mi primer manuscrito');
    lib = { docs: [d], current: d.id };
    firstVisit = true;
  }
  let doc = lib.docs.find((d) => d.id === lib.current) || lib.docs[0];
  const settings = Object.assign(
    { sound: true, volume: 0.6, zoom: 1, carriage: true, purist: false, ink: 'negro', skin: 'clasica' },
    loadJSON(LS_SET) || {}
  );

  let saveT;
  function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(saveNow, 500); }
  function saveNow() {
    clearTimeout(saveT);
    doc.updated = Date.now();
    lib.current = doc.id;
    saveJSON(LS_LIB, lib);
  }
  window.addEventListener('beforeunload', saveNow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

  // ---------- Maquetación: líneas de 60 columnas y hojas de 30 líneas ----------
  const wrapMemo = new Map();
  function wrapPara(p) {
    const m = wrapMemo.get(p);
    if (m) return m;
    const out = [];
    let s = p, off = 0;
    while (s.length > COLS) {
      const cut = s.lastIndexOf(' ', COLS);
      if (cut <= 0) { out.push([s.slice(0, COLS), off]); s = s.slice(COLS); off += COLS; }
      else { out.push([s.slice(0, cut), off]); s = s.slice(cut + 1); off += cut + 1; }
    }
    out.push([s, off]);
    if (wrapMemo.size > 8000) wrapMemo.clear();
    wrapMemo.set(p, out);
    return out;
  }
  // Devuelve un array de hojas; cada hoja es un array de líneas {t: texto, s: posición en el documento}
  function computeLayout(text) {
    const pages = [];
    let pos = 0;
    for (const sec of text.split('\f')) {       // \f = salto de página
      let page = [];
      for (const p of sec.split('\n')) {
        for (const [t, o] of wrapPara(p)) {
          if (page.length === LINES) { pages.push(page); page = []; }
          page.push({ t, s: pos + o });
        }
        pos += p.length + 1;
      }
      pages.push(page);
    }
    return pages;
  }

  let pending = '';        // texto en composición (acentos, teclado del móvil)
  let layout = [];
  let caret = { page: 0, row: 0, col: 0 };
  function relayout() {
    layout = computeLayout(doc.text + pending);
    const pi = layout.length - 1, pg = layout[pi], row = pg.length - 1;
    caret = { page: pi, row, col: pg[row].t.length };
  }

  // ---------- Dibujar la hoja actual ----------
  let shownPage = -1;
  function renderMachine(fresh = -1) {
    const pg = layout[caret.page];
    let html = '';
    for (const ln of pg) {
      html += '<div class="ln">';
      const t = ln.t;
      for (let c = 0; c < t.length; c++) {
        const cp = t.codePointAt(c);
        const ch = String.fromCodePoint(cp);
        const idx = ln.s + c;
        if (cp > 0xffff) c++;
        if (ch === ' ') { html += ' '; continue; }
        const v = (hash(idx) * 10) | 0;
        html += '<span class="k i' + v + (idx === fresh ? ' fresh' : '') + '">' + esc(ch) + '</span>';
      }
      html += '</div>';
    }
    els.lines.innerHTML = html;
    els.sheet.style.setProperty('--row', caret.row);
    els.sheet.style.setProperty('--col', caret.col);
    els.pageNo.textContent = caret.page + 1;
    els.paper.classList.toggle('alt', caret.page % 2 === 1);
    if (shownPage !== -1 && caret.page > shownPage) {
      els.paper.classList.remove('feeding');
      void els.paper.offsetWidth;
      els.paper.classList.add('feeding');
    }
    shownPage = caret.page;
    updateStatus();
  }

  let words = 0, statsT;
  function scheduleStats() { clearTimeout(statsT); statsT = setTimeout(() => { words = countWords(doc.text); updateStatus(); }, 300); }
  function updateStatus() {
    els.status.textContent =
      `Hoja ${caret.page + 1} de ${layout.length} · línea ${caret.row + 1} · col ${caret.col + 1} · ` +
      `${words.toLocaleString('es')} palabra${words === 1 ? '' : 's'}`;
  }

  // ---------- Sonido (sintetizado, sin archivos) ----------
  let actx = null, master = null, noiseBuf = null;
  function audio() {
    if (!settings.sound) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
      master = actx.createGain();
      const soft = actx.createBiquadFilter();       // redondea los agudos
      soft.type = 'lowpass'; soft.frequency.value = 3200; soft.Q.value = 0.4;
      const comp = actx.createDynamicsCompressor(); // evita golpes bruscos
      comp.threshold.value = -26; comp.knee.value = 20; comp.ratio.value = 4;
      comp.attack.value = 0.003; comp.release.value = 0.15;
      master.connect(soft).connect(comp).connect(actx.destination);
      noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (actx.state === 'suspended') actx.resume();
    master.gain.value = settings.volume;
    return actx;
  }
  function noise(t, dur, type, freq, q, gain) {
    const s = actx.createBufferSource();
    s.buffer = noiseBuf;
    s.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = actx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = actx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t, Math.random() * 0.5, dur + 0.03);
  }
  function tone(t, freq, dur, gain, type = 'sine', to = null) {
    const o = actx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = actx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function carriageReturn(t, k) {
    noise(t, 0.03, 'bandpass', 1400, 1.2, 0.3 * k);               // palanca
    for (let i = 0; i < 9; i++) {                                    // trinquete
      noise(t + 0.02 + i * 0.03 * (1 - i * 0.04), 0.012, 'bandpass', 2000, 2, 0.16 * k * (1 - i / 13));
    }
    noise(t, 0.3, 'bandpass', 800, 0.6, 0.12 * k);                  // deslizamiento
    noise(t + 0.32, 0.09, 'lowpass', 700, 0.7, 0.9 * k);            // tope
    tone(t + 0.32, 85, 0.13, 0.55 * k, 'triangle', 40);
  }
  function sound(kind) {
    if (!audio()) return;
    const t = actx.currentTime + 0.002, r = Math.random();
    switch (kind) {
      case 'strike':
        noise(t, 0.03, 'bandpass', 1500 + r * 700, 1.1, 0.42);
        tone(t, 125 + r * 25, 0.055, 0.22, 'triangle', 70);
        noise(t + 0.045 + r * 0.012, 0.022, 'bandpass', 1100, 1.6, 0.08); // la barra vuelve
        break;
      case 'space':
        noise(t, 0.05, 'lowpass', 700, 0.7, 0.3);
        tone(t, 90, 0.07, 0.18, 'triangle', 50);
        break;
      case 'back':
        noise(t, 0.025, 'bandpass', 1300, 1.6, 0.22);
        tone(t, 180, 0.035, 0.08, 'triangle', 110);
        break;
      case 'bell':
        tone(t, 1760, 1.1, 0.075);
        tone(t, 1760 * 2.76, 0.4, 0.012);
        break;
      case 'return': carriageReturn(t, 0.5); break;
      case 'return-soft': carriageReturn(t, 0.28); break;
      case 'feed':
        for (let i = 0; i < 14; i++) noise(t + i * 0.035, 0.012, 'bandpass', 1800, 2, 0.07);
        noise(t, 0.5, 'bandpass', 900, 0.5, 0.07);
        carriageReturn(t + 0.55, 0.4);
        break;
      case 'jam':
        tone(t, 70, 0.12, 0.15, 'triangle', 45);
        noise(t, 0.07, 'lowpass', 400, 1, 0.2);
        break;
    }
  }

  // ---------- Escribir ----------
  function carriageAnim(before) {
    if (caret.col < before.col - 3 || caret.page !== before.page) {
      els.sheet.classList.add('returning');
      clearTimeout(carriageAnim.t);
      carriageAnim.t = setTimeout(() => els.sheet.classList.remove('returning'), 450);
    }
  }
  function insert(str, quiet = false) {
    str = cleanText(str);
    if (!str) return;
    const before = { ...caret };
    doc.text += str;
    relayout();
    const lineChanged = caret.page !== before.page || caret.row !== before.row;
    if (str === '\n') sound('return');
    else if (str === '\f') sound('feed');
    else {
      if (!quiet) sound(str === ' ' ? 'space' : 'strike');
      if (lineChanged && !/[\n\f]/.test(str)) sound('return-soft');
    }
    if (!lineChanged && before.col < BELL_AT && caret.col >= BELL_AT) sound('bell');
    carriageAnim(before);
    animateKeys(str);
    const fresh = (str.length <= 2 && str.trim()) ? doc.text.length - str.length : -1;
    renderMachine(fresh);
    scheduleSave(); scheduleStats();
  }
  // Intro: en listas continúa la viñeta, el número o la casilla
  function newLine() {
    const last = doc.text.slice(doc.text.lastIndexOf('\n') + 1).split('\f').pop();
    const m = last.match(/^(\s*)(\[ \] |\[x\] |- |• |(\d+)\. )(.*)$/);
    if (m && m[4].trim()) {
      const prefix = m[3] ? `${+m[3] + 1}. ` : (m[2] === '[x] ' ? '[ ] ' : m[2]);
      insert('\n');
      insert(m[1] + prefix, true);
      return;
    }
    insert('\n');
  }
  function backspace() {
    if (!doc.text) { sound('jam'); return; }
    if (settings.purist) {
      sound('jam');
      toast('Modo purista: aquí no se borra. Puedes arreglarlo luego en «Corregir».');
      return;
    }
    const last = doc.text.charCodeAt(doc.text.length - 1);
    const n = (last >= 0xdc00 && last <= 0xdfff && doc.text.length > 1) ? 2 : 1;
    doc.text = doc.text.slice(0, -n);
    relayout();
    sound('back');
    pressKey('BACK');
    renderMachine();
    scheduleSave(); scheduleStats();
  }

  // Textarea oculto: recibe teclado físico, teclado del móvil, acentos y pegado.
  const ta = els.ta;
  let composing = false;
  function resetTA() { ta.value = SENT; ta.setSelectionRange(SENT.length, SENT.length); }
  function processTA(quiet = false) {
    const v = ta.value;
    if (v === SENT) return;
    if (v.length < SENT.length) {
      for (let i = 0; i < SENT.length - v.length; i++) backspace();
    } else {
      insert(v.startsWith(SENT) ? v.slice(SENT.length) : v.replace(/^ +/, ''), quiet);
    }
    resetTA();
  }
  ta.addEventListener('compositionstart', () => { composing = true; });
  ta.addEventListener('compositionend', () => {
    composing = false;
    pending = '';
    setTimeout(() => { processTA(true); relayout(); renderMachine(); }, 0);
  });
  ta.addEventListener('input', (e) => {
    if (composing || e.isComposing) {
      const v = ta.value;
      const p = cleanText(v.startsWith(SENT) ? v.slice(SENT.length) : v.replace(/^ +/, ''));
      if (p.length > pending.length) { sound('strike'); animateKeys(p.slice(-1)); }
      else if (p.length < pending.length) sound('back');
      pending = p;
      relayout(); renderMachine();
      return;
    }
    processTA();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter') { e.preventDefault(); if (mod) insert('\f'); else newLine(); return; }
    if (e.key === 'Tab') { e.preventDefault(); insert(' '.repeat(TAB - (caret.col % TAB))); return; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Delete'].includes(e.key)) {
      e.preventDefault(); return;
    }
    if (mod && ['a', 'z', 'y'].includes(e.key.toLowerCase())) e.preventDefault();
  });
  ta.addEventListener('focus', () => { els.body.classList.remove('unfocused'); resetTA(); });
  ta.addEventListener('blur', () => els.body.classList.add('unfocused'));
  ta.addEventListener('select', () => { if (ta.selectionStart !== ta.value.length) resetTA(); });

  function anyDialogOpen() { return !!document.querySelector('dialog[open]'); }
  function focusTA() {
    if (view !== 'machine' || anyDialogOpen()) return;
    ta.focus({ preventScroll: true });
    resetTA();
  }
  els.stage.addEventListener('pointerup', focusTA);

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault(); saveNow(); toast('Guardado en este navegador'); return;
    }
    if (view !== 'machine' || anyDialogOpen() || e.target === ta) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select', 'button'].includes(tag)) return;
    if (!mod && !e.altKey) focusTA();
  });

  // ---------- Vistas ----------
  let view = 'machine';
  function setView(v) {
    view = v;
    els.body.dataset.view = v;
    document.querySelectorAll('[data-goto]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.goto === v)));
    if (v === 'machine') { pending = ''; relayout(); shownPage = -1; renderMachine(); setTimeout(focusTA, 30); }
    else ta.blur();
    if (v === 'read') renderRead();
    if (v === 'edit') { els.editor.value = toEditor(doc.text); els.editor.scrollTop = els.editor.scrollHeight; }
  }
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.goto)));

  function renderRead() {
    const pages = computeLayout(doc.text);
    els.read.innerHTML = pages.map((pg, i) =>
      `<article class="page"><div class="pg-lines">${pg.map((l) => esc(l.t)).join('\n')}</div><footer>— ${i + 1} —</footer></article>`
    ).join('');
  }

  const toEditor = (t) => t.replace(/\f/g, '\n' + BREAK_MARK + '\n');
  const fromEditor = (s) => cleanText(s.replace(/\r\n?/g, '\n')).replace(/\n?\[\[salto de página\]\]\n?/gi, '\f');
  els.editor.addEventListener('input', () => {
    doc.text = fromEditor(els.editor.value);
    scheduleSave(); scheduleStats();
  });

  // ---------- Título ----------
  function showTitle() { els.title.value = doc.title; document.title = `${doc.title} — Escribiendo mi historia`; }
  els.title.addEventListener('input', () => { doc.title = els.title.value.trim() || 'Manuscrito sin título'; document.title = `${doc.title} — Escribiendo mi historia`; scheduleSave(); });
  els.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); els.title.blur(); focusTA(); } });

  // ---------- Biblioteca ----------
  function openDoc(id) {
    saveNow();
    const d = lib.docs.find((x) => x.id === id);
    if (!d) return;
    doc = d; lib.current = d.id; pending = '';
    words = countWords(doc.text);
    showTitle();
    saveNow();
    setView(view === 'edit' ? 'edit' : view);
    renderLib();
  }
  function renderLib() {
    const docs = [...lib.docs].sort((a, b) => b.updated - a.updated);
    els.libList.innerHTML = docs.map((d) => `
      <li class="${d.id === doc.id ? 'current' : ''}" data-id="${d.id}">
        <button type="button" class="lib-open">
          <span class="lib-title">${esc(d.title)}</span>
          <span class="lib-meta">${countWords(d.text).toLocaleString('es')} palabras · ${computeLayout(d.text).length} hojas · ${fmtDate(d.updated)}</span>
        </button>
        <button type="button" class="lib-del" title="Eliminar" aria-label="Eliminar ${esc(d.title)}">🗑</button>
      </li>`).join('');
  }
  els.libList.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const id = li.dataset.id;
    if (e.target.closest('.lib-del')) {
      const d = lib.docs.find((x) => x.id === id);
      if (!confirm(`¿Eliminar «${d.title}»? Esto no se puede deshacer.\n\nConsejo: descarga antes una copia.`)) return;
      lib.docs = lib.docs.filter((x) => x.id !== id);
      if (!lib.docs.length) lib.docs.push(newDoc());
      if (id === doc.id) { doc = lib.docs[0]; }
      lib.current = doc.id;
      saveJSON(LS_LIB, lib);
      showTitle(); words = countWords(doc.text);
      if (view === 'machine') { relayout(); renderMachine(); } else setView(view);
      renderLib();
      return;
    }
    if (e.target.closest('.lib-open')) { openDoc(id); els.dlgLib.close(); }
  });
  $('#btn-lib').addEventListener('click', () => { saveNow(); renderLib(); els.dlgLib.showModal(); });
  $('#btn-new').addEventListener('click', () => {
    const title = prompt('Título del nuevo manuscrito:', 'Manuscrito sin título');
    if (title === null) return;
    const d = newDoc(title.trim());
    lib.docs.push(d);
    openDoc(d.id);
    els.dlgLib.close();
    setView('machine');
    toast('Hoja nueva en la máquina. ¡A escribir!');
  });
  function exportTxt() { saveNow(); download(`${slug(doc.title)}.txt`, doc.text, 'text/plain;charset=utf-8'); }
  $('#btn-txt').addEventListener('click', exportTxt);
  $('#btn-txt-read').addEventListener('click', exportTxt);
  $('#btn-backup').addEventListener('click', () => {
    saveNow();
    const day = new Date().toISOString().slice(0, 10);
    download(`escribiendo-mi-historia-copia-${day}.json`,
      JSON.stringify({ app: 'escribiendo-mi-historia', version: 1, exported: Date.now(), docs: lib.docs }, null, 1),
      'application/json');
  });
  $('#file-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    if (/\.json$/i.test(file.name)) {
      let data;
      try { data = JSON.parse(text); } catch { toast('Ese archivo .json no es válido.'); return; }
      if (!data || !Array.isArray(data.docs)) { toast('Ese .json no es una copia de Escribiendo mi historia.'); return; }
      let added = 0;
      for (const d of data.docs) {
        if (typeof d.text !== 'string') continue;
        const ex = lib.docs.find((x) => x.id === d.id);
        if (ex && ex.text === d.text) continue;
        lib.docs.push({ id: ex ? uid() : (d.id || uid()), title: String(d.title || 'Importado'), text: cleanText(d.text),created: d.created || Date.now(), updated: d.updated || Date.now() });
        added++;
      }
      saveJSON(LS_LIB, lib); renderLib();
      toast(added ? `Importado${added === 1 ? '' : 's'} ${added} manuscrito${added === 1 ? '' : 's'}.` : 'No había nada nuevo que importar.');
    } else {
      const d = newDoc(file.name.replace(/\.[^.]+$/, ''));
      d.text = text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
      lib.docs.push(d);
      openDoc(d.id);
      toast(`«${d.title}» importado.`);
    }
  });

  // ---------- Imprimir ----------
  $('#btn-print').addEventListener('click', () => { renderRead(); window.print(); });
  window.addEventListener('beforeprint', () => { if (view !== 'read') setView('read'); });

  // ---------- Ajustes ----------
  const btnSound = $('#btn-sound');
  function applySettings() {
    btnSound.setAttribute('aria-pressed', String(settings.sound));
    btnSound.querySelector('.sound-label').textContent = settings.sound ? 'Sonido' : 'Silencio';
    els.body.classList.toggle('fixed-carriage', !settings.carriage);
    els.body.dataset.ink = settings.ink;
    els.body.dataset.skin = settings.skin;
    document.documentElement.style.setProperty('--zoom', settings.zoom);
    const zl = $('#zoom-level');
    if (zl) zl.textContent = Math.round(settings.zoom * 100) + '%';
    if (master) master.gain.value = settings.volume;
    saveJSON(LS_SET, settings);
  }
  const setSound = $('#set-sound'), setVol = $('#set-volume'), setCar = $('#set-carriage'),
    setPur = $('#set-purist'), setInk = $('#set-ink');
  $('#btn-settings').addEventListener('click', () => {
    setSound.checked = settings.sound; setVol.value = settings.volume;
    setCar.checked = settings.carriage; setPur.checked = settings.purist; setInk.value = settings.ink;
    els.dlgSet.showModal();
  });
  setSound.addEventListener('change', () => { settings.sound = setSound.checked; applySettings(); if (settings.sound) sound('bell'); });
  setVol.addEventListener('input', () => { settings.volume = +setVol.value; applySettings(); });
  setVol.addEventListener('change', () => sound('strike'));
  setCar.addEventListener('change', () => { settings.carriage = setCar.checked; applySettings(); });
  setPur.addEventListener('change', () => { settings.purist = setPur.checked; applySettings(); });
  setInk.addEventListener('change', () => { settings.ink = setInk.value; applySettings(); });

  btnSound.addEventListener('click', () => {
    settings.sound = !settings.sound;
    applySettings();
    if (settings.sound) sound('bell');
    toast(settings.sound ? 'Sonido de la máquina activado' : 'Sonido desactivado');
    focusTA();
  });

  $('#btn-help').addEventListener('click', () => els.dlgHelp.showModal());
  [els.dlgLib, els.dlgSet, els.dlgHelp].forEach((d) => {
    d.addEventListener('close', () => setTimeout(focusTA, 30));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // clic fuera = cerrar
  });

  // ---------- Skins ----------
  const SKINS = [
    { id: 'clasica', name: 'Clásica', desc: 'Máquina de época en esmalte negro y cromo, papel envejecido y escritorio de madera.' },
    { id: 'minimal', name: 'Minimalista', desc: 'La primera versión de Escribiendo mi historia: sobria, clara y sin distracciones.' },
    { id: 'pastel', name: 'Portátil años 60', desc: 'Una portátil de viaje en verde menta con teclas color crema.' },
    { id: 'noche', name: 'Nocturna', desc: 'Grafito y una luz fría para escribir de noche sin cansar la vista.' },
  ];
  const skinGrid = $('#skin-grid');
  function renderSkins() {
    skinGrid.innerHTML = SKINS.map((s) => `
      <button type="button" class="skin-card${s.id === settings.skin ? ' active' : ''}" data-skin="${s.id}">
        <div class="skin-prev sp-${s.id}" aria-hidden="true"><div class="sp-paper"></div><div class="sp-roller"></div><div class="sp-body"></div><div class="sp-keys"></div></div>
        <h3>${s.name}</h3><p>${s.desc}</p>
      </button>`).join('');
  }
  skinGrid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-skin]');
    if (!b) return;
    settings.skin = b.dataset.skin;
    applySettings();
    renderSkins();
    sound('return-soft');
    toast(`Skin: ${SKINS.find((s) => s.id === settings.skin).name}`);
  });
  $('#btn-skins').addEventListener('click', () => { renderSkins(); $('#dlg-skins').showModal(); });

  // ---------- Plantillas ----------
  const center = (s) => ' '.repeat(Math.max(0, Math.floor((COLS - s.length) / 2))) + s;
  const right = (s) => ' '.repeat(Math.max(0, COLS - s.length)) + s;
  const rule = (n) => center('-'.repeat(n));
  function fechas() {
    const d = new Date();
    return {
      larga: d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      corta: d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }),
      anio: String(d.getFullYear()),
    };
  }
  const portada = (t, tipo, f) => '\n'.repeat(10) + center(t.toUpperCase()) + '\n\n' + rule(Math.min(40, t.length + 8)) + '\n\n' + center(tipo) + '\n'.repeat(12) + center(f.anio);
  const capitulo = (h, sub) => '\n\n' + center(h) + '\n' + (sub ? center(sub) + '\n' : '') + '\n\n';
  const TEMPLATES = [
    { id: 'diario', name: 'Diario', title: 'Mi diario', mode: 'machine',
      desc: 'Una entrada con la fecha de hoy. Ctrl+Intro para empezar otro día en hoja nueva.',
      build: (t, f) => right(f.larga) + '\n\n\nQuerido diario:\n\n     ' },
    { id: 'carta', name: 'Carta', title: 'Carta', mode: 'machine',
      desc: 'La fecha a la derecha y el saludo, como las cartas de siempre.',
      build: (t, f) => right(`a ${f.corta}`) + '\n\n\n' },
    { id: 'memorias', name: 'Memorias', title: 'Mis memorias', mode: 'machine',
      desc: 'Portada y un primer capítulo para empezar a contar tu vida.',
      build: (t, f) => portada(t, 'Memorias', f) + '\f' + capitulo('CAPÍTULO 1', 'Los primeros recuerdos') + '     ' },
    { id: 'novela', name: 'Novela o cuento', title: 'Sin título', mode: 'machine',
      desc: 'Portada con el título y el primer capítulo, listo para escribir.',
      build: (t, f) => portada(t, 'Novela', f) + '\f' + capitulo('CAPÍTULO UNO') + '     ' },
    { id: 'guion', name: 'Guion', title: 'Mi guion', mode: 'machine',
      desc: 'Portada y formato de guion. Personajes: Tab ×4. Diálogos: Tab ×2.',
      build: (t, f) => '\n'.repeat(12) + center(t.toUpperCase()) + '\n\n' + center('Guion original') + '\n\n\n' + center('escrito por') + '\n' + center('[tu nombre]') + '\n'.repeat(10) + center(f.corta) + '\fFUNDIDO DE ENTRADA:\n\nINT. ' },
    { id: 'poema', name: 'Poema', title: 'Poema', mode: 'machine',
      desc: 'El título centrado y los versos con sangría, con aire de libro.',
      build: (t) => '\n\n\n' + center(t.toUpperCase()) + '\n\n\n\n' + ' '.repeat(10) },
    { id: 'receta', name: 'Receta', title: 'Receta', mode: 'edit',
      desc: 'Ingredientes, preparación y los trucos de la familia. Rellena los [huecos].',
      build: () => '\n' + center('R E C E T A') + '\n' + rule(30) + '\n\n\nPLATO: [nombre del plato]\nRACIONES: [4]              TIEMPO: [45 minutos]\n\n\nINGREDIENTES\n\n- [ingrediente]\n- [ingrediente]\n- [ingrediente]\n\n\nPREPARACIÓN\n\n1. [primer paso]\n2. [segundo paso]\n3. [tercer paso]\n\n\nTRUCOS Y RECUERDOS\n\n     ' },
    { id: 'lista', name: 'Lista', title: 'Lista', mode: 'machine',
      desc: 'Casillas para marcar. Al pulsar Intro aparece la siguiente.',
      build: (t, f) => '\n' + center(t.toUpperCase()) + '\n' + rule(Math.min(40, t.length + 6)) + '\n' + center(f.corta) + '\n\n\n[ ] ' },
    { id: 'invitacion', name: 'Invitación', title: 'Invitación', mode: 'edit',
      desc: 'Una tarjeta centrada para bodas, cumpleaños o reuniones. Rellena los [huecos].',
      build: () => ['', '', center('*      *      *'), '', '', center('TENEMOS EL GUSTO DE INVITARTE A'), '', center('[nombre del evento]'), '', '', center('el [día] de [mes] de [año]'), center('a las [hora]'), '', center('en [lugar]'), '', '', center('Te esperamos con mucha ilusión.'), '', center('[quién invita]'), '', '', center('Se ruega confirmar asistencia'), center('[teléfono]'), '', '', center('*      *      *')].join('\n') },
  ];
  const tplGrid = $('#tpl-grid');
  function renderTemplates() {
    const f = fechas();
    tplGrid.innerHTML = TEMPLATES.map((t) => {
      let prev = t.build(t.title, f).replace(/\f/g, '\n' + center('·   ·   ·') + '\n').replace(/^\n+/, '');
      prev = prev.split('\n').slice(0, 15).join('\n');
      return `<button type="button" class="tpl-card" data-tpl="${t.id}">
        <pre class="tpl-prev" aria-hidden="true">${esc(prev)}</pre>
        <h3>${t.name}</h3><p>${esc(t.desc)}</p></button>`;
    }).join('');
  }
  tplGrid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tpl]');
    if (!b) return;
    const t = TEMPLATES.find((x) => x.id === b.dataset.tpl);
    const title = prompt('Título:', t.title);
    if (title === null) return;
    const name = title.trim() || t.title;
    let d = doc;
    if (doc.text.trim()) { d = newDoc(name); lib.docs.push(d); }
    d.title = name;
    d.text = t.build(name, fechas());
    $('#dlg-templates').close();
    openDoc(d.id);
    setView(t.mode);
    if (t.mode === 'edit') {
      const m = els.editor.value.match(/\[[^\]\n]+\]/);
      els.editor.scrollTop = 0;
      els.editor.focus();
      if (m) els.editor.setSelectionRange(m.index, m.index + m[0].length);
      toast('Escribe encima de lo que está entre [corchetes] y luego vuelve a la Máquina.');
    } else {
      toast(`Plantilla «${t.name}» lista. ¡A escribir!`);
    }
    sound('feed');
  });
  $('#btn-templates').addEventListener('click', () => { renderTemplates(); $('#dlg-templates').showModal(); });
  [$('#dlg-templates'), $('#dlg-skins')].forEach((d) => {
    d.addEventListener('close', () => setTimeout(focusTA, 30));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  });

  // ---------- Zoom ----------
  const ZMIN = 0.7, ZMAX = 1.8;
  function setZoom(z) {
    settings.zoom = Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 10) / 10;
    applySettings();
    $('#zoom-out').disabled = settings.zoom <= ZMIN;
    $('#zoom-in').disabled = settings.zoom >= ZMAX;
    focusTA();
  }
  $('#zoom-in').addEventListener('click', () => setZoom(settings.zoom + 0.1));
  $('#zoom-out').addEventListener('click', () => setZoom(settings.zoom - 0.1));
  $('#zoom-level').addEventListener('click', () => { setZoom(1); toast('Zoom al 100 %'); });

  // ---------- Altura real en móvil (teclado virtual) ----------
  function fitViewport() {
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    document.documentElement.style.setProperty('--app-h', h + 'px');
    if (window.scrollY) window.scrollTo(0, 0);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitViewport);
    window.visualViewport.addEventListener('scroll', fitViewport);
  }
  window.addEventListener('resize', fitViewport);

  // ---------- Teclado dibujado, regla y palanca ----------
  const KB_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', "'", '¡', 'BACK'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '`', '+'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ', '´', 'Ç'],
    ['SHIFT', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '-', 'SHIFT'],
  ];
  const SHIFTED = { '!': '1', '"': '2', '·': '3', '$': '4', '%': '5', '&': '6', '/': '7', '(': '8', ')': '9',
    '=': '0', '?': "'", '¿': '¡', '^': '`', '*': '+', '¨': '´', ';': ',', ':': '.', '_': '-' };
  const SHIFT_OF = Object.fromEntries(Object.entries(SHIFTED).map(([s, b]) => [b, s]));
  const keyEls = new Map();
  let shiftOn = false;
  function buildKeyboard() {
    const frag = document.createDocumentFragment();
    for (const row of KB_ROWS) {
      const r = document.createElement('div');
      r.className = 'kb-row';
      for (const k of row) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'key';
        b.tabIndex = -1;
        b.dataset.k = k;
        if (k === 'BACK') { b.innerHTML = '<small>⟵</small>'; b.setAttribute('aria-label', 'Retroceso'); }
        else if (k === 'SHIFT') { b.innerHTML = '<small>MAY</small>'; b.setAttribute('aria-label', 'Mayúsculas'); }
        else b.textContent = k;
        if (!keyEls.has(k)) keyEls.set(k, []);
        keyEls.get(k).push(b);
        r.appendChild(b);
      }
      frag.appendChild(r);
    }
    const sp = document.createElement('button');
    sp.type = 'button'; sp.className = 'spacebar'; sp.tabIndex = -1;
    sp.dataset.k = ' '; sp.setAttribute('aria-label', 'Espacio');
    keyEls.set(' ', [sp]);
    frag.appendChild(sp);
    els.keyboard.appendChild(frag);
  }
  function pressKey(k) {
    (keyEls.get(k) || []).forEach((b) => {
      b.classList.add('down');
      clearTimeout(b._t);
      b._t = setTimeout(() => b.classList.remove('down'), 110);
    });
  }
  function hitRibbon() {
    els.guide.classList.add('hit');
    clearTimeout(hitRibbon.t);
    hitRibbon.t = setTimeout(() => els.guide.classList.remove('hit'), 70);
  }
  function pullLever() {
    els.lever.classList.remove('pull');
    void els.lever.offsetWidth;
    els.lever.classList.add('pull');
  }
  function baseKey(ch) {
    if (ch === 'ñ' || ch === 'Ñ') return 'Ñ';
    if (ch === 'ç' || ch === 'Ç') return 'Ç';
    if (SHIFTED[ch]) return SHIFTED[ch];
    return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  }
  function animateKeys(str) {
    if (!str) return;
    if (str.includes('\n') || str.includes('\f')) { pullLever(); return; }
    const ch = Array.from(str).pop();
    if (ch === ' ') { pressKey(' '); return; }
    const b = baseKey(ch);
    pressKey(b);
    if (ch !== ch.toLowerCase() || SHIFTED[ch]) pressKey('SHIFT');
    hitRibbon();
  }
  els.keyboard.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    e.preventDefault();
    const k = b.dataset.k;
    if (k === 'BACK') { backspace(); return; }
    if (k === 'SHIFT') {
      shiftOn = !shiftOn;
      (keyEls.get('SHIFT') || []).forEach((x) => x.classList.toggle('on', shiftOn));
      sound('back');
      return;
    }
    let ch = k;
    if (/^[A-ZÑÇ]$/.test(k)) ch = shiftOn ? k : k.toLowerCase();
    else if (shiftOn && SHIFT_OF[k]) ch = SHIFT_OF[k];
    if (shiftOn) { shiftOn = false; (keyEls.get('SHIFT') || []).forEach((x) => x.classList.remove('on')); }
    insert(ch);
  });
  els.lever.addEventListener('pointerdown', (e) => { e.preventDefault(); newLine(); });
  function buildScale() {
    let html = '';
    for (let n = 0; n <= 60; n += 10) html += `<span style="left:calc(5ch + var(--ml) + ${n}ch)"><i>${n}</i></span>`;
    els.scale.innerHTML = html;
  }
  buildKeyboard();
  buildScale();

  // ---------- Arranque ----------
  fitViewport();
  applySettings();
  setZoom(settings.zoom || 1);
  showTitle();
  words = countWords(doc.text);
  els.body.classList.add('unfocused');
  setView('machine');
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderMachine());
  if (firstVisit) { saveNow(); els.dlgHelp.showModal(); }
})();
