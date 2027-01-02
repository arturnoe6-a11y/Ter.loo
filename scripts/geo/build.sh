#!/usr/bin/env bash
# Bouwt data/geo.json. Gebruik: scripts/geo/build.sh <map met parquet> [python]
# Vereist: python met pyarrow en shapely, en mapshaper op PATH (npm i mapshaper).
# Eerst: python scripts/geo/fetch.py <map>
# Alle lagen komen uit een en dezelfde vlakkenlaag, na een gezamenlijke vereenvoudiging:
# gemeente-, provincie- en deelgemeentegrenzen vallen daardoor exact samen.
set -euo pipefail
hier="$(cd "$(dirname "$0")" && pwd)"
bron="$1"; py="${2:-python3}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
"$py" "$hier/build.py" "$bron" "$tmp/vlakken.geojson"
cat > "$tmp/provslug.js" <<'JS'
exports.slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
JS
mapshaper "$tmp/vlakken.geojson" name=vlakken -require "$tmp/provslug.js" alias=h \
  -clean gap-fill-area=1000m2 \
  -simplify weighted keep-shapes interval="${INTERVAL:-10}" stats \
  -clean \
  -filter 'g_id !== null' + name=basis \
  -dissolve g_id + name=gemeenten target=basis copy-fields=g_naam,provincie,arrondissement,wikidata,inwoners,nieuweNaam,nieuweNaamVanaf \
  -each 'id = g_id, naam = g_naam' -filter-fields id,naam,provincie,arrondissement,wikidata,inwoners,nieuweNaam,nieuweNaamVanaf \
  -dissolve provincie + name=provincies target=basis \
  -each 'naam = provincie, id = h.slug(provincie)' -filter-fields id,naam \
  -filter 'id !== null' + name=deelgemeenten target=basis \
  -each 'gemeente = g_id' -filter-fields id,naam,gemeente \
  -filter 'brussel === true' + name=brussel target=vlakken \
  -each 'naam = g_naam, id = "brussel"' -filter-fields id,naam \
  -o "$hier/../../data/geo.json" format=topojson target=gemeenten,deelgemeenten,provincies,brussel \
     quantization=200000 id-field=id
ls -l "$hier/../../data/geo.json"
