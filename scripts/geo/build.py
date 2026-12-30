"""Zet de Overture-grenzen om naar een vlakdekkende, niet-overlappende laag 'vlakken'.

Gebruik: python build.py <map met parquet> <vlakken.geojson>    (vereist: pyarrow, shapely)
Daarna maakt build.sh er data/geo.json van.

Keuze van de deelgemeenten
- Basis zijn de Overture-vlakken met subtype 'locality' die geometrisch in een gemeente liggen
  (OSM admin_level 9). In deze release liggen de kernen van de fusies van 2025 rechtstreeks
  onder de nieuwe gemeente: Tongeren-Borgloon bestaat uit Broekom, Kerniel, ... en Lokeren
  uit Lokeren, Daknam, Eksaarde en Moerbeke. Er is dus geen tussenlaag 'voormalige gemeente'.
- Vlakken op diepte 2 en gehuchten zonder deelgemeentestatus vallen weg (GEEN_DEELGEMEENTE).
- Vaak ontbreekt de hoofdkern als vlak. Het restgebied (gemeente min haar deelgemeenten) krijgt
  dan de naam van de gemeente; afwijkende gevallen staan in REST en EXTRA. Gecontroleerd tegen de
  Wikidata-items 'deelgemeente' (Q2785216) en de deelgemeentelijst per gemeente op nl.wikipedia.
- Antwerpen: de districten (subtype macrohood).
- Stukken van een oude gemeente die bij een andere gemeente terechtkwamen (Ooike in Oudenaarde,
  Sint-Maria-Oudenhove in Brakel, Oombergen in Sint-Lievens-Houtem, Breendonk in Willebroek)
  blijven bij de deelgemeente waar de bron ze op locality-niveau indeelt.
- Gemeenten zonder deelgemeenten krijgen enkel een gemeentevlak.

Inwoners komen uit inwoners.json (nl.wikipedia, toestand 1 januari 2026); Overture is daarvoor
onvolledig en verouderd.
"""
import json
import os
import re
import sys
import unicodedata
from collections import Counter

import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import mapping
from shapely.ops import unary_union
from shapely.strtree import STRtree

GEEN_GEMEENTE = {"Sint-Maria-Oudenhove", "voormalige gemeente Ooike"}
GEEN_DEELGEMEENTE = {("Halle", "Berendries"), ("Bilzen-Hoeselt", "Paneel"), ("Essen", "Kleine Horendonk")}
# (gemeente) -> naam van het restgebied als dat niet de gemeentenaam is
REST = {"Voeren": "'s-Gravenvoeren", "Wortegem-Petegem": None}
# deelgemeenten die niet als locality onder de gemeente zitten: gemeente -> {naam: subtype}
EXTRA = {
    "Gent": {"Sint-Amandsberg": "macrohood", "Ledeberg": "macrohood"},
    "Zottegem": {"Sint-Maria-Oudenhove": "locality"},
    "Antwerpen": {n: "macrohood" for n in (
        "Antwerpen", "Berchem", "Berendrecht-Zandvliet-Lillo", "Borgerhout", "Borsbeek",
        "Deurne", "Ekeren", "Hoboken", "Merksem", "Wilrijk")},
}
NAAM = {"Sint-Genesius-Rode - Rhode-Saint-Genèse": "Sint-Genesius-Rode",
        "'s Herenelderen": "'s-Herenelderen"}
# Goedgekeurde naamswijzigingen; de kaarten schakelen op die datum vanzelf over (slug blijft gelijk)
NIEUWE_NAMEN = {"Beveren-Kruibeke-Zwijndrecht": ("Terwaas", "2027-04-15")}
INWONERS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "inwoners.json")
SLIVER = 1e-3  # restgebied kleiner dan 0,1% van de gemeente is ruis


def slug(naam):
    kaal = unicodedata.normalize("NFD", naam.lower()).encode("ascii", "ignore").decode()
    return re.sub("[^a-z0-9]+", "-", kaal).strip("-")


def naam_van(rij):
    naam = rij["names"]["primary"]
    return NAAM.get(naam) or naam.split(" - ")[0]


def vlakken_enkel(geom):
    """Houdt enkel de polygonen over (difference/intersection kan lijnen achterlaten)."""
    delen = [d for d in getattr(geom, "geoms", [geom]) if d.geom_type == "Polygon" and d.area > 1e-9]
    return unary_union(delen)


