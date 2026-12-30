#!/usr/bin/env python3
"""Haalt de lopende mandaten (bestuursperiode 2025-2030) van de Vlaamse gemeenten uit de
mandatendatabank (mandaten.lokaalbestuur.vlaanderen.be) en schrijft ze per gemeenteslug weg.

    python3 mandaten.py --cache MAP --uit mandaten.json [--tijd 55] [--datum JJJJ-MM-DD]

Hervatbaar: antwoorden staan in de cache; na --tijd seconden stopt het script met exitcode 3
en gaat een volgende run verder. Enkel namen en mandaten, geen andere persoonsgegevens.
"""
import argparse
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

BASIS = "https://mandaten.lokaalbestuur.vlaanderen.be"
GEMEENTE = "5ab0e9b8a3b2ca7c5e000001"
RAAD, CBS, BURG = "5ab0e9b8a3b2ca7c5e000005", "5ab0e9b8a3b2ca7c5e000006", "4955bd72cd0e4eb895fdbfab08da0284"
PERIODE_VANAF = date(2024, 11, 1)  # nieuwe organen zijn in december 2024 of later gestart
INCLUDE = ("is-bestuurlijke-alias-van,bekleedt.bestuursfunctie,heeft-lidmaatschap.binnen-fractie,"
           "beleidsdomein,status,tijdelijke-vervangingen")
BRUSSEL = ZoneInfo("Europe/Brussels")
RANG = {w: i for i, w in enumerate(
    "eerste tweede derde vierde vijfde zesde zevende achtste negende tiende elfde twaalfde".split(), 1)}


def slug(s):
    s = unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()
    return re.sub("[^a-z0-9]+", "-", s).strip("-")


def dag(s):
    """Tijdstip uit de API naar een Belgische kalenderdag."""
    if not s:
        return None
    t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (t.astimezone(BRUSSEL) if t.tzinfo else t).date()


def einddag(s):
    """Laatste dag van het mandaat; een einde om middernacht hoort bij de vorige dag."""
    if not s:
        return None
    t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    t = t.astimezone(BRUSSEL) if t.tzinfo else t
    return (t - timedelta(seconds=1)).date()


