'use strict';
const $ = id => document.getElementById(id);
const { parseNum, dayKey, shiftDay, validCode, normCode, isBook, totals, sum, fromOFF, search, checkBackup, recipeValues, series } = Logic;
const fmt = (n, digits = 0) => n.toLocaleString('de-DE', { maximumFractionDigits: digits });
const el = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// ---------- Speicher (IndexedDB) ----------
const opened = new Promise((ok, fail) => {
  const r = indexedDB.open('kalorien', 2);
  r.onupgradeneeded = ev => {
    if (ev.oldVersion < 1) {
      r.result.createObjectStore('entries', { keyPath: 'id' }).createIndex('day', 'day');
      r.result.createObjectStore('products', { keyPath: 'key' });
      r.result.createObjectStore('meta');
    }
    if (ev.oldVersion < 2) r.result.createObjectStore('weights', { keyPath: 'day' });
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => fail(r.error);
});
const tx = async (stores, mode, work) => {
  const db = await opened;
  return new Promise((ok, fail) => {
    const t = db.transaction(stores, mode), req = work(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => fail(t.error);
  });
};
const db = {
  get: (s, k) => tx(s, 'readonly', t => t.objectStore(s).get(k)),
  all: s => tx(s, 'readonly', t => t.objectStore(s).getAll()),
  day: d => tx('entries', 'readonly', t => t.objectStore('entries').index('day').getAll(d)),
  put: (s, v, k) => tx(s, 'readwrite', t => t.objectStore(s).put(v, k)),
  del: (s, k) => tx(s, 'readwrite', t => t.objectStore(s).delete(k)),
};

// ---------- Tagesansicht ----------
let day = dayKey(), today = day, goal = null;

const dayName = key => {
  if (key === dayKey()) return 'Heute';
  if (key === shiftDay(dayKey(), -1)) return 'Gestern';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
};
const row = (name, detail, right, onclick) => {
  const li = document.createElement('li'), b = document.createElement('button');
  b.append(el('b', name), el('small', detail), el('em', right));
  b.onclick = onclick; li.append(b); return li;
};
const amountText = e => e.quick ? 'Nur Kalorien' : e.count ? `${fmt(e.count, 2)} ${e.count === 1 ? 'Portion' : 'Portionen'} (${fmt(e.grams, 1)} ${e.unit})` : `${fmt(e.grams, 1)} ${e.unit}`;

const render = async () => {
  const shown = day, entries = (await db.day(shown)).sort((a, b) => b.ts - a.ts);
  if (shown !== day) return;
  const s = sum(entries), eaten = Math.round(s.kcal), left = goal ? goal - eaten : null;
  $('day').textContent = dayName(day);
  $('following').disabled = day >= dayKey();
  $('big').textContent = fmt(goal ? Math.abs(left) : eaten);
  $('caption').textContent = !goal ? 'kcal gegessen' : left >= 0 ? `kcal übrig, ${fmt(eaten)} von ${fmt(goal)} gegessen` : `kcal über dem Ziel, ${fmt(eaten)} von ${fmt(goal)} gegessen`;
  $('bar').hidden = !goal;
  $('bar').firstElementChild.style.width = goal ? Math.min(100, eaten / goal * 100) + '%' : 0;
  $('macros').replaceChildren(el('span', `Eiweiß ${fmt(s.p)} g`), el('span', `Kohlenhydrate ${fmt(s.c)} g`), el('span', `Fett ${fmt(s.f)} g`));
  $('entries').replaceChildren(...entries.map(e => row(e.name, amountText(e), fmt(Math.round(totals(e).kcal)), () => e.quick ? askQuick(e) : editEntry(e))));
  await renderCopy(shown, entries);
  $('empty').hidden = entries.length > 0;
  await renderHint();
};
const renderHint = async () => {
  const last = await db.get('meta', 'lastExport'), first = await db.get('meta', 'firstEntry');
  const due = first && Date.now() - (last || first) > 30 * 864e5;
  $('hint').hidden = !(!goal || due);
  $('hint').textContent = !goal ? 'Tagesziel festlegen' : 'Letzte Sicherung ist über 30 Tage her. Jetzt sichern';
};
const go = d => { day = d; return render(); };
$('prev').onclick = () => go(shiftDay(day, -1));
$('following').onclick = () => go(shiftDay(day, 1));
$('day').onclick = () => go(dayKey());

// ---------- Dialoge ----------
const open = id => { document.querySelectorAll('dialog[open]').forEach(d => d.id !== id && d.close()); if (!$(id).open) $(id).showModal(); $(id).scrollTop = 0; };
// Beim Sammeln von Zutaten führt „Abbrechen“ zurück zum Gericht statt zur Tagesansicht.
let recipe = null;
const leave = dialog => { if (recipe && dialog.id !== 'recipe') return openRecipe(); recipe = null; dialog.close(); };
document.querySelectorAll('.close').forEach(b => b.onclick = () => leave(b.closest('dialog')));
document.querySelectorAll('dialog').forEach(d => d.addEventListener('cancel', ev => { if (ev.target !== d) return; ev.preventDefault(); leave(d); }));

let undoAction = null, toastTimer;
const toast = (text, undo) => {
  undoAction = undo || null;
  $('toast').firstElementChild.textContent = text; $('undo').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 6000);
};
$('undo').onclick = async () => { const undo = undoAction; undoAction = null; $('toast').hidden = true; if (undo) await undo(); render(); };

// ---------- Menge ----------
let current = null, editing = null;   // Produkt, bestehender Eintrag

const askAmount = (product, entry = null) => {
  current = product; editing = entry;
  $('amount-name').textContent = product.name;
  const origin = { off: 'Open Food Facts', bls: 'Bundeslebensmittelschlüssel', own: 'Eigenes Produkt', recipe: 'Eigenes Gericht' }[product.source];
  $('amount-info').textContent = `${fmt(product.kcal)} kcal pro 100 ${product.unit}` + (origin ? ` · ${origin}` : '');
  const unit = $('unit'); unit.replaceChildren();
  const opt = (v, t) => { const o = el('option', t); o.value = v; unit.append(o); };
  opt('base', product.unit === 'ml' ? 'ml' : 'g');
  const portion = entry?.count ? entry.grams / entry.count : product.portion;
  if (portion) opt('portion', `Portion (${fmt(portion, 1)} ${product.unit})`);
  unit.dataset.portion = portion || '';
  const last = entry ? { grams: entry.grams, count: entry.count } : product.last;
  const usePortion = !!(portion && last?.count);
  unit.value = usePortion ? 'portion' : 'base';
  $('qty').value = last ? String(+(usePortion ? last.count : last.grams).toFixed(2)).replace('.', ',') : '';
  $('amount-save').textContent = recipe ? 'Zum Gericht hinzufügen' : entry ? 'Speichern' : day === dayKey() ? 'Eintragen' : `Eintragen (${dayName(day)})`;
  $('delete-entry').hidden = $('repeat-entry').hidden = !entry; $('edit-product').hidden = !!entry || !!recipe && product.source === 'recipe';
  $('edit-product').textContent = product.source === 'recipe' ? 'Gericht ändern' : 'Werte ändern';
  $('amount-error').textContent = '';
  open('amount'); preview(); $('qty').focus(); $('qty').select();
};
const readAmount = () => {
  const n = parseNum($('qty').value);
  if (!n) return null;
  return $('unit').value === 'portion' ? { count: n, grams: n * Number($('unit').dataset.portion) } : { count: null, grams: n };
};
const preview = () => { const a = readAmount(); $('amount-kcal').textContent = a ? `${fmt(Math.round(current.kcal * a.grams / 100))} kcal` : '– kcal'; };
$('qty').oninput = preview; $('unit').onchange = preview;
let saving = false;
$('amount-form').onsubmit = async ev => {
  ev.preventDefault();
  const a = readAmount();
  if (!a || a.grams > 20000) { $('amount-error').textContent = 'Bitte gib eine gültige Menge ein.'; return; }
  if (saving) return; saving = true;
  try {
    if (recipe) {
      const { name, unit, kcal, p, c, f, key } = current;
      recipe.items.push({ key, name, unit, kcal, p, c, f, ...a });
      if (current.source !== 'recipe') await db.put('products', { ...current, last: a, lastUsed: Date.now() });
      return openRecipe();
    }
    if (editing) await db.put('entries', { ...editing, ...a });
    else {
      const { name, unit, kcal, p, c, f, key } = current;
      await db.put('entries', { id: uid(), day, ts: Date.now(), key, name, unit, kcal, p, c, f, ...a });
      await db.put('products', { ...current, last: a, lastUsed: Date.now() });
      if (!await db.get('meta', 'firstEntry')) await db.put('meta', Date.now(), 'firstEntry');
    }
    $('amount').close(); await render();
  } catch (e) { $('amount-error').textContent = 'Speichern nicht möglich: ' + e.message; }
  finally { saving = false; }
};
const editEntry = e => askAmount({ ...e, source: null, portion: null }, e);
$('delete-entry').onclick = async () => { const e = editing; await db.del('entries', e.id); $('amount').close(); await render(); toast('Eintrag gelöscht', () => db.put('entries', e)); };
$('edit-product').onclick = () => current.source === 'recipe' ? editRecipe(current) : editProduct(current, '');

// ---------- Produkt anlegen oder korrigieren ----------
let draft = null;
const FIELDS = { 'p-kcal': 'kcal', 'p-p': 'p', 'p-c': 'c', 'p-f': 'f', 'p-portion': 'portion' };
const editProduct = (product, info) => {
  draft = product;
  $('product-title').textContent = product.kcal == null ? 'Produkt anlegen' : 'Werte ändern';
  $('product-info').textContent = info;
  $('p-name').value = product.name || ''; $('p-unit').value = product.unit || 'g';
  for (const [id, k] of Object.entries(FIELDS)) $(id).value = product[k] == null ? '' : String(product[k]).replace('.', ',');
  $('product-error').textContent = '';
  open('product'); if (!product.name) $('p-name').focus();
};
$('product-form').onsubmit = async ev => {
  ev.preventDefault();
  const out = { name: $('p-name').value.trim(), unit: $('p-unit').value }, bad = t => $('product-error').textContent = t;
  if (!out.name) return bad('Bitte gib einen Namen ein.');
  for (const [id, k] of Object.entries(FIELDS)) {
    const raw = $(id).value.trim(), n = parseNum(raw);
    if (raw && n === null) return bad('Bitte gib nur Zahlen ein.');
    out[k] = n;
  }
  if (out.kcal === null) return bad('Bitte gib die Kalorien ein.');
  if (out.kcal > 950) return bad('Mehr als 950 kcal pro 100 g sind nicht möglich.');
  if ((out.p || 0) + (out.c || 0) + (out.f || 0) > 105) return bad('Eiweiß, Kohlenhydrate und Fett ergeben zusammen mehr als 100 g.');
  if (!out.portion) out.portion = null;
  const product = { ...draft, ...out, source: 'own' };
  try { await db.put('products', product); } catch (e) { return bad('Speichern nicht möglich: ' + e.message); }
  askAmount(product);
};

// ---------- Suche ----------
let foods = [], mine = [];
const foodsReady = fetch('foods.json').then(r => r.json()).then(list => {
  foods = list.map(([id, name, kcal, p, c, f]) => ({ key: 'bls:' + id, source: 'bls', name, unit: 'g', kcal, p, c, f, portion: null }));
}).catch(() => {}).finally(() => {
  $('foods-info').textContent = foods.length ? `Lebensmittel ohne Barcode: Max Rubner-Institut (2025), Bundeslebensmittelschlüssel 4.0, Lizenz CC BY 4.0, DOI 10.25826/Data20251217-134202-0. Übernommen sind ${fmt(foods.length)} Einträge mit gerundeten Werten.` : 'Die Liste der Lebensmittel ohne Barcode konnte nicht geladen werden.';
});
let mineAll = [];
const showResults = () => {
  mine = recipe ? mineAll.filter(p => p.key !== recipe.key) : mineAll;  // ein Gericht enthält sich nicht selbst
  const q = $('query').value.trim(), used = new Set(mine.map(p => p.key));
  const list = q ? [...search(mine, q), ...search(foods.filter(f => !used.has(f.key)), q)] : mine.slice(0, 30);
  $('search-title').textContent = q ? (list.length ? '' : 'Nichts gefunden') : list.length ? 'Zuletzt verwendet' : 'Hier erscheinen deine zuletzt verwendeten Produkte.';
  $('results').replaceChildren(...list.map(p => row(p.name, `pro 100 ${p.unit}`, `${fmt(p.kcal)} kcal`, () => askAmount(p))));
};
const openSearch = async () => {
  for (const id of ['new-recipe', 'new-quick']) $(id).hidden = !!recipe;
  open('search'); $('query').value = ''; $('query').focus();
  mineAll = (await db.all('products')).sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));
  await foodsReady; showResults();
};
$('open-search').onclick = openSearch;
$('query').oninput = showResults;
$('new-product').onclick = () => editProduct({ key: 'own:' + uid(), source: 'own', name: $('query').value.trim() }, 'Die Werte stehen in der Nährwerttabelle auf der Packung.');

