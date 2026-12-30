/* Kaart van Vlaanderen. Datacontract: docs/datacontract.md */
(() => {
'use strict';

const $ = id => document.getElementById(id);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const nl = n => Number(n).toLocaleString('nl-BE');
const mv = (n, een, meer) => `${nl(n)} ${n === 1 ? een : meer}`;
const lijst = x => Array.isArray(x) ? x : [];
const veiligeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const rustig = matchMedia('(prefers-reduced-motion: reduce)');
const smal = matchMedia('(max-width: 760px)');
// Goedgekeurde naamswijziging: vanaf de ingangsdatum (lokale dag) geldt de nieuwe naam
const vandaag = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const NB = '<span class="nb">niet bekend</span>';

const MODI = [ // sleutel, naam, korte naam voor kleine schermen
  ['burgemeester', 'Partij van de burgemeester', 'Burgemeester'],
  ['coalitie', 'Coalitie', 'Coalitie'],
  ['grootste', 'Grootste partij in de raad', 'Grootste partij'],
  ['provincie', 'Provincie', 'Provincie'],
  ['intercommunale', 'Intercommunale', 'Intercommunale'],
  ['zones', 'Zones', 'Zones'],
];
const CATS = { afval: 'Afval', energie: 'Energie', water: 'Water', streekontwikkeling: 'Streekontwikkeling', zorg: 'Zorg', crematoria: 'Crematoria', andere: 'Andere' };
const AANTAL_KLEUREN = 8;
const DEEL_VANAF = 3.1; // zoomfactor waarbij deelgemeenten vanzelf verschijnen

let partijen = {}, politiek = {}, meta = {}, ics = [], icOk = false, polOk = false;
let zTypes = [], zones = [];
const icById = new Map(), zoneById = new Map(), zonesVan = new Map(); // zonesVan: type -> slug -> [zone-id]
const gem = new Map();   // slug -> {slug, naam, provincie, arrondissement, inwoners, deel: [], ...}
const deel = new Map();  // id -> {id, naam, gemeente, ...}
const S = { modus: 'burgemeester', filter: new Set(), gemeente: null, deel: null, ic: new Map(), zType: null, zone: null, deelAltijd: false };

/* ---------- Partijen en afgeleide gegevens ---------- */
const partij = c => partijen[c] || partijen.onbekend;
const code = c => (c && partijen[c]) ? c : 'onbekend';
const pol = slug => politiek[slug] || null;
const uniek = a => [...new Set(a)];

function grootste(slug) {
  const z = lijst(pol(slug)?.raad?.zetels).filter(x => x.zetels > 0);
  if (!z.length) return [];
  const m = Math.max(...z.map(x => x.zetels));
  return z.filter(x => x.zetels === m);
}
function icVan(slug) { return ics.filter(i => i.ledenSet.has(slug)); }

/** Sleutels waarmee een gemeente in de huidige modus gekleurd en gefilterd wordt. */
function sleutels(slug, modus = S.modus) {
  const p = pol(slug);
  switch (modus) {
    case 'burgemeester': return [code(p?.burgemeester?.partij)];
    case 'coalitie': { const c = uniek(lijst(p?.coalitie).flatMap(x => lijst(x.partners).length ? x.partners.map(code) : [code(x.partij)])); return c.length ? c : ['onbekend']; }
    case 'grootste': { const g = uniek(grootste(slug).map(x => code(x.partij))); return g.length ? g : ['onbekend']; }
    case 'provincie': return [gem.get(slug).provincie || 'onbekend'];
    case 'zones': return zonesVan.get(S.zType).get(slug) || ['onbekend'];
    case 'intercommunale': return [...S.ic.keys()].filter(id => icById.get(id).ledenSet.has(slug));
  }
}
const provNamen = () => uniek([...gem.values()].map(g => g.provincie).filter(Boolean)).sort((a, b) => a.localeCompare(b, 'nl'));
function kleur(sleutel) {
  if (S.modus === 'provincie') { const i = provNamen().indexOf(sleutel); return i < 0 ? 'var(--onbekend)' : `var(--p${i % 5 + 1})`; }
  if (S.modus === 'intercommunale') return `var(--c${S.ic.get(sleutel) + 1})`;
  if (S.modus === 'zones') return sleutel === 'onbekend' ? 'var(--onbekend)' : `var(--z${zoneLaag(S.zType).kleuren.get(sleutel) + 1})`;
  return sleutel === 'onbekend' ? 'var(--onbekend)' : partij(sleutel).kleur;
}
const naamVan = s => S.modus === 'provincie' ? (s === 'onbekend' ? 'Niet bekend' : s) : S.modus === 'intercommunale' ? icById.get(s).naam : S.modus === 'zones' ? (s === 'onbekend' ? 'Niet bekend' : zoneById.get(s).naam) : partij(s).naam;

/* ---------- Kaart: geometrie ---------- */
// lagen: #svg (vlakken) < #lijnen (canvas, grenzen) < #mark (svg, keuze en hover) < #labels (canvas)
const svg = d3.select('#svg'), canvas = $('labels'), ctx = canvas.getContext('2d'), lijnCanvas = $('lijnen'), lctx = lijnCanvas.getContext('2d');
let defs, wereld, markG, grenzen = {}, lagen = {}, fills, padd, K0 = 1, T = d3.zoomIdentity, W = 0, H = 0, dpr = 1;
let topo, bron, deelKlaar = false, brusselPunt = null;
const RAD = Math.PI / 180, mercY = lat => -Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) / RAD;
let sx = 1, ox = 0, oy = 0;
const proj = d3.geoTransform({ point(x, y) { this.stream.point((x - ox) * sx, (mercY(y) - oy) * sx); } });
const pad = d3.geoPath(proj).digits(3);

function ringen(geom) { // geprojecteerde polygonen, voor treffers en labelpunten
  const P = ([x, y]) => [(x - ox) * sx, (mercY(y) - oy) * sx];
  const ps = !geom ? [] : geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return ps.map(p => p.map(r => r.map(P)));
}
const inRing = (r, x, y) => { let b = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], c = r[j]; if ((a[1] > y) !== (c[1] > y) && x < (c[0] - a[0]) * (y - a[1]) / (c[1] - a[1]) + a[0]) b = !b; } return b; };
const inPoly = (ps, x, y) => ps.some(p => p.reduce((b, r) => b !== inRing(r, x, y), false));

/** Punt diep in de grootste polygoon, zodat een label binnen de grenzen valt. */
function labelPunt(ps) {
  let best = null, opp = 0;
  for (const p of ps) { const a = Math.abs(d3.polygonArea(p[0])); if (a > opp) { opp = a; best = p; } }
  if (!best) return null;
  const xs = d3.extent(best[0], d => d[0]), ys = d3.extent(best[0], d => d[1]);
  const seg = []; for (const r of best) for (let i = 1; i < r.length; i++) seg.push(r[i - 1], r[i]);
  const afst = (x, y) => {
    let m = Infinity;
    for (let i = 0; i < seg.length; i += 2) {
      const a = seg[i], b = seg[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
      const ex = x - a[0] - t * dx, ey = (y - a[1] - t * dy) * 1.8; // breedte telt zwaarder: labels zijn breed
      const d = ex * ex + ey * ey; if (d < m) m = d;
    }
    return m;
  };
  let bx = d3.mean(xs), by = d3.mean(ys), bd = -1; const N = 11;
  for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) {
    const x = xs[0] + (xs[1] - xs[0]) * i / N, y = ys[0] + (ys[1] - ys[0]) * j / N;
    if (!inPoly([best], x, y)) continue;
    const d = afst(x, y); if (d > bd) { bd = d; bx = x; by = y; }
  }
  return { x: bx, y: by, b: xs[1] - xs[0], h: ys[1] - ys[0] };
}

/* Grenzen op canvas: per lijnstuk een omhullende (enkel tekenen wat in beeld is) en
   per zoomniveau minder punten. Veel vlotter dan grote svg-lijnen met vaste dikte. */
const NIVEAUS = [1.5, 5, 16, Infinity];
function lijnstukken(mesh) {
  return mesh.coordinates.map(c => {
    const p = c.map(([x, y]) => [(x - ox) * sx, (mercY(y) - oy) * sx]), xs = d3.extent(p, d => d[0]), ys = d3.extent(p, d => d[1]);
    return { x0: xs[0], x1: xs[1], y0: ys[0], y1: ys[1], p, lod: [] };
  });
}
function lijnPad(l, n) {
  if (l.lod[n]) return l.lod[n];
  const d = new Path2D(), min = NIVEAUS[n] === Infinity ? 0 : .7 / NIVEAUS[n], p = l.p; let [x, y] = p[0]; d.moveTo(x, y);
  for (let i = 1; i < p.length; i++) if (i === p.length - 1 || Math.abs(p[i][0] - x) + Math.abs(p[i][1] - y) >= min) { [x, y] = p[i]; d.lineTo(x, y); }
  return l.lod[n] = d;
}
function tekenGrenzen() {
  const { x, y, k } = T, n = NIVEAUS.findIndex(v => k <= v), dz = deelZichtbaar();
  const vx0 = -x / k, vy0 = -y / k, vx1 = (W - x) / k, vy1 = (H - y) / k;
  lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, lijnCanvas.width, lijnCanvas.height);
  lctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y); lctx.lineJoin = 'round';
  const teken = (set, kl, w, enclaves) => {
    lctx.strokeStyle = kl;
    for (const l of set || []) if (l.x1 >= vx0 && l.x0 <= vx1 && l.y1 >= vy0 && l.y0 <= vy1) {
      const klein = enclaves && l.p[0][0] === l.p.at(-1)[0] && l.p[0][1] === l.p.at(-1)[1] && Math.max(l.x1 - l.x0, l.y1 - l.y0) * k < 16; // Baarle-Hertog
      lctx.lineWidth = (klein ? .5 : w) / k; lctx.stroke(lijnPad(l, n));
    }
  };
  if (dz) teken(grenzen.deel, css.deelgrens, .8);
  const dun = Math.min(1, .45 + k * .5); // op een klein scherm zouden de lijnen anders de vlakken opeten
  teken(grenzen.gem, S.modus === 'intercommunale' ? css.deelgrens : css.grens, dz ? 2.2 : 1.1 * dun);
  const zl = S.modus === 'zones' ? zoneLaag(S.zType) : null; // hier vormen de zones de dikke grenzen, niet de provincies
  teken(zl ? zl.grens : grenzen.prov, css.provgrens, (zl ? 2.6 : 2) * dun, true);
  if (zl && S.zone) teken(zoneRand(S.zone), css.provgrens, 4.5 * dun, true);
  lijnCanvas.dataset.deel = dz && grenzen.deel?.length ? '1' : '0';
}

