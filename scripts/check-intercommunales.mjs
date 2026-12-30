// Controleert data/intercommunales.json tegen docs/datacontract.md.
// Gebruik: node scripts/check-intercommunales.mjs
import fs from 'node:fs';

const lees = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const lijst = lees('../data/intercommunales.json');
const gemeenten = new Set(lees('../data/geo.json').objects.gemeenten.geometries.map((g) => g.id));

const CATEGORIEEN = ['afval', 'energie', 'water', 'streekontwikkeling', 'zorg', 'crematoria', 'andere'];
const VELDEN = ['id', 'naam', 'categorie', 'omschrijving', 'website', 'leden', 'volledig', 'bronnen'];
const isUrl = (u) => typeof u === 'string' && /^https?:\/\/\S+$/.test(u) && URL.canParse(u);
const fouten = [];
const ids = new Set();
const namen = new Set();
const telling = {};
const netbeheerder = new Map();

if (gemeenten.size !== 285) fouten.push(`geo.json telt ${gemeenten.size} gemeenten, verwacht 285`);
if (!Array.isArray(lijst) || !lijst.length) fouten.push('bestand is geen gevulde lijst');

for (const [i, ic] of (Array.isArray(lijst) ? lijst : []).entries()) {
  const fout = (t) => fouten.push(`${ic?.id ?? `#${i}`}: ${t}`);
  for (const v of VELDEN) if (!(v in ic)) fout(`veld ${v} ontbreekt`);
  for (const v of Object.keys(ic)) if (!VELDEN.includes(v)) fout(`onbekend veld ${v}`);
  for (const v of ['id', 'naam', 'omschrijving']) {
    if (typeof ic[v] !== 'string' || !ic[v].trim()) fout(`${v} is leeg`);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(ic.id)) fout('id is geen slug');
  if (ids.has(ic.id)) fout('dubbele id');
  if (namen.has(ic.naam)) fout('dubbele naam');
  ids.add(ic.id);
  namen.add(ic.naam);
  if (!CATEGORIEEN.includes(ic.categorie)) fout(`onbekende categorie ${ic.categorie}`);
  if (typeof ic.volledig !== 'boolean') fout('volledig is geen boolean');
  if (ic.website !== null && !isUrl(ic.website)) fout('website is geen url of null');
  if (!Array.isArray(ic.bronnen) || !ic.bronnen.length || !ic.bronnen.every(isUrl)) fout('bronnen ontbreken of zijn ongeldig');
  const leden = Array.isArray(ic.leden) ? ic.leden : [];
  if (!leden.length) fout('geen leden');
  if (new Set(leden).size !== leden.length) fout('dubbele leden');
  for (const s of leden) if (!gemeenten.has(s)) fout(`onbekende gemeente ${s}`);

  const t = (telling[ic.categorie] ??= { volledig: 0, onvolledig: 0 });
  t[ic.volledig ? 'volledig' : 'onvolledig']++;
  if (ic.categorie === 'energie') {
    for (const s of leden) netbeheerder.set(s, [...(netbeheerder.get(s) ?? []), ic.id]);
  }
}

// Elke gemeente heeft precies een distributienetbeheerder.
for (const g of gemeenten) {
  const n = netbeheerder.get(g) ?? [];
  if (n.length !== 1) fouten.push(`${g}: ${n.length} netbeheerders ${n.join(', ')}`);
}

console.table(telling);
console.log(`${ids.size} samenwerkingsverbanden`);
if (fouten.length) {
  console.error(`${fouten.length} fouten:\n${fouten.join('\n')}`);
  process.exit(1);
}
console.log('OK');
