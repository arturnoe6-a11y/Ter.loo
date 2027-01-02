// Controleert data/zones.json tegen docs/datacontract.md.
// Gebruik: node scripts/check-zones.mjs
import fs from 'node:fs';

const lees = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const { types, zones } = lees('../data/zones.json');
const gemeenten = new Set(lees('../data/geo.json').objects.gemeenten.geometries.map((g) => g.id));

const TYPES = ['politie', 'hulpverlening', 'vervoer', 'eerstelijn', 'referentie', 'gerecht', 'wonen'];
const TYPEVELDEN = ['id', 'naam', 'enkelvoud', 'omschrijving', 'bijgewerkt'];
const ZONEVELDEN = ['id', 'type', 'naam', 'code', 'omschrijving', 'website', 'leden', 'volledig', 'bronnen'];
// Gemeenten die echt in meer dan één zone van een type zitten.
const MEERVOUDIG = { eerstelijn: ['antwerpen'] };
// Nieuwe politiezones waarvan nog geen bron het zonenummer geeft.
const ZONDER_NUMMER = ['politie-mandel'];
const isUrl = (u) => typeof u === 'string' && /^https?:\/\/\S+$/.test(u) && URL.canParse(u);
const isTekst = (t) => typeof t === 'string' && t.trim() !== '';
const fouten = [];

const velden = (o, verwacht, label) => {
  for (const v of verwacht) if (!(v in o)) fouten.push(`${label}: veld ${v} ontbreekt`);
  for (const v of Object.keys(o)) if (!verwacht.includes(v)) fouten.push(`${label}: onbekend veld ${v}`);
};

if (gemeenten.size !== 285) fouten.push(`geo.json telt ${gemeenten.size} gemeenten, verwacht 285`);

// Een type mag ontbreken, maar de volgorde ligt vast.
const typeIds = types.map((t) => t.id);
if (typeIds.join() !== TYPES.filter((t) => typeIds.includes(t)).join()) fouten.push(`types ongeldig of in verkeerde volgorde: ${typeIds}`);
for (const t of types) {
  velden(t, TYPEVELDEN, `type ${t.id}`);
  for (const v of ['naam', 'enkelvoud', 'omschrijving']) if (!isTekst(t[v])) fouten.push(`type ${t.id}: ${v} is leeg`);
  if (t.bijgewerkt !== null && !isTekst(t.bijgewerkt)) fouten.push(`type ${t.id}: bijgewerkt is ongeldig`);
}

const ids = new Set();
const namen = new Set();
const perType = Object.fromEntries(typeIds.map((t) => [t, new Map([...gemeenten].map((g) => [g, []]))]));
for (const z of zones) {
  const fout = (t) => fouten.push(`${z.id}: ${t}`);
  velden(z, ZONEVELDEN, z.id);
  if (!typeIds.includes(z.type)) { fout(`onbekend type ${z.type}`); continue; }
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(z.id) || !z.id.startsWith(`${z.type}-`)) fout('ongeldige id');
  if (ids.has(z.id)) fout('dubbele id');
  if (namen.has(`${z.type}|${z.naam}`)) fout('dubbele naam');
  ids.add(z.id);
  namen.add(`${z.type}|${z.naam}`);
  if (!isTekst(z.naam)) fout('naam is leeg');
  for (const v of ['code', 'omschrijving']) if (z[v] !== null && !isTekst(z[v])) fout(`${v} is ongeldig`);
  if (z.type === 'politie' && z.code === null && ZONDER_NUMMER.includes(z.id)) console.warn(`let op: ${z.id} heeft nog geen zonenummer`);
  else if (z.type === 'politie' && !/^5\d{3}$/.test(z.code)) fout('politiezone zonder zonenummer');
  if (z.website !== null && !isUrl(z.website)) fout('website is geen url of null');
  if (typeof z.volledig !== 'boolean') fout('volledig is geen boolean');
  if (!Array.isArray(z.bronnen) || !z.bronnen.length || !z.bronnen.every(isUrl)) fout('bronnen ontbreken of zijn ongeldig');
  if (!Array.isArray(z.leden) || !z.leden.length) { fout('geen leden'); continue; }
  if (new Set(z.leden).size !== z.leden.length) fout('dubbele leden');
  for (const s of z.leden) {
    if (gemeenten.has(s)) perType[z.type].get(s).push(z.id);
    else fout(`onbekende gemeente ${s}`);
  }
}

const tabel = {};
for (const t of typeIds) {
  const rij = { zones: zones.filter((z) => z.type === t).length, onvolledig: zones.filter((z) => z.type === t && !z.volledig).length, geen: 0, een: 0, meer: 0 };
  for (const [g, lijst] of perType[t]) {
    rij[lijst.length === 0 ? 'geen' : lijst.length === 1 ? 'een' : 'meer']++;
    if (lijst.length === 0) console.warn(`let op: ${g} heeft geen zone van type ${t}`);
    if (lijst.length > 1 && !MEERVOUDIG[t]?.includes(g)) fouten.push(`${g}: meer dan één zone van type ${t}: ${lijst.join(', ')}`);
  }
  tabel[t] = rij;
}
console.table(tabel);
if (fouten.length) {
  console.error(`${fouten.length} fouten:\n${fouten.join('\n')}`);
  process.exit(1);
}
console.log('OK');