function bouwKaart(geo) {
  topo = geo;
  const fc = n => geo.objects[n] ? topojson.feature(geo, geo.objects[n]).features.filter(f => f.geometry) : [];
  const G = fc('gemeenten'), D = fc('deelgemeenten'), P = fc('provincies'), B = fc('brussel');
  bron = { D };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const loop = c => typeof c[0] === 'number' ? (x0 = Math.min(x0, c[0]), x1 = Math.max(x1, c[0]), y0 = Math.min(y0, mercY(c[1])), y1 = Math.max(y1, mercY(c[1]))) : c.forEach(loop);
  G.forEach(f => loop(f.geometry.coordinates));
  sx = 1000 / (x1 - x0); ox = x0; oy = y0;
  bron.h = (y1 - y0) * sx;

  for (const f of G) {
    const r = ringen(f.geometry), e = f.properties;
    if (e.nieuweNaam) { const al = vandaag() >= e.nieuweNaamVanaf; f.properties = { ...e, naam: al ? e.nieuweNaam : e.naam, andereNaam: al ? e.naam : e.nieuweNaam, naamRegel: al ? `Tot ${datum(e.nieuweNaamVanaf)}: ${e.naam}` : `Heet vanaf ${datum(e.nieuweNaamVanaf)} ${e.nieuweNaam}` }; }
    gem.set(f.id, { slug: f.id, ...f.properties, f, r, bb: pad.bounds(f), lp: labelPunt(r), deel: [] });
  }
  for (const f of D) {
    const g = gem.get(f.properties.gemeente); if (!g) continue;
    const d = { id: f.id, ...f.properties, f, bb: pad.bounds(f) };
    deel.set(f.id, d); g.deel.push(d);
  }
  for (const g of gem.values()) g.deel.sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));

  defs = svg.append('defs');
  wereld = svg.append('g').attr('class', 'wereld');
  wereld.append('g').selectAll('path').data(B).join('path').attr('class', 'brussel').attr('d', pad);
  if (B[0]) brusselPunt = labelPunt(ringen(B[0].geometry));
  fills = wereld.append('g').attr('class', 'fills').selectAll('path').data([...gem.values()], g => g.slug).join('path')
    .attr('class', 'gem').attr('data-slug', g => g.slug).attr('d', g => pad(g.f));
  const { gemeenten, provincies } = geo.objects;
  grenzen.gem = lijnstukken(topojson.mesh(geo, gemeenten, (a, b) => a !== b));
  grenzen.prov = provincies ? lijnstukken(topojson.mesh(geo, provincies)) : [];
  markG = d3.select('#mark').append('g');
  for (const k of ['deelmark', 'hovermark', 'keuze-rand', 'keuze']) lagen[k] = markG.append('path').attr('class', 'lijn ' + k);

  // buurgemeenten, zodat naburige intercommunales een andere kleur krijgen
  const ids = geo.objects.gemeenten.geometries.map(g => g.id), nb = topojson.neighbors(geo.objects.gemeenten.geometries);
  ids.forEach((id, i) => { const g = gem.get(id); if (g) g.buren = nb[i].map(j => ids[j]); });
}

/* ---------- Zones ---------- */
const randen = new Map();
const zoneSleutel = (type, slug) => (zonesVan.get(type).get(slug) || []).join('|');
const zoneRand = id => { // omtrek van één zone
  if (!randen.has(id)) { const l = zoneById.get(id).ledenSet; randen.set(id, lijnstukken(topojson.mesh(topo, topo.objects.gemeenten, (a, b) => a === b ? l.has(a.id) : l.has(a.id) !== l.has(b.id)))); }
  return randen.get(id);
};
/** Kleuren, grenzen en labels van een type; pas berekend bij het eerste gebruik. */
const zoneLagen = new Map();
function zoneLaag(type) {
  if (zoneLagen.has(type)) return zoneLagen.get(type);
  const van = zonesVan.get(type), lijstZ = zones.filter(z => z.type === type), buur = new Map(lijstZ.map(z => [z.id, new Set()]));
  const koppelZ = (a, b) => { if (a !== b) { buur.get(a).add(b); buur.get(b).add(a); } };
  for (const g of gem.values()) for (const a of van.get(g.slug) || []) {
    van.get(g.slug).forEach(b => koppelZ(a, b));
    for (const n of lijst(g.buren)) (van.get(n) || []).forEach(b => koppelZ(a, b));
  }
  const laag = { kleuren: kleurGraaf(buur), grens: lijnstukken(topojson.mesh(topo, topo.objects.gemeenten, (a, b) => a === b || zoneSleutel(type, a.id) !== zoneSleutel(type, b.id))) };
  const woord = norm(zTypes.find(t => t.id === type).enkelvoud);
  laag.labels = lijstZ.map(z => {
    const m = topojson.merge(topo, topo.objects.gemeenten.geometries.filter(g => z.ledenSet.has(g.id)));
    z.bb = pad.bounds(m);
    const kort = woord && norm(z.naam).startsWith(woord + ' ') ? z.naam.slice(z.enkelvoudLengte).replace(/^[\s:,-]+/, '') || z.naam : z.naam;
    return { id: z.id, boven: z.bb[0][1], tekst: kort, lp: labelPunt(ringen(m)) };
  }).filter(l => l.lp).sort((a, b) => b.lp.b * b.lp.h - a.lp.b * a.lp.h);
  zoneLagen.set(type, laag); return laag;
}
/** DSATUR: buren krijgen nooit dezelfde kleur; eerst gespreid over 6 kleuren, met twee in reserve. */
function kleurGraaf(buur) {
  let uit;
  for (const [n, spreid] of [[6, true], [6, false], [8, false]]) {
    uit = new Map(); const tel = Array(n).fill(0), open = new Set(buur.keys()); let goed = true;
    while (open.size) {
      let v, bs = -1, bg = -1;
      for (const x of open) { const st = new Set([...buur.get(x)].map(b => uit.get(b)).filter(c => c !== undefined)).size, gr = buur.get(x).size; if (st > bs || (st === bs && gr > bg)) { v = x; bs = st; bg = gr; } }
      open.delete(v);
      const vrij = d3.range(n).filter(c => ![...buur.get(v)].some(b => uit.get(b) === c)); if (!vrij.length) goed = false;
      const c = !vrij.length ? 0 : spreid ? vrij.reduce((a, b) => tel[b] < tel[a] ? b : a) : vrij[0];
      uit.set(v, c); tel[c]++;
    }
    if (goed) break;
  }
  return uit;
}
/** Breek een zonenaam in twee ongeveer even lange regels. */
function tweeRegels(t) {
  const d = t.split(/(?<=[\s/-])/); let best = null, bm = Infinity;
  for (let i = 1; i < d.length; i++) { const a = d.slice(0, i).join('').trim(), b = d.slice(i).join('').trim(), m = Math.max(a.length, b.length); if (m < bm && b.length > 1 && !b.startsWith('-')) { bm = m; best = [a, b]; } }
  return best;
}
function toonZone(id, { vlieg = false } = {}) {
  const z = zoneById.get(id); if (!z) return;
  zetModus('zones'); S.zType = z.type; S.zone = id; zQuery = ''; ververs();
  if (vlieg && z.bb) { const [[a, b], [c, d]] = z.bb, m = Math.max(c - a, d - b) * .35; naarVlak([[a - m, b - m], [c + m, d + m]]); }
}

function deelLaag() { // pas opbouwen wanneer nodig
  if (deelKlaar) return; deelKlaar = true;
  grenzen.deel = bron.D.length ? lijnstukken(topojson.mesh(topo, topo.objects.deelgemeenten, (a, b) => a !== b)) : [];
  for (const d of deel.values()) { d.r = ringen(d.f.geometry); d.lp = labelPunt(d.r); }
}
const deelZichtbaar = () => S.deelAltijd || T.k >= DEEL_VANAF;
function deelOp(slug, x, y) {
  if (!deelZichtbaar()) return null;
  deelLaag();
  return gem.get(slug).deel.find(d => x >= d.bb[0][0] && x <= d.bb[1][0] && y >= d.bb[0][1] && y <= d.bb[1][1] && inPoly(d.r, x, y)) || null;
}

/* ---------- Kleuren, strepen en filter ---------- */
const patronen = new Map();
function vulling(ks) {
  if (S.modus === 'intercommunale' && !ks.length) return 'var(--land)';
  if (ks.length === 1) return ks[0] === 'onbekend' ? patroon(['onbekend']) : kleur(ks[0]);
  return patroon(ks);
}
function patroon(ks) {
  const cs = ks.map(kleur), id = cs.join('|');
  if (!patronen.has(id)) {
    const naam = 'pat' + patronen.size, onb = ks[0] === 'onbekend' && ks.length === 1, b = onb ? 6 : Math.max(5, 9 - ks.length);
    const w = onb ? b : b * ks.length;
    const p = defs.append('pattern').attr('id', naam).attr('patternUnits', 'userSpaceOnUse').attr('width', w).attr('height', w);
    if (onb) { p.append('rect').attr('width', w).attr('height', w).style('fill', 'var(--onbekend)'); p.append('rect').attr('width', 1.2).attr('height', w).style('fill', 'var(--onbekend-lijn)'); }
    else cs.forEach((c, i) => p.append('rect').attr('x', i * b).attr('width', b + .3).attr('height', w).style('fill', c));
    patronen.set(id, naam); schaalPatronen();
  }
  return `url(#${patronen.get(id)})`;
}
function schaalPatronen() { defs.selectAll('pattern').attr('patternTransform', `scale(${1 / T.k}) rotate(45)`); }
function kleurKaart() {
  patronen.clear(); defs.selectAll('pattern').remove();
  fills.each(function (g) {
    const ks = sleutels(g.slug);
    this.style.fill = vulling(ks);
    this.classList.toggle('dof', S.modus === 'zones' ? S.zone !== null && !ks.includes(S.zone) : S.filter.size > 0 && !ks.some(k => S.filter.has(k)));
  });
  tekenLabels();
}

