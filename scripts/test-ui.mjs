#!/usr/bin/env node
// UI-test. Gebruik: node scripts/test-ui.mjs [map] [--shots=map]
// `map` is de map met index.html (standaard de repo). Playwright mag globaal geïnstalleerd zijn.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const args = process.argv.slice(2), shots = args.find(a => a.startsWith('--shots='))?.slice(8);
const root = resolve(args.find(a => !a.startsWith('--')) || join(dirname(fileURLToPath(import.meta.url)), '..'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };

const server = createServer(async (q, r) => {
  const p = normalize(join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)));
  if (p !== root && !p.startsWith(root + sep)) { r.writeHead(403).end(); return; }
  try { const f = p === root || p.endsWith(sep) ? join(p, 'index.html') : p, b = await readFile(f); r.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/`;
const lees = async n => { try { return JSON.parse(await readFile(join(root, 'data', n + '.json'), 'utf8')); } catch { return null; } };
const [geo, partijen, politiek, ics] = await Promise.all(['geo', 'partijen', 'politiek', 'intercommunales'].map(lees));

let ok = 0; const fout = [];
const check = (naam, v, info = '') => { if (v) { ok++; console.log('  ok   ' + naam); } else { fout.push(naam); console.log(`  FOUT ${naam} ${info}`); } };
if (!geo || !partijen) { console.error(`data/geo.json of data/partijen.json ontbreekt in ${root}`); process.exit(2); }
const G = geo.objects.gemeenten.geometries, D = geo.objects.deelgemeenten.geometries, P = politiek?.gemeenten || {};
const slugs = new Set(G.map(g => g.id));

const wacht = setTimeout(() => { console.error('Test duurt langer dan 60 s'); process.exit(3); }, 60000);
const browser = await pw.chromium.launch();
async function open(opties = {}, pad = '', voor) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', reducedMotion: 'reduce', ...opties });
  const page = await c.newPage(); page.fouten = []; page.extern = [];
  page.on('console', m => { if (m.type() === 'error') page.fouten.push(m.text()); }); page.on('pageerror', e => page.fouten.push(String(e)));
  page.on('request', q => { if (!q.url().startsWith(url) && !/^(data|blob|about):/.test(q.url())) page.extern.push(q.url()); });
  if (voor) await voor(page);
  await page.goto(url + pad); await page.waitForSelector('body.klaar', { timeout: 15000 }); await page.waitForTimeout(150); return page;
}
const foto = async (p, n) => { if (shots) { await mkdir(shots, { recursive: true }); await p.screenshot({ path: join(shots, n + '.png') }); } };
const modus = (p, m) => p.locator(`#modi label:has(input[value="${m}"])`).click();
const echteFouten = p => p.fouten.filter(f => !(/404/.test(f) && (!politiek || !ics)));

try {
  console.log(`Map: ${root}\nDesktop`);
  const p = await open();
  await foto(p, 'desktop');
  check('alle gemeenten getekend', await p.locator('path.gem').count() === G.length);
  check('elk gemeentepad heeft een vorm', await p.$$eval('path.gem', a => a.every(e => e.getAttribute('d')?.length > 5)));
  check('gemeentelabels zichtbaar', await p.$eval('#labels', c => +c.dataset.gemeenten) > 10);
  for (const m of ['burgemeester', 'coalitie', 'grootste', 'provincie']) {
    await modus(p, m); const t = await p.$$eval('#legende-inhoud .leg .leg-t', a => a.map(e => +e.textContent));
    check(`modus ${m}: legende met tellingen`, t.length > 0 && (m === 'coalitie' ? t.every(x => x > 0) : t.reduce((a, b) => a + b, 0) >= G.length), t.join());
    check(`modus ${m}: alles gekleurd`, await p.$$eval('path.gem', a => a.every(e => e.style.fill)));
    await foto(p, 'modus-' + m);
  }
  const rij = p.locator('#legende-inhoud .leg button').first(), n = +(await rij.locator('.leg-t').textContent()); await rij.click();
  check('legendefilter toont juiste aantal', await p.locator('path.gem:not(.dof)').count() === n); await p.click('#filter-wis');
  check('filter wissen', await p.locator('path.gem.dof').count() === 0);

  if (Object.values(P).some(x => x.coalitie?.length > 1)) { await modus(p, 'coalitie'); check('strepen bij meerdere coalitiepartijen', await p.$$eval('defs pattern', a => a.some(e => e.children.length > 1)) && await p.locator('path.gem[style*="url("]').count() > 0); }

  const s = Object.keys(P).filter(k => slugs.has(k)).sort((a, b) => score(P[b]) - score(P[a]))[0] || G[0].id, g = G.find(x => x.id === s), pol = P[s];
  function score(x) { return (x.raad?.leden?.length || 0) + (x.schepenen?.length || 0) * 5 + (x.raad?.zetels?.length || 0) * 5; }
  await p.fill('#zoek', g.properties.naam.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  check('zoeken en Enter opent de gemeente', (await p.textContent('.bord h2')) === g.properties.naam); check('hash bevat de gemeente', p.url().includes('gemeente=' + s));
  check('detail toont burgemeester', pol?.burgemeester ? (await p.textContent('#detail-inhoud')).includes(pol.burgemeester.naam) : /niet bekend/.test(await p.textContent('#detail-inhoud')));
  if (pol?.raad?.zetels?.length) { const tot = Math.max(pol.raad.totaal || 0, pol.raad.zetels.reduce((a, z) => a + z.zetels, 0)); check('halfrond heeft het juiste aantal zetels', await p.locator('.halfrond circle').count() === tot); }
  if (pol?.schepenen?.length) check('alle schepenen getoond', await p.locator('.schepenen li').count() === pol.schepenen.length);
  if (pol?.raad?.leden?.length) { check('alle raadsleden in de lijst', await p.locator('.leden li').count() === pol.raad.leden.length); await p.locator('.leden summary').first().click(); }
  await foto(p, 'detail');
  await p.$eval('#detail-inhoud', e => { e.scrollTop = 620; }); await foto(p, 'detail-onder');
  check('alleen http(s)-links', await p.$$eval('a[href]', a => a.every(e => /^https?:$/.test(e.protocol))));

  const deel = D.find(d => { const x = G.find(y => y.id === d.properties.gemeente); return x && x.properties.naam !== d.properties.naam && G.every(y => y.properties.naam !== d.properties.naam) && D.filter(y => y.properties.naam === d.properties.naam).length === 1 && !d.properties.naam.includes("'"); });
  await p.fill('#zoek', deel.properties.naam); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  check('deelgemeente zoeken: bord met deelgemeente en gemeente', (await p.textContent('.bord h2')) === deel.properties.naam && (await p.textContent('.bord p')) === G.find(x => x.id === deel.properties.gemeente).properties.naam);
  check('deelgemeente gemarkeerd en grenzen zichtbaar', await p.$eval('.deelmark', e => !!e.getAttribute('d')) && await p.$eval('#lijnen', e => e.dataset.deel === '1'));
  check('deelgemeentelabels zichtbaar', await p.$eval('#labels', c => +c.dataset.deelgemeenten) > 0); await foto(p, 'ingezoomd');
  const ruimte = await p.evaluate(() => { // een punt binnen de gemarkeerde deelgemeente
    const v = document.querySelector('.deelmark'), r = v.getBoundingClientRect(), om = v.getScreenCTM().inverse();
    for (let i = 5; i < 12; i++) for (let j = 1; j < 12; j++) { const x = r.left + r.width * i / 12, y = r.top + r.height * j / 12; if (v.isPointInFill(new DOMPoint(x, y).matrixTransform(om))) return [x, y]; }
  });
  await p.click('.bord-rij .kruis'); check('paneel sluiten', await p.isHidden('#detail'));
  await p.mouse.move(ruimte[0] - 1, ruimte[1]); await p.mouse.move(...ruimte); check('tooltip noemt de deelgemeente', (await p.textContent('#tip')).includes(deel.properties.naam));
  await p.mouse.click(...ruimte); check('klik op deelgemeente selecteert haar gemeente', (await p.textContent('.bord h2')) === deel.properties.naam && p.url().includes('gemeente=' + deel.properties.gemeente));
  await p.keyboard.press('Escape'); check('Escape sluit het paneel', await p.isHidden('#detail'));
  await p.click('#zoom-reset'); check('deelgemeentegrenzen verborgen bij heel Vlaanderen', (await p.waitForTimeout(60), await p.$eval('#lijnen', e => e.dataset.deel === '0')));
  await p.click('#deel-knop'); check('schakelaar toont deelgemeentegrenzen', (await p.waitForTimeout(100), await p.$eval('#lijnen', e => e.dataset.deel === '1'))); await foto(p, 'deelgemeenten'); await p.click('#deel-knop');

  await modus(p, 'intercommunale');
  if (ics?.length) {
    const i = [...ics].sort((a, b) => b.leden.length - a.leden.length)[0], leden = new Set(i.leden.filter(x => slugs.has(x)));
    await p.$$eval('.ic-cat', a => a.forEach(e => { e.open = true; })); await p.locator(`[data-ic="${i.id}"]`).click();
    check('intercommunale kleurt haar leden', await p.$$eval('path.gem', a => a.filter(e => !e.style.fill.includes('--land')).length) === leden.size);
    check('telling van de leden', (await p.textContent('.ic-samen')).includes(leden.size.toLocaleString('nl-BE'))); check('intercommunale in de hash', decodeURIComponent(p.url()).includes('ic=' + i.id));
    const onv = ics.find(x => x.volledig === false); if (onv) check('onvolledige ledenlijst vermeld', (await p.textContent('#legende-inhoud')).includes('Ledenlijst mogelijk onvolledig'));
    const j = ics.find(x => x.id !== i.id && x.leden.some(l => leden.has(l))); if (j) { await p.$$eval('.ic-cat', a => a.forEach(e => { e.open = true; })); await p.locator(`[data-ic="${j.id}"]`).click(); check('overlap gestreept', await p.locator('path.gem[style*="url("]').count() > 0); }
    await foto(p, 'intercommunale'); const alles = p.locator('[data-alles]'); if (await alles.count()) { await p.click('#ic-wis'); await alles.first().click(); await foto(p, 'intercommunale-groep'); }
  } else check('melding zonder intercommunales', await p.locator('#legende-inhoud .let-op').count() === 1);
  await p.click('#knop-tabel'); check('tabel heeft alle gemeenten', await p.locator('#tabel-rol tbody tr').count() === G.length); await foto(p, 'tabel'); await p.locator('#dlg-tabel [data-sluit]').click();
  await p.click('#knop-info'); check('bronvermelding ODbL', /OpenStreetMap.*Overture.*ODbL/s.test(await p.textContent('#info'))); await foto(p, 'info'); await p.keyboard.press('Escape');

  await modus(p, 'coalitie'); const fps = await p.evaluate(async () => { const el = document.getElementById('svg'), r = el.getBoundingClientRect(), t = []; const e = (n, x, y, w = el) => w.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, buttons: 1 })); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -800, clientX: cx, clientY: cy })); await new Promise(o => setTimeout(o, 300)); e('mousedown', cx, cy); let v = performance.now(); for (let i = 0; i < 40; i++) { e('mousemove', cx + i * 5, cy + i * 2, window); await new Promise(requestAnimationFrame); const nu = performance.now(); t.push(nu - v); v = nu; } e('mouseup', cx, cy, window); return t.sort((a, b) => a - b)[20]; });
  check(`pannen vlot genoeg (mediaan ${fps.toFixed(0)} ms per beeld, zonder gpu)`, fps < 120);
  check('geen consolefouten', !echteFouten(p).length, echteFouten(p).join(' | ')); check('geen externe verzoeken', !p.extern.length, p.extern.join()); await p.context().close();

  console.log('Hash, gsm en donker');
  const h = await open({}, `#gemeente=${s}&modus=grootste`); check('hash herstelt gemeente en modus', (await h.textContent('.bord h2')) === g.properties.naam && await h.isChecked('input[value=grootste]')); await h.context().close();
  const m = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }); await foto(m, 'gsm');
  await m.tap('#legende-greep'); check('gsm: legende opent', await m.isVisible('#legende-inhoud')); await foto(m, 'gsm-legende'); await m.tap('#legende-greep');
  await m.fill('#zoek', g.properties.naam); await m.keyboard.press('Enter'); await m.waitForTimeout(300); const bb = await m.locator('#detail').boundingBox(); check('gsm: detail is een blad onderaan', bb.width === 390 && bb.y > 300 && bb.y + bb.height >= 843); await foto(m, 'gsm-detail');
  await m.tap('#greep'); await m.waitForTimeout(300); check('gsm: blad wordt groter', (await m.locator('#detail').boundingBox()).height > 700); await foto(m, 'gsm-vol'); check('gsm: geen horizontale overloop', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('detail-inhoud').scrollWidth <= innerWidth)); check('gsm: geen consolefouten', !echteFouten(m).length, echteFouten(m).join()); await m.context().close();
  const d = await open({ colorScheme: 'dark' }, `#gemeente=${s}&modus=burgemeester`); const bg = () => d.$eval('.zij', e => getComputedStyle(e).backgroundColor), b1 = await bg(); await foto(d, 'donker'); await modus(d, 'provincie'); await foto(d, 'donker-provincie'); await d.click('#knop-thema'); check('thema wisselen', b1 !== await bg()); await d.context().close();

  console.log('Ontbrekende en ingebedde gegevens');
  const z = await open({}, `#gemeente=${s}`, q => q.route(/data\/(politiek|intercommunales)\.json/, r => r.fulfill({ status: 404 }))); check('werkt zonder politiek.json en intercommunales.json', /niet bekend/.test(await z.textContent('#detail-inhoud')) && !z.fouten.some(f => !/404/.test(f)), z.fouten.join()); await foto(z, 'zonder-data'); await z.context().close();
  const e = await open({}, '', async q => { await q.addInitScript(x => { window.__DATA__ = x; }, { geo, partijen, politiek, intercommunales: ics }); await q.route(/data\//, r => r.abort()); }); check('werkt met window.__DATA__', await e.locator('path.gem').count() === G.length && !e.fouten.length, e.fouten.join()); await e.context().close();
  const xss = await open({}, `#gemeente=${s}`, async q => { const kwaad = '<img src=x onerror="window.__xss=1">"\'', pk = structuredClone(politiek) || { gemeenten: {} }; pk.gemeenten[s] = { burgemeester: { naam: kwaad, partij: 'cdv', lijst: kwaad }, schepenen: [{ naam: kwaad, partij: null, lijst: kwaad, bevoegdheden: kwaad }], coalitie: [{ lijst: kwaad, partij: 'constructor' }], raad: { totaal: 3, zetels: [{ lijst: kwaad, partij: 'nva', zetels: 2, inCoalitie: null }], leden: [{ naam: kwaad, lijst: kwaad, partij: null }] }, bronnen: ['javascript:alert(1)', 'https://example.org/"><img src=x onerror=window.__xss=1>'], opmerking: kwaad }; await q.addInitScript(x => { window.__DATA__ = x; }, { geo, partijen, politiek: pk, intercommunales: ics }); });
  await xss.fill('#zoek', 'img src'); await xss.waitForTimeout(100); check('data wordt ge-escapet', !(await xss.evaluate(() => window.__xss)) && await xss.locator('#detail-inhoud img, #zoek-lijst img').count() === 0 && await xss.$$eval('#detail-inhoud a', a => a.every(x => x.protocol === 'https:'))); check('vreemde data geeft geen fouten', !xss.fouten.length, xss.fouten.join()); await xss.context().close();
} catch (err) { check('test liep volledig door', false, err.stack); } finally { await browser.close(); server.close(); clearTimeout(wacht); }
console.log(`\n${ok} geslaagd, ${fout.length} mislukt${fout.length ? ': ' + fout.join('; ') : ''}`);
process.exit(fout.length ? 1 : 0);
