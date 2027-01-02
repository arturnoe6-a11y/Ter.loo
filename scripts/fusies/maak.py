#!/usr/bin/env python3
"""Maakt data/fusies.json uit fusies.txt en data/geo.json. Gebruik: python3 scripts/fusies/maak.py"""
import collections, json, pathlib, sys
R = pathlib.Path(__file__).resolve().parents[2]
G = json.load(open(R / 'data/geo.json'))['objects']
D = {x['properties']['id']: x['properties'] for x in G['deelgemeenten']['geometries']}
GEM = {x['properties']['id']: x['properties'] for x in G['gemeenten']['geometries']}
met = {p['gemeente'] for p in D.values()}
NIEUW = {2019: 'aalter deinze kruisem lievegem oudsbergen pelt puurs-sint-amands',
         2025: 'antwerpen beveren-kruibeke-zwijndrecht bilzen-hoeselt hasselt lochristi lokeren merelbeke-melle '
               'nazareth-de-pinte pajottegem tessenderlo-ham tielt tongeren-borgloon wingene'}
later = {g: j for j, s in NIEUW.items() for g in s.split()}
# toestand per deelgemeente: (kern, naam)
nu = {d: (d, p['naam']) for d, p in D.items()}
nu['antwerpen/berendrecht-zandvliet-lillo'] = ('antwerpen/antwerpen', 'Antwerpen')  # al in 1958 aangehecht
stap = {d: [[1961, *nu[d]]] for d in D}

def zet(jaar, ids, kern, naam):
    for d in ids:
        if nu[d] != (kern, naam):
            nu[d] = (kern, naam)
            stap[d].append([jaar, kern, naam])

regels = collections.defaultdict(list)
for l in open(pathlib.Path(__file__).with_name('fusies.txt')):
    if l.startswith('#') or not l.strip():
        continue
    jaar, gem, naam, ds = (x.strip() for x in l.split('|'))
    ids = [d[1:] if d[0] == '=' else f'{gem}/{d}' for d in ds.split()]
    fout = [d for d in ids if d not in D]
    if fout:
        sys.exit(f'onbekende deelgemeente: {fout}')
    regels[int(jaar)].append((ids, naam))

telling = {}
def tel(jaar):
    telling[jaar] = len({k for k, _ in nu.values()}) + len(GEM) - len(met)
def kernvan(gem, ids):
    """De deelgemeente met de naam van de gemeente, anders de kern van het grootste deel."""
    zelfde = [d for d in ids if D[d]['naam'] == GEM[gem]['naam']]
    return zelfde[0] if zelfde else collections.Counter(nu[d][0] for d in ids).most_common(1)[0][0]

tel(1961)
for jaar in (1965, 1971, 1972, 1977, 1983, 2019, 2025):
    if jaar == 1977:
        for g in met - set(later) - {'antwerpen'}:
            ids = [d for d in D if D[d]['gemeente'] == g]
            zet(jaar, ids, kernvan(g, ids), GEM[g]['naam'])
    for ids, naam in regels[jaar]:
        zet(jaar, ids, ids[0], naam)
    for g in (g for g, j in later.items() if j == jaar):
        ids = [d for d in D if D[d]['gemeente'] == g]
        zet(jaar, ids, kernvan(g, ids), GEM[g]['naam'])
    tel(jaar)
    if jaar == 1972:  # stand 31 december 1976 per provincie (nl.wikipedia, Evolutie van Belgische gemeenten)
        prov = collections.defaultdict(set)
        for d, (k, _) in nu.items():
            p = GEM[D[d]['gemeente']]['provincie']
            if d.split('/')[1] in ('zwijndrecht', 'burcht'): p = 'Antwerpen'
            if d == 'mechelen/muizen': p = 'Vlaams-Brabant'
            prov[p].add(k)
        for g in set(GEM) - met: prov[GEM[g]['provincie']].add(g)
        n = {p: len(s) for p, s in prov.items()}
        print('eind 1976:', n)
        assert (n['Antwerpen'], n['West-Vlaanderen'], n['Oost-Vlaanderen'], n['Limburg']) == (144, 182, 241, 136), n
print(telling)
assert (telling[1977], telling[1983], telling[2019], telling[2025]) == (315, 308, 300, 285), telling
json.dump({'telling': telling, 'stappen': dict(sorted(stap.items()))},
          open(R / 'data/fusies.json', 'w'), ensure_ascii=False, separators=(',', ':'))
