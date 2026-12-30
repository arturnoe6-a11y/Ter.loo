# Kaart van Vlaanderen: opzet en datacontract

Statische webapp zonder buildstap: `index.html`, `app.js`, `style.css`, `vendor/`, `data/`.
Alle interfacetekst in het Nederlands. Toestand: bestuursperiode 2025-2030, 285 Vlaamse gemeenten.

Aanpak: d3 (lokaal in `vendor/`) met TopoJSON. Overwogen en afgewezen: Leaflet met
tegels (externe tegelserver nodig) en een grote framework-app (buildstap zonder meerwaarde).

`slug` = naam in kleine letters, zonder accenten, niet-alfanumeriek wordt `-`
(`Beveren-Kruibeke-Zwijndrecht` -> `beveren-kruibeke-zwijndrecht`). Slug is overal de sleutel.

## data/geo.json (TopoJSON, WGS84)
- object `gemeenten`: id = slug; properties `naam, provincie, arrondissement, wikidata, inwoners|null`;
  bij een goedgekeurde naamswijziging ook `nieuweNaam` en `nieuweNaamVanaf` (JJJJ-MM-DD). De slug blijft dan gelijk
- object `deelgemeenten`: id = `<gemeenteslug>/<slug>`; properties `naam, gemeente` (slug)
- object `provincies`: id = slug; properties `naam`
- object `brussel`: het Brussels gewest, enkel als context

## data/partijen.json
`{ "<partijcode>": { "naam", "kort", "kleur": "#hex", "tekst": "#hex" } }`
codes: cdv, nva, openvld, vooruit, groen, vb, pvda, volt, teamfr (Franstalige lijsten), lokaal, onbekend

## data/politiek.json
```
{ "meta": {"bijgewerkt": "JJJJ-MM-DD"},
  "gemeenten": { "<slug>": {
    "burgemeester": {"naam", "partij": code|null, "lijst": string|null} | null,
    "schepenen": [{"naam", "partij": code|null, "lijst": string|null, "bevoegdheden": string|null}],
    "coalitie": [{"lijst", "partij": code, "partners"?: [code]}],   // partners: enkel bij kartels
    "raad": {"totaal": int|null,
             "zetels": [{"lijst", "partij": code, "zetels": int, "inCoalitie": bool|null}],
             "leden": [{"naam", "lijst": string|null, "partij": code|null}] },
    "bronnen": [url], "opmerking": string|null } } }
```
Regel: nooit gokken. Wat niet in een geraadpleegde bron staat, is `null` of `[]`; de app toont dan "niet bekend".

## data/intercommunales.json
`[{ "id", "naam", "categorie": "afval|energie|water|streekontwikkeling|zorg|crematoria|andere",
   "omschrijving", "website"|null, "leden": [slug], "volledig": bool, "bronnen": [url] }]`

## data/zones.json
Indelingen waarbij elke gemeente (normaal) in precies één zone per type zit.
```
{ "types": [{ "id", "naam" (meervoud), "enkelvoud", "omschrijving", "bijgewerkt": string|null }],
  "zones": [{ "id" (uniek, begint met "<type>-"), "type", "naam", "code": string|null,
              "omschrijving": string|null, "website": string|null,
              "leden": [slug], "volledig": bool, "bronnen": [url] }] }
```
types, in deze volgorde: `politie`, `hulpverlening`, `vervoer`, `eerstelijn`, `referentie`, `gerecht`, `wonen`.
Een gemeente mag in meer dan één zone van een type zitten als dat echt zo is (bv.
Antwerpen bij de eerstelijnszones); dat staat dan in de omschrijving.

## data/fusies.json
Gemaakt door `scripts/fusies/maak.py`, gebruikt door `fusies.js` (weergave Fusies en de fusiegeschiedenis in het detailpaneel).
```
{ "telling": { "<jaar>": aantal gemeenten },
  "stappen": { "<deelgemeente-id>": [[jaar, kern-id, naam van de gemeente], ...] } }
```
De eerste stap is altijd 1961; een stap geldt tot de volgende. Deelgemeenten met dezelfde kern-id vormen in die periode één gemeente.
Gemeenten zonder deelgemeenten staan er niet in: die zijn sinds 1961 nooit gefuseerd.

## data/fusieplannen.json (optioneel, met de hand bijgehouden)
`{ "bijgewerkt", "plannen": [{ "id", "naam", "stand" (van wanneer), "gemeenten": { "<slug>": "vraagt|open|genoemd|nee" }, "tekst", "bronnen": [url] }] }`
Mogelijke fusies waarover nog niets beslist is. Een gemeente staat in hoogstens één plan. Een besliste fusie hoort in `scripts/fusies/fusies.txt`.