// ---------- Barcode ----------
const say = t => $('scan-msg').textContent = t;
let stream = null, run = 0, busy = false;
const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
const TYPES = ['ZBAR_EAN13', 'ZBAR_EAN8', 'ZBAR_UPCA'];
const decode = async (src, x, y, w, h, max) => {
  const k = Math.min(1, max / Math.max(w, h));
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  ctx.drawImage(src, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const found = await zbarWasm.scanImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
  const code = found.find(s => TYPES.includes(s.typeName))?.decode() || '';
  return validCode(code) ? normCode(code) : '';
};
const stopCamera = () => { run++; stream?.getTracks().forEach(t => t.stop()); stream = null; $('video').srcObject = null; $('torch').hidden = true; };
const startCamera = async () => {
  stopCamera(); const id = run;
  if (!navigator.mediaDevices?.getUserMedia) return say('Die Kamera ist hier nicht verfügbar.');
  say('Kamera wird gestartet …');
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    if (id === run) say(e.name === 'NotAllowedError' ? 'Kein Kamerazugriff. Erlaube ihn in den iPhone-Einstellungen oder tippe die Nummer ein.' : 'Die Kamera startet nicht. Tippe die Nummer ein.');
    return;
  }
  if (id !== run) return s.getTracks().forEach(t => t.stop());
  stream = s;
  const v = $('video'); v.srcObject = s; await v.play().catch(() => {});
  if (id !== run) return;
  setupTorch(s.getVideoTracks()[0]);
  say('Halte den Barcode quer in den Rahmen.');
  let last = '';
  while (id === run) {
    if (v.videoWidth && !busy) {
      const q = Math.min(v.videoWidth, v.videoHeight), x = (v.videoWidth - q) / 2, y = (v.videoHeight - q) / 2;
      let code = '';
      try { code = await decode(v, x, y + q * .25, q, q * .5, 1280); } catch (e) { if (id === run) say('Der Scanner funktioniert gerade nicht: ' + e.message); return; }
      if (id !== run) return;
      if (code && code === last) { lookup(code); return; }  // erst nach zwei gleichen Lesungen
      if (code) last = code;
    }
    await new Promise(r => setTimeout(r, 80));
  }
};
const lookup = async code => {
  if (busy) return; busy = true; stopCamera();
  const blank = { key: 'code:' + code, code, source: 'own' };
  try {
    const known = await db.get('products', 'code:' + code);
    if (known) return askAmount(known);
    if (isBook(code)) { say('Das ist ein Buch, kein Lebensmittel.'); return void setTimeout(() => $('scan').open && !stream && startCamera(), 2500); }
    say('Produkt wird gesucht …');
    let product, problem = '';
    try {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
      try {
        const fields = 'product_name,product_name_de,brands,quantity,serving_quantity,nutriments';
        const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`, { signal: ctl.signal, credentials: 'omit' });
        if (r.status !== 404 && !r.ok) throw new Error('HTTP ' + r.status);
        product = fromOFF(code, await r.json());
      } finally { clearTimeout(timer); }
    } catch { problem = 'Open Food Facts ist gerade nicht erreichbar.'; }
    if (!$('scan').open) return;
    if (product?.name && product.kcal !== null) return askAmount(product);
    editProduct(product || blank, (problem || (product ? 'Bei Open Food Facts fehlen Angaben zu diesem Produkt.' : 'Dieses Produkt ist noch nicht bekannt.')) + ' Trage die Werte von der Packung ein, dann kennt die App es beim nächsten Scan.');
  } catch (e) { say('Das hat nicht geklappt: ' + e.message); }
  finally { busy = false; }
};
const openScan = () => { $('code-form').hidden = true; $('code').value = ''; open('scan'); startCamera(); };
$('open-scan').onclick = openScan;
$('scan').addEventListener('close', stopCamera);
$('type-code').onclick = () => { $('code-form').hidden = false; $('code').focus(); };
$('code-form').onsubmit = ev => {
  ev.preventDefault();
  const code = $('code').value.replace(/\D/g, '');
  if (!validCode(code)) return say('Diese Nummer stimmt nicht. Prüfe die Ziffern.');
  lookup(normCode(code));
};
$('photo').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = ''; if (!file) return;
  say('Foto wird gelesen …');
  const url = URL.createObjectURL(file);
  try {
    stopCamera();
    const im = new Image(); im.src = url; await im.decode();
    const code = await decode(im, 0, 0, im.naturalWidth, im.naturalHeight, 2000);
    if (code) await lookup(code); else { say('Auf dem Foto ist kein Barcode erkennbar.'); }
  } catch { say('Das Foto konnte nicht gelesen werden.'); }
  finally { URL.revokeObjectURL(url); }
};

// ---------- Einstellungen und Sicherung ----------
const backupInfo = async () => {
  const last = await db.get('meta', 'lastExport');
  $('backup-info').textContent = 'Deine Daten liegen nur auf diesem Gerät. ' + (last ? `Letzter Export: ${new Date(last).toLocaleDateString('de-DE')}.` : 'Du hast noch nichts exportiert.');
};
const openSettings = async () => { $('goal').value = goal || ''; $('goal-msg').textContent = $('backup-msg').textContent = ''; open('settings'); await backupInfo(); };
$('open-settings').onclick = $('hint').onclick = openSettings;
$('goal-form').onsubmit = async ev => {
  ev.preventDefault();
  const raw = $('goal').value.replace(/[.\s]/g, ''), n = raw ? parseNum(raw) : 0;
  if (n === null || (n && (n < 500 || n > 10000))) return void ($('goal-msg').textContent = 'Bitte gib einen Wert zwischen 500 und 10.000 ein.');
  goal = n ? Math.round(n) : null; await db.put('meta', goal, 'goal');
  $('goal-msg').textContent = goal ? 'Gespeichert.' : 'Tagesziel entfernt.'; $('goal').blur(); render();
};
$('export').onclick = async () => {
  const data = { app: 'kalorien', version: 2, exported: new Date().toISOString(), goal, entries: await db.all('entries'), products: await db.all('products'), weights: await db.all('weights') };
  const file = new File([JSON.stringify(data)], `kalorien-${dayKey()}.json`, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  } catch (e) { $('backup-msg').textContent = e.name === 'AbortError' ? 'Export abgebrochen.' : 'Export nicht möglich: ' + e.message; return; }
  await db.put('meta', Date.now(), 'lastExport');
  $('backup-msg').textContent = `${fmt(data.entries.length)} Einträge exportiert.`; await backupInfo(); render();
};
$('import').onchange = async ev => {
  const file = ev.target.files[0]; ev.target.value = ''; if (!file) return;
  let d; try { d = JSON.parse(await file.text()); } catch { d = null; }
  const problem = checkBackup(d);
  if (problem) return void ($('backup-msg').textContent = problem);
  try {
    await tx(['entries', 'products', 'weights', 'meta'], 'readwrite', t => {
      d.entries.forEach(e => t.objectStore('entries').put(e));
      d.products.forEach(p => t.objectStore('products').put(p));
      (d.weights || []).forEach(w => t.objectStore('weights').put(w));
      if (d.entries.length) t.objectStore('meta').put(Date.now(), 'firstEntry');
      if (!goal && Number.isFinite(d.goal) && d.goal > 0) { goal = d.goal; t.objectStore('meta').put(goal, 'goal'); }
    });
    $('goal').value = goal || '';
    $('backup-msg').textContent = `${fmt(d.entries.length)} Einträge importiert. Bestehende Einträge bleiben erhalten.`;
    render();
  } catch (e) { $('backup-msg').textContent = 'Import nicht möglich: ' + e.message; }
};

// ---------- Start ----------
// Nach einem Update die neue Fassung laden, sobald kein Dialog offen ist.
let reloadDue = false;
const hadWorker = !!navigator.serviceWorker?.controller;
const reloadIfIdle = () => { if (reloadDue && !document.querySelector('dialog[open]')) { reloadDue = false; location.reload(); } };
navigator.serviceWorker?.addEventListener('controllerchange', () => { if (hadWorker) { reloadDue = true; reloadIfIdle(); } });
document.addEventListener('visibilitychange', () => {
  reloadIfIdle();
  if (document.hidden) { if (stream) stopCamera(); return; }
  if (today !== dayKey()) { const wasToday = day === today; today = dayKey(); if (wasToday) day = today; }
  render(); if ($('scan').open && !busy) startCamera();
});
const start = async () => {
  try { goal = await db.get('meta', 'goal') || null; await render(); }
  catch (e) { $('empty').textContent = 'Der Speicher ist nicht verfügbar: ' + (e?.message || e); return; }
  navigator.storage?.persist?.().catch(() => {});
  navigator.serviceWorker?.register('sw.js').catch(() => {});
};
