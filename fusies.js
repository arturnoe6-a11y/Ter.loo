/* Weergave "Fusies": tijdlijn van de gemeentefusies. app.js laadt de data en gebruikt window.Fusies. */
window.Fusies = (() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const abc = (a, b) => a.naam.localeCompare(b.naam, 'nl');
const nl = n => n.toLocaleString('nl-BE');
// Goedgekeurde naamswijziging: vanaf de ingangsdatum (lokale dag) geldt de nieuwe naam
const vandaag = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const datum = d => new Date(d + 'T12:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric' });
const JAREN = [1961, 1965, 1971, 1972, 1977, 1983, 2019, 2025];
const GOLVEN = JAREN.slice(1);
const UITLEG = {
  1961: 'Het vertrekpunt. De Eenheidswet van 1961 laat de regering toe om kleine gemeenten samen te voegen.',
  1965: 'De eerste reeks op basis van de Eenheidswet.',
  1971: 'De tweede reeks. Brugge slorpt zeven randgemeenten op, en aan de kust ontstaat Knokke-Heist.',
  1972: 'Een laatste, laattijdige fusie: Tongeren krijgt er vijf dorpen bij.',
  1977: 'De grote fusie. Op 1 januari 1977 verdwijnt in één klap twee derde van de gemeenten.',
  1983: 'Antwerpen fuseert met zeven randgemeenten, die later districten worden.',
  2019: 'De eerste vrijwillige fusies, met financiële steun van de Vlaamse overheid.',
  2025: 'De tweede golf van vrijwillige fusies. Zwijndrecht verhuist daarbij naar de provincie Oost-Vlaanderen.',
};
const plek = new Map();              // id -> {id, naam, gemeente, stappen: [{jaar, kern, naam}]}
const stand = new Map();             // jaar -> {eenheden: Map(kern -> eenheid), van: Map(plek-id -> eenheid), mesh, oud}
const kern = new Map();               // slug -> plek die de kern van de gemeente van vandaag is
const nieuw = new Map();              // slug -> {oud, naam, vanaf, al}: naamswijziging na de laatste fusie
const STANDPUNT = { vraagt: 'Onderzoekt zelf een fusie', open: 'Staat open of sluit het niet uit', genoemd: 'Genoemd, standpunt niet bekend', nee: 'Zei nee' };
let plannen = [], planDatum = null; const planVan = new Map(); // slug -> {plan, stand}
const S = { jaar: 1977, alle: false, plan: false, plek: null }; // alle en plan tonen de gemeenten van 2025
const planBij = e => S.plan ? planVan.get(e.plekken[0].slug) : null;
const valtOp = e => S.plan ? !!planBij(e) : !S.alle && e.nieuw;
const doek = $('doek'), ctx = doek.getContext('2d');
let geo, tekenaar, omtrek, brussel, T = d3.zoomIdentity, W = 0, H = 0, basis = 1, gepland = 0, timer = 0, hover = null, telling = {}, index = [];

let K = {};
function leesKleuren() { // light-dark() oplossen via een echt element
  const e = document.createElement('i'); $('fusies').append(e);
  for (const n of ['land', 'eerder', 'nieuw', 'grens', 'brussel', 'halo', ...Object.keys(STANDPUNT).map(s => 'plan-' + s), 'inkt', 'paneel', ...GOLVEN.map(j => 'j' + j)]) { e.style.color = `var(--${n})`; K[n] = getComputedStyle(e).color; }
  e.remove();
}

