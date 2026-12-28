'use strict';
// Verlauf, Gewicht, Gerichte, Schnelleintrag, Wiederholen und Licht. Baut auf app.js auf.

// ---------- Wiederholen und kopieren ----------
const copies = (list, target) => list.map((e, i) => ({ ...e, id: uid(), day: target, ts: Date.now() + i }));
const addCopies = async (list, target, text) => {
  const added = copies(list, target);
  await tx('entries', 'readwrite', t => { added.forEach(e => t.objectStore('entries').put(e)); });
  await go(target);
  toast(text, () => tx('entries', 'readwrite', t => { added.forEach(e => t.objectStore('entries').delete(e.id)); }));
};
const plural = n => n === 1 ? '1 Eintrag' : `${n} Einträge`;
const renderCopy = async (shown, entries) => {
  const now = dayKey(), b = $('copy-day');
  const source = shown < now ? entries : shown === now && !entries.length ? (await db.day(shiftDay(now, -1))).sort((a, c) => a.ts - c.ts) : [];
  if (shown !== day) return;
  b.hidden = !source.length;
  b.textContent = shown < now ? 'Alle Einträge auf heute kopieren' : `${plural(source.length)} von gestern übernehmen`;
  b.onclick = () => { b.hidden = true; return addCopies([...source].sort((a, c) => a.ts - c.ts), dayKey(), `${plural(source.length)} übernommen`); };
};
const repeatEntry = async () => { const e = editing; $('amount').close(); $('quick').close(); await addCopies([e], dayKey(), 'Heute noch einmal eingetragen'); };
$('repeat-entry').onclick = $('quick-repeat').onclick = repeatEntry;

// ---------- Nur Kalorien ----------
const askQuick = (entry = null) => {
  editing = entry;
  $('q-kcal').value = entry ? Math.round(entry.kcal) : ''; $('q-name').value = entry ? entry.name : '';
  $('quick-error').textContent = ''; $('quick-actions').hidden = !entry;
  $('quick-save').textContent = entry ? 'Speichern' : day === dayKey() ? 'Eintragen' : `Eintragen (${dayName(day)})`;
  open('quick'); $('q-kcal').focus();
};
$('new-quick').onclick = () => { const q = $('query').value.trim(); askQuick(); $('q-name').value = q; };
$('quick-form').onsubmit = async ev => {
  ev.preventDefault();
  const kcal = parseNum($('q-kcal').value.replace(/\.(?=\d{3}$)/, ''));
  if (!kcal || kcal > 10000) return void ($('quick-error').textContent = 'Bitte gib Kalorien zwischen 1 und 10.000 ein.');
  if (saving) return; saving = true;
  try {
    // 100 g mit „kcal pro 100 g“ ergibt genau den eingegebenen Wert
    const values = { name: $('q-name').value.trim() || 'Schätzung', kcal: Math.round(kcal), quick: true, unit: 'g', grams: 100, count: null, p: null, c: null, f: null };
    await db.put('entries', { id: uid(), day, ts: Date.now(), key: null, ...editing, ...values });
    if (!await db.get('meta', 'firstEntry')) await db.put('meta', Date.now(), 'firstEntry');
    $('quick').close(); await render();
  } catch (e) { $('quick-error').textContent = 'Speichern nicht möglich: ' + e.message; }
  finally { saving = false; }
};
$('quick-delete').onclick = async () => { const e = editing; await db.del('entries', e.id); $('quick').close(); await render(); toast('Eintrag gelöscht', () => db.put('entries', e)); };