def main():
    bron, doel = sys.argv[1:3]
    rijen = [r for r in pq.read_table(f"{bron}/division_area.parquet").to_pylist() if r["class"] == "land"]
    divisies = {r["id"]: r for r in
                pq.read_table(f"{bron}/division.parquet").drop(["geometry"]).to_pylist()}
    for r in rijen:
        r["g"] = wkb.loads(r["geometry"])
    vlaams = [r for r in rijen if r["region"] == "BE-VLG"]
    laag = {s: [r for r in vlaams if r["subtype"] == s]
            for s in ("locality", "macrohood", "county", "localadmin")}

    # nesting van de localities
    loc = laag["locality"]
    boom = STRtree([r["g"] for r in loc])
    ouders = [[j for j in boom.query(r["g"])
               if j != i and loc[j]["g"].area > r["g"].area * 1.0001
               and loc[j]["names"]["primary"] not in GEEN_GEMEENTE
               and r["g"].intersection(loc[j]["g"]).area > 0.9 * r["g"].area]
              for i, r in enumerate(loc)]
    gemeenten = {}
    for i, r in enumerate(loc):
        if not ouders[i] and r["names"]["primary"] not in GEEN_GEMEENTE:
            gemeenten.setdefault(naam_van(r), (i, r))  # dubbels (Bever, Mesen, ...) maar een keer
    kinderen = {i: [] for i, _ in gemeenten.values()}
    for i, r in enumerate(loc):
        if ouders[i]:
            top = [j for j in ouders[i] if j in kinderen][0]
            kinderen[top].append(r)

    def omvat(soort, geom):
        beste = max(laag[soort], key=lambda r: r["g"].intersection(geom).area)
        assert beste["g"].intersection(geom).area > 0.98 * geom.area, naam_van(beste)
        return naam_van(beste)

    with open(INWONERS) as f:
        inwoners = json.load(f)["inwoners"]
    uit, zonder, rest_log = [], [], []
    for gnaam, (i, r) in sorted(gemeenten.items()):
        geom, d = r["g"], divisies[r["division_id"]]
        basis = {"g_id": slug(gnaam), "g_naam": gnaam, "provincie": omvat("county", geom),
                 "arrondissement": omvat("localadmin", geom), "wikidata": d["wikidata"],
                 "inwoners": inwoners[slug(gnaam)]}
        if gnaam in NIEUWE_NAMEN:
            basis["nieuweNaam"], basis["nieuweNaamVanaf"] = NIEUWE_NAMEN[gnaam]
        delen = {naam_van(k): k["g"] for k in kinderen[i] if (gnaam, naam_van(k)) not in GEEN_DEELGEMEENTE}
        for naam, soort in EXTRA.get(gnaam, {}).items():
            treffers = [x["g"] for x in laag[soort] if naam_van(x) == naam and x["g"].intersects(geom)]
            assert len(treffers) == 1, (gnaam, naam, len(treffers))
            deel = vlakken_enkel(treffers[0].intersection(geom))
            if delen:
                deel = vlakken_enkel(deel.difference(unary_union(list(delen.values()))))
            delen[naam] = deel
        if delen:
            rest = vlakken_enkel(geom.difference(unary_union(list(delen.values()))))
            if rest.area > SLIVER * geom.area:
                naam = REST.get(gnaam, gnaam)
                assert naam and naam not in delen, (gnaam, "onbenoemd restgebied", rest.area / geom.area)
                delen[naam] = rest
                rest_log.append(gnaam)
        else:
            zonder.append(gnaam)
        for naam, g in (delen or {None: geom}).items():
            uit.append((dict(basis, id=f"{basis['g_id']}/{slug(naam)}" if naam else None, naam=naam), g))

    brussel = next(r["g"] for r in rijen if r["region"] == "BE-BRU" and r["subtype"] == "region")
    uit.append(({"g_id": None, "g_naam": "Brussels Hoofdstedelijk Gewest", "brussel": True}, brussel))

    ids = Counter(p["id"] for p, _ in uit if p.get("id"))
    assert max(ids.values()) == 1, [k for k, v in ids.items() if v > 1]
    with open(doel, "w") as f:
        json.dump({"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": p, "geometry": mapping(g)} for p, g in uit]}, f)
    print(len(gemeenten), "gemeenten,", len(ids), "deelgemeenten")
    print("zonder deelgemeenten:", len(zonder), ", ".join(zonder))
    print("hoofdkern uit restgebied:", len(rest_log))
    print("zonder wikidata:", [n for n, (_, r) in gemeenten.items()
                                if divisies[r["division_id"]]["wikidata"] is None])


if __name__ == "__main__":
    main()