/* ---------- Data ---------- */
const eenheidIn = (p, jaar) => p.stappen.findLast(s => s.jaar <= jaar);
function groep(jaar) { // welke gemeenten bestonden er in dit jaar, zonder vormen
  if (stand.has(jaar)) return stand.get(jaar);
  const vorig = JAREN[JAREN.indexOf(jaar) - 1], eenheden = new Map(), van = new Map();
  for (const p of plek.values()) {
    const s = eenheidIn(p, jaar);
    if (!eenheden.has(s.kern)) eenheden.set(s.kern, { kern: s.kern, naam: s.naam, plekken: [], delen: [], laatste: 0 });
    const e = eenheden.get(s.kern); e.plekken.push(p); van.set(p.id, e);
  }
  const V = vorig && groep(vorig);
  for (const e of eenheden.values()) {
    if (V) {
      const d = new Map(); for (const p of e.plekken) { const o = V.van.get(p.id); d.set(o, (d.get(o) || 0) + 1); }
      e.delen = [...d].map(([o, n]) => ({ naam: o.naam, kern: o.kern, deels: n < o.plekken.length, laatste: o.laatste, n })).sort(abc);
      const groei = e.delen.length > 1; e.nieuw = groei; e.laatste = groei ? jaar : e.delen[0].laatste;
    }
  }
  const r = { eenheden, van, V }; stand.set(jaar, r); return r;
}
function bouw(jaar) { // met vormen, voor de kaart
  const r = groep(jaar), { eenheden, van, V } = r; if (r.grens) return r;
  for (const e of eenheden.values()) {
    e.vorm = topojson.merge(geo, e.plekken.flatMap(p => p.vormen));
    e.pad = new Path2D(tekenaar(e.vorm)); e.opp = tekenaar.area(e.vorm); e.kader = tekenaar.bounds(e.vorm);
    e.punt = tekenaar.centroid(d3.greatest(e.vorm.coordinates.map(c => ({ type: 'Polygon', coordinates: c })), g => tekenaar.area(g)));
  }
  const nr = new Map(geo.objects.deelgemeenten.geometries.map(g => [g, van.get(g.id)]));
  const lijnen = f => new Path2D(tekenaar(topojson.mesh(geo, geo.objects.deelgemeenten, f)) || '');
  r.grens = lijnen((a, b) => a !== b && nr.get(a) !== nr.get(b));
  r.oud = V ? lijnen((a, b) => a !== b && nr.get(a) === nr.get(b) && V.van.get(a.id) !== V.van.get(b.id)) : new Path2D();
  return r;
}
const nu = () => bouw(S.jaar);
const kleurVan = e => S.plan ? K[planBij(e) ? 'plan-' + planBij(e).stand : 'land'] : S.alle ? (e.laatste ? K['j' + e.laatste] : K.land) : e.nieuw ? K.nieuw : e.laatste ? K.eerder : K.land;

