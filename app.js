/* ===========================================================
   Escribiendo mi historia — una máquina de escribir en el navegador
   Todo funciona sin servidor: ideal para GitHub Pages.
   Los manuscritos se guardan en localStorage del navegador.

   Cómo funciona la edición: un <textarea> invisible guarda el texto
   completo y se encarga de lo que hace cualquier editor (cursor,
   selección, copiar, cortar, pegar, deshacer, acentos, teclado del
   móvil). La hoja de papel se dibuja a partir de ese texto y el carro
   de la máquina se desplaza hasta donde está el cursor.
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
  const CARET_MARK = '‸'; // ‸ marca dónde queda el cursor en una plantilla
  const PH_RE = /\[(?!\s*x?\s*\])[^\]\n]{1,80}\]/g; // huecos [así], pero no casillas [ ] ni [x]

  const $ = (s) => document.querySelector(s);
  const els = {
    body: document.body,
    stage: $('#stage'), sheet: $('#carriage'), paper: $('#paper-face'), lines: $('#lines'),
    probe: $('#probe'), keyboard: $('#keyboard'), scale: $('#scale'), guide: $('#guide'), lever: $('#lever'),
    pageNo: $('#page-no'), status: $('#status'), ta: $('#typist'), nextPh: $('#btn-next-ph'),
    title: $('#doc-title'), read: $('#read-pages'), editor: $('#editor'),
    toast: $('#toast'), libList: $('#lib-list'),
    dlgLib: $('#dlg-lib'), dlgSet: $('#dlg-settings'), dlgHelp: $('#dlg-help'),
    dlgTpl: $('#dlg-templates'), dlgSkins: $('#dlg-skins'),
  };
  const ta = els.ta;

  // ---------- Utilidades ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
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
  function toast(msg, ms = 2600) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => els.toast.classList.remove('show'), ms);
  }
  function countWords(t) { const m = t.match(/[^\s]+/g); return m ? m.length : 0; }
  function fmtDate(ms) { return new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }); }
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
    { sound: true, volume: 0.6, carriage: true, purist: false, ink: 'negro', skin: 'clasica', zoom: 1 },
    loadJSON(LS_SET) || {}
  );
  if (!(settings.zoom >= 0.5 && settings.zoom <= 2)) settings.zoom = 1;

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
  // Hojas → líneas {t: texto, s: posición del primer carácter en el documento}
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

  let layout = [], flat = [];
  function relayout() {
    layout = computeLayout(doc.text);
    flat = [];
    layout.forEach((pg, pi) => pg.forEach((l, ri) => flat.push({ t: l.t, s: l.s, page: pi, row: ri })));
  }
  function lineIndexOf(idx) {
    let lo = 0, hi = flat.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (flat[mid].s <= idx) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  function posOf(idx) {
    const i = lineIndexOf(idx), l = flat[i];
    return { i, page: l.page, row: l.row, col: Math.max(0, Math.min(idx - l.s, l.t.length)) };
  }

  // ---------- Cursor y selección (los lleva el textarea) ----------
  const selStart = () => ta.selectionStart;
  const selEnd = () => ta.selectionEnd;
  const focusIdx = () => (ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd);
  const anchorIdx = () => (ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart);
  function setSel(anchor, f, extend) {
    if (!extend || anchor === f) ta.setSelectionRange(f, f);
    else if (f < anchor) ta.setSelectionRange(f, anchor, 'backward');
    else ta.setSelectionRange(anchor, f, 'forward');
    schedRender();
  }
  function loadIntoTA(caretAt = null) {
    if (ta.value !== doc.text) ta.value = doc.text;
    const at = caretAt == null ? doc.text.length : Math.min(caretAt, doc.text.length);
    ta.setSelectionRange(at, at);
  }

  // ---------- Dibujar la hoja donde está el cursor ----------
  let holdUntil = 0, holdT = 0;
  let shownPage = -1, dragging = false, feedNext = false, freshIdx = -1, lastPos = null;
  function renderMachine() {
    if (!flat.length) relayout();
    const s = selStart(), e = selEnd(), hasSel = e > s;
    const cp = posOf(focusIdx());
    const pg = layout[cp.page];
    let html = '';
    for (const ln of pg) {
      html += '<div class="ln">';
      const t = ln.t;
      for (let c = 0; c < t.length; c++) {
        const cpnt = t.codePointAt(c);
        const ch = String.fromCodePoint(cpnt);
        const idx = ln.s + c;
        if (cpnt > 0xffff) c++;
        const sel = hasSel && idx >= s && idx < e;
        if (ch === ' ') { html += sel ? '<span class="k sel"> </span>' : ' '; continue; }
        const v = (hash(idx) * 10) | 0;
        html += '<span class="k i' + v + (idx === freshIdx ? ' fresh' : '') + (sel ? ' sel' : '') + '">' + esc(ch) + '</span>';
      }
      // la selección que atraviesa el final de la línea
      if (hasSel && ln.s + t.length >= s && ln.s + t.length < e) html += '<span class="k sel eol"> </span>';
      html += '</div>';
    }
    els.lines.innerHTML = html;
    freshIdx = -1;
    const holding = Date.now() < holdUntil;
    if (holding) { clearTimeout(holdT); holdT = setTimeout(renderMachine, holdUntil - Date.now() + 5); }
    if (!dragging && !holding) {
      els.sheet.style.setProperty('--row', cp.row);
      els.sheet.style.setProperty('--col', cp.col);
      if (lastPos && (Math.abs(cp.col - lastPos.col) > 3 || cp.page !== lastPos.page || Math.abs(cp.row - lastPos.row) > 1)) {
        els.sheet.classList.add('returning');
        clearTimeout(renderMachine.t);
        renderMachine.t = setTimeout(() => els.sheet.classList.remove('returning'), 450);
      }
      lastPos = cp;
    }
    els.body.classList.toggle('has-sel', hasSel);
    els.pageNo.textContent = cp.page + 1;
    els.paper.classList.toggle('alt', cp.page % 2 === 1);
    if (feedNext && shownPage !== -1 && cp.page > shownPage) {
      els.paper.classList.remove('feeding');
      void els.paper.offsetWidth;
      els.paper.classList.add('feeding');
    }
    feedNext = false;
    shownPage = cp.page;
    updateStatus(cp, e - s);
  }
  let rafPending = false;
  function schedRender() {
    if (view !== 'machine' || rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; renderMachine(); });
  }

  let words = 0, statsT, hasPlaceholders = false;
  function scheduleStats() {
    clearTimeout(statsT);
    statsT = setTimeout(() => {
      words = countWords(doc.text);
      PH_RE.lastIndex = 0;
      hasPlaceholders = PH_RE.test(doc.text);
      els.nextPh.hidden = !hasPlaceholders;
      if (view === 'machine') updateStatus(posOf(focusIdx()), selEnd() - selStart());
    }, 250);
  }
  function updateStatus(cp, selLen = 0) {
    els.status.textContent =
      `Hoja ${cp.page + 1} de ${layout.length} · línea ${cp.row + 1} · col ${cp.col + 1} · ` +
      `${words.toLocaleString('es')} palabra${words === 1 ? '' : 's'}` +
      (selLen ? ` · ${selLen.toLocaleString('es')} seleccionado${selLen === 1 ? '' : 's'}` : '');
  }

  // ---------- Sonido suave (sintetizado, sin archivos) ----------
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
    noise(t, 0.03, 'bandpass', 1400, 1.2, 0.3 * k);                // palanca
    for (let i = 0; i < 9; i++) {                                    // trinquete
      noise(t + 0.02 + i * 0.03 * (1 - i * 0.04), 0.012, 'bandpass', 2000, 2, 0.16 * k * (1 - i / 13));
    }
    noise(t, 0.3, 'bandpass', 800, 0.6, 0.12 * k);                  // deslizamiento
    noise(t + 0.32, 0.09, 'lowpass', 700, 0.7, 0.9 * k);            // tope
    tone(t + 0.32, 85, 0.13, 0.55 * k, 'triangle', 40);
  }
  let lastSound = 0;
  function sound(kind) {
    if (!audio()) return;
    const now = actx.currentTime;
    if (kind === 'strike' && now - lastSound < 0.012) return; // evita amontonar golpes al pegar
    lastSound = now;
    const t = now + 0.002, r = Math.random();
    switch (kind) {
      case 'strike':
        noise(t, 0.03, 'bandpass', 1500 + r * 700, 1.1, 0.42);
        tone(t, 125 + r * 25, 0.055, 0.22, 'triangle', 70);
        noise(t + 0.045 + r * 0.012, 0.022, 'bandpass', 1100, 1.6, 0.08);
        break;
      case 'space':
        noise(t, 0.05, 'lowpass', 700, 0.7, 0.3);
        tone(t, 90, 0.07, 0.18, 'triangle', 50);
        break;
      case 'back':
        noise(t, 0.025, 'bandpass', 1300, 1.6, 0.22);
        tone(t, 180, 0.035, 0.08, 'triangle', 110);
        break;
      case 'tick': // mover el cursor: un clic muy leve del carro
        noise(t, 0.012, 'bandpass', 1700, 2, 0.06);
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

  // ---------- Insertar respetando el "deshacer" del navegador ----------
  function insertAtCaret(str) {
    ta.focus({ preventScroll: true });
    const ok = document.execCommand && document.execCommand('insertText', false, str);
    if (!ok) { // navegadores sin execCommand en textarea
      const s = ta.selectionStart, e = ta.selectionEnd;
      ta.setRangeText(str, s, e, 'end');
      ta.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: str }));
    }
  }
  function deleteBackward() {
    ta.focus({ preventScroll: true });
    const ok = document.execCommand && document.execCommand('delete');
    if (!ok) {
      let s = ta.selectionStart, e = ta.selectionEnd;
      if (s === e && s > 0) s -= 1;
      if (s === e) return;
      ta.setRangeText('', s, e, 'end');
      ta.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward' }));
    }
  }

  // Intro: en listas continúa la viñeta, el número o la casilla
  function newLine() {
    const s = selStart(), text = ta.value;
    const ps = Math.max(text.lastIndexOf('\n', s - 1), text.lastIndexOf('\f', s - 1)) + 1;
    const cur = text.slice(ps, s);
    const m = cur.match(/^(\s*)(\[ \] |\[x\] |- |• |(\d+)\. )(.*)$/);
    if (m && selEnd() === s) {
      if (m[4].trim()) {
        const prefix = m[3] ? `${+m[3] + 1}. ` : (m[2] === '[x] ' ? '[ ] ' : m[2]);
        insertAtCaret('\n' + m[1] + prefix);
        return;
      }
      // elemento vacío: Intro termina la lista
      ta.setSelectionRange(ps + m[1].length, s);
      deleteBackward();
      return;
    }
    insertAtCaret('\n');
  }

  // ---------- Eventos del textarea ----------
  let before = null, stickyCol = null;
  ta.addEventListener('beforeinput', (e) => {
    const t = e.inputType || '';
    if (settings.purist && (t.startsWith('delete') || t.startsWith('history') || (selEnd() > selStart() && t !== 'insertCompositionText'))) {
      e.preventDefault();
      sound('jam');
      toast('Modo purista: aquí no se borra. Puedes cambiarlo en Ajustes o arreglarlo en «Corregir».');
      return;
    }
    before = posOf(focusIdx());
  });
  ta.addEventListener('input', (e) => {
    const t = e.inputType || '';
    const data = e.data || '';
    // limpiar lo que llegue con tabuladores o saltos de Windows
    if (/[\t\r]/.test(ta.value)) {
      const pos = selStart();
      ta.value = cleanText(ta.value);
      ta.setSelectionRange(Math.min(pos, ta.value.length), Math.min(pos, ta.value.length));
    }
    doc.text = ta.value;
    relayout();
    stickyCol = null;
    const a = posOf(focusIdx());
    if (t.startsWith('delete') || t.startsWith('history')) { sound('back'); pressKey('BACK'); }
    else if (t === 'insertLineBreak' || t === 'insertParagraph' || data.includes('\n')) { sound('return'); pullLever(); }
    else if (data.includes('\f')) sound('feed');
    else if (t === 'insertFromPaste' || t === 'insertFromDrop' || data.length > 3) sound('strike');
    else if (data) { sound(data.trim() ? 'strike' : 'space'); animateKeys(data); }
    if (before) {
      if (a.i === before.i && before.col < BELL_AT && a.col >= BELL_AT) sound('bell');
      if (t.startsWith('insert') && a.i === before.i + 1 && !/[\n\f]/.test(data) && data.length <= 3) sound('return-soft');
      feedNext = t.startsWith('insert') && a.page > before.page;
    }
    before = null;
    holdUntil = 0;
    freshIdx = (data.length === 1 && data.trim()) ? selStart() - 1 : -1;
    renderMachine();
    scheduleSave(); scheduleStats();
  });
  ta.addEventListener('paste', (e) => {
    const txt = e.clipboardData && e.clipboardData.getData('text/plain');
    if (txt == null) return;
    e.preventDefault();
    if (settings.purist && selEnd() > selStart()) ta.setSelectionRange(selEnd(), selEnd());
    insertAtCaret(cleanText(txt));
  });

  function moveVert(delta, extend) {
    const f = focusIdx(), anchor = anchorIdx(), p = posOf(f);
    if (stickyCol == null) stickyCol = p.col;
    const ni = p.i + delta;
    let idx;
    if (ni < 0) idx = 0;
    else if (ni >= flat.length) idx = doc.text.length;
    else { const l = flat[ni]; idx = l.s + Math.min(stickyCol, l.t.length); }
    const keep = stickyCol;
    setSel(anchor, idx, extend);
    stickyCol = keep;
    sound('tick');
  }
  function moveLineEdge(home, extend) {
    const f = focusIdx(), l = flat[posOf(f).i];
    setSel(anchorIdx(), home ? l.s : l.s + l.t.length, extend);
    stickyCol = null;
  }
  function placeholderAt(idx) {
    PH_RE.lastIndex = 0;
    let m;
    while ((m = PH_RE.exec(doc.text))) {
      if (m.index <= idx && idx <= m.index + m[0].length) return [m.index, m.index + m[0].length];
      if (m.index > idx) break;
    }
    return null;
  }
  function selectionIsPlaceholder() {
    const s = selStart(), e = selEnd();
    if (e <= s) return false;
    const ph = placeholderAt(s);
    return !!ph && ph[0] === s && ph[1] === e;
  }
  function nextPlaceholder(dir = 1) {
    const all = [];
    PH_RE.lastIndex = 0;
    let m;
    while ((m = PH_RE.exec(doc.text))) all.push([m.index, m.index + m[0].length]);
    if (!all.length) { toast('No quedan huecos [ ] por rellenar.'); return false; }
    const from = dir > 0 ? selEnd() : selStart();
    let target = dir > 0 ? all.find((r) => r[0] >= from) : [...all].reverse().find((r) => r[1] <= from);
    if (!target) target = dir > 0 ? all[0] : all[all.length - 1];
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(target[0], target[1], 'backward'); // el carro va al principio del hueco
    sound('tick');
    schedRender();
    return true;
  }

  const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Backspace']);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  ta.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter') { e.preventDefault(); if (mod) insertAtCaret('\f'); else newLine(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (selectionIsPlaceholder()) { nextPlaceholder(e.shiftKey ? -1 : 1); return; }
      insertAtCaret(' '.repeat(TAB - (posOf(selStart()).col % TAB)));
      return;
    }
    if (mod && (e.key === '.' || e.key === ':')) { e.preventDefault(); nextPlaceholder(e.shiftKey ? -1 : 1); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !(isMac && e.metaKey) && !(!isMac && e.ctrlKey)) {
      e.preventDefault(); moveVert(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey); return;
    }
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault(); moveVert((e.key === 'PageUp' ? -1 : 1) * LINES, e.shiftKey); return;
    }
    if ((e.key === 'Home' || e.key === 'End') && !mod) { e.preventDefault(); moveLineEdge(e.key === 'Home', e.shiftKey); return; }
    if (isMac && e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); moveLineEdge(e.key === 'ArrowLeft', e.shiftKey); return;
    }
    if (NAV_KEYS.has(e.key) || mod) {
      stickyCol = null;
      if (e.key.startsWith('Arrow')) sound('tick');
      setTimeout(schedRender, 0);
    }
  });
  document.addEventListener('selectionchange', () => { if (document.activeElement === ta) schedRender(); });
  ta.addEventListener('select', schedRender);
  ta.addEventListener('focus', () => els.body.classList.remove('unfocused'));
  ta.addEventListener('blur', () => els.body.classList.add('unfocused'));

  function anyDialogOpen() { return !!document.querySelector('dialog[open]'); }
  function focusTA() {
    if (view !== 'machine' || anyDialogOpen()) return;
    ta.focus({ preventScroll: true });
  }

  // ---------- Ratón y dedo sobre el papel ----------
  function indexFromPoint(x, y) {
    const r = els.lines.getBoundingClientRect();
    const pr = els.probe.getBoundingClientRect();
    const ch = pr.width / 10, lh = pr.height;
    const pg = layout[posOf(focusIdx()).page];
    let row = Math.floor((y - r.top) / lh);
    if (row < 0) return pg[0].s;
    if (row >= pg.length) { const l = pg[pg.length - 1]; return l.s + l.t.length; }
    const l = pg[row];
    const col = Math.max(0, Math.min(l.t.length, Math.round((x - r.left) / ch)));
    return l.s + col;
  }
  function selectWordAt(idx) {
    const ph = placeholderAt(idx);
    if (ph) { ta.setSelectionRange(ph[0], ph[1], 'backward'); return; }
    const t = doc.text, isW = (c) => /[\p{L}\p{N}_'’-]/u.test(c);
    let s = idx, e = idx;
    while (s > 0 && isW(t[s - 1])) s--;
    while (e < t.length && isW(t[e])) e++;
    ta.setSelectionRange(s, e, 'forward');
  }
  let dragAnchor = 0, downAt = 0, clicks = 0, lastDown = { t: 0, x: 0, y: 0 };
  els.paper.addEventListener('pointerdown', (e) => {
    if (view !== 'machine' || e.button !== 0) return;
    e.preventDefault();
    // contar clics nosotros mismos (pointerdown no trae el número de clic en todos los navegadores)
    const now = Date.now();
    clicks = (now - lastDown.t < 450 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 8) ? clicks + 1 : 1;
    lastDown = { t: now, x: e.clientX, y: e.clientY };
    const idx = indexFromPoint(e.clientX, e.clientY);
    ta.focus({ preventScroll: true });
    stickyCol = null;
    if (clicks === 2) { selectWordAt(idx); holdUntil = Date.now() + 340; renderMachine(); return; }
    if (clicks >= 3) {
      const l = flat[lineIndexOf(idx)];
      ta.setSelectionRange(l.s, l.s + l.t.length);
      holdUntil = Date.now() + 200; renderMachine(); return;
    }
    if (e.shiftKey) { dragAnchor = anchorIdx(); setSel(dragAnchor, idx, true); }
    else { dragAnchor = idx; ta.setSelectionRange(idx, idx); }
    dragging = true;
    downAt = Date.now();
    try { els.paper.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
    renderMachine();
  });
  els.paper.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const idx = indexFromPoint(e.clientX, e.clientY);
    if (idx === anchorIdx() && idx === focusIdx()) return;
    setSel(dragAnchor, idx, true);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (Date.now() - downAt > 120 || selEnd() === selStart()) sound('tick');
    holdUntil = Date.now() + 340; // el carro espera por si es un doble clic
    renderMachine();
  };
  els.paper.addEventListener('pointerup', endDrag);
  els.paper.addEventListener('pointercancel', endDrag);
  els.stage.addEventListener('pointerup', (e) => { if (!e.target.closest('.paper-face, .key, .spacebar, .lever, button')) focusTA(); });
  els.nextPh.addEventListener('click', () => { nextPlaceholder(1); });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault(); saveNow(); toast('Guardado en este navegador'); return;
    }
    if (view !== 'machine' || anyDialogOpen() || e.target === ta) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select', 'button'].includes(tag)) return;
    if (!e.altKey && (!mod || ['c', 'x', 'v', 'z', 'y', 'a'].includes(e.key.toLowerCase()))) focusTA();
  });

  // ---------- Vistas ----------
  let view = 'machine';
  function setView(v) {
    view = v;
    els.body.dataset.view = v;
    document.querySelectorAll('[data-goto]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.goto === v)));
    if (v === 'machine') {
      if (ta.value !== doc.text) loadIntoTA(Math.min(ta.selectionStart, doc.text.length));
      relayout(); shownPage = -1; lastPos = null; renderMachine(); scheduleStats(); setTimeout(focusTA, 30);
    } else ta.blur();
    if (v === 'read') renderRead();
    if (v === 'edit') {
      els.editor.value = toEditor(doc.text);
      const at = toEditor(doc.text.slice(0, ta.selectionStart)).length;
      els.editor.setSelectionRange(at, at);
      setTimeout(() => { els.editor.focus(); }, 30);
    }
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
  function openDoc(id, caretAt = null) {
    saveNow();
    const d = lib.docs.find((x) => x.id === id);
    if (!d) return;
    doc = d; lib.current = d.id;
    loadIntoTA(caretAt);
    showTitle();
    saveNow();
    scheduleStats();
    setView(view);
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
      if (id === doc.id) openDoc(lib.docs[0].id);
      saveJSON(LS_LIB, lib);
      renderLib();
      return;
    }
    if (e.target.closest('.lib-open')) { els.dlgLib.close(); openDoc(id); }
  });
  $('#btn-lib').addEventListener('click', () => { saveNow(); renderLib(); els.dlgLib.showModal(); });
  $('#btn-new').addEventListener('click', () => {
    const title = prompt('Título del nuevo manuscrito:', 'Manuscrito sin título');
    if (title === null) return;
    const d = newDoc(title.trim());
    lib.docs.push(d);
    els.dlgLib.close();
    view = 'machine';
    openDoc(d.id);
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
        lib.docs.push({ id: ex ? uid() : (d.id || uid()), title: String(d.title || 'Importado'), text: cleanText(d.text), created: d.created || Date.now(), updated: d.updated || Date.now() });
        added++;
      }
      saveJSON(LS_LIB, lib); renderLib();
      toast(added ? `Importado${added === 1 ? '' : 's'} ${added} manuscrito${added === 1 ? '' : 's'}.` : 'No había nada nuevo que importar.');
    } else {
      const d = newDoc(file.name.replace(/\.[^.]+$/, ''));
      d.text = cleanText(text);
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
    document.documentElement.style.setProperty('--zoom', String(settings.zoom));
    $('#zoom-level').textContent = Math.round(settings.zoom * 100) + '%';
    $('#zoom-out').disabled = settings.zoom <= ZMIN + 1e-9;
    $('#zoom-in').disabled = settings.zoom >= ZMAX - 1e-9;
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

  // ---------- Zoom ----------
  const ZMIN = 0.6, ZMAX = 2;
  function setZoom(z) {
    settings.zoom = Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 10) / 10;
    applySettings();
    toast(`Zoom ${Math.round(settings.zoom * 100)} %`, 1200);
    focusTA();
  }
  $('#zoom-in').addEventListener('click', () => setZoom(settings.zoom + 0.1));
  $('#zoom-out').addEventListener('click', () => setZoom(settings.zoom - 0.1));
  $('#zoom-level').addEventListener('click', () => setZoom(1));
  // Alt + rueda del ratón sobre la máquina también hace zoom
  els.stage.addEventListener('wheel', (e) => {
    if (!e.altKey) return;
    e.preventDefault();
    setZoom(settings.zoom + (e.deltaY < 0 ? 0.1 : -0.1));
  }, { passive: false });

  // ---------- Ayuda y cierre de diálogos ----------
  $('#btn-help').addEventListener('click', () => els.dlgHelp.showModal());
  [els.dlgLib, els.dlgSet, els.dlgHelp, els.dlgTpl, els.dlgSkins].forEach((d) => {
    d.addEventListener('close', () => setTimeout(focusTA, 30));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // clic fuera = cerrar
  });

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
    return ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  }
  function animateKeys(str) {
    if (!str) return;
    const ch = Array.from(str).pop();
    if (ch === ' ') { pressKey(' '); return; }
    pressKey(baseKey(ch));
    if (ch !== ch.toLowerCase() || SHIFTED[ch]) pressKey('SHIFT');
    hitRibbon();
  }
  els.keyboard.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    e.preventDefault();
    const k = b.dataset.k;
    if (k === 'BACK') { deleteBackward(); return; }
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
    insertAtCaret(ch);
  });
  els.lever.addEventListener('pointerdown', (e) => { e.preventDefault(); newLine(); });
  function buildScale() {
    let html = '';
    for (let n = 0; n <= 60; n += 10) html += `<span style="left:calc(5ch + var(--ml) + ${n}ch)"><i>${n}</i></span>`;
    els.scale.innerHTML = html;
  }
  buildKeyboard();
  buildScale();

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
  $('#btn-skins').addEventListener('click', () => { renderSkins(); els.dlgSkins.showModal(); });

  // ---------- Plantillas ----------
  const center = (s) => ' '.repeat(Math.max(0, Math.floor((COLS - s.length) / 2))) + s;
  const right = (s) => ' '.repeat(Math.max(0, COLS - s.length)) + s;
  const at = (col, s) => ' '.repeat(col) + s;
  const rule = (n, c = '-') => center(c.repeat(n));
  const cols = (...parts) => parts.slice(0, -1).map(([s, w]) => s.padEnd(w)).join('') + parts[parts.length - 1][0];
  const L = (...lines) => lines.join('\n');
  const blank = (n) => '\n'.repeat(n);
  function fechas() {
    const d = new Date();
    return {
      larga: d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      corta: d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }),
      anio: String(d.getFullYear()),
    };
  }
  const portada = (t, tipo, autor, f) => L(blank(8), center(t.toUpperCase()), '', rule(Math.min(40, t.length + 8)), '', center(tipo), blank(2), center(autor), blank(11), center(f.anio));
  const cabecera = (num, nombre) => L(blank(3), center(num), '', center(nombre), '', rule(9, '~'), blank(2));

  const TEMPLATES = [
    // --- Escritura personal ---
    { cat: 'Escritura personal', id: 'diario', name: 'Diario', title: 'Mi diario',
      desc: 'Fecha, ánimo y tiempo; espacio para el día, lo mejor, lo que agradeces y un propósito.',
      build: (t, f) => L(right(f.larga), '='.repeat(COLS),
        'Cómo me siento: [cómo estás hoy]',
        cols(['El tiempo: [sol, lluvia...]', 32], ['Dónde: [lugar]']),
        '='.repeat(COLS), '', 'Querido diario:', '',
        '     [Cuéntale lo que ha pasado hoy.]', '', '',
        'LO MEJOR DEL DÍA', '- [un momento que quieras recordar]', '',
        'HOY AGRADEZCO', '- [algo, por pequeño que sea]', '',
        'PARA MAÑANA', '[ ] [un propósito]', '') },
    { cat: 'Escritura personal', id: 'carta', name: 'Carta', title: 'Carta',
      desc: 'Lugar y fecha, saludo, cuerpo, despedida, firma y posdata, como las de antes.',
      build: (t, f) => L(right(`[Ciudad], a ${f.corta}`), blank(2), '[Querida Elena]:', '',
        '     [Escribe aquí lo que le dirías si la tuvieras delante.]', '',
        '     [Un segundo párrafo: noticias, recuerdos, preguntas.]',
        blank(2), at(32, 'Con todo mi cariño,'), blank(2), at(32, '[tu firma]'), blank(2),
        'P. D.: [una posdata, si quieres]', '') },
    { cat: 'Escritura personal', id: 'memorias', name: 'Memorias', title: 'Mis memorias',
      desc: 'Portada, dedicatoria, índice, prólogo y seis capítulos con preguntas que te guían.',
      build: (t, f) => {
        const caps = [
          ['I', 'Mis orígenes', '¿Dónde y cuándo nací? ¿Quiénes eran los míos?'],
          ['II', 'La infancia', 'La casa, la calle, los juegos y la escuela.'],
          ['III', 'La juventud', 'Los amigos, los sueños, lo que me cambió.'],
          ['IV', 'El amor y la familia', 'Cómo conocí a quien amé. Los hijos.'],
          ['V', 'El trabajo', 'Los oficios que tuve y lo que aprendí.'],
          ['VI', 'Lo que he aprendido', 'Lo que quiero que sepan los que vienen.'],
        ];
        return [
          portada(t, 'Memorias', 'de [tu nombre completo]', f),
          L(blank(12), center('Para [a quién dedicas estas páginas],'), center('[por qué se las dedicas].')),
          L(blank(3), center('Í N D I C E'), blank(3), at(8, 'Prólogo'), '', ...caps.map(([n, nom]) => at(8, `${(n + '.').padEnd(6)}${nom}`))),
          L(cabecera('PRÓLOGO', 'Por qué escribo'), '     [Por qué quiero contar mi historia y para quién.]', ''),
          ...caps.map(([n, nom, q]) => L(cabecera(`CAPÍTULO ${n}`, nom), `     [${q}]`, '')),
        ].join('\f');
      } },
    { cat: 'Escritura personal', id: 'viaje', name: 'Cuaderno de viaje', title: 'Cuaderno de viaje',
      desc: 'Una página por día: etapa, kilómetros, lo que viste, lo que comiste y los gastos.',
      build: (t, f) => L(center('CUADERNO DE VIAJE'), center(t), rule(40), '',
        cols([`Día: ${f.corta}`, 32], ['Km: [kilómetros]']),
        'Etapa: [de dónde a dónde]',
        cols(['Tiempo: [cielo y temperatura]', 32], ['Con: [compañeros]']),
        '-'.repeat(COLS), '',
        'LO QUE HE VISTO', '     [Lugares, paisajes, gente.]', '',
        'LO QUE HE COMIDO', '- [plato] en [sitio]', '',
        'UNA ANÉCDOTA', '     [Algo que no quiero olvidar.]', '',
        'GASTOS DEL DÍA', '- [concepto] ......................... [importe]', '',
        'MAÑANA', '[ ] [lo que queremos ver]', '') },
    // --- Escritura creativa ---
    { cat: 'Escritura creativa', id: 'novela', name: 'Novela', title: 'Sin título',
      desc: 'Portada, dedicatoria, cita, primer capítulo y una hoja de notas: sinopsis y personajes.',
      build: (t, f) => [
        portada(t, 'Novela', 'de [nombre del autor]', f),
        L(blank(12), at(24, 'A [persona],'), at(24, 'que [por qué].')),
        L(blank(12), at(14, '«[Una cita que inspire el libro.]»'), '', at(36, '[Autor de la cita]')),
        L(blank(3), center('1'), '', center('[Título del capítulo]'), blank(3),
          '     [La primera frase: que atrape desde el principio.]', ''),
        L(center('NOTAS DE TRABAJO'), rule(30), '', 'SINOPSIS', '     [La historia en tres líneas.]', '',
          'PERSONAJES', '- [Nombre]: [quién es y qué quiere]', '- [Nombre]: [quién es y qué quiere]', '',
          'ESCENARIOS', '- [lugar y época]', '', 'IDEAS SUELTAS', '- [una idea]', ''),
      ].join('\f') },
    { cat: 'Escritura creativa', id: 'cuento', name: 'Cuento', title: 'Mi cuento',
      desc: 'La estructura clásica: había una vez, el problema, la aventura y el final.',
      build: (t) => L(blank(3), center(t.toUpperCase()), center('[autor]'), rule(9, '~'), blank(2),
        '     Había una vez [un personaje] que vivía en [un lugar].',
        '     [Lo que más deseaba en el mundo.]', '',
        '     Pero un día [algo lo cambió todo].', '',
        '     [La aventura: los obstáculos y quién le ayudó.]', '',
        '     [El final: cómo terminó todo.]', blank(2), center('F I N'), '') },
    { cat: 'Escritura creativa', id: 'poema', name: 'Poema', title: 'Poema',
      desc: 'Título, dedicatoria, dos estrofas con sangría, firma y fecha.',
      build: (t, f) => L(blank(3), center(t.toUpperCase()), '', right('[a quién va dedicado]'), blank(3),
        at(10, '[Primer verso]'), at(10, '[Segundo verso]'), at(10, '[Tercer verso]'), at(10, '[Cuarto verso]'), '',
        at(10, '[Primer verso]'), at(10, '[Segundo verso]'), at(10, '[Tercer verso]'), at(10, '[Cuarto verso]'),
        blank(3), right('[tu nombre]'), right(f.corta), '') },
    { cat: 'Escritura creativa', id: 'guion', name: 'Guion', title: 'Mi guion',
      desc: 'Portada y escena con formato profesional: encabezado, acción, personaje y diálogo.',
      build: (t, f) => [
        L(blank(11), center(t.toUpperCase()), blank(3), center('escrito por'), '', center('[tu nombre]'), blank(3),
          center('Basado en [la obra original, si la hay]'), blank(9), '[correo o teléfono]', f.corta),
        L('FUNDIDO DE ENTRADA:', '', 'INT. [LUGAR] - [DÍA/NOCHE]', '',
          '[Qué vemos: la acción, en presente y en pocas líneas.]', '',
          at(22, '[PERSONAJE]'), at(16, '(en voz baja)'), at(10, '[Lo que dice.]'), '',
          at(22, '[OTRO PERSONAJE]'), at(10, '[La respuesta.]'), '',
          right('CORTE A:'), '', 'EXT. [LUGAR] - [DÍA/NOCHE]', '', '[Acción.]', ''),
      ].join('\f') },
    // --- Para el día a día ---
    { cat: 'Para el día a día', id: 'receta', name: 'Receta', title: 'Receta',
      desc: 'Raciones, tiempo y dificultad; ingredientes, utensilios, pasos, el truco y el recuerdo.',
      build: () => L(center('R E C E T A'), rule(9, '~'), '', center('[NOMBRE DEL PLATO]'), center('receta de [quién te la enseñó]'), '',
        '-'.repeat(COLS),
        cols(['Raciones: [4]', 20], ['Tiempo: [45 min]', 20], ['Dificultad: [fácil]']),
        '-'.repeat(COLS), '',
        'INGREDIENTES', '',
        '  ' + '[200 g]'.padEnd(14) + '[harina]',
        '  ' + '[2]'.padEnd(14) + '[huevos]',
        '  ' + '[1 pizca]'.padEnd(14) + '[sal]', '',
        'UTENSILIOS', '- [cazuela, horno...]', '',
        'PREPARACIÓN', '', '1. [Primer paso.]', '2. [Segundo paso.]', '3. [Tercer paso.]', '',
        'EL TRUCO', '     [El secreto para que salga tan buena.]', '',
        'UN RECUERDO', '     [Cuándo se cocinaba en casa y quién la hacía.]', '') },
    { cat: 'Para el día a día', id: 'compra', name: 'Lista de la compra', title: 'Lista de la compra',
      desc: 'Por secciones del mercado, con casillas. Intro añade otra casilla.',
      build: (t, f) => L(center(t.toUpperCase()), center(f.corta), rule(30), '',
        'FRUTA Y VERDURA', '[ ] ' + CARET_MARK, '',
        'CARNE Y PESCADO', '[ ] ', '',
        'LÁCTEOS Y HUEVOS', '[ ] ', '',
        'DESPENSA', '[ ] ', '',
        'LIMPIEZA Y DROGUERÍA', '[ ] ', '',
        'OTROS', '[ ] ', '', '-'.repeat(COLS), 'Presupuesto: [importe]', '') },
    { cat: 'Para el día a día', id: 'tareas', name: 'Lista de tareas', title: 'Tareas',
      desc: 'Hoy, esta semana y algún día. Cambia [ ] por [x] al terminar.',
      build: (t, f) => L(center(t.toUpperCase()), center(f.larga), rule(30), '',
        'HOY', '[ ] ' + CARET_MARK, '',
        'ESTA SEMANA', '[ ] ', '',
        'ALGÚN DÍA', '[ ] ', '',
        'NOTAS', '- ', '') },
    // --- Ocasiones ---
    { cat: 'Ocasiones especiales', id: 'invitacion', name: 'Invitación', title: 'Invitación',
      desc: 'Tarjeta centrada para bodas, cumpleaños o reuniones, con lugar y confirmación.',
      build: () => L(blank(2), center('~  *  ~'), '', center('TENEMOS EL GUSTO DE INVITARTE A CELEBRAR'), '',
        center('[nuestra boda / mi cumpleaños / ...]'), '', center('—'), '',
        center('el [sábado 12 de junio]'), center('a las [19:30 h]'), '',
        center('[Nombre del lugar]'), center('[Dirección]'), '',
        center('Vestimenta: [informal]'), '', center('—'), '',
        center('Con cariño,'), center('[quienes invitan]'), blank(2),
        center('Confirma tu asistencia antes del [fecha]'), center('[teléfono o correo]'), '', center('~  *  ~'), '') },
    { cat: 'Ocasiones especiales', id: 'felicitacion', name: 'Felicitación', title: 'Felicitación',
      desc: 'Para un cumpleaños, la Navidad o un aniversario, con un recuerdo y un deseo.',
      build: (t, f) => L(blank(3), center('*   *   *'), '', center('¡FELIZ [CUMPLEAÑOS / NAVIDAD]!'), '', center('*   *   *'), blank(3),
        '[Querida Ana]:', '',
        '     [Un recuerdo que compartís.]', '',
        '     [Lo que le deseas de corazón.]', blank(2),
        at(32, 'Un abrazo enorme,'), '', at(32, '[tu nombre]'), blank(2), right(f.corta), '') },
    { cat: 'Ocasiones especiales', id: 'discurso', name: 'Discurso o brindis', title: 'Discurso',
      desc: 'Guion en cinco partes para una boda, jubilación o aniversario. Unos tres minutos.',
      build: () => L(center('DISCURSO'), center('[para la boda de Ana y Luis]'), rule(30), '',
        '1. SALUDO', '     [Buenas noches a todos. Gracias por estar aquí.]', '',
        '2. QUIÉN SOY', '     [Cómo conozco a los protagonistas.]', '',
        '3. UNA ANÉCDOTA', '     [Una historia breve, divertida o tierna.]', '',
        '4. LO QUE ADMIRO', '     [Lo que nos enseñan.]', '',
        '5. EL BRINDIS', '     [Levantemos las copas por...]', blank(2),
        '(Unos 3 minutos: cerca de 400 palabras.)', '') },
  ];
  const tplGrid = $('#tpl-grid');
  function renderTemplates() {
    const f = fechas();
    let html = '', cat = '';
    for (const t of TEMPLATES) {
      if (t.cat !== cat) { if (cat) html += '</div>'; cat = t.cat; html += `<h3 class="tpl-cat">${cat}</h3><div class="tpl-grid-in">`; }
      let prev = t.build(t.title, f).replace(CARET_MARK, '').split('\f')[0].replace(/^\n+/, '');
      prev = prev.split('\n').slice(0, 16).join('\n');
      html += `<button type="button" class="tpl-card" data-tpl="${t.id}">
        <pre class="tpl-prev" aria-hidden="true">${esc(prev)}</pre>
        <h3>${t.name}</h3><p>${esc(t.desc)}</p></button>`;
    }
    tplGrid.innerHTML = html + '</div>';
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
    let text = cleanText(t.build(name, fechas()));
    let caret = text.indexOf(CARET_MARK);
    if (caret >= 0) text = text.replace(CARET_MARK, '');
    d.text = text;
    els.dlgTpl.close();
    view = 'machine';
    openDoc(d.id, caret >= 0 ? caret : 0);
    if (caret < 0) {
      ta.setSelectionRange(0, 0);
      if (nextPlaceholder(1)) {
        toast('Escribe para rellenar el hueco marcado. Pasa al siguiente con Tab, Ctrl + . o el botón «Siguiente hueco».', 6000);
      }
    } else toast(`Plantilla «${t.name}» lista. ¡A escribir!`);
    renderMachine();
    sound('feed');
  });
  $('#btn-templates').addEventListener('click', () => { renderTemplates(); els.dlgTpl.showModal(); });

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

  // ---------- Arranque ----------
  fitViewport();
  applySettings();
  showTitle();
  loadIntoTA();
  words = countWords(doc.text);
  scheduleStats();
  els.body.classList.add('unfocused');
  setView('machine');
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => renderMachine());
  if (firstVisit) { saveNow(); els.dlgHelp.showModal(); }
})();