def haal(pad, params, bestand):
    if bestand.exists():
        return json.loads(bestand.read_text())
    url = BASIS + pad + "?" + urllib.parse.urlencode(params, safe="[]:,")
    for poging in range(4):
        try:
            req = urllib.request.Request(url, headers={
                "Accept": "application/vnd.api+json", "User-Agent": "mandaten-script/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                d = json.load(r)
            break
        except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as e:
            code = getattr(e, "code", None)
            if poging == 3 or (code and code < 500 and code != 429):
                raise
            time.sleep(3 * (poging + 1))
    if d.get("meta", {}).get("count", 0) > len(d["data"]):
        raise RuntimeError(f"onvolledige pagina voor {bestand.name}")
    tijdelijk = bestand.with_suffix(".tmp")
    tijdelijk.write_text(json.dumps(d, ensure_ascii=False))
    tijdelijk.replace(bestand)
    return d


def ref(o, naam):
    return (o["relationships"].get(naam) or {}).get("data")


def actief(m, vandaag):
    a = m["attributes"]
    start, einde = dag(a.get("start")), einddag(a.get("einde"))
    return bool(start) and start <= vandaag and (einde is None or einde >= vandaag)


def verwerk(naam, d, vandaag):
    inc = {(o["type"], o["id"]): o for o in d.get("included", [])}

    def pak(r):
        return inc.get((r["type"], r["id"])) if r else None

    waarsch, per_functie, voorzien, straks = [], {}, {}, []
    for m in d["data"]:
        mandaat = pak(ref(m, "bekleedt"))
        functie = pak(ref(mandaat, "bestuursfunctie"))["attributes"]["label"]
        voorzien[functie] = mandaat["attributes"].get("aantal-houders")
        if not actief(m, vandaag):
            begin, q = dag(m["attributes"].get("start")), pak(ref(m, "is-bestuurlijke-alias-van"))
            if begin and begin > vandaag and q and functie != "Gemeenteraadslid":
                qa = q["attributes"]
                straks.append(f"{functie} {qa.get('gebruikte-voornaam') or ''} {qa.get('achternaam')} vanaf {begin}")
            continue
        p = pak(ref(m, "is-bestuurlijke-alias-van"))
        if not p:
            waarsch.append(f"{functie}: mandaat zonder persoon overgeslagen")
            continue
        pa = p["attributes"]
        lid = pak(ref(m, "heeft-lidmaatschap"))
        fractie = pak(ref(lid, "binnen-fractie")) if lid else None
        status = pak(ref(m, "status"))
        rang = m["attributes"].get("rangorde")
        per_functie.setdefault(functie, []).append({
            "pid": p["id"],
            "naam": " ".join(f"{pa.get('gebruikte-voornaam') or ''} {pa.get('achternaam') or ''}".split()),
            "fractie": ((fractie["attributes"].get("naam") or "").strip() or None) if fractie else None,
            "status": status["attributes"]["label"] if status else None,
            "rangorde": rang.get("content") if isinstance(rang, dict) else rang,
            "start": dag(m["attributes"]["start"]).isoformat(),
            "bevoegdheden": sorted(x["attributes"]["label"] for x in map(pak, ref(m, "beleidsdomein") or []) if x)})

    def sinds(r):
        """Startdag van de aaneengesloten reeks: een nieuwe fractie of rang geeft een nieuw record."""
        begin = date.fromisoformat(r["start"])
        reeks = []
        for m in d["data"]:
            p, s = ref(m, "is-bestuurlijke-alias-van"), pak(ref(m, "status"))
            functie = pak(ref(pak(ref(m, "bekleedt")), "bestuursfunctie"))["attributes"]["label"]
            if (p and p["id"] == r["pid"] and functie == "Burgemeester" and m["attributes"].get("start")
                    and (s["attributes"]["label"] if s else None) == r["status"]):
                reeks.append((dag(m["attributes"]["start"]), einddag(m["attributes"].get("einde")) or date.max))
        for start, einde in sorted(reeks, reverse=True):
            if start < begin <= einde + timedelta(days=2):
                begin = start
        return begin.isoformat()

    def lijst(functie):
        """Ontdubbeld per persoon: recentste start wint; ontbrekende velden uit het oudere record."""
        uit, dubbel = {}, set()
        for r in sorted(per_functie.get(functie, []), key=lambda r: r["start"], reverse=True):
            sleutel = slug(r["naam"])
            if sleutel in uit:
                dubbel.add(r["naam"])
                for k in ("fractie", "rangorde", "bevoegdheden"):
                    uit[sleutel][k] = uit[sleutel][k] or r[k]
            else:
                uit[sleutel] = r
        if dubbel:
            waarsch.append(f"dubbele lopende records ontdubbeld ({functie}): " + ", ".join(sorted(dubbel)))
        return list(uit.values())

    raad = lijst("Gemeenteraadslid")
    fractie_raad = {slug(r["naam"]): r["fractie"] for r in raad if r["fractie"]}

    def metfractie(r):
        return r["fractie"] or fractie_raad.get(slug(r["naam"]))

    def kort(r):
        uit = {"naam": r["naam"], "fractie": metfractie(r), "start": sinds(r)}
        if r["status"] not in (None, "Effectief"):
            uit["status"] = r["status"]
        return uit

    # Burgemeester: de titularis; wie waarneemt staat apart.
    burg = lijst("Burgemeester")
    waarnemend = [r for r in burg if r["status"] == "Waarnemend"]
    titel = [r for r in burg if r["status"] != "Waarnemend"]
    if not burg and (aangewezen := lijst("Aangewezen burgemeester")):
        titel = aangewezen
        waarsch.append("geen record 'Burgemeester', wel 'Aangewezen burgemeester' gebruikt")
    if len(titel) > 1:
        waarsch.append("meerdere lopende burgemeesters: " + ", ".join(
            f"{r['naam']} ({r['status']}, sinds {r['start']})" for r in titel))
        titel.sort(key=lambda r: (r["status"] == "Effectief", r["start"]), reverse=True)
    if not titel:
        waarsch.append("geen lopende burgemeester")
    elif titel[0]["status"] in ("Verhinderd", "Titelvoerend"):
        waarsch.append(f"burgemeester {titel[0]['naam']} is {titel[0]['status'].lower()}")
    if waarnemend:
        waarsch.append("waarnemend burgemeester: " + ", ".join(r["naam"] for r in waarnemend))

    schepenen = lijst("Schepen") + [dict(r, toegevoegd=True) for r in lijst("Toegevoegde schepen")]
    schepenen.sort(key=lambda r: (RANG.get((r["rangorde"] or "").split(" ")[0].lower(), 99), r["naam"]))
    voorzitters = lijst("Voorzitter van de gemeenteraad")

    def splits(rijen, wat):
        """Verhinderden zetelen niet; hun vervanger heeft een eigen lopend record."""
        weg = [r for r in rijen if r["status"] == "Verhinderd"]
        if weg:
            waarsch.append(f"verhinderd als {wat}: " + ", ".join(r["naam"] for r in weg))
        return [r for r in rijen if r["status"] != "Verhinderd"], weg

    schepenen, weg_s = splits(schepenen, "schepen")
    raad, weg_r = splits(raad, "raadslid")
    zittend, weg_v = splits(voorzitters, "voorzitter gemeenteraad")
    if len(zittend) > 1:
        waarsch.append("meerdere lopende voorzitters: " + ", ".join(r["naam"] for r in zittend))
        zittend.sort(key=lambda r: r["start"], reverse=True)
    if not zittend:
        waarsch.append("geen lopende voorzitter gemeenteraad")
    gewoon, ns = sum(not r.get("toegevoegd") for r in schepenen), voorzien.get("Schepen")
    if gewoon != ns:
        waarsch.append(f"{gewoon} lopende schepenen, {ns} voorzien in de databank")
    if straks:
        waarsch.append("aangekondigde wijziging: " + "; ".join(sorted(straks)))
    n = voorzien.get("Gemeenteraadslid")
    if not raad:
        waarsch.append("geen lopende raadsleden")
    elif len(raad) != n:
        waarsch.append(f"{len(raad)} lopende raadsleden, {n} zetels voorzien in de databank")
    zonder = [r["naam"] for r in raad if not r["fractie"]]
    if zonder:
        waarsch.append(f"{len(zonder)} raadsleden zonder fractie: " + ", ".join(zonder))

    def schepen(r):
        uit = {"naam": r["naam"], "fractie": metfractie(r), "rangorde": r["rangorde"],
               "bevoegdheden": r["bevoegdheden"]}
        if r["status"] not in (None, "Effectief"):
            uit["status"] = r["status"]
        if r.get("toegevoegd"):
            uit["toegevoegd"] = True
        return uit

    return {
        "naam": naam,
        "burgemeester": kort(titel[0]) if titel else None,
        "waarnemend_burgemeester": kort(waarnemend[0]) if waarnemend else None,
        "schepenen": [schepen(r) for r in schepenen],
        "raadsleden": [{"naam": r["naam"], "fractie": r["fractie"]}
                       for r in sorted(raad, key=lambda r: slug(r["naam"]))],
        "voorzitter": zittend[0]["naam"] if zittend else None,
        "raadsgrootte_voorzien": n,
        "verhinderd": [{"naam": r["naam"], "functie": f}
                       for f, rijen in (("schepen", weg_s), ("raadslid", weg_r), ("voorzitter", weg_v)) for r in rijen],
        "waarschuwingen": waarsch}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--uit", type=Path, required=True)
    ap.add_argument("--tijd", type=float, default=55, help="tijdsbudget in seconden")
    ap.add_argument("--datum", type=date.fromisoformat, default=datetime.now(BRUSSEL).date())
    a = ap.parse_args()
    a.cache.mkdir(parents=True, exist_ok=True)
    stop = time.time() + a.tijd

    organen = haal("/bestuursorganen", {
        "filter[bestuurseenheid][classificatie][:id:]": GEMEENTE,
        "filter[classificatie][:id:]": ",".join((RAAD, CBS, BURG)),
        "include": "bestuurseenheid,heeft-tijdsspecialisaties", "page[size]": 2000}, a.cache / "_organen.json")
    inc = {(o["type"], o["id"]): o for o in organen["included"]}
    for o in organen["data"]:  # tijdsspecialisaties kunnen zelf ook in data zitten
        inc.setdefault((o["type"], o["id"]), o)
    gemeenten = {}
    for o in organen["data"]:
        eenheid = ref(o, "bestuurseenheid")
        if not eenheid:
            continue
        naam = inc[(eenheid["type"], eenheid["id"])]["attributes"]["naam"]
        for t in ref(o, "heeft-tijdsspecialisaties") or []:
            at = inc[(t["type"], t["id"])]["attributes"]
            start, einde = dag(at.get("binding-start")), einddag(at.get("binding-einde"))
            if start and start >= PERIODE_VANAF and (einde is None or einde >= a.datum):
                gemeenten.setdefault(naam, set()).add(t["id"])

    def mandaten(item):
        naam, ids = item
        bestand = a.cache / f"{slug(naam)}.json"
        if not bestand.exists() and time.time() > stop:
            return None
        return haal("/mandatarissen", {
            "filter[bekleedt][bevat-in][:id:]": ",".join(sorted(ids)), "include": INCLUDE,
            "fields[personen]": "achternaam,gebruikte-voornaam", "page[size]": 500}, bestand)

    items = sorted(gemeenten.items())
    with ThreadPoolExecutor(4) as pool:
        ruw = list(pool.map(mandaten, items))
    rest = sum(d is None for d in ruw)
    if rest:
        print(f"{len(items) - rest}/{len(items)} gemeenten opgehaald; start opnieuw om verder te gaan")
        sys.exit(3)

    uit = {slug(n): verwerk(n, d, a.datum) for (n, _), d in zip(items, ruw)}
    a.uit.parent.mkdir(parents=True, exist_ok=True)
    a.uit.write_text(json.dumps(uit, ensure_ascii=False, indent=1) + "\n")

    leden = {s: len(g["raadsleden"]) for s, g in uit.items()}
    print(f"gemeenten: {len(uit)}; met burgemeester: {sum(bool(g['burgemeester']) for g in uit.values())}; "
          f"met schepenen: {sum(bool(g['schepenen']) for g in uit.values())}; "
          f"met raadsleden: {sum(map(bool, leden.values()))}")
    print("raadsgrootte even of buiten 7-55:", {s: n for s, n in leden.items() if n % 2 == 0 or not 7 <= n <= 55})
    print("waarschuwingen:", Counter(re.sub(r":.*|\d+", "", w).strip()[:45]
                                     for g in uit.values() for w in g["waarschuwingen"]).most_common())


if __name__ == "__main__":
    main()