/* ---------- Tekenen ---------- */
const teken = () => { if (!gepland) gepland = requestAnimationFrame(() => { gepland = 0; echt(); }); };
function echt() {
  const dpr = Math.min(devicePixelRatio || 1, 2), st = nu(), k = T.k; if (!W) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.translate(T.x, T.y); ctx.scale(k, k); ctx.lineJoin = 'round';
  const zicht = e => e.kader[1][0] * k + T.x > 0 && e.kader[0][0] * k + T.x < W && e.kader[1][1] * k + T.y > 0 && e.kader[0][1] * k + T.y < H;
  ctx.fillStyle = K.brussel; ctx.fill(brussel); ctx.fillStyle = K.land; ctx.fill(omtrek);
  const te = [...st.eenheden.values()].filter(zicht);
  for (const e of te) { ctx.fillStyle = kleurVan(e); ctx.fill(e.pad); }
  if (!S.alle && !S.plan) { ctx.globalAlpha = .75; ctx.strokeStyle = K.paneel; ctx.lineWidth = Math.max(.35, Math.min(1.1, k)) / k; ctx.setLineDash([4 / k, 3 / k]); ctx.stroke(st.oud); ctx.setLineDash([]); ctx.globalAlpha = 1; }
  const dik = Math.min(1.8, .55 + .3 * k / basis) / k;
  ctx.strokeStyle = K.grens; ctx.lineWidth = dik; ctx.stroke(st.grens); ctx.stroke(omtrek);
  const gekozen = S.plek && st.van.get(S.plek);
  for (const e of new Set([hover, gekozen])) if (e) { ctx.strokeStyle = K.paneel; ctx.lineWidth = 6 / k; ctx.stroke(e.pad); ctx.strokeStyle = K.inkt; ctx.lineWidth = 3 / k; ctx.stroke(e.pad); }
  // Namen: gekozen en nieuwe gemeenten eerst, dan de grootste
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3.5; ctx.strokeStyle = K.halo; ctx.fillStyle = K.inkt;
  const bezet = [], rang = e => (e === gekozen ? 1e12 : 0) + (valtOp(e) ? 1e5 : 0) + e.opp; let n = 0;
  for (const e of te.sort((a, b) => rang(b) - rang(a))) {
    const x = e.punt[0] * k + T.x, y = e.punt[1] * k + T.y; ctx.font = `${valtOp(e) || e === gekozen ? 700 : 500} 13px Overpass, system-ui, sans-serif`;
    const b = ctx.measureText(e.naam).width; if (e !== gekozen && (b > (e.kader[1][0] - e.kader[0][0]) * k * 1.15 || (e.kader[1][1] - e.kader[0][1]) * k < 15)) continue;
    const r = [x - b / 2 - 4, y - 9, x + b / 2 + 4, y + 9]; if (bezet.some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) continue;
    bezet.push(r); ctx.strokeText(e.naam, x, y); ctx.fillText(e.naam, x, y); n++;
  }
  doek.dataset.namen = n;
}
const zoom = d3.zoom().scaleExtent([.5, 60]).on('zoom', e => { T = e.transform; $('f-tip').hidden = true; teken(); });
function naar(kader, max = 9) {
  const [[a, b], [c, d]] = kader, m = Math.min(28, W / 12), k = Math.min((W - 2 * m) / (c - a), (H - 2 * m) / (d - b), basis * max);
  const t = d3.zoomIdentity.translate(W / 2 - k * (a + c) / 2, H / 2 - k * (b + d) / 2).scale(k), s = d3.select(doek);
  (matchMedia('(prefers-reduced-motion: reduce)').matches ? s : s.transition().duration(500)).call(zoom.transform, t);
}
const heel = () => naar(tekenaar.bounds(geoAlles));
let geoAlles;
function maat() {
  const r = doek.getBoundingClientRect(); if (!r.width) return; const eerst = !W, dpr = Math.min(devicePixelRatio || 1, 2); W = r.width; H = r.height; doek.width = W * dpr; doek.height = H * dpr; if (!W) return;
  const [[a, b], [c, d]] = tekenaar.bounds(geoAlles), m = Math.min(28, W / 12), oud = basis; basis = Math.min((W - 2 * m) / (c - a), (H - 2 * m) / (d - b)); zoom.scaleExtent([basis * .7, basis * 40]);
  if (eerst || Math.abs(T.k - oud) < 1e-6) d3.select(doek).interrupt().call(zoom.transform, d3.zoomIdentity.translate(W / 2 - basis * (a + c) / 2, H / 2 - basis * (b + d) / 2).scale(basis));
  teken();
}
function onder(x, y) {
  const px = (x - T.x) / T.k, py = (y - T.y) / T.k; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  let uit = null;
  for (const e of nu().eenheden.values()) if (px >= e.kader[0][0] && px <= e.kader[1][0] && py >= e.kader[0][1] && py <= e.kader[1][1] && ctx.isPointInPath(e.pad, px, py)) { uit = e; break; }
  if (uit) uit = { e: uit, p: uit.plekken.find(p => ctx.isPointInPath(p.pad ??= new Path2D(tekenaar(topojson.merge(geo, p.vormen))), px, py)) || uit.plekken[0] };
  ctx.restore(); return uit;
}

