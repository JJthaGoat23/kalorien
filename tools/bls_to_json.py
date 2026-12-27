"""Wandelt BLS_4_0_Daten_2025_DE.xlsx in foods.json um: [Code, Name, kcal, Eiweiß, Kohlenhydrate, Fett] pro 100 g.
Aufruf: python3 bls_to_json.py <xlsx> <foods.json>"""
import json, sys, openpyxl
sheet = openpyxl.load_workbook(sys.argv[1], read_only=True).worksheets[0]
rows = sheet.iter_rows(values_only=True, max_col=30)
head = [str(h) for h in next(rows)]
col = {k: next(i for i, h in enumerate(head) if h.startswith(k + ' ') and '/100g]' in h) for k in ('ENERCC', 'PROT625', 'CHO', 'FAT')}
out, skipped = [], []
def num(v):
    return round(float(v), 1) if isinstance(v, (int, float)) else None
for r in rows:
    if not r[0]: continue
    kcal = num(r[col['ENERCC']])
    if kcal is None: skipped.append(r[:2]); continue
    out.append([r[0], ' '.join(str(r[1]).split()), round(kcal)] + [num(r[col[k]]) for k in ('PROT625', 'CHO', 'FAT')])
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'Einträge, übersprungen:', skipped, 'ohne Makros:', sum(None in o for o in out))