/* ---------- Labels (canvas, schaalafhankelijk, zonder overlap) ---------- */
let css = {}, labelVraag = 0;
function leesKleuren() { const s = getComputedStyle(document.documentElement); for (const k of ['inkt', 'halo', 'zacht', 'grens', 'provgrens', 'deelgrens']) css[k] = s.getPropertyValue('--' + k).trim(); }
const breedtes = new Map();
function breedte(t, font) { const k = font + t; let w = breedtes.get(k); if (w === undefined) { ctx.font = font; w = ctx.measureText(t).width; breedtes.set(k, w); } return w; }
function tekenLabels() { if (!labelVraag) labelVraag = requestAnimationFrame(() => { labelVraag = 0; tekenGrenzen(); labels(); }); }
let volgorde = null;
function labels() {
  const { x: tx, y: ty, k } = T, fam = 'Overpass, "DIN Alternate", Bahnschrift, "Segoe UI", sans-serif';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const bezet = []; let n = 0, nd = 0;
  const vrij = b => { for (const c of bezet) if (b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1]) return false; bezet.push(b); return true; };
  const schrijf = (t, x, y, font, w, h, kl, sub) => {
    if (x + w / 2 < 0 || x - w / 2 > W || y < -h || y > H + h) return false;
    const sw = sub ? breedte(sub, SUB) : 0, m = Math.max(w, sw) / 2 + 3, hs = sub ? 12 : 0;
    let b = [x - m, y - h / 2 - 1, x + m, y + h / 2 + 1 + hs];
    if (!vrij(b)) { if (!sub) return false; sub = null; b = [x - w / 2 - 3, y - h / 2 - 1, x + w / 2 + 3, y + h / 2 + 1]; if (!vrij(b)) return false; }
    ctx.font = font; ctx.strokeStyle = css.halo; ctx.lineWidth = 3.5; ctx.strokeText(t, x, y); ctx.fillStyle = kl; ctx.fillText(t, x, y);
    if (sub) { ctx.font = SUB; ctx.lineWidth = 3; ctx.strokeText(sub, x, y + h / 2 + 5); ctx.fillText(sub, x, y + h / 2 + 5); }
    return true;
  };
  const SUB = `500 10.5px ${fam}`;
  if (brusselPunt && k > .5) { const f = `500 12px ${fam}`; schrijf('Brussel', brusselPunt.x * k + tx, brusselPunt.y * k + ty, f, breedte('Brussel', f), 12, css.zacht); }
  const zl = S.modus === 'zones' ? zoneLaag(S.zType) : null, zoneNamen = zl && k < 2.4; let nz = 0;
  if (zoneNamen) {
    const maat = Math.min(16, 11.5 + Math.max(0, Math.log2(Math.max(k, .5)) + 1) * 1.6), f = `700 ${maat.toFixed(1)}px ${fam}`, rh = maat * 1.08;
    const zl1 = S.zone ? [...zl.labels].sort((a, b) => (b.id === S.zone) - (a.id === S.zone)) : zl.labels;
    for (const l of zl1) {
      const x = l.lp.x * k + tx, ruim = l.lp.b * k * 1.05, eigen = l.id === S.zone; let y = l.lp.y * k + ty;
      if (x < 0 || x > W || y < 0 || y > H) continue;
      const twee = tweeRegels(l.tekst);
      for (const [regels, erboven] of [[[l.tekst]], [twee], [eigen && (twee || [l.tekst]), true]]) { // gekozen zone te klein: naam erboven
        if (!regels) continue;
        const w = Math.max(...regels.map(t => breedte(t, f))), h = regels.length * rh;
        if (erboven) y = l.boven * k + ty - h / 2 - 4; else if (w > ruim || h > l.lp.h * k * 1.1) continue;
        if (!vrij([x - w / 2 - 4, y - h / 2 - 2, x + w / 2 + 4, y + h / 2 + 2])) continue;
        ctx.font = f; ctx.strokeStyle = css.halo; ctx.lineWidth = 4; ctx.fillStyle = css.inkt;
        regels.forEach((t, i) => { const ry = y + (i - (regels.length - 1) / 2) * rh; ctx.strokeText(t, x, ry); ctx.fillText(t, x, ry); });
        nz++; break;
      }
    }
  }
  canvas.dataset.zones = nz;
  volgorde ||= [...gem.values()].filter(g => g.lp).sort((a, b) => (b.inwoners || 0) - (a.inwoners || 0) || b.lp.b - a.lp.b);
  const partijModus = ['burgemeester', 'coalitie', 'grootste'].includes(S.modus), dz = deelZichtbaar();
  const gekozen = gem.get(S.gemeente);
  for (const g of gekozen?.lp ? [gekozen, ...volgorde] : volgorde) {
    if (g === gekozen && n > 0) continue;
    if (zoneNamen && g !== gekozen) break; // van ver tonen we enkel zonenamen
    const inw = g.inwoners || 0, groot = inw > 70000, maat = Math.min(17, (groot ? 13 : 11) + Math.max(0, Math.log2(Math.max(k, .4))) * 1.1);
    const font = `${groot || g === gekozen || dz ? 700 : 600} ${maat.toFixed(1)}px ${fam}`, w = breedte(g.naam, font);
    if (g !== gekozen && w > g.lp.b * k * (groot ? 3 : 1.25)) continue;
    const sub = partijModus && k > 2 ? sleutels(g.slug).map(c => c === 'onbekend' ? 'niet bekend' : partij(c).kort || partij(c).naam).join(', ') : null;
    if (schrijf(g.naam, g.lp.x * k + tx, g.lp.y * k + ty, font, w, maat, css.inkt, sub)) n++;
  }
  if (dz && deelKlaar) {
    const f = `500 11.5px ${fam}`;
    for (const d of deel.values()) {
      if (!d.lp || d.naam === gem.get(d.gemeente).naam) continue;
      const w = breedte(d.naam, f); if (w > d.lp.b * k * 1.15) continue;
      if (schrijf(d.naam, d.lp.x * k + tx, d.lp.y * k + ty, f, w, 11, css.zacht)) nd++;
    }
  }
  canvas.dataset.gemeenten = n; canvas.dataset.deelgemeenten = nd;
}

/* ---------- Zoom ---------- */
const zoom = d3.zoom().scaleExtent([.2, 60]).on('zoom', ev => {
  T = ev.transform; wereld.attr('transform', T); markG.attr('transform', T);
  const dz = deelZichtbaar(); if (dz) deelLaag();
  verbergTip(); tekenLabels();
}).on('end', () => schaalPatronen());
const duur = ms => rustig.matches ? 0 : ms;
function vrijeRuimte(metDetail = S.gemeente !== null) {
  const m = smal.matches ? 14 : 28, r = { l: m, r: m, t: m, b: m + 12 };
  if (smal.matches) { r.t = 156; r.b = metDetail ? H * .5 + 12 : document.body.classList.contains('legende-open') ? $('legende').offsetHeight + 12 : 76; } else if (metDetail) r.r = $('detail').offsetWidth + 24;
  return r;
}
function naarVlak([[x0, y0], [x1, y1]], ms = 650, kMax = 14, ruim = vrijeRuimte()) {
  const b = Math.max(60, W - ruim.l - ruim.r), h = Math.max(60, H - ruim.t - ruim.b);
  const k = Math.min(kMax, b / (x1 - x0), h / (y1 - y0));
  const t = d3.zoomIdentity.translate(ruim.l + b / 2 - k * (x0 + x1) / 2, ruim.t + h / 2 - k * (y0 + y1) / 2).scale(k);
  const s = svg.interrupt(); (duur(ms) ? s.transition().duration(ms) : s).call(zoom.transform, t);
}
const heel = ms => naarVlak([[0, 0], [1000, bron.h]], ms, 14, vrijeRuimte(false));
function naarGemeente(g) { const [[a, b], [c, d]] = g.bb, m = Math.max(c - a, d - b) * .55; naarVlak([[a - m, b - m], [c + m, d + m]]); }
function houdInBeeld(g) { // klik op de kaart: enkel verschuiven als het paneel de gemeente bedekt
  const r = vrijeRuimte(), x = (g.bb[0][0] + g.bb[1][0]) / 2 * T.k + T.x, y = (g.bb[0][1] + g.bb[1][1]) / 2 * T.k + T.y;
  if (x > r.l && x < W - r.r && y > r.t && y < H - r.b) return;
  const dx = (r.l + W - r.r) / 2 - x, dy = (r.t + H - r.b) / 2 - y;
  const s = svg.interrupt(); (duur(400) ? s.transition().duration(400) : s).call(zoom.translateBy, dx / T.k, dy / T.k);
}
function meet() {
  const r = $('kaart').getBoundingClientRect(), eerst = !W; const oud = [W, H];
  W = r.width; H = r.height; dpr = Math.min(3, devicePixelRatio || 1);
  for (const c of [canvas, lijnCanvas]) { c.width = W * dpr; c.height = H * dpr; }
  d3.select('#mark').attr('width', W).attr('height', H);
  svg.attr('viewBox', null).attr('width', W).attr('height', H);
  K0 = Math.min(W / 1000, H / bron.h);
  zoom.extent([[0, 0], [W, H]]).scaleExtent([K0 * .5, Math.max(40, K0 * 60)]).translateExtent([[-600, -500], [1600, bron.h + 500]]);
  if (!eerst && (oud[0] !== W || oud[1] !== H)) svg.call(zoom.translateBy, (W - oud[0]) / 2 / T.k, (H - oud[1]) / 2 / T.k);
  tekenLabels();
}

/* ---------- Tooltip ---------- */
const tip = $('tip');
const verbergTip = () => { tip.hidden = true; };
const vlak = (s, extra = '') => `<i class="vlak ${s === 'onbekend' ? 'vlak-onb' : ''} ${extra}" style="--k:${kleur(s)}"></i>`;
function tipInhoud(g, d) {
  const ks = sleutels(g.slug), p = pol(g.slug); let r = '';
  if (S.modus === 'burgemeester') r = `${vlak(ks[0])}<span>${p?.burgemeester ? esc(p.burgemeester.naam) + ', ' : 'Burgemeester '}${ks[0] === 'onbekend' ? (p?.burgemeester ? 'partij niet bekend' : 'niet bekend') : esc(partij(ks[0]).naam)}</span>`;
  else if (S.modus === 'intercommunale') r = ks.length ? ks.slice(0, 6).map(k => `${vlak(k)}<span>${esc(naamVan(k))}</span>`).join('') : (S.ic.size ? '<span class="breed">Geen lid van de gekozen intercommunales</span>' : '');
  else if (ks[0] === 'onbekend') r = `${vlak('onbekend')}<span>Niet bekend</span>`;
  else r = ks.map(k => `${vlak(k)}<span>${esc(naamVan(k))}</span>`).join('');
  return `<strong>${esc(d ? d.naam : g.naam)}</strong>${d && d.naam !== g.naam ? `<small>deelgemeente van ${esc(g.naam)}</small>` : ''}${r ? `<div class="tip-rijen">${r}</div>` : ''}`;
}
function toonTip(ev, html) {
  tip.innerHTML = html; tip.hidden = false;
  const b = tip.getBoundingClientRect(), x = ev.clientX + 16, y = ev.clientY + 18;
  tip.style.transform = `translate(${Math.max(4, Math.min(x, innerWidth - b.width - 8))}px,${y + b.height > innerHeight - 8 ? ev.clientY - b.height - 12 : y}px)`;
}
function onderAanwijzer(ev) {
  const el = ev.target.closest?.('path.gem'); if (!el) return null;
  const g = gem.get(el.dataset.slug), [x, y] = T.invert(d3.pointer(ev, svg.node()));
  return { g, d: deelOp(g.slug, x, y) };
}
function markeer(o) { lagen.hovermark.attr('d', o ? pad((o.d || o.g).f) : null); }

