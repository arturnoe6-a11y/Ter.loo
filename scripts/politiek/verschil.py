#!/usr/bin/env python3
"""Toont welke mandaten verschillen tussen twee versies van politiek.json.
Gebruik: verschil.py [oud.json] [nieuw.json]; standaard de laatste commit tegenover data/politiek.json."""
import json, os, subprocess, sys
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
oud = json.load(open(sys.argv[1], encoding='utf8')) if len(sys.argv) > 1 else json.loads(
    subprocess.check_output(['git', '-C', REPO, 'show', 'HEAD:data/politiek.json']))
nieuw = json.load(open(sys.argv[2] if len(sys.argv) > 2 else os.path.join(REPO, 'data', 'politiek.json'), encoding='utf8'))
a, b, aantal = oud['gemeenten'], nieuw['gemeenten'], 0
def namen(rij): return {p['naam']: p['lijst'] for p in rij}
for g in sorted(a.keys() | b.keys()):
    if g not in a or g not in b:
        print(f"{g}: {'nieuw' if g in b else 'VERDWENEN'}"); aantal += 1; continue
    x, y, uit = a[g], b[g], []
    bx, by = ((z['burgemeester'] or {}).get('naam') for z in (x, y))
    if bx != by: uit.append(f'burgemeester: {bx} -> {by}')
    for wat, p, q in (('schepenen', namen(x['schepenen']), namen(y['schepenen'])),
                      ('raad', namen(x['raad']['leden']), namen(y['raad']['leden']))):
        weg, erbij = sorted(p.keys() - q.keys()), sorted(q.keys() - p.keys())
        if weg or erbij: uit.append(f"{wat}: weg {', '.join(weg) or '-'}; erbij {', '.join(erbij) or '-'}")
        over = [f'{n} ({p[n]} -> {q[n]})' for n in sorted(p.keys() & q.keys()) if p[n] != q[n]]
        if over: uit.append(f"{wat}, andere lijst: {', '.join(over)}")
    bev = [s['naam'] for s in y['schepenen'] for r in x['schepenen'] if r['naam'] == s['naam'] and r['bevoegdheden'] != s['bevoegdheden']]
    if bev: uit.append('andere bevoegdheden: ' + ', '.join(bev))
    if {c['lijst'] for c in x['coalitie']} != {c['lijst'] for c in y['coalitie']}: uit.append('coalitie gewijzigd')
    if x['opmerking'] != y['opmerking']: uit.append(f"opmerking: {y['opmerking']}")
    if uit: aantal += 1; print(f'{g}\n  ' + '\n  '.join(uit))
print(f'{aantal} gemeenten gewijzigd')
