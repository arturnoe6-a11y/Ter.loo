# Kaart van Vlaanderen

Interactieve kaart van de 285 Vlaamse gemeenten en 1061 deelgemeenten, met per gemeente de burgemeester,
het schepencollege, de coalitie en de gemeenteraad in partijkleuren, de intercommunales met hun leden, en de indeling in zones: politie, hulpverlening, vervoer, eerstelijn,
referentieregio, gerecht en woonmaatschappij.

## Bekijken

    python3 -m http.server 8000

Open daarna http://localhost:8000. Rechtstreeks dubbelklikken op `index.html` werkt niet: de browser laadt de data dan niet.
Bovenaan wissel je tussen Besturen en Fusies: een tijdlijn van alle gemeentefusies (1961-2025), rechtstreeks via `#fusies-1977`.
Er is geen buildstap; elke statische hosting volstaat.

## Bronnen

| Gegevens | Bron |
|---|---|
| Grenzen | © OpenStreetMap-bijdragers, via Overture Maps (ODbL) |
| Inwoners | nl.wikipedia, toestand 1 januari 2026 |
| Burgemeester, schepenen, raadsleden | Mandatendatabank van de Vlaamse overheid, aangevuld met aangekondigde wissels uit het nieuws; peildatum onder "Over" op de kaart |
| Coalitie en partij per lijst | nl.wikipedia en nieuwsberichten (via zoekresultaten), getoetst aan de fracties van de schepenen |
| Intercommunales | statuten, jaarverslagen en eigen websites; zie `bronnen` per item. Onvolledige lijsten staan zo gemarkeerd |
| Zones | nl.wikipedia, Wikidata en officiële overzichten (via zoekresultaten); zie `bronnen` per zone en `bijgewerkt` per soort |
| Fusies sinds 1961 | nl.wikipedia, artikels van de deelgemeenten; totalen nagerekend per provincie (eind 1976, behalve Vlaams-Brabant) en voor Vlaanderen (vanaf 1977) |

Wat niet in een bron staat, toont de kaart als "niet bekend". De partijtinten zijn benaderingen van de huiskleuren.

## Data vernieuwen

    python3 scripts/politiek/mandaten.py --uit mandaten.json --cache <lege map>   # herhalen zolang exitcode 3
    python3 scripts/politiek/samenvoegen.py mandaten.json

Nieuwe lijstnamen of een coalitiewissel pas je aan in `scripts/politiek/koppeling/<provincie>.json`.
Wissels van burgemeesters, schepenen en raadsleden die de mandatendatabank nog niet kent (ze loopt soms achter), staan met bron en ingangsdatum in `scripts/politiek/wijzigingen.json`:
eerst als aankondiging bij de gemeente, vanaf de ingangsdatum toegepast. `samenvoegen.py` meldt wanneer een regel weg mag of nagekeken moet worden.
`python3 scripts/politiek/verschil.py` toont welke mandaten er tegenover de laatste commit veranderd zijn.
Intercommunales en zones pas je rechtstreeks aan in `data/`.
Op 1 januari 2027 fuseren de politiezones RIHO en MIDOW tot PZ Mandel; dat moet dan in `data/zones.json`.
Mogelijke fusies (stap "2031?") staan met bron en datum in `data/fusieplannen.json`.
Fusies pas je aan in `scripts/fusies/fusies.txt`; daarna `python3 scripts/fusies/maak.py`. De grenzen per jaar zijn samengesteld uit de
deelgemeenten van vandaag, dus kleine grenscorrecties en gesplitste dorpen ontbreken. Twijfelgevallen staan bovenaan in dat bestand.
Naamswijzigingen (Beveren-Kruibeke-Zwijndrecht heet vanaf 15 april 2027 Terwaas, [decreet van 17 december 2026](https://www.vrt.be/vrtnws/nl/2026/12/17/groen-licht-terwaas/))
staan in `NIEUWE_NAMEN` in `scripts/geo/build.py`; de kaarten schakelen op de ingangsdatum vanzelf over.
Grenzen: zie `scripts/geo/`. De opbouw van alle bestanden staat in `docs/datacontract.md`.

## Controleren

    node scripts/check-geo.mjs && node scripts/check-politiek.mjs && node scripts/check-intercommunales.mjs && node scripts/check-zones.mjs
    node scripts/test-ui.mjs
    node scripts/test-fusies.mjs
