#!/usr/bin/env python3
"""Voegt mandaten (mandaten.py) en de lijst/partij-koppeling per provincie samen tot data/politiek.json.
Gebruik: samenvoegen.py mandaten.json [koppelingsmap] [uitvoer]
Peildatum is vandaag, of de omgevingsvariabele PEIL (JJJJ-MM-DD). Wissels uit het nieuws die de databank
nog niet kent, staan in wijzigingen.json: voor de ingangsdatum een aankondiging, daarna toegepast."""
import collections, datetime, glob, json, os, re, sys, zoneinfo
HIER = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HIER))
mand = json.load(open(sys.argv[1], encoding='utf8'))
kmap = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HIER, 'koppeling')
uit = sys.argv[3] if len(sys.argv) > 3 else os.path.join(REPO, 'data', 'politiek.json')
PEIL = os.environ.get('PEIL') or datetime.datetime.now(zoneinfo.ZoneInfo('Europe/Brussels')).date().isoformat()
datetime.date.fromisoformat(PEIL)
MAANDEN = 'januari februari maart april mei juni juli augustus september oktober november december'.split()
wissels = collections.defaultdict(list)
for w in json.load(open(os.path.join(HIER, 'wijzigingen.json'), encoding='utf8')):
    wissels[w['gemeente']].append(w)
def dagtekst(d):
    d = d.split('-')
    return ' '.join(([str(int(d[2]))] if len(d) > 2 else []) + [MAANDEN[int(d[1]) - 1], d[0]])
def wissel(slug, w, b, schep, leden, opm):
    """Past een wissel toe als hij is ingegaan; geeft de nieuwe burgemeester terug (schep wijzigt ter plaatse)."""
    burg, rol = w['functie'] == 'burgemeester', w['functie'].replace('raadslid', 'gemeenteraadslid')
    if w['functie'] == 'raadslid': schep = leden  # zelfde werkwijze, andere rij
    oud = b if burg else next((s for s in schep if s['naam'] == w['weg']), None)
    if not oud or oud['naam'] != w['weg']:
        klaar = (b and b['naam'] == w['erbij']) if burg else not w['erbij'] or any(s['naam'] == w['erbij'] for s in schep)
        print('WISSEL', slug, w['erbij'] or w['weg'], '- staat in de databank, mag uit wijzigingen.json' if klaar
              else f"- NAKIJKEN: {w['weg']} en {w['erbij']} niet gevonden als {w['functie']}")
        return b
    if not w['erbij']:  # vertrek zonder bekende opvolger: blijft een aankondiging
        opm.append(f"{w['weg']} stopt {'op' if len(w['vanaf']) == 10 else 'in'} {dagtekst(w['vanaf'])} als {rol}; de opvolger is niet bekend.")
        if w['vanaf'] <= PEIL: print('WISSEL', slug, w['weg'], '- NAKIJKEN: opvolger ontbreekt')
        return b
    if len(w['vanaf']) < 10 or w['vanaf'] > PEIL:  # zonder exacte dag blijft het een aankondiging
        opm.append(f"{w['erbij']} volgt vanaf {dagtekst(w['vanaf'])} {w['weg']} op als {rol}.")
        if w['vanaf'] <= PEIL[:len(w['vanaf'])]: print('WISSEL', slug, w['erbij'], '- NAKIJKEN: exacte dag ontbreekt')
        return b
    # Lijst en partij: die van het raadslid zelf, anders die van de voorganger.
    lid = next((l for l in leden if l['naam'] == w['erbij']), oud)
    nieuw = {'naam': w['erbij'], 'partij': lid['partij'], 'lijst': lid['lijst']}
    print('WISSEL', slug, w['weg'], '->', w['erbij'], '- toegepast, databank loopt achter')
    if schep is leden and any(l['naam'] == w['erbij'] for l in leden):
        leden.remove(oud)
        return b
    if burg:
        schep[:] = [s for s in schep if s['naam'] != w['erbij']]
        return nieuw
    if schep is leden:
        leden[leden.index(oud)] = nieuw
        leden.sort(key=lambda p: p['naam'])
        return b
    bv = w.get('bevoegdheden')
    nieuw['bevoegdheden'] = oud['bevoegdheden'] if bv == 'zelfde' else bv
    if any(s['naam'] == w['erbij'] for s in schep): schep.remove(oud)
    else: schep[schep.index(oud)] = nieuw
    return b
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
        if not x: print('FRACTIE ZONDER KOPPELING', slug, repr(fractie))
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
    aank = []  # raadsleden eerst: de zetels en de lijst van nieuwe schepenen hangen ervan af
    for x in sorted(wissels[slug], key=lambda x: x['functie'] != 'raadslid'): b = wissel(slug, x, b, schep, leden, aank)
    tel = collections.Counter(p['lijst'] for p in leden)
    code = {p['lijst']: p['partij'] for p in leden}
    zetels = [{'lijst': l, 'partij': code[l], 'zetels': n, 'inCoalitie': (l in coal) if coal else None}
              for l, n in sorted(tel.items(), key=lambda t: (-t[1], str(t[0])))]
    coalitie = sorted({(v['lijst'], v['partij']) for f, v in fr.items() if f in k['coalitie']},
                      key=lambda t: (-tel[t[0]], str(t[0])))
    n, voorzien = len(leden), m.get('raadsgrootte_voorzien')
    onvolledig = bool(voorzien and n != voorzien and (n % 2 == 0 or slug == 'mesen'))
    totaal = voorzien if onvolledig else n
    opm = []
    w = m.get('waarnemend_burgemeester')
    if w: opm.append(f"Waarnemend burgemeester: {w['naam'] if isinstance(w, dict) else w}.")
    opm += aank
    if k.get('opmerking'): opm.append(k['opmerking'].strip())
    if onvolledig:
        opm.append(f'De mandatendatabank telt {n} raadsleden voor {voorzien} zetels.')
    res[slug] = {'burgemeester': b, 'schepenen': schep,
        'coalitie': [{'lijst': l, 'partij': c, **({'partners': q} if (q := partners(l or '')) else {})} for l, c in coalitie],
        'raad': {'totaal': totaal, 'zetels': zetels, 'leden': leden},
        'bronnen': list(dict.fromkeys(['https://mandaten.lokaalbestuur.vlaanderen.be/'] + [x['bron'] for x in wissels[slug]] + k.get('bronnen', []))),
        'opmerking': ' '.join(opm) or None}
for g in wissels.keys() - mand.keys(): print('WISSEL', g, '- NAKIJKEN: onbekende gemeente')
json.dump({'meta': {'bijgewerkt': PEIL}, 'gemeenten': res}, open(uit, 'w', encoding='utf8'),
          ensure_ascii=False, separators=(',', ':'))
print(len(res), 'gemeenten,', os.path.getsize(uit), 'bytes')