// ---------- Gerichte ----------
let unfinished = null;   // angefangenes neues Gericht, bleibt bis zum Neustart der App erhalten
const editRecipe = product => {
  recipe = product
    ? { key: product.key, name: product.name, items: product.recipe.items.map(i => ({ ...i })), weight: product.recipe.weight, portions: product.recipe.portions, old: product }
    : unfinished || (unfinished = { key: 'recipe:' + uid(), name: $('query').value.trim(), items: [], weight: null, portions: 1 });
  openRecipe();
};
const deNum = n => n == null ? '' : String(n).replace('.', ',');
const openRecipe = () => {
  $('recipe-title').textContent = recipe.old ? 'Gericht ändern' : 'Gericht anlegen';
  $('r-name').value = recipe.name; $('r-portions').value = deNum(recipe.portions); $('r-weight').value = deNum(recipe.weight);
  $('recipe-error').textContent = '';
  drawRecipe(); open('recipe');
};
const drawRecipe = () => {
  $('r-empty').hidden = recipe.items.length > 0;
  $('r-items').replaceChildren(...recipe.items.map((it, i) => {
    const li = row(it.name, `${amountText(it)}, ${fmt(Math.round(totals(it).kcal))} kcal`, 'Entfernen', () => { recipe.items.splice(i, 1); drawRecipe(); });
    li.firstElementChild.setAttribute('aria-label', it.name + ' entfernen'); return li;
  }));
  if (!recipe.items.length) return void ($('r-total').textContent = '');
  const v = recipeValues({ ...recipe, portions: recipe.portions || 1 });
  $('r-weight').placeholder = fmt(v.raw);
  $('r-total').textContent = `${fmt(Math.round(v.total / (recipe.portions || 1)))} kcal pro Portion, ${fmt(Math.round(v.total))} insgesamt`;
};
$('r-name').oninput = () => { recipe.name = $('r-name').value; };
$('r-portions').oninput = () => { recipe.portions = parseNum($('r-portions').value); drawRecipe(); };
$('r-weight').oninput = () => { recipe.weight = parseNum($('r-weight').value) || null; drawRecipe(); };
$('r-search').onclick = openSearch; $('r-scan').onclick = openScan;
$('new-recipe').onclick = () => editRecipe(null);
$('recipe-form').onsubmit = async ev => {
  ev.preventDefault();
  const bad = t => { $('recipe-error').textContent = t; }, name = recipe.name.trim();
  if (!name) return bad('Bitte gib einen Namen ein.');
  if (!recipe.items.length) return bad('Füge mindestens eine Zutat hinzu.');
  if (!recipe.portions || recipe.portions > 100) return bad('Bitte gib eine gültige Zahl an Portionen ein.');
  if ($('r-weight').value.trim() && !recipe.weight) return bad('Bitte gib ein gültiges Gewicht ein oder lass das Feld leer.');
  const { items, weight, portions, key, old } = recipe, v = recipeValues(recipe);
  if (v.kcal > 950) return bad('Das fertige Gewicht ist zu klein für diese Zutaten.');
  const product = { ...old, key, source: 'recipe', name, unit: 'g', kcal: v.kcal, p: v.p, c: v.c, f: v.f, portion: v.portion, recipe: { items, weight, portions }, last: old?.last?.count ? { count: old.last.count, grams: old.last.count * v.portion } : old?.last || { count: 1, grams: v.portion } };
  try { await db.put('products', product); } catch (e) { return bad('Speichern nicht möglich: ' + e.message); }
  if (!old) unfinished = null;
  recipe = null; askAmount(product);
};

// ---------- Licht ----------
const setupTorch = track => {
  const b = $('torch');
  b.hidden = !track?.getCapabilities?.().torch; b.setAttribute('aria-pressed', 'false'); b.textContent = 'Licht einschalten';
  b.onclick = async () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    try { await track.applyConstraints({ advanced: [{ torch: on }] }); } catch { b.hidden = true; return; }
    b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Licht ausschalten' : 'Licht einschalten';
  };
};

// ---------- Verlauf ----------
let range = 7;
const svg = (tag, attrs, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; };
const shortDay = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }); };
const longDay = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' }); };
const tick = key => { const [, m, d] = key.split('-').map(Number); return `${d}.${m}.`; };