/* ---------- Legende ---------- */
function telling() {
  const m = new Map(); for (const g of gem.values()) for (const k of sleutels(g.slug)) m.set(k, (m.get(k) || 0) + 1);
  return m;
}
const LEG_UITLEG = {
  burgemeester: 'Aantal gemeenten met een burgemeester van deze partij',
  coalitie: 'Aantal gemeenten waar de partij mee bestuurt. Strepen tonen alle coalitiepartijen.',
  grootste: 'Aantal gemeenten waar de lijst de meeste zetels heeft. Strepen betekenen een gelijke stand.',
  provincie: 'Aantal gemeenten per provincie',
};
function legende() {
  const doel = $('legende-inhoud');
  $('legende-greep-tekst').textContent = S.modus === 'intercommunale' ? (S.ic.size ? `Intercommunales (${S.ic.size} gekozen)` : 'Kies een intercommunale') : S.modus === 'zones' ? (S.zone ? zoneById.get(S.zone).naam : zTypes.find(t => t.id === S.zType).naam) : S.filter.size ? `Legende (${S.filter.size} gefilterd)` : 'Legende';
  if (S.modus === 'intercommunale') return icLijst(doel);
  if (S.modus === 'zones') return zoneLijst(doel);
  const t = telling();
  const ks = [...t.keys()].sort((a, b) => (a === 'onbekend') - (b === 'onbekend') || (S.modus === 'provincie' ? a.localeCompare(b, 'nl') : t.get(b) - t.get(a)));
  const max = Math.max(...t.values());
  doel.innerHTML = `<p class="uitleg">${LEG_UITLEG[S.modus]}</p>${!polOk && S.modus !== 'provincie' ? '<p class="let-op">De politieke gegevens konden niet geladen worden.</p>' : ''}
    <ul class="leg">${ks.map(k => `<li><button type="button" data-k="${esc(k)}" aria-pressed="${S.filter.has(k)}">${vlak(k)}<span class="leg-n">${esc(naamVan(k))}</span><span class="leg-t">${t.get(k)}</span><span class="leg-b" style="--b:${t.get(k) / max}"></span></button></li>`).join('')}</ul>
    ${S.filter.size ? '<button type="button" class="tekstknop" id="filter-wis">Alle gemeenten tonen</button>' : '<p class="uitleg">Klik op een rij om enkel die gemeenten te tonen.</p>'}`;
}
function legKlik(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'filter-wis') S.filter.clear();
  else if (b.dataset.k) S.filter.has(b.dataset.k) ? S.filter.delete(b.dataset.k) : S.filter.add(b.dataset.k);
  else if (b.dataset.alles) { const c = ics.filter(i => i.categorie === b.dataset.alles), aan = c.every(i => S.ic.has(i.id)); S.ic.clear(); if (!aan) c.forEach(i => kiesIc(i.id)); }
  else if (b.id === 'ic-wis') S.ic.clear();
  else if (b.id === 'zone-wis') S.zone = null;
  else if (b.dataset.zone) S.zone = S.zone === b.dataset.zone ? null : b.dataset.zone;
  else if (b.dataset.lid) return selecteer(b.dataset.lid, { focus: true });
  else return;
  const k = b.dataset.k, a = b.dataset.alles, z = b.dataset.zone;
  ververs();
  if (z && S.zone && (smal.matches || T.k > K0 * 1.8)) toonZone(z, { vlieg: true }); // op gsm of ingezoomd kan de zone anders te klein of buiten beeld zijn
  else if (b.id === 'zone-wis' && smal.matches) heel(400);
  (z ? doelKnop('zone', z) : b.id === 'zone-wis' ? $('zone-type') : k ? doelKnop('k', k) : a ? doelKnop('alles', a) : null)?.focus({ preventScroll: true });
}
const doelKnop = (attr, v) => [...$('legende-inhoud').querySelectorAll(`[data-${attr}]`)].find(b => b.dataset[attr] === v);

