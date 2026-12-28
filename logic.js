// Reine Rechen- und Umwandlungsfunktionen, ohne Zugriff auf Seite oder Speicher.
const Logic = (() => {
  const parseNum = text => {
    const s = String(text ?? '').trim().replace(/\s/g, '').replace(',', '.');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
  };
  const dayKey = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const shiftDay = (key, n) => {
    const [y, m, d] = key.split('-').map(Number);
    return dayKey(new Date(y, m - 1, d + n, 12));
  };
  const validCode = code => {
    if (!/^(\d{8}|\d{12,13})$/.test(code)) return false;
    const d = [...code].map(Number), check = d.pop();
    const sum = d.reverse().reduce((s, n, i) => s + n * (i % 2 ? 1 : 3), 0);
    return (10 - sum % 10) % 10 === check;
  };
  const normCode = code => code.length === 12 ? '0' + code : code;
  const isBook = code => /^97[89]\d{10}$/.test(code);
  // Nährwerte einer Menge aus den Werten pro 100 g/ml
  const totals = e => {
    const f = e.grams / 100;
    return { kcal: e.kcal * f, p: (e.p ?? 0) * f, c: (e.c ?? 0) * f, f: (e.f ?? 0) * f };
  };
  const sum = entries => entries.reduce((s, e) => {
    const t = totals(e);
    return { kcal: s.kcal + t.kcal, p: s.p + t.p, c: s.c + t.c, f: s.f + t.f };
  }, { kcal: 0, p: 0, c: 0, f: 0 });

  const num = v => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v ?? NaN); return Number.isFinite(n) && n >= 0 ? n : null; };
  // Antwort von Open Food Facts in das eigene Format; kcal ist null, wenn der Wert fehlt
  const fromOFF = (code, data) => {
    const x = data?.product;
    if (!x || data.status === 0) return null;
    const n = x.nutriments || {}, kj = num(n['energy-kj_100g']) ?? num(n['energy_100g']);
    const brand = String(x.brands || '').split(',')[0].trim();
    const name = String(x.product_name_de || x.product_name || '').trim();
    const liquid = /\d\s*(ml|cl|dl|l|liter)\b/i.test(x.quantity || '');
    return {
      key: 'code:' + code, code, source: 'off',
      name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? [name, brand].filter(Boolean).join(', ') : name,
      unit: liquid ? 'ml' : 'g',
      kcal: num(n['energy-kcal_100g']) ?? (kj === null ? null : Math.round(kj / 4.184)),
      p: num(n.proteins_100g), c: num(n.carbohydrates_100g), f: num(n.fat_100g),
      portion: num(x.serving_quantity) || null,
    };
  };
  const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
  const ALIAS = { ei: 'huhnerei', eier: 'huhnerei', haehnchen: 'hahnchen', broetchen: 'brotchen', kaese: 'kase', nudel: 'teigwaren', nudeln: 'teigwaren' };
  // Schreibweisen eines Suchworts: wie getippt, Ersatzwort, Einzahl („Bananen“ findet „Banane“)
  const forms = w => [w, ALIAS[w], w.length > 4 && w.endsWith('n') ? w.slice(0, -1) : null].filter(Boolean);
  const search = (items, query, limit = 40) => {
    const words = fold(query).split(/\s+/).filter(Boolean).map(forms), whole = fold(query).replace(/[^a-z0-9]+/g, '');
    if (!words.length) return [];
    return items.map(it => {
      const name = fold(it.name), parts = name.split(/[^a-z0-9]+/), joined = parts.join('');  // „Haferflocken“ findet „Hafer Flocken“
      if (!words.every(fs => fs.some(w => name.includes(w) || joined.includes(w)))) return null;
      const rank = Math.min(...words[0].map(w =>
        joined === whole || parts[0] === w ? 0 : parts.includes(w) && w.length > 2 ? 1 : name.startsWith(w) || joined.startsWith(w) ? 2 : parts.some(p => p.startsWith(w)) ? 3 : 4));
      return { it, rank, len: name.length };
    }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.len - b.len).slice(0, limit).map(r => r.it);
  };

  const isNum = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const optNum = v => v === null || v === undefined || isNum(v);
  const okValues = x => x && typeof x.name === 'string' && x.name && isNum(x.kcal) && optNum(x.p) && optNum(x.c) && optNum(x.f) && (x.unit === 'g' || x.unit === 'ml');
  const checkBackup = d => {
    if (!d || d.app !== 'kalorien' || ![1, 2].includes(d.version) || !Array.isArray(d.entries) || !Array.isArray(d.products)) return 'Das ist keine Sicherung dieser App.';
    if (!d.entries.every(e => okValues(e) && typeof e.id === 'string' && /^\d{4}-\d\d-\d\d$/.test(e.day) && isNum(e.grams) && isNum(e.ts))) return 'Die Sicherung enthält beschädigte Einträge.';
    if (!d.products.every(p => okValues(p) && typeof p.key === 'string' && optNum(p.portion))) return 'Die Sicherung enthält beschädigte Produkte.';
    if (d.weights !== undefined && !(Array.isArray(d.weights) && d.weights.every(w => w && /^\d{4}-\d\d-\d\d$/.test(w.day) && isNum(w.kg) && w.kg > 0))) return 'Die Sicherung enthält beschädigte Gewichte.';
    if (!d.products.every(p => !p.recipe || (Array.isArray(p.recipe.items) && p.recipe.items.every(i => okValues(i) && isNum(i.grams)) && optNum(p.recipe.weight) && isNum(p.recipe.portions) && p.recipe.portions > 0))) return 'Die Sicherung enthält beschädigte Gerichte.';
    return '';
  };
  // Gericht: Werte pro 100 g fertiges Gericht und Gewicht einer Portion
  const recipeValues = ({ items, weight, portions }) => {
    const raw = items.reduce((s, i) => s + i.grams, 0), w = weight || raw, t = sum(items), per = v => Math.round(v / w * 1000) / 10;
    return { kcal: per(t.kcal), p: per(t.p), c: per(t.c), f: per(t.f), portion: w / portions, total: t.kcal, raw };
  };
  // Tagessummen für n Tage bis einschließlich end; kcal ist null an Tagen ohne Eintrag
  const series = (entries, end, n) => {
    const days = {};
    for (const e of entries) (days[e.day] ??= []).push(e);
    return Array.from({ length: n }, (_, i) => { const day = shiftDay(end, i - n + 1); return { day, kcal: days[day] ? Math.round(sum(days[day]).kcal) : null }; });
  };
  return { parseNum, dayKey, shiftDay, validCode, normCode, isBook, totals, sum, fromOFF, search, checkBackup, recipeValues, series };
})();
if (typeof module !== 'undefined') module.exports = Logic;