const drawDays = days => {
  const s = $('h-chart'), W = s.clientWidth, H = 200, L = 44, B = 24, T = 22, top = Math.max(goal || 0, ...days.map(d => d.kcal || 0), 1);
  const step = [250, 500, 1000, 2000, 5000].find(n => top / n <= 4) || 10000, max = Math.ceil(top / step) * step;
  const y = v => T + (H - T - B) * (1 - v / max), slot = (W - L) / days.length, bw = Math.min(26, Math.max(4, slot - 2));
  const g = svg('g', {});
  for (let v = 0; v <= max; v += step) g.append(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
  days.forEach((d, i) => {
    const x = L + slot * i + (slot - bw) / 2, h = d.kcal ? Math.max(2, y(0) - y(d.kcal)) : 0, r = Math.min(4, h, bw / 2);
    if (h) g.append(svg('path', { class: 'bar', 'data-day': d.day, d: `M${x} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` }));
    if (days.length <= 7 || (days.length - 1 - i) % 7 === 0) g.append(svg('text', { x: Math.min(x + bw / 2, W - 20), y: H - 6, 'text-anchor': 'middle' }, tick(d.day)));
  });
  if (goal) g.append(svg('line', { class: 'goal', x1: L, x2: W, y1: y(goal), y2: y(goal) }));
  days.forEach((d, i) => { const hit = svg('rect', { class: 'hit', x: L + slot * i, y: 0, width: slot, height: H }); hit.onclick = hit.onpointerenter = () => pick(d, g); g.append(hit); });
  s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.replaceChildren(g);
  $('h-pick').replaceChildren(el('span', goal ? 'Gestrichelt: dein heutiges Tagesziel. Tippe auf einen Balken.' : 'Tippe auf einen Balken.'));
};
const openDay = d => { $('history').close(); go(d); };
const pick = (d, g) => {
  g.setAttribute('class', 'dim'); g.querySelectorAll('.bar').forEach(b => b.classList.toggle('on', b.dataset.day === d.day));
  const b = el('button', 'Tag öffnen'); b.onclick = () => openDay(d.day);
  $('h-pick').replaceChildren(el('span', `${shortDay(d.day)}: ${d.kcal === null ? 'nichts eingetragen' : fmt(d.kcal) + ' kcal'}`), b);
};
const kg = n => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' kg';
const drawWeights = list => {
  const s = $('w-chart'); s.toggleAttribute('hidden', list.length < 2);
  if (list.length < 2) return;
  const W = s.clientWidth, H = 200, L = 44, R = 12, B = 24, T = 14, time = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const vs = list.map(w => w.kg), t0 = time(list[0].day), t1 = time(list.at(-1).day), span = Math.max(...vs) - Math.min(...vs);
  const step = [0.5, 1, 2, 5, 10, 20].find(n => span / n <= 3) || 50, lo = Math.floor(Math.min(...vs) / step) * step, hi = Math.max(lo + step, Math.ceil(Math.max(...vs) / step) * step);
  const x = k => L + (W - L - R) * (time(k) - t0) / (t1 - t0), y = v => T + (H - T - B) * (hi - v) / (hi - lo), g = svg('g', {});
  for (let v = lo; v <= hi + 1e-9; v += step) g.append(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, fmt(v, 1)));
  g.append(svg('path', { class: 'line', d: 'M' + list.map(w => `${x(w.day)} ${y(w.kg)}`).join('L') }));
  (list.length <= 14 ? list : [list.at(-1)]).forEach(w => g.append(svg('circle', { class: 'dot', cx: x(w.day), cy: y(w.kg), r: 5 })));
  g.append(svg('text', { x: L, y: H - 6 }, tick(list[0].day)), svg('text', { x: W - R + 8, y: H - 6, 'text-anchor': 'end' }, tick(list.at(-1).day)));
  s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.replaceChildren(g);
};
const renderHistory = async () => {
  const end = dayKey(), days = series(await db.all('entries'), end, range), logged = days.filter(d => d.kcal !== null);
  // Der heutige Tag ist noch nicht vorbei und zählt deshalb nicht in den Durchschnitt.
  const full = logged.filter(d => d.day !== end), avg = full.length ? Math.round(full.reduce((s, d) => s + d.kcal, 0) / full.length) : null;
  $('h-summary').textContent = avg === null ? 'Der Durchschnitt erscheint nach dem ersten vollen Tag.' : `Durchschnitt ${fmt(avg)} kcal an ${full.length === 1 ? '1 Tag' : full.length + ' Tagen'} mit Einträgen, ohne heute` + (goal ? `. Im Ziel: ${full.filter(d => d.kcal <= goal).length} von ${full.length}.` : '.');
  for (const n of [7, 30]) $('range-' + n).setAttribute('aria-pressed', String(range === n));
  drawDays(days);
  $('h-days').replaceChildren(...[...logged].reverse().map(d => row(shortDay(d.day), 'Tag öffnen', fmt(d.kcal) + ' kcal', () => openDay(d.day))));
  const all = (await db.all('weights')).sort((a, b) => a.day < b.day ? -1 : 1), from = shiftDay(end, 1 - range), shown = all.filter(w => w.day >= from), last = all.at(-1);
  const diff = shown.length > 1 ? shown.at(-1).kg - shown[0].kg : null;
  $('w-summary').textContent = !last ? 'Noch kein Gewicht eingetragen.' : `Zuletzt ${kg(last.kg)} am ${longDay(last.day)}` + (diff === null ? '.' : `, ${Math.abs(diff) < .05 ? 'unverändert' : kg(Math.abs(diff)) + (diff < 0 ? ' weniger' : ' mehr')} seit dem ${longDay(shown[0].day)}.`);
  drawWeights(shown);
  $('w-list').replaceChildren(...[...all].reverse().map(w => {
    const li = row(kg(w.kg), shortDay(w.day), 'Löschen', async () => { await db.del('weights', w.day); renderHistory(); });
    li.firstElementChild.setAttribute('aria-label', `${kg(w.kg)} vom ${shortDay(w.day)} löschen`); return li;
  }));
  $('weight').value = all.find(w => w.day === end) ? deNum(all.find(w => w.day === end).kg) : '';
};
$('open-history').onclick = () => { $('weight-msg').textContent = ''; open('history'); renderHistory(); };
for (const n of [7, 30]) $('range-' + n).onclick = () => { range = n; renderHistory(); };
$('weight-form').onsubmit = async ev => {
  ev.preventDefault();
  const n = parseNum($('weight').value);
  if (!n || n < 20 || n > 400) return void ($('weight-msg').textContent = 'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.');
  await db.put('weights', { day: dayKey(), kg: Math.round(n * 10) / 10 });
  $('weight').blur(); await renderHistory(); $('weight-msg').textContent = 'Gespeichert.';
};
addEventListener('resize', () => { if ($('history').open) renderHistory(); });

start();
