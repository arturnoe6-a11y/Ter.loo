#!/usr/bin/env node
// Controleert data/fusies.json en de weergave Fusies in index.html. Gebruik: node scripts/test-fusies.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lees = async n => JSON.parse(await readFile(join(root, 'data', n + '.json'), 'utf8'));
let fout = 0; const check = (n, v, i = '') => { console.log(`  ${v ? 'ok  ' : 'FOUT'} ${n}${v ? '' : ' ' + i}`); if (!v) fout++; };

const [geo, F] = await Promise.all([lees('geo'), lees('fusies')]);
const D = geo.objects.deelgemeenten.geometries, G = geo.objects.gemeenten.geometries, JAREN = Object.keys(F.telling).map(Number);
check('elke deelgemeente heeft stappen, geen onbekende ids', D.every(d => F.stappen[d.id]) && Object.keys(F.stappen).every(k => [...D, ...G].some(d => d.id === k)));
check('stappen beginnen in 1961 en lopen op', Object.values(F.stappen).every(s => s[0][0] === 1961 && s.every((x, i) => JAREN.includes(x[0]) && (!i || x[0] > s[i - 1][0]))));
const delen = [...D.map(d => [d.id, d.properties.gemeente]), ...G.filter(g => !D.some(d => d.properties.gemeente === g.id)).map(g => [g.id, g.id])];
const naamVan = new Map(G.map(g => [g.id, g.properties.naam])), op = (id, j) => (F.stappen[id] || [[1961, id, naamVan.get(id)]]).findLast(s => s[0] <= j);
for (const j of JAREN) check(`${j}: ${F.telling[j]} gemeenten`, new Set(delen.map(([id]) => op(id, j)[1])).size === F.telling[j]);
const nu = new Map(); for (const [id, g] of delen) nu.set(g, (nu.get(g) || new Set()).add(op(id, 2025).slice(1).join('|')));
const mis = [...nu].filter(([g, s]) => s.size !== 1 || [...s][0].split('|')[1] !== naamVan.get(g)); check('2025 komt overeen met de gemeenten van vandaag', !mis.length, JSON.stringify(mis.map(([g, s]) => [g, ...s])));

