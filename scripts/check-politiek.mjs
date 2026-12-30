// Controleert data/politiek.json tegen het datacontract en de geodata.
import fs from 'node:fs';
const d = f => JSON.parse(fs.readFileSync(new URL('../data/' + f, import.meta.url)));
const pol = d('politiek.json').gemeenten, partijen = d('partijen.json');
const slugs = d('geo.json').objects.gemeenten.geometries.map(g => g.id);
const fout = [], let_op = [], codes = {};
for (const s of slugs) {
  const g = pol[s]; if (!g) { fout.push(s + ': ontbreekt'); continue; }
  const z = g.raad.zetels, som = z.reduce((a, x) => a + x.zetels, 0);
  for (const x of [g.burgemeester, ...g.schepenen, ...g.coalitie, ...z, ...g.raad.leden])
    if (x && x.partij && !partijen[x.partij]) fout.push(`${s}: onbekende code ${x.partij}`);
  if (!g.burgemeester) fout.push(s + ': geen burgemeester');
  if (som !== g.raad.leden.length) fout.push(s + ': zetels != leden');
  if (som !== g.raad.totaal) let_op.push(`${s}: ${som} van ${g.raad.totaal} zetels`);
  if (new Set(z.map(x => x.lijst)).size !== z.length) fout.push(s + ': dubbele lijst');
  if (!g.coalitie.length) let_op.push(s + ': coalitie onbekend');
  const c = z.filter(x => x.inCoalitie).reduce((a, x) => a + x.zetels, 0);
  if (g.coalitie.length && c * 2 <= som) let_op.push(`${s}: coalitie zonder meerderheid (${c}/${som})`);
  const cl = new Set(g.coalitie.map(x => x.lijst));
  for (const x of cl) if (!z.some(y => y.lijst === x)) fout.push(`${s}: coalitielijst zonder zetels: ${x}`);
  if (g.burgemeester && !cl.has(g.burgemeester.lijst)) let_op.push(`${s}: burgemeesterslijst niet in coalitie`);
  for (const x of g.schepenen) if (!cl.has(x.lijst)) let_op.push(`${s}: schepen buiten coalitie: ${x.naam} (${x.lijst})`);
  if (g.burgemeester) codes[g.burgemeester.partij] = (codes[g.burgemeester.partij] || 0) + 1;
}
for (const s of Object.keys(pol)) if (!slugs.includes(s)) fout.push(s + ': onbekende slug');
console.log('burgemeesters per partij', codes);
console.log(`let op (${let_op.length}):\n  ` + let_op.join('\n  '));
console.log(fout.length ? `FOUT (${fout.length}):\n  ` + fout.join('\n  ') : 'OK');
process.exit(fout.length ? 1 : 0);