/* ---------- Intercommunales ---------- */
/** Kleur blijft vast zolang de keuze loopt; buren en overlappende werkingsgebieden krijgen een andere kleur. */
function kiesIc(id) {
  if (S.ic.has(id) || !icById.has(id)) return;
  const nu = icById.get(id), tel = Array(AANTAL_KLEUREN).fill(0), botst = Array(AANTAL_KLEUREN).fill(0);
  const rand = new Set(nu.ledenSet); for (const s of nu.ledenSet) lijst(gem.get(s)?.buren).forEach(b => rand.add(b));
  for (const [a, c] of S.ic) { tel[c]++; let n = 0; for (const s of icById.get(a).ledenSet) if (rand.has(s)) n++; botst[c] += n; }
  let best = 0; for (let c = 1; c < AANTAL_KLEUREN; c++) if (botst[c] < botst[best] || (botst[c] === botst[best] && tel[c] < tel[best])) best = c;
  if (tel.some(x => !x) && S.ic.size < AANTAL_KLEUREN) best = tel.indexOf(0);
  S.ic.set(id, best);
}
const icOpen = new Set();
function icLijst(doel) {
  if (!icOk || !ics.length) { doel.innerHTML = `<p class="let-op">${icOk ? 'Er zijn nog geen intercommunales opgenomen.' : 'De gegevens over intercommunales konden niet geladen worden.'}</p>`; return; }
  const n = new Map(); for (const id of S.ic.keys()) for (const s of icById.get(id).ledenSet) n.set(s, (n.get(s) || 0) + 1);
  const dubbel = [...n.values()].filter(x => x > 1).length;
  const groepen = Object.keys(CATS).map(c => [c, ics.filter(i => i.categorie === c)]).filter(g => g[1].length);
  if (!icOpen.size && !S.ic.size) icOpen.add(groepen[0][0]);
  const rol = doel.closest('.legende').scrollTop;
  doel.innerHTML = `<div class="ic-samen">${S.ic.size
      ? `<p><strong>${mv(n.size, 'gemeente', 'gemeenten')}</strong> in ${mv(S.ic.size, 'intercommunale', 'intercommunales')}${dubbel ? `, waarvan ${nl(dubbel)} in meer dan één (gestreept)` : ''}.</p><button type="button" class="tekstknop" id="ic-wis">Keuze wissen</button>`
      : '<p>Vink een of meer intercommunales aan om hun gemeenten te kleuren.</p>'}</div>` +
    groepen.map(([c, l]) => {
      const alles = l.every(i => S.ic.has(i.id)), sel = l.filter(i => S.ic.has(i.id)).length;
      return `<details class="ic-cat" data-cat="${c}" ${icOpen.has(c) || sel ? 'open' : ''}><summary>${CATS[c]}<span>${sel ? `${sel} van ${l.length}` : l.length}</span></summary>
      ${l.length > 1 ? `<button type="button" class="tekstknop" data-alles="${c}">${alles ? 'Niets tonen' : 'Alles in deze groep tonen'}</button>` : ''}
      <ul>${l.map(i => { const aan = S.ic.has(i.id), web = veiligeUrl(i.website); return `<li><label><input type="checkbox" data-ic="${esc(i.id)}" ${aan ? 'checked' : ''} ${aan ? `style="--k:var(--c${S.ic.get(i.id) + 1})"` : ''}><span class="ic-n">${esc(i.naam)}</span><span class="leg-t">${i.ledenSet.size}</span></label>${
        aan ? `<div class="ic-uitleg">${i.omschrijving && S.ic.size <= 3 ? `<p>${esc(i.omschrijving)}</p>` : ''}<p>${mv(i.ledenSet.size, 'lidgemeente', 'lidgemeenten')} op de kaart${i.buiten ? `, ${i.buiten} daarbuiten` : ''}</p>${i.volledig === false ? '<p class="let-op">Ledenlijst mogelijk onvolledig</p>' : ''}<p>${web ? `<a href="${esc(web)}" target="_blank" rel="noopener noreferrer">Website</a>` : ''} ${bronnen(i.bronnen)}</p></div>` : i.volledig === false ? '<div class="ic-uitleg"><p class="let-op">Ledenlijst mogelijk onvolledig</p></div>' : ''}</li>`; }).join('')}</ul></details>`;
    }).join('');
  doel.closest('.legende').scrollTop = rol;
}
const datum = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(d + 'T12:00').toLocaleDateString('nl-BE', { dateStyle: 'long' }) : d || '';
let zQuery = '';
function zoneLijst(doel) {
  const t = zTypes.find(x => x.id === S.zType), l = zones.filter(z => z.type === t.id), van = zonesVan.get(t.id);
  const dubbel = [...van.values()].filter(x => x.length > 1).length, zonder = gem.size - van.size, rol = doel.closest('.legende').scrollTop;
  doel.innerHTML = `<label class="zone-kies"><span>Soort zone</span><select id="zone-type">${zTypes.map(x => `<option value="${esc(x.id)}" ${x === t ? 'selected' : ''}>${esc(x.naam)}</option>`).join('')}</select></label>
    ${t.omschrijving ? `<p class="uitleg">${esc(t.omschrijving)}</p>` : ''}
    ${l.length > 12 ? `<input id="zone-zoek" class="zone-zoek" type="search" value="${esc(zQuery)}" placeholder="Filter op naam, code of gemeente" aria-label="Filter de lijst op naam, code of gemeente" autocomplete="off">` : ''}
    ${S.zone ? '<button type="button" class="tekstknop" id="zone-wis">Alle zones tonen</button>' : ''}
    <ul class="leg zone-leg">${l.map(z => { const aan = S.zone === z.id, web = veiligeUrl(z.website); return `<li data-rij="${esc(z.id)}"><button type="button" data-zone="${esc(z.id)}" aria-pressed="${aan}">${vlak(z.id)}<span class="leg-n">${esc(z.naam)}${z.code && !norm(z.naam).includes(norm(z.code)) ? ` <small>${esc(z.code)}</small>` : ''}</span><span class="leg-t">${z.ledenSet.size}</span></button>${
      aan ? `<div class="ic-uitleg">${z.omschrijving ? `<p>${esc(z.omschrijving)}</p>` : ''}<p>${mv(z.ledenSet.size, 'gemeente', 'gemeenten')} op de kaart${z.buiten ? `, ${z.buiten} daarbuiten` : ''}</p>${z.volledig === false ? '<p class="let-op">Ledenlijst mogelijk onvolledig</p>' : ''}
        <ul class="knoplijst">${[...z.ledenSet].map(s => gem.get(s)).sort((a, b) => a.naam.localeCompare(b.naam, 'nl')).map(g => `<li><button type="button" data-lid="${esc(g.slug)}">${esc(g.naam)}</button></li>`).join('')}</ul>
        ${web ? `<p><a href="${esc(web)}" target="_blank" rel="noopener noreferrer">Website</a></p>` : ''}${bronnen(z.bronnen) ? `<p>Bronnen: ${bronnen(z.bronnen)}</p>` : ''}</div>` : z.volledig === false ? '<div class="ic-uitleg"><p class="let-op">Ledenlijst mogelijk onvolledig</p></div>' : ''}</li>`; }).join('')}</ul>
    <p class="uitleg" id="zone-leeg" hidden>Geen zone gevonden met die naam, code of gemeente.</p>
    ${zonder ? `<p class="zone-zonder">${vlak('onbekend')}<span>${mv(zonder, 'gemeente', 'gemeenten')} zonder bekende zone</span></p>` : ''}${dubbel ? `<p class="uitleg">${mv(dubbel, 'gemeente ligt', 'gemeenten liggen')} in meer dan één zone (gestreept).</p>` : ''}`;
  filterZones(); doel.closest('.legende').scrollTop = rol;
}
function filterZones() {
  const q = norm(zQuery); let n = 0;
  $('legende-inhoud').querySelectorAll('[data-rij]').forEach(li => { const z = zoneById.get(li.dataset.rij), toon = !q || z.zoekTekst.includes(q) || S.zone === z.id; li.hidden = !toon; if (toon) n++; });
  $('zone-leeg').hidden = n > 0;
}
function bronnen(b) {
  const l = lijst(b).map(veiligeUrl).filter(Boolean); if (!l.length) return '';
  return uniek(l).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a>`).join(', ');
}

/* ---------- Detailpaneel ---------- */
const chip = (c, tekst, extra = '', partners = []) => { const p = partij(c), v = partners.length > 1 ? `<i class="kartel" aria-hidden="true">${partners.map(x => `<i style="background:${esc(partij(x).kleur)}"></i>`).join('')}</i>` : ''; return `<span class="chip" style="background:${esc(p.kleur)};color:${esc(p.tekst)}">${v}${esc(tekst)}${extra}</span>`; };
/** Partijnaam naast de lijstnaam, enkel als die iets toevoegt. */
const metPartij = (l, c) => { const p = c && partijen[c]; if (!p) return l || null; if (!l) return p.naam; const n = norm(l); return norm(p.naam).includes(n) || n.includes(norm(p.kort)) || (c === 'openvld' && n.includes('open vld')) || n.startsWith('onafhankelijk') ? l : `${l} (${c === 'onbekend' ? 'partij niet bekend' : c === 'lokaal' || c === 'teamfr' ? p.naam.toLowerCase() : p.kort || p.naam})`; };

function raadModel(p) {
  const co = lijst(p?.coalitie), zijn = new Set(co.map(c => norm(c.lijst)));
  let z = lijst(p?.raad?.zetels).filter(x => x.zetels > 0);
  const namen = new Set(z.map(x => norm(x.lijst))), alleGevonden = co.length > 0 && co.every(c => namen.has(norm(c.lijst)));
  z = z.map(x => ({ ...x, partij: code(x.partij), in: x.inCoalitie ?? (zijn.has(norm(x.lijst)) ? true : alleGevonden ? false : null) }));
  const g = v => v === true ? 0 : v === null ? 1 : 2;
  z.sort((a, b) => g(a.in) - g(b.in) || (g(a.in) === 2 ? a.zetels - b.zetels : b.zetels - a.zetels));
  const som = d3.sum(z, x => x.zetels), totaal = Math.max(p?.raad?.totaal || 0, som) || null;
  const inC = z.filter(x => x.in), bekend = inC.length > 0 && !z.some(x => x.in === null) && som === totaal;
  return { z, som, totaal, rest: totaal ? totaal - som : 0, coZetels: bekend ? d3.sum(inC, x => x.zetels) : null, nodig: totaal ? Math.floor(totaal / 2) + 1 : null };
}
function halfrond(m) {
  const n = m.totaal, rijen = n <= 9 ? 1 : n <= 21 ? 2 : n <= 33 ? 3 : n <= 45 ? 4 : 5, R = 150, r0 = rijen === 1 ? 105 : rijen === 2 ? 95 : rijen === 3 ? 82 : 66;
  const stralen = d3.range(rijen).map(i => rijen === 1 ? 120 : r0 + (R - 14 - r0) * i / (rijen - 1)), tot = d3.sum(stralen);
  const aant = stralen.map(r => Math.floor(n * r / tot)); let over = n - d3.sum(aant); for (let i = rijen - 1; over > 0; i = (i - 1 + rijen) % rijen) { aant[i]++; over--; }
  const pt = [];
  stralen.forEach((r, i) => { for (let j = 0; j < aant[i]; j++) { const h = aant[i] === 1 ? Math.PI / 2 : Math.PI * j / (aant[i] - 1); pt.push({ h, r, x: -r * Math.cos(h), y: -r * Math.sin(h) }); } });
  pt.sort((a, b) => a.h - b.h || b.r - a.r);
  let rad = 13; for (let i = 0; i < pt.length; i++) for (let j = i + 1; j < pt.length; j++) rad = Math.min(rad, Math.hypot(pt[i].x - pt[j].x, pt[i].y - pt[j].y) / 2 - .9);
  const st = m.z.flatMap(z => Array(z.zetels).fill(z)).concat(Array(m.rest).fill(null));
  const zin = m.z.map(z => `${z.lijst || partij(z.partij).naam} ${z.zetels}`).join(', ');
  return `<svg class="halfrond" viewBox="-154 -152 308 168" role="img" aria-label="Zetelverdeling: ${esc(zin)}${m.rest ? `, niet toegewezen ${m.rest}` : ''}">${pt.map((p, i) => {
    const z = st[i], k = z ? partij(z.partij).kleur : null, c = !z ? 'zetel-leeg' : z.in === false ? 'zetel-op' : 'zetel-co';
    return `<circle class="${c}" data-lijst="${z ? m.z.indexOf(z) : ''}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(c === 'zetel-co' ? rad : rad - 1.4).toFixed(1)}"${k ? ` style="--k:${esc(k)}"` : ''}><title>${z ? esc(`${metPartij(z.lijst, z.partij === 'onbekend' ? null : z.partij) || 'Lijst niet bekend'}: ${mv(z.zetels, 'zetel', 'zetels')}`) : 'Niet bekend'}</title></circle>`;
  }).join('')}<text class="hr-g" y="-22">${n}</text><text class="hr-k" y="-2">zetels</text></svg>`;
}
function ledenBlok(p, m) {
  const leden = lijst(p?.raad?.leden);
  if (!leden.length) return `<p class="regel">Raadsleden: ${NB}</p>`;
  const g = new Map(m.z.map(z => [norm(z.lijst), { naam: z.lijst, partij: z.partij, zetels: z.zetels, leden: [] }]));
  for (const l of leden) { const k = norm(l.lijst); if (!g.has(k)) g.set(k, { naam: l.lijst, partij: l.lijst ? code(l.partij) : 'onbekend', leden: [] }); g.get(k).leden.push(l); }
  return `<div class="leden">${[...g.values()].filter(x => x.leden.length).map(x => `<details><summary><i class="vlak" style="--k:${esc(partij(x.partij).kleur)}"></i><span>${esc(x.naam || 'Lijst niet bekend')}</span><span class="leg-t">${x.leden.length}${x.zetels && x.zetels !== x.leden.length ? ` van ${x.zetels}` : ''}</span></summary><ul>${x.leden.map(l => `<li>${esc(l.naam)}${!x.naam && l.partij && partijen[l.partij] ? `, ${esc(partij(l.partij).naam)}` : ''}</li>`).join('')}</ul></details>`).join('')}</div>`;
}
function detail() {
  const el = $('detail'), doel = $('detail-inhoud'), g = gem.get(S.gemeente);
  document.body.classList.toggle('met-detail', !!g); el.hidden = !g;
  if (!g) { doel.innerHTML = ''; return; }
  const d = S.deel && deel.get(S.deel), p = pol(g.slug), m = raadModel(p), b = p?.burgemeester, sch = lijst(p?.schepenen), co = lijst(p?.coalitie);
  const zetelsVan = c => m.z.find(z => norm(z.lijst) === norm(c.lijst))?.zetels;
  const anderBord = d && d.naam !== g.naam;
  const mijnIc = icVan(g.slug), web = bronnen(p?.bronnen);
  doel.innerHTML = `
  <div class="bord-rij"><div class="bord"><h2>${esc(anderBord ? d.naam : g.naam)}</h2>${anderBord ? `<p>${esc(g.naam)}</p>` : ''}</div>
    <button type="button" class="kruis" data-actie="sluit" aria-label="Paneel sluiten">&times;</button></div>
  ${anderBord ? `<p class="regel">Deelgemeente van ${esc(g.naam)}. <button type="button" class="tekstknop" data-actie="geheel">Toon heel ${esc(g.naam)}</button></p>` : ''}
  ${g.naamRegel ? `<p class="regel naamregel">${esc(g.naamRegel)}</p>` : ''}
  <dl class="feiten"><div><dt>Provincie</dt><dd>${g.provincie ? esc(g.provincie) : NB}</dd></div><div><dt>Arrondissement</dt><dd>${g.arrondissement ? esc(g.arrondissement) : NB}</dd></div><div><dt>Inwoners</dt><dd>${g.inwoners ? nl(g.inwoners) : NB}</dd></div></dl>

  <section><h3>Burgemeester</h3>${b ? `<p class="burg">${esc(b.naam)}</p><p>${b.partij && partijen[b.partij] ? chip(b.partij, metPartij(b.lijst, b.partij)) : b.lijst ? `${chip('onbekend', b.lijst)} <span class="nb">partij niet bekend</span>` : `Partij ${NB}`}</p>` : `<p>${NB}</p>`}</section>

  <section><h3>Coalitie</h3>${co.length ? `<p class="chips">${co.map(c => { const z = zetelsVan(c); return chip(code(c.partij), metPartij(c.lijst, c.partij) || 'niet bekend', z ? ` <b>${z}</b>` : '', lijst(c.partners).map(code)); }).join('')}</p>` : `<p>${NB}</p>`}
  ${m.coZetels !== null ? `<div class="meerderheid" role="img" aria-label="Coalitie heeft ${m.coZetels} van ${m.totaal} zetels"><div class="mh-balk">${m.z.filter(z => z.in).map(z => `<i style="width:${z.zetels / m.totaal * 100}%;background:${esc(partij(z.partij).kleur)}"></i>`).join('')}<b style="left:${m.nodig / m.totaal * 100}%"></b></div></div><p class="regel">${m.coZetels} van ${m.totaal} zetels, meerderheid vanaf ${m.nodig}</p>` : ''}</section>

  <section><h3>Gemeenteraad</h3>${m.z.length ? `${halfrond(m)}
    <p class="hr-sleutel">${m.z.some(z => z.in !== null) ? '<span><i class="stip vol"></i>coalitie</span><span><i class="stip"></i>oppositie</span>' : `<span>Verdeling meerderheid en oppositie ${NB}</span>`}${m.rest ? `<span>${mv(m.rest, 'zetel', 'zetels')} niet toegewezen</span>` : ''}</p>` : `<p class="regel">${m.totaal ? `${m.totaal} zetels, verdeling` : 'Zetelverdeling'} ${NB}</p>`}
    ${m.z.length ? `<ul class="zetels">${m.z.map((z, i) => `<li data-lijst="${i}"><i class="stip ${z.in === false ? '' : 'vol'}" style="--k:${esc(partij(z.partij).kleur)}"></i><span>${esc(metPartij(z.lijst, z.partij === 'onbekend' ? null : z.partij) || 'niet bekend')}</span><b>${z.zetels}</b></li>`).join('')}</ul>` : ''}
    <h4>Raadsleden</h4>${ledenBlok(p, m)}</section>

  <section><h3>Schepencollege</h3>${sch.length ? `<ul class="schepenen">${sch.map(s => `<li><i class="vlak" style="--k:${esc(partij(code(s.partij)).kleur)}"></i><div><strong>${esc(s.naam)}</strong> <span class="zacht">${esc(metPartij(s.lijst, s.partij) || 'partij niet bekend')}</span><p>${s.bevoegdheden ? esc(s.bevoegdheden) : `<span class="nb">Bevoegdheden niet bekend</span>`}</p></div></li>`).join('')}</ul>` : `<p>${NB}</p>`}</section>

  <section><h3>Deelgemeenten</h3>${g.deel.length ? `<ul class="knoplijst">${g.deel.map(x => `<li><button type="button" data-deel="${esc(x.id)}" aria-pressed="${S.deel === x.id}">${esc(x.naam)}</button></li>`).join('')}</ul>` : '<p class="regel">Geen deelgemeenten in de kaartgegevens.</p>'}</section>

  ${fusies ? `<section class="fusie-weg"><h3>Fusiegeschiedenis</h3>${window.Fusies.geschiedenis(S.deel || g.slug)}</section>` : ''}

  <section><h3>Intercommunales</h3>${!icOk ? `<p>${NB}</p>` : mijnIc.length ? `<ul class="ic-van">${mijnIc.map(i => `<li><button type="button" data-ictoon="${esc(i.id)}"><span>${esc(i.naam)}</span><small>${esc(CATS[i.categorie] || i.categorie)}</small></button></li>`).join('')}</ul>` : '<p class="regel">Geen gevonden in onze lijst.</p>'}</section>

  ${zTypes.length ? `<section><h3>Zones</h3><dl class="zones-van">${zTypes.map(t => { const l = zonesVan.get(t.id).get(g.slug); return `<div><dt>${esc(t.enkelvoud)}</dt><dd>${l ? l.map(id => `<button type="button" class="tekstknop" data-zonetoon="${esc(id)}">${esc(zoneById.get(id).naam)}</button>`).join('') : NB}</dd></div>`; }).join('')}</dl></section>` : ''}

  ${p?.opmerking ? `<section><h3>Opmerking</h3><p>${esc(p.opmerking)}</p></section>` : ''}
  <section class="bronnen"><h3>Bronnen</h3><p>${web || NB}</p></section>`;
}
function selecteer(slug, { deelId = null, vlieg = false, focus = false } = {}) {
  if (slug && !gem.has(slug)) return;
  const nieuw = slug !== S.gemeente; S.gemeente = slug; S.deel = deelId && deel.get(deelId)?.gemeente === slug ? deelId : null;
  const g = gem.get(slug), d = deel.get(S.deel);
  detail(); if (nieuw) { $('detail-inhoud').scrollTop = 0; document.body.classList.remove('detail-vol'); }
  lagen.keuze.attr('d', g ? pad(g.f) : null); lagen['keuze-rand'].attr('d', g ? pad(g.f) : null);
  lagen.deelmark.attr('d', d ? pad(d.f) : null);
  if (g) { if (vlieg) naarGemeente(g); else houdInBeeld(g); $('aankondiging').textContent = `${d && d.naam !== g.naam ? d.naam + ', ' : ''}${g.naam} gekozen`; }
  if (focus && g) $('detail-inhoud').focus({ preventScroll: true });
  tekenLabels(); schrijfHash();
}

/* ---------- Zoeken ---------- */
let index = [], treffers = [], actief = -1;
function bouwIndex() {
  for (const g of gem.values()) index.push({ t: 0, label: g.naam, sub: 'gemeente', slug: g.slug });
  for (const g of gem.values()) if (g.andereNaam) index.push({ t: 0, label: g.andereNaam, sub: `andere naam van ${g.naam}`, slug: g.slug });
  for (const d of deel.values()) { const g = gem.get(d.gemeente); if (d.naam !== g.naam) index.push({ t: 1, label: d.naam, sub: `deelgemeente van ${g.naam}`, slug: g.slug, deel: d.id }); }
  for (const g of gem.values()) { const b = pol(g.slug)?.burgemeester; if (b?.naam) index.push({ t: 2, label: b.naam, sub: `burgemeester van ${g.naam}`, slug: g.slug }); }
  for (const i of ics) index.push({ t: 3, label: i.naam, sub: `intercommunale, ${CATS[i.categorie].toLowerCase()}`, ic: i.id });
  for (const z of zones) index.push({ t: 4, label: z.naam, extra: z.code, sub: `${zTypes.find(t => t.id === z.type).enkelvoud}${z.code ? ', ' + z.code : ''}`, zone: z.id });
  index.forEach(i => { i.n = norm(i.label + (i.extra ? ' ' + i.extra : '')); });
}
function zoek() {
  const inp = $('zoek'), q = norm(inp.value), ul = $('zoek-lijst'); $('zoek-wis').hidden = !inp.value;
  treffers = !q ? [] : index.map(i => { const p = i.n.indexOf(q); return p < 0 ? null : { i, s: (i.n === q ? 0 : p === 0 ? 10 : i.n[p - 1] === ' ' ? 20 : 30) + i.t }; }).filter(Boolean)
    .sort((a, b) => a.s - b.s || a.i.label.localeCompare(b.i.label, 'nl')).slice(0, 9).map(x => x.i);
  actief = treffers.length ? 0 : -1;
  ul.hidden = !q; inp.setAttribute('aria-expanded', String(!!q));
  ul.innerHTML = treffers.length ? treffers.map((t, i) => `<li role="option" id="z${i}" data-i="${i}"><span>${esc(t.label)}</span><small>${esc(t.sub)}</small></li>`).join('') : q ? '<li class="leeg" role="option" aria-disabled="true">Niets gevonden. Controleer de spelling of zoek op de naam van een gemeente.</li>' : '';
  markeerTreffer();
}
function markeerTreffer() {
  [...$('zoek-lijst').querySelectorAll('[data-i]')].forEach((li, i) => { li.setAttribute('aria-selected', String(i === actief)); if (i === actief) li.scrollIntoView({ block: 'nearest' }); });
  actief >= 0 ? $('zoek').setAttribute('aria-activedescendant', 'z' + actief) : $('zoek').removeAttribute('aria-activedescendant');
}
function sluitZoek() { $('zoek-lijst').hidden = true; $('zoek').setAttribute('aria-expanded', 'false'); }
function kiesTreffer(i) { const t = treffers[i]; if (!t) return; $('zoek').value = t.label; $('zoek-wis').hidden = false; sluitZoek();
  if (t.zone || t.ic) {
    if (S.gemeente) selecteer(null);
    document.body.classList.contains('legende-open') || legendeOpen(true, false);
    if (t.zone) toonZone(t.zone, { vlieg: true }); else { zetModus('intercommunale'); S.ic.clear(); kiesIc(t.ic); icOpen.clear(); ververs(); heel(500); }
    const el = t.zone ? doelKnop('zone', t.zone) : doelKnop('ic', t.ic); el?.focus({ preventScroll: true }); el?.closest('li').scrollIntoView({ block: smal.matches ? 'center' : 'nearest' });
    return;
  }
  selecteer(t.slug, { deelId: t.deel, vlieg: true, focus: true }); }

/* ---------- Tabel en info ---------- */
let sorteer = { k: 'naam', op: 1 };
function tabel() {
  const rij = [...gem.values()].map(g => { const p = pol(g.slug); return { g, naam: g.naam, provincie: g.provincie || '', inwoners: g.inwoners ?? -1, burgemeester: p?.burgemeester?.naam || '', partij: p?.burgemeester ? (metPartij(p.burgemeester.lijst, p.burgemeester.partij) || '') : '', coalitie: lijst(p?.coalitie).map(c => c.lijst || partij(c.partij).naam).join(', ') }; });
  const { k, op } = sorteer;
  rij.sort((a, b) => (a[k] === '' || a[k] === -1) - (b[k] === '' || b[k] === -1) || op * (typeof a[k] === 'number' ? a[k] - b[k] : a[k].localeCompare(b[k], 'nl')) || a.naam.localeCompare(b.naam, 'nl'));
  const kol = [['naam', 'Gemeente'], ['provincie', 'Provincie'], ['inwoners', 'Inwoners'], ['burgemeester', 'Burgemeester'], ['partij', 'Partij'], ['coalitie', 'Coalitie']];
  $('tabel-rol').innerHTML = `<table><thead><tr>${kol.map(([c, n]) => `<th scope="col" ${c === k ? `aria-sort="${op > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${c}">${n}</button></th>`).join('')}</tr></thead><tbody>${rij.map(r => `<tr><th scope="row"><button type="button" class="tekstknop" data-ga="${esc(r.g.slug)}">${esc(r.naam)}</button></th>${['provincie', 'inwoners', 'burgemeester', 'partij', 'coalitie'].map(c => `<td${c === 'inwoners' ? ' class="num"' : ''}>${r[c] === '' || r[c] === -1 ? NB : c === 'inwoners' ? nl(r[c]) : esc(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function infoZone(t) {
  const l = zones.filter(z => z.type === t.id), onv = l.filter(z => z.volledig === false).length, hosts = new Map();
  for (const u of l.flatMap(z => lijst(z.bronnen)).map(veiligeUrl).filter(Boolean)) { const h = new URL(u).hostname; if (!hosts.has(h)) hosts.set(h, u); }
  const top = [...hosts.values()];
  return `<li>${esc(t.naam)}: ${mv(l.length, 'zone', 'zones')}, ${zonesVan.get(t.id).size} van ${gem.size} gemeenten${onv ? `, ${onv} met een mogelijk onvolledige ledenlijst` : ''}${t.bijgewerkt ? `, bijgewerkt op ${esc(datum(t.bijgewerkt))}` : ''}. Bron: ${top.length ? bronnen(top.slice(0, 4)) + (top.length > 4 ? ' en andere, vermeld bij elke zone' : '') : NB}</li>`;
}
function info() {
  const n = [...gem.keys()], heeft = f => n.filter(s => pol(s) && f(pol(s))).length;
  $('info').innerHTML = `<p>De kaart toont ${gem.size} Vlaamse gemeenten en ${nl(deel.size)} deelgemeenten, met hun bestuur in de periode 2025-2030. Onder "Fusies" zie je hoe de gemeenten sinds 1961 zijn samengevoegd. Brussel staat er enkel als oriëntatie op.</p>
  <h3>Hoe volledig zijn de gegevens?</h3><ul><li>Burgemeester: ${heeft(p => p.burgemeester)} van ${gem.size} gemeenten</li><li>Coalitie: ${heeft(p => lijst(p.coalitie).length)} van ${gem.size}</li><li>Zetelverdeling: ${heeft(p => lijst(p.raad?.zetels).length)} van ${gem.size}</li><li>Schepenen: ${heeft(p => lijst(p.schepenen).length)} van ${gem.size}</li><li>Intercommunales: ${ics.length}</li></ul>${zTypes.length ? `<h3>Zones</h3><ul>${zTypes.map(infoZone).join('')}</ul>` : ''}
  <p>Wat we niet in een bron vonden, staat er als "niet bekend". Een ontbrekende intercommunale betekent dus niet dat een gemeente geen lid is. De bronnen staan onderaan bij elke gemeente.${meta.bijgewerkt ? ` Politieke gegevens bijgewerkt op ${esc(new Date(meta.bijgewerkt + 'T12:00').toLocaleDateString('nl-BE', { dateStyle: 'long' }))}.` : ''}</p>
  <h3>Kleuren</h3><p>De kleuren sluiten aan bij de huiskleuren van de partijen. Vlaams Belang en PVDA zijn donkerder gemaakt om ze van N-VA en Vooruit te onderscheiden. Een lokale lijst is grijsblauw, een onbekende partij lichtgrijs met streepjes. Open Vld heet sinds januari 2026 Anders; lokale afdelingen gebruiken soms nog de oude naam.</p>
  <h3>Bronvermelding</h3><p>Grenzen &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-bijdragers</a>, via <a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps</a>, onder de <a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noopener">Open Database License (ODbL)</a>. Vereenvoudigd voor weergave, dus niet bruikbaar voor juridische grensbepaling.</p>
  <p>Gemaakt met D3 en TopoJSON (ISC) en het lettertype Overpass (OFL).</p>
  <h3>Toetsen op de kaart</h3><p>Pijltjes verschuiven, + en &minus; zoomen, 0 toont heel Vlaanderen, Escape sluit het paneel.</p>`;
}

/* ---------- Toestand, hash, thema ---------- */
function ververs() { legende(); kleurKaart(); schrijfHash(); }
function zetModus(m) {
  if (!MODI.some(x => x[0] === m)) return;
  if (m !== S.modus) S.filter.clear();
  S.modus = m; const r = document.querySelector(`#modi input[value="${m}"]`); if (r) r.checked = true;
  document.body.dataset.modus = m;
}
function legendeOpen(o, pas = true) { // op gsm: hou de kaart boven het blad zichtbaar
  document.body.classList.toggle('legende-open', o); $('legende-greep').setAttribute('aria-expanded', String(o));
  if (pas && smal.matches && T.k < K0 * 1.3) heel(300);
}
let eigenHash = null, fusies = false; // fusies: is de tijdlijn beschikbaar?
const inFusies = () => document.body.classList.contains('toont-fusies');
function toonFusies(plek, jaar) { if (!fusies) return; verbergTip(); markeer(null); window.Fusies.open(plek, jaar); }
function toonBesturen(slug, deelId) {
  window.Fusies.sluit(); if (slug) selecteer(slug, { deelId, vlieg: true }); eigenHash = null; schrijfHash();
  document.querySelector('.kop [aria-pressed=true]').focus({ preventScroll: true });
}
function schrijfHash() {
  if (inFusies()) return;
  const q = new URLSearchParams(); if (S.gemeente) q.set('gemeente', S.gemeente); if (S.deel) q.set('deel', S.deel.split('/')[1]); q.set('modus', S.modus); if (S.modus === 'intercommunale' && S.ic.size) q.set('ic', [...S.ic.keys()].join(',')); if (S.modus === 'zones') { q.set('type', S.zType); if (S.zone) q.set('zone', S.zone); }
  const h = '#' + q; if (h === eigenHash) return; eigenHash = h; try { history.replaceState(null, '', h); } catch { /* ingebed document */ }
}
function leesHash(eerste) {
  if (!eerste && location.hash === eigenHash) return;
  const f = /^#fusies(?:-(\w+))?$/.exec(location.hash);
  if (f && fusies) { if (eerste) { legende(); kleurKaart(); } toonFusies(window.Fusies.gekozen()?.id, f[1]); return; }
  if (fusies && inFusies()) window.Fusies.sluit();
  const q = new URLSearchParams(location.hash.slice(1));
  zetModus(q.get('modus') || S.modus); S.ic.clear(); (q.get('ic') || '').split(',').filter(Boolean).forEach(kiesIc);
  if (zTypes.length) { const z = zoneById.get(q.get('zone')), ty = z ? z.type : q.get('type'); S.zone = z ? z.id : null; if (zTypes.some(t => t.id === ty)) S.zType = ty; }
  legende(); kleurKaart();
  const kaal = decodeURIComponent(location.hash.slice(1)), s = q.get('gemeente') || (gem.has(kaal) ? kaal : null); if (gem.has(s)) selecteer(s, { deelId: `${s}/${q.get('deel')}`, vlieg: true }); else selecteer(null);
}
const donker = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function themaKlaar() { $('knop-thema').textContent = donker() ? 'Licht' : 'Donker'; $('knop-thema').setAttribute('aria-label', donker() ? 'Licht thema' : 'Donker thema'); leesKleuren(); if (fills) tekenLabels(); }

/* ---------- Gebeurtenissen ---------- */
function koppel() {
  svg.call(zoom).on('dblclick.zoom', null);
  const n = svg.node(); let muis = false, sleept = false;
  n.addEventListener('pointerdown', e => { muis = e.pointerType === 'mouse'; sleept = true; verbergTip(); });
  addEventListener('pointerup', () => { sleept = false; });
  n.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || (sleept && e.buttons)) return;
    const o = onderAanwijzer(e); markeer(o); o ? toonTip(e, tipInhoud(o.g, o.d)) : verbergTip();
  });
  n.addEventListener('pointerleave', () => { verbergTip(); markeer(null); });
  n.addEventListener('click', e => { if (e.defaultPrevented) return; const o = onderAanwijzer(e); if (o) selecteer(o.g.slug, { deelId: o.d?.id }); else if (S.gemeente) selecteer(null); });
  n.addEventListener('dblclick', e => { svg.transition().duration(duur(250)).call(zoom.scaleBy, 2, d3.pointer(e, n)); });
  const stap = f => svg.transition().duration(duur(250)).call(zoom.scaleBy, f);
  $('zoom-in').onclick = () => stap(1.7); $('zoom-uit').onclick = () => stap(1 / 1.7); $('zoom-reset').onclick = () => heel(500);
  n.addEventListener('keydown', e => {
    const v = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] }[e.key];
    if (v) svg.call(zoom.translateBy, v[0] / T.k, v[1] / T.k); else if (e.key === '+' || e.key === '=') stap(1.5); else if (e.key === '-') stap(1 / 1.5); else if (e.key === '0') heel(400); else return;
    e.preventDefault();
  });
  $('deel-knop').onclick = e => { S.deelAltijd = !S.deelAltijd; e.currentTarget.setAttribute('aria-pressed', String(S.deelAltijd)); if (deelZichtbaar()) deelLaag(); tekenLabels(); };

  $('modi').addEventListener('change', e => { zetModus(e.target.value); ververs(); if (smal.matches && ['intercommunale', 'zones'].includes(e.target.value)) legendeOpen(true); });
  const li = $('legende-inhoud'); li.addEventListener('click', legKlik);
  li.addEventListener('input', e => { if (e.target.id === 'zone-zoek') { zQuery = e.target.value; filterZones(); } });
  li.addEventListener('change', e => { if (e.target.id === 'zone-type') { S.zType = e.target.value; S.zone = null; zQuery = ''; ververs(); $('zone-type').focus(); return; } const id = e.target.dataset.ic; if (!id) return; e.target.checked ? kiesIc(id) : S.ic.delete(id); icOpen.add(icById.get(id).categorie); ververs(); doelKnop('ic', id)?.focus({ preventScroll: true }); });
  li.addEventListener('toggle', e => { const c = e.target.dataset.cat; if (c) e.target.open ? icOpen.add(c) : icOpen.delete(c); }, true);
  $('legende-greep').onclick = () => legendeOpen(!document.body.classList.contains('legende-open'));

  const di = $('detail-inhoud');
  di.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jaar) toonFusies(S.deel || S.gemeente, b.dataset.jaar);
    else if (b.dataset.actie === 'sluit') { selecteer(null); $('svg').focus({ preventScroll: true }); }
    else if (b.dataset.actie === 'geheel') { S.deel = null; selecteer(S.gemeente, { vlieg: true, focus: true }); }
    else if (b.dataset.deel) { const id = b.dataset.deel, uit = S.deel === id, rol = di.scrollTop; selecteer(S.gemeente, { deelId: uit ? null : id }); di.scrollTop = rol; [...di.querySelectorAll('[data-deel]')].find(x => x.dataset.deel === id)?.focus({ preventScroll: true }); if (!uit && !deelZichtbaar()) naarGemeente(gem.get(S.gemeente)); }
    else if (b.dataset.zonetoon) { toonZone(b.dataset.zonetoon); document.body.classList.remove('detail-vol'); heel(600); doelKnop('zone', b.dataset.zonetoon)?.scrollIntoView({ block: 'center' }); }
    else if (b.dataset.ictoon) { zetModus('intercommunale'); S.ic.clear(); kiesIc(b.dataset.ictoon); icOpen.clear(); ververs(); document.body.classList.remove('detail-vol'); heel(600); doelKnop('ic', b.dataset.ictoon)?.closest('li').scrollIntoView({ block: 'nearest' }); }
  });
  const hoverDeel = e => { const b = e.target.closest?.('[data-deel]'); lagen.hovermark.attr('d', b ? pad(deel.get(b.dataset.deel).f) : null); };
  di.addEventListener('pointerover', hoverDeel); di.addEventListener('focusin', hoverDeel); di.addEventListener('pointerleave', () => markeer(null));
  const licht = e => { const l = e.target.closest?.('[data-lijst]')?.dataset.lijst; di.querySelectorAll('circle[data-lijst]').forEach(c => c.classList.toggle('dof', !!l && c.dataset.lijst !== l)); };
  di.addEventListener('pointerover', licht);

  // bottom sheet (gsm): tik of sleep aan de greep
  const gr = $('greep'); let y0 = null, bewoog = false;
  gr.addEventListener('pointerdown', e => { y0 = e.clientY; bewoog = false; gr.setPointerCapture(e.pointerId); });
  gr.addEventListener('pointermove', e => { if (y0 === null) return; const d = e.clientY - y0; if (Math.abs(d) > 6) bewoog = true; if (bewoog) $('detail').style.transform = `translateY(${Math.max(d, -40)}px)`; });
  const los = e => { if (y0 === null) return; const d = e.clientY - y0; y0 = null; $('detail').style.transform = ''; if (!bewoog) return; const vol = document.body.classList.contains('detail-vol'); if (d < -30) document.body.classList.add('detail-vol'); else if (d > 60) vol ? document.body.classList.remove('detail-vol') : selecteer(null); };
  gr.addEventListener('pointerup', los); gr.addEventListener('pointercancel', los);
  gr.addEventListener('click', () => { if (!bewoog) document.body.classList.toggle('detail-vol'); bewoog = false; });

  const inp = $('zoek'); inp.addEventListener('input', zoek); inp.addEventListener('focus', () => { if (inp.value) { inp.select(); zoek(); } });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!treffers.length) return; actief = (actief + (e.key === 'ArrowDown' ? 1 : -1) + treffers.length) % treffers.length; markeerTreffer(); e.preventDefault(); }
    else if (e.key === 'Enter' && !$('zoek-lijst').hidden) { e.preventDefault(); kiesTreffer(actief); }
    else if (e.key === 'Escape') { if ($('zoek-lijst').hidden) return; sluitZoek(); e.stopPropagation(); }
  });
  inp.addEventListener('blur', () => setTimeout(sluitZoek, 120));
  $('zoek-lijst').addEventListener('pointerdown', e => { e.preventDefault(); });
  $('zoek-lijst').addEventListener('click', e => { const l = e.target.closest('[data-i]'); if (l) kiesTreffer(+l.dataset.i); });
  $('zoek-wis').onclick = () => { inp.value = ''; zoek(); inp.focus(); };

  $('knop-tabel').onclick = () => { tabel(); $('dlg-tabel').showModal(); };
  $('knop-info').onclick = () => { info(); $('dlg-info').showModal(); };
  $('tabel-rol').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.sort) { const k = b.dataset.sort; sorteer = { k, op: sorteer.k === k ? -sorteer.op : 1 }; tabel(); $('tabel-rol').querySelector(`[data-sort="${k}"]`).focus(); } else if (b.dataset.ga) { $('dlg-tabel').close(); selecteer(b.dataset.ga, { vlieg: true, focus: true }); } });
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-sluit]')) d.close(); }));
  $('knop-thema').onclick = () => { const t = donker() ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.setItem('thema', t); } catch { /* geen opslag */ } themaKlaar(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themaKlaar);
  document.addEventListener('click', e => {
    const w = e.target.closest('[data-weergave]')?.dataset.weergave; if (!w || (w === 'fusies') === inFusies()) return;
    if (w === 'fusies') { toonFusies(S.deel || S.gemeente); document.querySelector('#fusies [aria-pressed=true]').focus({ preventScroll: true }); }
    else { const p = window.Fusies.gekozen(); toonBesturen(p?.slug, p && !p.los ? p.id : null); }
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && inFusies()) { if (!document.querySelector('dialog[open]') && e.target.id !== 'f-zoek') window.Fusies.wis(); return; } if (e.key === 'Escape' && S.gemeente && !document.querySelector('dialog[open]')) { selecteer(null); $('svg').focus({ preventScroll: true }); } });
  addEventListener('hashchange', () => leesHash(false));
  new ResizeObserver(meet).observe($('kaart'));
}