/* ---------- Paneel ---------- */
const delen = e => e.delen.map(d => d.naam + (d.deels ? ' (deel)' : '')).join(', ');
const sleutel = (k, t, n = '') => `<li><i style="--k:var(--${k})"></i><span>${t}</span><b>${n}</b></li>`;
const infoKnop = '<button type="button" class="info-mobiel" data-info>Over deze kaart</button>';
function weg(p) { // de jaren waarin er voor deze plek iets veranderde
  const stap = [];
  for (const jr of JAREN) { const e = groep(jr).van.get(p.id); if (jr === 1961 || e.delen.length > 1 || e.naam !== stap.at(-1).e.naam) stap.push({ jr, e }); }
  return stap;
}
function wegHtml(p, jaar) {
  const stap = weg(p), actief = jaar && jaar !== 'plan' && stap.findLast(s => s.jr <= jaar), nw = nieuw.get(p.slug), pl = planVan.get(p.slug);
  return `<ol class="weg">${stap.map(s => `<li class="${s === actief ? 'nu' : ''}" style="--k:var(--${s.jr === 1961 ? 'land' : 'j' + s.jr})"><button type="button" data-jaar="${s.jr}" aria-label="Toon ${s.jr} op de fusiekaart">${s.jr}</button><p><b>${esc(s.e.naam)}</b></p><small>${
    s.jr === 1961 ? (s.e.kern === p.id || p.los ? 'Zelfstandige gemeente' : `Al deel van ${esc(s.e.naam)}`) : s.e.delen.length > 1 ? `Fusie van ${esc(delen(s.e))}` : 'Overgang naar deze gemeente'}</small></li>`).join('')}${nw ? `<li style="--k:var(--j2025)"><p><b>${datum(nw.vanaf)}</b></p><p><b>${esc(nw.naam)}</b></p><small>Nieuwe naam van ${esc(nw.oud)}</small></li>` : ''}${pl ? `<li class="straks${jaar === 'plan' ? ' nu' : ''}"><button type="button" data-jaar="plannen" aria-label="Toon de mogelijke fusies op de kaart">2031?</button><p><b>${pl.stand === 'nee' ? 'Wil niet fuseren' : 'Mogelijke fusie'}</b></p><small>${esc(pl.plan.tekst)}</small></li>` : ''}</ol>`;
}
const domein = u => new URL(u).hostname.replace(/^www\./, '');
function planPaneel(el) {
  const tel = d3.rollup(planVan.values(), v => v.length, x => x.stand);
  el.innerHTML = `<h2>2031?</h2><p class="som">Nog geen enkele nieuwe fusie is beslist.</p><p class="uitleg">De volgende ronde is 1 januari 2031. Gemeenten dienen hun voorstel in tegen 31 december 2028. De kaart toont wie er al over spreekt, volgens nieuws tot ${esc(datum(planDatum))}. Lokaal nieuws kan ontbreken.</p>
    <ul class="sleutel">${Object.entries(STANDPUNT).map(([s, t]) => sleutel('plan-' + s, t, tel.get(s) || 0)).join('')}</ul>
    <h3>Mogelijke fusies</h3><ul class="fusies plannen">${plannen.map(p => `<li><button type="button" data-plan="${esc(p.id)}"><b>${esc(p.naam)}</b><small>${esc(p.tekst)}</small></button><small>Stand: ${esc(p.stand)}. Bron: ${p.bronnen.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(domein(u))}</a>`).join(', ')}</small></li>`).join('')}</ul>${infoKnop}`;
}
function paneel() {
  const st = nu(), j = S.jaar, el = $('inhoud');
  if (S.plek) {
    const p = plek.get(S.plek);
    el.innerHTML = `<button type="button" class="terug" data-terug>Terug naar ${S.plan ? 'de mogelijke fusies' : S.alle ? 'alle jaren' : j}</button><h2 style="font-size:30px">${esc(p.naam)}</h2>
      <p class="som">${weg(p).length === 1 ? 'Sinds 1961 nooit gefuseerd.' : `Hoort vandaag bij ${esc(p.gemeente)}.`}</p>
      ${wegHtml(p, S.plan ? 'plan' : j)}<button type="button" class="terug" data-bestuur="${esc(p.id)}">Bekijk het bestuur van ${esc(p.gemeente)}</button><br>${infoKnop}`;
  } else if (S.plan) planPaneel(el);
  else if (S.alle) {
    const tel = d3.rollup(st.eenheden.values(), v => v.length, e => e.laatste);
    el.innerHTML = `<h2>1961-2025</h2><p class="som">Van ${nl(telling[1961])} naar ${nl(telling[2025])} gemeenten.</p><p class="uitleg">De kleur toont wanneer elke gemeente van vandaag voor het laatst fuseerde. Kies een jaar om de fusies van toen te zien.</p>
      <div class="sleutel">${GOLVEN.map(g => `<button type="button" data-jaar="${g}"><i style="--k:var(--j${g})"></i><span>${g}</span><b>${tel.get(g) || 0}</b></button>`).join('')}<div><i style="--k:var(--land)"></i><span>Nooit gefuseerd</span><b>${tel.get(0) || 0}</b></div></div>${infoKnop}`;
  } else {
    const f = [...st.eenheden.values()].filter(e => e.nieuw).sort(abc), v = JAREN[JAREN.indexOf(j) - 1];
    el.innerHTML = `<h2>${j}</h2><p class="som">${v ? `Van ${nl(telling[v])} naar ${nl(telling[j])} gemeenten.` : `${nl(telling[j])} gemeenten.`}</p><p class="uitleg">${UITLEG[j]}</p>
      <ul class="sleutel">${v ? sleutel('nieuw', `Gefuseerd in ${j}`, f.length) : ''}${j > 1965 ? sleutel('eerder', 'Al eerder gefuseerd', [...st.eenheden.values()].filter(e => !e.nieuw && e.laatste).length) : ''}${sleutel('land', 'Nog niet gefuseerd', [...st.eenheden.values()].filter(e => !e.laatste).length)}</ul>
      ${f.length ? `<h3>${f.length === 1 ? 'De fusie' : `De ${f.length} fusies`} van ${j}</h3><ul class="fusies">${f.map(e => `<li><button type="button" data-plek="${esc(e.plekken.find(p => p.id === e.kern)?.id || e.plekken[0].id)}"><b>${esc(e.naam)}</b><small>${esc(delen(e))}</small></button></li>`).join('')}</ul>` : ''}${infoKnop}`;
  }
}
function tijdlijn() {
  $('jaren').innerHTML = JAREN.map(j => `<button type="button" data-jaar="${j}" aria-label="${j}: ${telling[j]} gemeenten"><span>${telling[j]}</span><i style="--h:${telling[j] / telling[1961]}"></i><b>${j}</b></button>`).join('') + (plannen.length ? '<button type="button" class="straks" data-jaar="plannen" aria-label="Mogelijke fusies in 2031"><i style="--h:.25"></i><b><span class="lang">2031?</span><span class="kort">\'31?</span></b></button>' : '') + '<button type="button" class="alle" data-jaar="alle"><i></i><b>Alle</b></button>';
}
const stand0 = () => S.plan ? 'plannen' : S.alle ? 'alle' : String(S.jaar);
function zetJaar(j) { S.alle = j === 'alle'; S.plan = j === 'plannen'; S.jaar = S.alle || S.plan ? 2025 : +j; }
function toon({ houHash } = {}) {
  hover = null; $('f-tip').hidden = true;
  for (const b of $('jaren').children) b.setAttribute('aria-pressed', b.dataset.jaar === stand0());
  if (!houHash) try { history.replaceState(null, '', '#fusies-' + stand0()); } catch { /* kader zonder history */ }
  paneel(); teken();
}
function kiesJaar(j) { zetJaar(j); const r = S.plek; toon(); if (!r) $('inhoud').scrollTop = 0; }
function kiesPlek(id, vlieg) { S.plek = id; toon(); $('inhoud').scrollTop = 0; if (id && vlieg) naar(nu().van.get(id).kader); }
function stop() { clearInterval(timer); timer = 0; $('speel').setAttribute('aria-pressed', 'false'); $('speel').setAttribute('aria-label', 'Tijdlijn afspelen'); }
function speel() {
  if (timer) return stop();
  if (S.alle || S.plan || S.jaar === 2025) kiesJaar(1961);
  $('speel').setAttribute('aria-pressed', 'true'); $('speel').setAttribute('aria-label', 'Tijdlijn pauzeren');
  timer = setInterval(() => { const n = JAREN[JAREN.indexOf(S.jaar) + 1]; if (n) kiesJaar(n); if (!n || n === 2025) stop(); }, 2200);
}
function zoek() {
  const q = norm($('f-zoek').value), l = $('treffers'); l.hidden = !q; if (!q) return;
  const r = index.filter(x => (' ' + x.n).includes(' ' + q)).sort((a, b) => (b.n === q) - (a.n === q) || a.naam.length - b.naam.length || abc(a, b)).slice(0, 12);
  l.innerHTML = r.map(x => `<li><button type="button" data-tref="${esc(x.plek)}" ${x.jaar ? `data-in="${x.jaar}"` : ''}>${esc(x.naam)}<small>${esc(x.uitleg)}</small></button></li>`).join('') || '<li><p>Niets gevonden.</p></li>';
}

/* ---------- Start ---------- */
let naarBestuur = () => {}, klaar = false;
function init(bronGeo, F, terug, P) { // enkel de gegevens; de kaart zelf volgt bij de eerste keer openen
  naarBestuur = terug; telling = F.telling;
  const dg = bronGeo.objects.deelgemeenten, gem = new Map(bronGeo.objects.gemeenten.geometries.map(g => [g.id, g]));
  geo = { ...bronGeo, objects: { ...bronGeo.objects, deelgemeenten: { ...dg, geometries: [...dg.geometries] } } };
  for (const g of gem.values()) { const e = g.properties; if (e.nieuweNaam) nieuw.set(g.id, { oud: e.naam, naam: e.nieuweNaam, vanaf: e.nieuweNaamVanaf, al: vandaag() >= e.nieuweNaamVanaf }); }
  // Gemeenten zonder deelgemeenten als één deel toevoegen, zodat één laag volstaat
  const met = new Set(dg.geometries.map(g => g.properties.gemeente));
  for (const g of gem.values()) if (!met.has(g.id)) geo.objects.deelgemeenten.geometries.push({ ...g, properties: { naam: g.properties.naam, gemeente: g.id, los: true } });
  for (const g of geo.objects.deelgemeenten.geometries) {
    const { naam, gemeente, los } = g.properties, s = F.stappen[g.id] || [[1961, g.id, naam]];
    plek.set(g.id, { id: g.id, naam, los, slug: gemeente, gemeente: nieuw.get(gemeente)?.al ? nieuw.get(gemeente).naam : gem.get(gemeente).properties.naam, vormen: [g], stappen: s.map(([jaar, kern, n]) => ({ jaar, kern, naam: n })) });
  }
  for (const p of plek.values()) if (p.stappen.at(-1).kern === p.id) kern.set(p.slug, p);
  for (const p of plek.values()) index.push({ naam: p.naam, n: norm(p.naam), plek: p.id, uitleg: p.gemeente === p.naam ? 'Gemeente' : `Nu in ${p.gemeente}` });
  const bekend = new Set(index.map(x => x.n)); // verdwenen fusienamen zoals Honsem of Spouwen
  for (const p of plek.values()) p.stappen.forEach((s, i) => { const n = norm(s.naam); if (bekend.has(n)) return; bekend.add(n); const eind = p.stappen[i + 1]?.jaar; index.push({ naam: s.naam, n, plek: p.id, jaar: s.jaar, uitleg: eind ? `Gemeente van ${s.jaar} tot ${eind}` : `Gemeente sinds ${s.jaar}` }); });
  for (const [slug, w] of nieuw) index.push({ naam: w.naam, n: norm(w.naam), plek: kern.get(slug).id, jaar: 2025, uitleg: `Nieuwe naam van ${w.oud} vanaf ${datum(w.vanaf)}` });
  if (P) try { laadPlannen(P); } catch (e) { console.error(e); plannen = []; planVan.clear(); }
}
function laadPlannen(P) { // optioneel bestand; plannen zijn geen beslissingen
  planDatum = P.bijgewerkt;
  plannen = P.plannen.map(p => ({ ...p, bronnen: p.bronnen.filter(u => /^https:\/\//.test(u)) }));
  for (const p of plannen) for (const [slug, s] of Object.entries(p.gemeenten)) if (kern.has(slug) && STANDPUNT[s]) planVan.set(slug, { plan: p, stand: s });
}
function eerste() {
  klaar = true; geoAlles = topojson.merge(geo, geo.objects.gemeenten.geometries);
  tekenaar = d3.geoPath(d3.geoMercator().fitSize([1000, 460], geoAlles)); omtrek = new Path2D(tekenaar(geoAlles)); brussel = new Path2D(tekenaar(topojson.feature(geo, geo.objects.brussel)));
  leesKleuren(); tijdlijn();
  d3.select(doek).call(zoom).on('dblclick.zoom', null); new ResizeObserver(maat).observe(doek); maat();
  document.fonts?.ready.then(teken); $('f-melding').hidden = true;
}
/* Voor app.js: plek = deelgemeente-id, gemeenteslug of niets; jaar = jaartal, 'alle' of niets (laatst gekozen) */
const zoekPlek = id => plek.has(id) ? id : kern.get(id)?.id || null;
function open(id, jaar) {
  $('fusies').hidden = false; document.body.classList.add('toont-fusies'); if (!klaar) eerste(); maat();
  if (jaar === 'alle' || (jaar === 'plannen' && plannen.length) || JAREN.includes(+jaar)) zetJaar(jaar);
  const wissel = id && zoekPlek(id) !== S.plek; kiesPlek(id ? zoekPlek(id) : null, wissel);
}
function sluit() { stop(); $('fusies').hidden = true; document.body.classList.remove('toont-fusies'); }
function geschiedenis(id) { // blok voor het detailpaneel van de besturen
  const p = plek.get(zoekPlek(id)); if (!p) return '';
  if (weg(p).length === 1) return `<p class="regel">Sinds 1961 nooit gefuseerd.</p>${nieuw.has(p.slug) || planVan.has(p.slug) ? wegHtml(p) : ''}`;
  return `${!plek.has(id) ? `<p class="regel">Van ${esc(p.naam)}, de kern. Kies hierboven een deelgemeente om haar weg te zien.</p>` : ''}${wegHtml(p)}`;
}
$('fusies').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!e.target.closest('.zoek')) $('treffers').hidden = true; if (!b) return; const d = b.dataset;
  if (d.jaar) { stop(); kiesJaar(d.jaar); } else if (d.plek) kiesPlek(d.plek, true); else if ('terug' in d) kiesPlek(null);
  else if (d.plan) { const l = Object.keys(plannen.find(p => p.id === d.plan).gemeenten).map(s => nu().van.get(kern.get(s).id).kader); naar([[d3.min(l, k => k[0][0]), d3.min(l, k => k[0][1])], [d3.max(l, k => k[1][0]), d3.max(l, k => k[1][1])]], 7); }
  else if (d.bestuur) { stop(); const p = plek.get(d.bestuur); naarBestuur(p.slug, p.los ? null : p.id); }
  else if (d.tref) { stop(); $('treffers').hidden = true; $('f-zoek').value = ''; if (d.in) zetJaar(d.in); kiesPlek(d.tref, true); }
  else if ('info' in d || b.id === 'f-knop-info') $('f-info').showModal();
});
$('speel').onclick = speel; $('f-heel').onclick = heel;
$('f-in').onclick = () => d3.select(doek).call(zoom.scaleBy, 1.6); $('f-uit').onclick = () => d3.select(doek).call(zoom.scaleBy, 1 / 1.6);
$('f-zoek').oninput = zoek; $('f-zoek').onkeydown = e => { if (e.key === 'Enter') $('treffers').querySelector('button')?.click(); if (e.key === 'Escape') { $('f-zoek').value = ''; zoek(); } if (e.key === 'ArrowDown') { e.preventDefault(); $('treffers').querySelector('button')?.focus(); } };
$('treffers').onkeydown = e => { const r = e.target.closest('li'), n = e.key === 'ArrowDown' ? r?.nextSibling : e.key === 'ArrowUp' ? r?.previousSibling || $('f-zoek') : null; if (n) { e.preventDefault(); (n.querySelector?.('button') || n).focus(); } };
doek.onclick = e => { const r = doek.getBoundingClientRect(), o = onder(e.clientX - r.left, e.clientY - r.top); kiesPlek(o ? o.p.id : null); };
doek.onpointermove = e => {
  if (e.pointerType !== 'mouse' || e.buttons) return; const r = doek.getBoundingClientRect(), o = onder(e.clientX - r.left, e.clientY - r.top), t = $('f-tip');
  if (hover !== (o?.e || null)) { hover = o?.e || null; teken(); } t.hidden = !o; if (!o) return;
  t.innerHTML = `<b>${esc(o.e.naam)}</b>${o.p.naam !== o.e.naam ? `<small>Hier: ${esc(o.p.naam)}</small>` : ''}<small>${S.plan ? (planBij(o.e) ? STANDPUNT[planBij(o.e).stand] : 'Geen plannen bekend') : S.alle ? (o.e.laatste ? `Laatste fusie in ${o.e.laatste}` : 'Nooit gefuseerd') : o.e.nieuw ? `Fusie van ${esc(delen(o.e))}` : o.e.laatste ? `Laatste fusie in ${o.e.laatste}` : 'Nog niet gefuseerd'}</small>`;
  t.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8)}px, ${e.clientY + 18 + t.offsetHeight > innerHeight ? e.clientY - t.offsetHeight - 12 : e.clientY + 18}px)`;
};
doek.onpointerleave = () => { hover = null; $('f-tip').hidden = true; teken(); };
doek.onkeydown = e => { const s = d3.select(doek), v = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key]; if (v) { e.preventDefault(); s.call(zoom.translateBy, v[0] / T.k, v[1] / T.k); } else if (e.key === '+' || e.key === '=') $('f-in').click(); else if (e.key === '-') $('f-uit').click(); else if (e.key === '0') heel(); };
const thema = () => { leesKleuren(); teken(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', thema); new MutationObserver(thema).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
return { init, open, sluit, geschiedenis, gekozen: () => plek.get(S.plek) || null, wis: () => S.plek && (kiesPlek(null), true) };
})();
