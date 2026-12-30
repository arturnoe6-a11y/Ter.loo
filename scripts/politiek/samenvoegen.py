#!/usr/bin/env python3
"""Voegt mandaten (mandaten.py) en de lijst/partij-koppeling per provincie samen tot data/politiek.json.
Gebruik: samenvoegen.py mandaten.json [koppelingsmap] [uitvoer]"""
import collections, glob, json, os, re, sys
HIER = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HIER))
mand = json.load(open(sys.argv[1], encoding='utf8'))
kmap = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HIER, 'koppeling')
uit = sys.argv[3] if len(sys.argv) > 3 else os.path.join(REPO, 'data', 'politiek.json')
PEIL = '2026-12-30'
kop = {}
for f in sorted(glob.glob(os.path.join(kmap, '*.json'))):
    kop.update(json.load(open(f, encoding='utf8')))
NAMEN = [('cdv', r'CD&V'), ('nva', r'N-VA'), ('openvld', r'Open Vld|Anders(?!\w)'), ('vooruit', r'Vooruit'),
         ('groen', r'Groen|GROEN'), ('vb', r'Vlaams Belang'), ('pvda', r'PVDA'), ('volt', r'Volt\b')]
def partners(lijst):
    """Partijcodes van een kartel, afgelezen uit de lijstnaam: 'Voor Gent (Vooruit + Open Vld)'.
    Vroegere partners ('voorheen ...', 'tot 2025 met ...', 'ex-...') tellen niet mee."""
    if re.search(r'\(.*\b(ex-|gewezen)', lijst): return []
    m = re.search(r'\((.*)\)', lijst)
    def zoek(t):
        t = re.sub(r'(voorheen|verkozen als|tot 20\d\d).*', '', t)
        v = [(x.start(), c) for c, r in NAMEN if (x := re.search(r, t))]
        return [c for _, c in sorted(v)]
    binnen = zoek(m.group(1)) if m else []
    v = binnen or zoek(lijst.split('(')[0])
    return v if len(v) > 1 else []
res = {}
for slug, m in sorted(mand.items()):
    k = kop.get(slug)
    if not k:
        print('GEEN KOPPELING', slug); continue
    fr = k['fracties']
    coal = {fr[c]['lijst'] for c in k['coalitie']}
    def lp(fractie):
        x = fr.get(fractie or 'null')
        return (x['lijst'], x['partij']) if x else (fractie or None, 'onbekend')
    def persoon(p):
        l, c = lp(p.get('fractie'))
        return {'naam': p['naam'], 'partij': c, 'lijst': l}
    b = m['burgemeester'] and persoon(m['burgemeester'])
    if b and k.get('burgemeester_partij'): b['partij'] = k['burgemeester_partij']
    schep = []
    for s in m['schepenen']:
        if b and s['naam'] == b['naam']: continue  # vorig mandaat nog niet afgesloten (Retie)
        p = persoon(s); bv = s.get('bevoegdheden') or []
        p['bevoegdheden'] = ', '.join(bv) if bv else None
        schep.append(p)
    leden = sorted((persoon(r) for r in m['raadsleden']), key=lambda p: p['naam'])
    tel = collections.Counter(p['lijst'] for p in leden)
    code = {p['lijst']: p['partij'] for p in leden}
    zetels = [{'lijst': l, 'partij': code[l], 'zetels': n, 'inCoalitie': (l in coal) if coal else None}
              for l, n in sorted(tel.items(), key=lambda t: (-t[1], str(t[0])))]
    coalitie = sorted({(v['lijst'], v['partij']) for f, v in fr.items() if f in k['coalitie']},
                      key=lambda t: -tel[t[0]])
    n, voorzien = len(leden), m.get('raadsgrootte_voorzien')
    onvolledig = bool(voorzien and n != voorzien and (n % 2 == 0 or slug == 'mesen'))
    totaal = voorzien if onvolledig else n
    opm = []
    w = m.get('waarnemend_burgemeester')
    if w: opm.append(f"Waarnemend burgemeester: {w['naam'] if isinstance(w, dict) else w}.")
    if k.get('opmerking'): opm.append(k['opmerking'].strip())
    if onvolledig:
        opm.append(f'De mandatendatabank telt {n} raadsleden voor {voorzien} zetels.')
    res[slug] = {'burgemeester': b, 'schepenen': schep,
        'coalitie': [{'lijst': l, 'partij': c, **({'partners': q} if (q := partners(l or '')) else {})} for l, c in coalitie],
        'raad': {'totaal': totaal, 'zetels': zetels, 'leden': leden},
        'bronnen': list(dict.fromkeys(['https://mandaten.lokaalbestuur.vlaanderen.be/'] + k.get('bronnen', []))),
        'opmerking': ' '.join(opm) or None}
json.dump({'meta': {'bijgewerkt': PEIL}, 'gemeenten': res}, open(uit, 'w', encoding='utf8'),
          ensure_ascii=False, separators=(',', ':'))
print(len(res), 'gemeenten,', os.path.getsize(uit), 'bytes')