const FP = await lees('fusieplannen'), gs = FP.plannen.flatMap(x => Object.entries(x.gemeenten));
check('fusieplannen: geldige gemeenten, standpunten en bronnen', gs.every(([s, v]) => naamVan.has(s) && ['vraagt', 'open', 'genoemd', 'nee'].includes(v)) && new Set(gs.map(x => x[0])).size === gs.length && FP.plannen.every(x => x.tekst && x.stand && x.bronnen.length));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = createServer(async (q, r) => { const p = normalize(join(root, new URL(q.url, 'http://x').pathname)); try { if (!p.startsWith(root)) throw 0; const b = await readFile(p); r.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/index.html`, browser = await pw.chromium.launch();
async function open(o = {}, h = '', dag) { const p = await (await browser.newContext({ viewport: { width: 1360, height: 820 }, reducedMotion: 'reduce', ...o })).newPage(); p.fouten = []; if (dag) await p.clock.setFixedTime(new Date(dag + 'T12:00:00')); p.on('pageerror', e => p.fouten.push(String(e))); p.on('console', m => m.type() === 'error' && p.fouten.push(m.text())); await p.goto(url + h); await p.waitForSelector('body.klaar', { timeout: 20000 }); return p; }
try {
  const p = await open({}, '#fusies-1971'), kop = () => p.textContent('#inhoud h2');
  check('hash kiest het jaar', await kop() === '1971');
  for (const j of JAREN) { await p.click(`#jaren [data-jaar="${j}"]`); const t = await p.textContent('.som'), som = (await p.$$eval('.sleutel b', a => a.map(e => +e.textContent.replace('.', '')))).reduce((a, b) => a + b, 0); check(`tijdlijn ${j}: telling en legende`, t.replaceAll('.', '').includes(String(F.telling[j])) && som === F.telling[j], `${t} ${som}`); }
  await p.click('[data-jaar="1971"]'); const br = await p.locator('.fusies li', { hasText: /^Brugge/ }).locator('small').textContent(); check('Brugge 1971: acht delen', br.split(', ').length === 8, br);
  await p.click('[data-jaar="1983"]'); const an = await p.locator('.fusies small').first().textContent(); check('Antwerpen 1983: acht delen', an.split(', ').length === 8, an);
  await p.click('[data-jaar="alle"]'); check('alle jaren: 285 gemeenten', (await p.$$eval('.sleutel b', a => a.map(e => +e.textContent))).reduce((a, b) => a + b, 0) === 285);
  await p.click('#jaren [data-jaar="plannen"]'); check('mogelijke fusies: legende en lijst', (await p.$$eval('.sleutel b', a => a.map(e => +e.textContent))).reduce((a, b) => a + b, 0) === gs.length && await p.locator('[data-plan]').count() === FP.plannen.length && p.url().endsWith('#fusies-plannen'));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'plannen.png' }); await p.click('[data-plan="zoutleeuw"]'); await p.waitForTimeout(80); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'plan.png' });
  await p.fill('#f-zoek', 'Meerhout'); await p.keyboard.press('Enter'); check('gemeente toont mogelijke fusie', (await p.textContent('#inhoud .weg')).includes('Mogelijke fusie')); await p.click('[data-terug]');
  await p.fill('#f-zoek', 'spouwen'); await p.locator('[data-in]').first().click(); check('verdwenen gemeente zoeken', (await p.textContent('.weg')).includes('Spouwen') && p.url().endsWith('#fusies-1971'));
  await p.click('[data-terug]'); await p.click('#f-heel'); const b = await p.locator('#doek').boundingBox(); await p.mouse.click(b.x + b.width / 2 - 100, b.y + b.height / 2); check('klik op de kaart toont de geschiedenis', await p.locator('.weg li').count() > 0);
  await p.click('#speel'); await p.waitForTimeout(2500); check('afspelen loopt', !p.url().endsWith('#fusies-1971')); await p.click('#speel');
  await p.click('#f-knop-info'); check('infovenster', await p.isVisible('#f-info')); await p.keyboard.press('Escape');
  // Wisselen tussen de twee weergaven
  const W = v => p.locator(`[data-weergave="${v}"]:visible`).click(), bord = () => p.textContent('.bord h2');
  await p.fill('#f-zoek', 'Rijkhoven'); await p.keyboard.press('Enter'); await p.click('[data-bestuur]'); check('van dorp naar bestuur', await bord() === 'Rijkhoven' && await p.isHidden('#fusies') && p.url().includes('gemeente=bilzen-hoeselt'), p.url());
  check('detail toont fusiegeschiedenis', /Spouwen[\s\S]*Bilzen-Hoeselt/.test(await p.textContent('.fusie-weg'))); if (process.env.SHOT) { await p.locator('.fusie-weg').scrollIntoViewIfNeeded(); await p.screenshot({ path: process.env.SHOT + 'detail.png' }); }
  await p.click('.fusie-weg [data-jaar="1977"]'); check('jaar in detail opent de fusiekaart', await p.isVisible('#fusies') && p.url().endsWith('#fusies-1977') && await p.textContent('#inhoud h2') === 'Rijkhoven');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + 'fusies.png' });
  await p.keyboard.press('Escape'); check('Escape sluit het dorp', await p.locator('#inhoud .weg').count() === 0);
  await W('besturen'); check('schakelaar naar besturen houdt de gemeente', await bord() === 'Rijkhoven'); await p.click('[data-actie="geheel"]'); await W('fusies'); check('schakelaar naar fusies neemt de gemeente mee', await p.textContent('#inhoud h2') === 'Bilzen');
  await p.evaluate(() => { location.hash = '#gemeente=genk&modus=provincie'; }); await p.waitForTimeout(150); check('hash wisselt terug naar besturen', await p.isHidden('#fusies') && await bord() === 'Genk' && (await p.textContent('.fusie-weg')).includes('nooit gefuseerd'));
  check('geen fouten', !p.fouten.length, p.fouten.join());
  for (const [dag, nu] of [['2027-04-14', 'Beveren-Kruibeke-Zwijndrecht'], ['2027-04-15', 'Terwaas']]) { const w = await open({}, '#fusies-2025', dag); await w.fill('#f-zoek', 'terwaas'); await w.keyboard.press('Enter'); check(`naam op ${dag} is ${nu}`, (await w.textContent('.som')).includes(nu) && (await w.textContent('.weg')).includes('15 april 2027')); if (process.env.SHOT) await w.screenshot({ path: process.env.SHOT + dag + '.png' }); await w.context().close(); }
  { const k = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); if (process.env.SHOT) await k.screenshot({ path: process.env.SHOT + 'gsm.png' }); await k.locator('[data-weergave=fusies]:visible').tap(); check('gsm: schakelen', await k.isVisible('#doek')); await k.locator('#jaren .straks').tap(); check('gsm: tijdlijn past', await k.$$eval('#jaren button', a => a.every(e => e.scrollWidth <= e.clientWidth + 1))); if (process.env.SHOT) await k.screenshot({ path: process.env.SHOT + 'gsm-f.png' }); }
  const m = await open({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }, '#fusies-1977'); check('gsm: geen horizontale schuif', await m.evaluate(() => document.documentElement.scrollWidth <= 360)); await m.locator('[data-info]').tap(); check('gsm: info bereikbaar', await m.isVisible('#f-info')); check('gsm: geen fouten', !m.fouten.length);
} finally { await browser.close(); server.close(); }
console.log(fout ? `${fout} fout(en)` : 'Alles in orde'); process.exit(fout ? 1 : 0);
