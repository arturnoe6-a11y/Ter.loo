# Kaart van Vlaanderen

Interactieve kaart van de 285 Vlaamse gemeenten en 1061 deelgemeenten, met per gemeente de burgemeester,
het schepencollege, de coalitie en de gemeenteraad in partijkleuren, en de intercommunales met hun leden.

## Bekijken

    python3 -m http.server 8000

Open daarna http://localhost:8000. Rechtstreeks dubbelklikken op `index.html` werkt niet: de browser laadt de data dan niet.
Er is geen buildstap; elke statische hosting volstaat.

## Bronnen

| Gegevens | Bron |
|---|---|
| Grenzen | © OpenStreetMap-bijdragers, via Overture Maps (ODbL) |
| Inwoners | nl.wikipedia, toestand 1 januari 2026 |
| Burgemeester, schepenen, raadsleden | Mandatendatabank van de Vlaamse overheid, peildatum 30 december 2026 |
| Coalitie en partij per lijst | nl.wikipedia en nieuwsberichten (via zoekresultaten), getoetst aan de fracties van de schepenen |
| Intercommunales | zie `bronnen` per item; onvolledige lijsten staan zo gemarkeerd |

Wat niet in een bron staat, toont de kaart als "niet bekend". De partijtinten zijn benaderingen van de huiskleuren.

## Data vernieuwen

    python3 scripts/politiek/mandaten.py --uit mandaten.json --cache <lege map>   # herhalen zolang exitcode 3
    python3 scripts/politiek/samenvoegen.py mandaten.json

Nieuwe lijstnamen of een coalitiewissel pas je aan in `scripts/politiek/koppeling/<provincie>.json`.
Zet dan ook `PEIL` in `samenvoegen.py` op de nieuwe datum.
Grenzen: zie `scripts/geo/`. De opbouw van alle bestanden staat in `docs/datacontract.md`.

## Controleren

    node scripts/check-geo.mjs && node scripts/check-politiek.mjs && node scripts/check-intercommunales.mjs
    node scripts/test-ui.mjs