/* ---------- Laden ---------- */
async function haal(naam) {
  const D = window.__DATA__; if (D) { if (D[naam] == null) throw new Error(naam + ' ontbreekt'); return D[naam]; }
  const r = await fetch(`data/${naam}.json`); if (!r.ok) throw new Error(`${naam}: ${r.status}`); return r.json();
}
function laadZones(d) {
  const ts = lijst(d?.types).filter(t => t?.id && t.naam);
  for (const z of lijst(d?.zones)) {
    const t = ts.find(x => x.id === z?.type); if (!t || !z.id || !z.naam || zoneById.has(z.id)) continue;
    const l = uniek(lijst(z.leden)), leden = l.filter(s => gem.has(s));
    const zone = { ...z, ledenSet: new Set(leden), buiten: l.length - leden.length, enkelvoudLengte: (t.enkelvoud || '').length };
    zone.zoekTekst = norm([z.naam, z.code || '', ...leden.map(s => gem.get(s).naam)].join(' '));
    zoneById.set(z.id, zone); zones.push(zone);
    if (!zonesVan.has(t.id)) zonesVan.set(t.id, new Map());
    const van = zonesVan.get(t.id); for (const s of leden) van.has(s) ? van.get(s).push(z.id) : van.set(s, [z.id]);
  }
  zones.sort((a, b) => a.naam.localeCompare(b.naam, 'nl', { numeric: true }));
  zTypes = ts.filter(t => zonesVan.has(t.id)).map(t => ({ ...t, enkelvoud: t.enkelvoud || t.naam }));
  S.zType = (zTypes.find(t => t.id === 'politie') || zTypes[0])?.id || null;
}
async function start() {
  $('modi').insertAdjacentHTML('beforeend', '<div class="modi-rij">' + MODI.map(([k, n, kort]) => `<label${k === 'zones' ? ' hidden' : ''}><input type="radio" name="modus" value="${k}"><span class="lang">${n}</span><span class="kort">${kort}</span></label>`).join('') + '</div>');
  const [g, pa, po, ic, zo, fu, fp] = await Promise.allSettled(['geo', 'partijen', 'politiek', 'intercommunales', 'zones', 'fusies', 'fusieplannen'].map(haal));
  if (g.status === 'rejected' || pa.status === 'rejected') {
    $('melding').textContent = location.protocol === 'file:' ? 'De kaart kan geen gegevens lezen als je het bestand rechtstreeks opent. Start een lokale webserver in deze map.' : 'De kaartgegevens konden niet geladen worden. Vernieuw de pagina om opnieuw te proberen.';
    $('melding').classList.add('fout'); return;
  }
  partijen = Object.assign(Object.create(null), pa.value);
  if (po.status === 'fulfilled' && po.value?.gemeenten) { politiek = po.value.gemeenten; meta = po.value.meta || {}; polOk = true; }
  bouwKaart(g.value);
  if (ic.status === 'fulfilled' && Array.isArray(ic.value)) {
    icOk = true;
    ics = ic.value.map(i => { const l = uniek(lijst(i.leden)); return { ...i, categorie: CATS[i.categorie] ? i.categorie : 'andere', ledenSet: new Set(l.filter(s => gem.has(s))), buiten: l.filter(s => !gem.has(s)).length }; }).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
    ics.forEach(i => icById.set(i.id, i));
  }
  if (zo.status === 'fulfilled') laadZones(zo.value);
  if (zTypes.length) document.querySelector('#modi input[value=zones]').parentElement.hidden = false; else MODI.splice(MODI.findIndex(m => m[0] === 'zones'), 1);
  if (fu.status === 'fulfilled' && fu.value?.stappen && window.Fusies) try { window.Fusies.init(g.value, fu.value, toonBesturen, fp.status === 'fulfilled' ? fp.value : null); fusies = true; } catch (e) { console.error(e); }
  document.querySelector('.kop .weergave').hidden = !fusies;
  try { await document.fonts.load('600 12px Overpass'); } catch { /* systeemletter */ }
  themaKlaar(); meet(); koppel(); bouwIndex(); heel(0); leesHash(true);
  $('melding').hidden = true; document.body.classList.add('klaar');
}
start().catch(e => { console.error(e); $('melding').textContent = 'De kaart kon niet opgebouwd worden. Vernieuw de pagina om opnieuw te proberen.'; $('melding').hidden = false; });
})();
