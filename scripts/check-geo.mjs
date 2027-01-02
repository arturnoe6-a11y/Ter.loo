// Controleert data/geo.json tegen docs/datacontract.md. Gebruik: node scripts/check-geo.mjs
import { readFileSync } from 'node:fs';

const topo = JSON.parse(readFileSync(new URL('../data/geo.json', import.meta.url)));
const fouten = [];
const eis = (ok, tekst) => { if (!ok) fouten.push(tekst); };
const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// bogen decoderen (quantisatie + delta)
const { scale: [kx, ky], translate: [dx, dy] } = topo.transform;
const bogen = topo.arcs.map((boog) => {
  let x = 0, y = 0;
  return boog.map(([a, b]) => [(x += a) * kx + dx, (y += b) * ky + dy]);
});
const ring = (idx) => idx.flatMap((i, n) => {
  const p = i < 0 ? [...bogen[~i]].reverse() : bogen[i];
  return n ? p.slice(1) : p;
});
const polygonen = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [])
  .map((p) => p.map(ring));
// vlakke oppervlakte in km2, positief = met de klok mee (zoals d3-geo de buitenring verwacht)
const opp = (r) => {
  let s = 0;
  for (let i = 1; i < r.length; i++) {
    s += (r[i][0] - r[i - 1][0]) * (r[i][1] + r[i - 1][1] - 102);
  }
  return (s / 2) * 111.32 ** 2 * Math.cos((51 * Math.PI) / 180);
};

const laag = {}, km2 = {};
for (const naam of ['gemeenten', 'deelgemeenten', 'provincies', 'brussel']) {
  const obj = topo.objects[naam];
  eis(obj, `object ${naam} ontbreekt`);
  laag[naam] = obj?.geometries ?? (obj ? [obj] : []);
  const ids = new Set();
  for (const g of laag[naam]) {
    const wie = `${naam}/${g.id}`;
    eis(g.id && !ids.has(g.id), `${wie}: id ontbreekt of is dubbel`);
    ids.add(g.id);
    eis(g.properties?.naam, `${wie}: geen naam`);
    const pol = polygonen(g);
    eis(pol.length, `${wie}: geen geometrie`);
    let som = 0;
    for (const [buiten, ...gaten] of pol) {
      eis(opp(buiten) > 0, `${wie}: buitenring tegen de klok in`);
      for (const r of [buiten, ...gaten]) {
        eis(r.length >= 4 && r[0].every((v, i) => Math.abs(v - r.at(-1)[i]) < 1e-9), `${wie}: ring niet gesloten`);
      }
      for (const r of gaten) eis(opp(r) < 0, `${wie}: gat met de klok mee`);
      som += opp(buiten) + gaten.reduce((t, r) => t + opp(r), 0);
    }
    km2[wie] = som;
    eis(som > 0.1, `${wie}: verdacht klein (${som.toFixed(3)} km2)`);
  }
}

eis(laag.gemeenten.length === 285, `${laag.gemeenten.length} gemeenten in plaats van 285`);
eis(laag.provincies.length === 5, `${laag.provincies.length} provincies in plaats van 5`);
eis(laag.brussel.length === 1, 'brussel is niet exact een vlak');
const provincies = new Set(laag.provincies.map((p) => p.properties.naam));
const arrondissementen = new Set();
for (const { id, properties: p } of laag.gemeenten) {
  eis(id === slug(p.naam), `${id}: id is niet de slug van ${p.naam}`);
  eis(provincies.has(p.provincie), `${id}: ongeldige provincie ${p.provincie}`);
  eis(p.arrondissement, `${id}: geen arrondissement`);
  eis(/^Q\d+$/.test(p.wikidata ?? ''), `${id}: geen wikidata-id`);
  eis(p.inwoners === null || Number.isInteger(p.inwoners), `${id}: inwoners ongeldig`);
  arrondissementen.add(p.arrondissement);
}
eis(arrondissementen.size === 22, `${arrondissementen.size} arrondissementen in plaats van 22`);

const gemeenten = new Set(laag.gemeenten.map((g) => g.id));
const gedekt = {};
for (const { id, properties: p } of laag.deelgemeenten) {
  eis(gemeenten.has(p.gemeente), `${id}: onbekende gemeente ${p.gemeente}`);
  eis(id === `${p.gemeente}/${slug(p.naam)}`, `${id}: id klopt niet met naam ${p.naam}`);
  gedekt[p.gemeente] = (gedekt[p.gemeente] ?? 0) + km2[`deelgemeenten/${id}`];
}
// deelgemeenten moeten hun gemeente exact opvullen (geen overlap, geen gaten)
for (const [g, som] of Object.entries(gedekt)) {
  const tot = km2[`gemeenten/${g}`];
  eis(Math.abs(som / tot - 1) < 1e-3, `${g}: deelgemeenten dekken ${(100 * som / tot).toFixed(2)}%`);
}
const totaal = (n) => laag[n].reduce((t, g) => t + km2[`${n}/${g.id}`], 0);
eis(Math.abs(totaal('gemeenten') / totaal('provincies') - 1) < 1e-4, 'gemeenten en provincies dekken niet hetzelfde gebied');

console.log(`${laag.gemeenten.length} gemeenten (${totaal('gemeenten').toFixed(0)} km2), `
  + `${laag.deelgemeenten.length} deelgemeenten in ${Object.keys(gedekt).length} gemeenten, `
  + `${laag.provincies.length} provincies, ${arrondissementen.size} arrondissementen`);
if (fouten.length) {
  console.error(`${fouten.length} fouten:\n- ${fouten.slice(0, 40).join('\n- ')}`);
  process.exit(1);
}
console.log('OK');
