import { analyseerMuziek } from './beats.js';
import { analyseerClip, analyseerFoto, scoorClips } from './clips.js';
import { maakPlan, ordenClips, tijd } from './plan.js';
import { Speler } from './render.js';
import * as opslag from './opslag.js';
import { isVideo, isFoto, isZip, beeldUitZip, opnameDatum } from './invoer.js';

const $ = (id) => document.getElementById(id);
const ac = new (window.AudioContext || window.webkitAudioContext)();
const speler = new Speler($('film'), ac);

const INST_KEY = 'vakantiefilm-instellingen';
const st = {
  muziek: null,
  clips: [],
  plan: null,
  seed: (Math.random() * 1e9) | 0,
  inst: Object.assign({ lengte: 180, stijl: 'gebalanceerd', formaat: 'staand', vullen: true, kwaliteit: 1080, titel: '', kleur: true, volgorde: 'datum' }, JSON.parse(localStorage.getItem(INST_KEY) || '{}')),
};
let volgendId = 1;
// sinds v3 is staand de standaard; een eerder bewaarde keuze voor liggend geldt eenmalig niet meer
if (!localStorage.getItem('vakantiefilm-staand')) { st.inst.formaat = 'staand'; localStorage.setItem('vakantiefilm-staand', '1'); }

// ---------- bewaren op dit apparaat ----------
let magBewaren = false;   // pas na het terugzetten van de vorige montage
let bewaarTimer;
let bezigBewaren = 0;
let bewaardOm = '';
let montageFout = false;
let bewaarRij = Promise.resolve();
function toonBewaard() {
  const mist = [st.muziek, ...st.clips].filter((x) => x?.bewaarFout).length;
  $('montage-balk').hidden = !st.muziek && !st.clips.length;
  $('montage-status').classList.toggle('fouttekst', !magBewaren || mist > 0);
  $('montage-status').textContent = !magBewaren ? 'Deze montage wordt niet bewaard (is de app al open in een ander tabblad?).'
    : mist ? `${mist} bestand${mist === 1 ? '' : 'en'} niet bewaard: waarschijnlijk te weinig schijfruimte.`
    : montageFout && !bezigBewaren ? 'Bewaren lukte niet. Probeer het opnieuw.'
    : bezigBewaren ? 'Bewaren op dit apparaat... laat de pagina nog even open.'
    : `Bewaard op dit apparaat${bewaardOm ? ` om ${bewaardOm}` : ''}. Je kunt later verder.`;
  for (const b of document.querySelectorAll('.bewaar-knop')) b.disabled = !magBewaren || bezigBewaren > 0;
}
function inRij(taak) {
  bezigBewaren++;
  toonBewaard();
  const p = bewaarRij.then(taak);
  bewaarRij = p.catch((e) => { console.warn('bewaren', e); }).finally(() => { bezigBewaren--; toonBewaard(); });
  return p;
}
function bewaarFile(sleutel, item) {
  if (!magBewaren) return toonBewaard();
  inRij(async () => {
    if (item !== st.muziek && !st.clips.includes(item)) return; // intussen verwijderd
    try { await opslag.bewaarBestand(sleutel, item.file); } catch (e) { item.bewaarFout = true; throw e; }
  }).catch(() => {});
}
function schrijfMontage() {
  clearTimeout(bewaarTimer);
  bewaarTimer = null;
  inRij(async () => { montageFout = true; await opslag.bewaarMontage({
    versie: 2, seed: st.seed, inst: { ...st.inst }, volgendId, film: !!st.plan || st.herstelFilm, muziek: !!st.muziek,
    clips: st.clips.map(({ id, soort, datum, status, fout, gebruik, favoriet, ok, duur, w, h, stap, samples, thumb }) =>
      ({ id, soort, datum, status: status === 'bezig' ? 'wacht' : status, fout, gebruik, favoriet, ok, duur, w, h, stap, samples, thumb })),
  }); montageFout = false; bewaardOm = new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }); }).catch(() => {});
}
function bewaar() {
  if (!magBewaren) return;
  clearTimeout(bewaarTimer);
  bewaarTimer = setTimeout(schrijfMontage, 300);
}
// knop: alles nu wegschrijven, ook bestanden die eerder niet lukten
async function bewaarNu() {
  if (!magBewaren) return;
  for (const [sleutel, x] of [['muziek', st.muziek], ...st.clips.map((c) => [c.id, c])]) {
    if (x?.bewaarFout) { x.bewaarFout = false; bewaarFile(sleutel, x); }
  }
  schrijfMontage();
  await bewaarRij;
  const goed = !montageFout && ![st.muziek, ...st.clips].some((x) => x?.bewaarFout);
  for (const b of document.querySelectorAll('.bewaar-knop')) {
    b.textContent = goed ? 'Bewaard ✓' : 'Niet bewaard';
    setTimeout(() => { b.textContent = 'Montage bewaren'; }, 2500);
  }
}
for (const b of document.querySelectorAll('.bewaar-knop')) b.addEventListener('click', bewaarNu);
document.addEventListener('visibilitychange', () => { if (document.hidden && bewaarTimer) schrijfMontage(); });
window.addEventListener('beforeunload', (e) => { if (bezigBewaren || opnemen) e.preventDefault(); });

// ---------- instellingen ----------
function zetFormulier() {
  const i = st.inst;
  $('lengte').value = i.lengte;
  document.querySelector(`input[name=stijl][value=${i.stijl}]`).checked = true;
  document.querySelector(`input[name=formaat][value=${i.formaat}]`).checked = true;
  document.querySelector(`input[name=kwaliteit][value="${i.kwaliteit}"]`).checked = true;
  $('titel').value = i.titel;
  $('kleur').checked = i.kleur;
  $('vullen').checked = i.vullen;
  $('vullen-veld').hidden = i.formaat !== 'staand';
  $('volgorde').value = i.volgorde;
  toonLengte();
}
function leesFormulier() {
  const i = st.inst;
  i.lengte = +$('lengte').value;
  i.stijl = document.querySelector('input[name=stijl]:checked').value;
  i.formaat = document.querySelector('input[name=formaat]:checked').value;
  i.kwaliteit = +document.querySelector('input[name=kwaliteit]:checked').value;
  i.titel = $('titel').value;
  i.kleur = $('kleur').checked;
  i.vullen = $('vullen').checked;
  $('vullen-veld').hidden = i.formaat !== 'staand';
  i.volgorde = $('volgorde').value;
  localStorage.setItem(INST_KEY, JSON.stringify(i));
  bewaar();
}
function toonLengte() {
  $('lengte-uit').textContent = tijd(+$('lengte').value);
  const m = st.muziek?.analyse;
  $('lengte-noot').textContent = m && m.duur < +$('lengte').value ? `Het nummer duurt ${tijd(m.duur)}; langer kan de film niet worden.` : '';
}
let herbouwTimer;
for (const el of document.querySelectorAll('#stap-instellingen input, #volgorde')) {
  el.addEventListener('input', () => {
    leesFormulier();
    toonLengte();
    if (el.id === 'volgorde') tekenClips();
    if (st.plan) { clearTimeout(herbouwTimer); herbouwTimer = setTimeout(bouwFilm, el.id === 'titel' ? 400 : 150); }
  });
}

// ---------- bestanden kiezen ----------
function maakDrop(zone, input, verwerk) {
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { verwerk([...input.files]); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); verwerk([...e.dataTransfer.files]); });
}
const isAudio = (f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i.test(f.name);

maakDrop($('drop-muziek'), $('in-muziek'), (files) => {
  const f = files.find(isAudio);
  if (f) laadMuziek(f);
  const v = files.filter((x) => isVideo(x) || isFoto(x) || isZip(x));
  if (v.length) neemClips(v);
});
maakDrop($('drop-clips'), $('in-clips'), (files) => {
  neemClips(files.filter((f) => !isAudio(f)));
  const a = files.find(isAudio);
  if (a && !st.muziek) laadMuziek(a);
});
$('muziek-wissel').addEventListener('click', () => $('in-muziek').click());

// ---------- muziek ----------
async function laadMuziek(file, uitOpslag = false) {
  speler.stop();
  st.muziek = { file, analyse: null };
  if (!uitOpslag) { bewaarFile('muziek', st.muziek); bewaar(); }
  $('drop-muziek').hidden = true;
  $('muziek-info').hidden = false;
  $('muziek-naam').textContent = file.name.replace(/\.[^.]+$/, '');
  $('muziek-meta').textContent = 'Ritme analyseren...';
  try {
    const a = await analyseerMuziek(file, ac, (p, txt) => { $('muziek-meta').textContent = `${txt}... ${Math.round(p * 100)}%`; });
    if (st.muziek?.file !== file) return;
    st.muziek.analyse = a;
    $('muziek-meta').textContent = `${tijd(a.duur)} · ${Math.round(a.bpm)} bpm · ${a.beats.length} beats`;
    tekenGolf();
    toonLengte();
  } catch (e) {
    console.error(e);
    $('muziek-meta').textContent = 'Dit bestand kan deze browser niet lezen. Probeer mp3 of m4a.';
  }
  werkKnoppenBij();
  if (st.plan) bouwFilm();
}

function canvasMaat(cv) {
  const dpr = window.devicePixelRatio || 1;
  if (!cv.dataset.h) cv.dataset.h = cv.getAttribute('height');
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(+cv.dataset.h * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return [w, h, dpr];
}

function tekenGolf() {
  const a = st.muziek?.analyse;
  const cv = $('golf');
  if (!a) return;
  const [W, H, dpr] = canvasMaat(cv);
  const cx = cv.getContext('2d');
  cx.clearRect(0, 0, W, H);
  const grad = cx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#ff8a4c'); grad.addColorStop(1, '#ffc35c');
  cx.fillStyle = grad;
  const n = a.pieken.length;
  for (let x = 0; x < W; x += 2 * dpr) {
    const v = a.pieken[Math.floor(x / W * n)];
    const h = Math.max(1, v * H * 0.9);
    cx.fillRect(x, (H - h) / 2, 1.2 * dpr, h);
  }
  cx.fillStyle = 'rgba(255,255,255,.35)';
  a.beats.forEach((t, i) => { if (a.isTel1[i]) cx.fillRect(t / a.duur * W, H - 6 * dpr, 1 * dpr, 6 * dpr); });
}

// ---------- clips ----------
// losse video's en zips (Google Foto's) doorgeven, een voor een
let invoerRij = Promise.resolve();
function neemClips(bestanden) {
  if (!bestanden.length) return;
  invoerRij = invoerRij.then(async () => {
    const files = [], fouten = [];
    let over = 0;
    $('clips-melding').classList.remove('fouttekst');
    $('clips-melding').textContent = 'Bestanden openen...';
    for (const f of bestanden) {
      try {
        if (isZip(f)) {
          const v = await beeldUitZip(f);
          if (!v.length) fouten.push(`${f.name}: geen video's of foto's gevonden.`);
          files.push(...v);
        } else if (isVideo(f) || isFoto(f)) files.push(f);
        else over++;
      } catch (e) { fouten.push(`${f.name}: ${/^D(eze|it) /.test(e.message) ? e.message : 'openen lukte niet. Pak de zip uit en kies de bestanden los.'}`); }
    }
    const data = await Promise.all(files.map(opnameDatum));
    if (files.length) voegClipsToe(files, data);
    if (over) fouten.push(`${over} bestand${over === 1 ? '' : 'en'} overgeslagen: geen video of foto.`);
    $('clips-melding').textContent = fouten.join(' ');
    $('clips-melding').classList.toggle('fouttekst', fouten.length > 0);
  }).catch((e) => { console.warn('invoer', e); $('clips-melding').textContent = 'Toevoegen lukte niet. Probeer het opnieuw.'; });
}

function voegClipsToe(files, data) {
  const bekend = new Set(st.clips.map((c) => c.file.name + c.file.size));
  for (const [i, f] of files.entries()) {
    if (bekend.has(f.name + f.size)) continue;
    bekend.add(f.name + f.size);
    const c = { id: volgendId++, soort: isFoto(f) ? 'foto' : 'video', file: f, datum: data[i], url: URL.createObjectURL(f), status: 'wacht', voortgang: 0, gebruik: true, favoriet: false };
    st.clips.push(c);
    bewaarFile(c.id, c);
  }
  if (files.length && magBewaren) navigator.storage?.persist?.().catch(() => {});
  bewaar();
  tekenClips();
  analyseerWachtrij();
}

let bezigMetAnalyse = false;
async function analyseerWachtrij() {
  if (bezigMetAnalyse) return;
  bezigMetAnalyse = true;
  werkKnoppenBij();
  let c;
  while ((c = st.clips.find((x) => x.status === 'wacht'))) {
    c.status = 'bezig';
    werkClipBij(c);
    try {
      if (c.soort === 'foto') await analyseerFoto(c);
      else await analyseerClip(c, (p) => { c.voortgang = p; werkClipBij(c); });
      c.status = 'ok';
    } catch (e) {
      console.warn(c.file.name, e);
      c.status = 'fout';
      c.fout = c.soort === 'foto' ? 'Deze browser kan deze foto niet tonen. Zet een HEIC-foto eerst om naar JPG.' : /niet openen/.test(e.message) ? 'Dit videoformaat kan deze browser niet afspelen.' : 'Kon deze video niet lezen.';
    }
    werkKnoppenBij();
    scoorClips(st.clips);
    for (const x of st.clips) werkClipBij(x);
    bewaar();
  }
  bezigMetAnalyse = false;
  werkKnoppenBij();
  if (st.plan) bouwFilm();
}

const kleurVan = (c) => `hsl(${(c.id * 137.5) % 360} 70% 62%)`;

function tekenClips() {
  const ul = $('clips');
  const lijst = ordenClips(st.clips, st.inst.volgorde, st.seed);
  ul.replaceChildren(...lijst.map((c) => {
    if (!c.li) c.li = maakClipItem(c);
    return c.li;
  }));
  for (const c of st.clips) werkClipBij(c);
  $('clips-kop').hidden = !st.clips.length;
  const ok = st.clips.filter((c) => c.status === 'ok');
  const fotos = st.clips.filter((c) => c.soort === 'foto').length, videos = st.clips.length - fotos;
  const tot = ok.reduce((s, c) => s + (c.soort === 'foto' ? 0 : c.duur), 0);
  const deel = [];
  if (videos) deel.push(`${videos} video${videos === 1 ? '' : "'s"}${tot ? ` (${tijd(tot)})` : ''}`);
  if (fotos) deel.push(`${fotos} foto${fotos === 1 ? '' : "'s"}`);
  $('clips-telling').textContent = deel.join(' en ');
}

function maakClipItem(c) {
  const li = document.createElement('li');
  li.className = 'clip';
  const img = document.createElement('div');
  img.className = 'thumb';
  const info = document.createElement('div');
  info.className = 'info';
  const titel = document.createElement('div');
  titel.className = 'titel';
  titel.textContent = c.file.name;
  const sub = document.createElement('div');
  sub.className = 'sub';
  const spark = document.createElement('canvas');
  spark.className = 'spark';
  spark.setAttribute('height', '18');
  const balk = document.createElement('div');
  balk.className = 'balk';
  balk.append(document.createElement('i'));
  info.append(titel, sub, balk, spark);
  const knoppen = document.createElement('div');
  knoppen.className = 'knoppen';
  const ster = knop('☆', 'Favoriet: altijd gebruiken', () => { c.favoriet = !c.favoriet; werkClipBij(c); herbouw(); });
  ster.classList.add('ster');
  const aan = knop('✓', 'Gebruiken in de film', () => { c.gebruik = !c.gebruik; werkClipBij(c); herbouw(); });
  const weg = knop('✕', 'Verwijderen', () => {
    st.clips = st.clips.filter((x) => x !== c);
    URL.revokeObjectURL(c.url);
    if (magBewaren) inRij(() => opslag.wisBestand(c.id)).catch(() => {});
    tekenClips(); werkKnoppenBij(); herbouw();
  });
  knoppen.append(ster, aan, weg);
  li.append(img, info, knoppen);
  c.el = { li, img, sub, spark, balk, ster, aan };
  return li;
}
function knop(tekst, label, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = tekst; b.title = label; b.setAttribute('aria-label', label);
  b.addEventListener('click', fn);
  return b;
}
function herbouw() { bewaar(); if (st.plan) { clearTimeout(herbouwTimer); herbouwTimer = setTimeout(bouwFilm, 150); } }

function werkClipBij(c) {
  const e = c.el;
  if (!e) return;
  e.li.classList.toggle('uit', !c.gebruik);
  e.li.classList.toggle('fout', c.status === 'fout');
  if (c.thumb && !e.img.dataset.gezet) { e.img.style.backgroundImage = `url("${c.thumb}")`; e.img.dataset.gezet = '1'; }
  e.balk.hidden = c.status !== 'bezig' && c.status !== 'wacht';
  e.balk.firstChild.style.width = `${Math.round((c.voortgang || 0) * 100)}%`;
  const datum = new Date(c.datum).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
  if (c.status === 'fout') { e.sub.textContent = c.fout; e.sub.className = 'fouttekst'; }
  else e.sub.textContent = c.status === 'ok' ? `${c.soort === 'foto' ? 'Foto' : tijd(c.duur)} · ${datum} · ${c.w}×${c.h}${c.gebruikt ? ` · ${c.gebruikt}× in film` : ''}` : c.status === 'bezig' ? 'Mooiste momenten zoeken...' : 'Wacht op analyse';
  e.ster.textContent = c.favoriet ? '★' : '☆';
  e.ster.setAttribute('aria-pressed', c.favoriet);
  e.aan.textContent = c.gebruik ? '✓' : '○';
  e.aan.setAttribute('aria-pressed', c.gebruik);
  e.spark.hidden = c.status !== 'ok' || c.soort === 'foto';
  if (c.status === 'ok' && c.samples?.[0]?.score != null) tekenSpark(c);
}

function tekenSpark(c) {
  const cv = c.el.spark;
  if (!cv.clientWidth) return;
  const [W, H, dpr] = canvasMaat(cv);
  const cx = cv.getContext('2d');
  cx.clearRect(0, 0, W, H);
  // gekozen stukjes
  if (st.plan) {
    cx.fillStyle = 'rgba(255,195,92,.28)';
    for (const s of st.plan.segs) if (s.clip === c) cx.fillRect(s.bron / c.duur * W, 0, Math.max(2, s.nodig / c.duur * W), H);
  }
  cx.beginPath();
  c.samples.forEach((s, i) => {
    const x = s.t / c.duur * W, y = H - 2 * dpr - s.score * (H - 4 * dpr);
    i ? cx.lineTo(x, y) : cx.moveTo(x, y);
  });
  cx.strokeStyle = kleurVan(c);
  cx.lineWidth = 1.5 * dpr;
  cx.stroke();
}

function werkKnoppenBij() {
  const klaar = st.muziek?.analyse && st.clips.some((c) => c.status === 'ok' && c.gebruik);
  $('maak').disabled = !klaar || bezigMetAnalyse;
  const wachten = st.clips.filter((c) => c.status === 'wacht' || c.status === 'bezig').length;
  $('status').textContent = bezigMetAnalyse ? `Fragmenten analyseren, nog ${wachten}...` : !st.muziek ? 'Kies eerst een nummer.' : !st.clips.length ? 'Voeg video\'s of foto\'s toe.' : '';
  tekenClips();
}

// ---------- film ----------
function bouwFilm() {
  const m = st.muziek?.analyse;
  if (!m) return;
  leesFormulier();
  try {
    scoorClips(st.clips);
    st.plan = maakPlan(m, st.clips, { ...st.inst, seed: st.seed });
  } catch (e) {
    $('status').textContent = e.message;
    return;
  }
  st.herstelFilm = false;
  bewaar();
  for (const c of st.clips) c.gebruikt = st.plan.segs.filter((s) => s.clip === c).length;
  speler.laad(st.plan, m, st.inst);
  $('film').classList.toggle('staand', st.inst.formaat === 'staand');
  $('stap-film').hidden = false;
  $('groot-play').hidden = false;
  $('download').hidden = true;
  const typen = {};
  for (const s of st.plan.segs) if (s.in.type !== 'begin') typen[s.in.type] = (typen[s.in.type] || 0) + 1;
  const namen = { knip: 'harde knip op de beat', vervaag: 'overvloeien', veeg: 'veeg', zoom: 'zoom', flits: 'flits', dip: 'via zwart' };
  const overg = Object.entries(typen).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n}× ${namen[k]}`).join(', ');
  $('samenvatting').textContent = `${tijd(st.plan.eind)} lang, ${st.plan.segs.length} shots uit ${st.plan.aantalClips} beelden. Overgangen: ${overg}.` + (st.plan.notities.length ? ` Let op: ${st.plan.notities.join('; ')}.` : '');
  $('status').textContent = '';
  for (const c of st.clips) werkClipBij(c);
  tekenTijdlijn(0);
  toonTijd(0);
  speler.spring(0);
}

function toonTijd(t) {
  $('tijd').textContent = `${tijd(t)} / ${tijd(speler.duur)}`;
}

function tekenTijdlijn(t) {
  const p = st.plan, m = st.muziek?.analyse;
  const cv = $('tijdlijn');
  if (!p || !m) return;
  const [W, H, dpr] = canvasMaat(cv);
  const cx = cv.getContext('2d');
  cx.clearRect(0, 0, W, H);
  const golfH = H - 18 * dpr;
  cx.fillStyle = 'rgba(255,255,255,.18)';
  const n = m.pieken.length;
  for (let x = 0; x < W; x += 2 * dpr) {
    const tt = x / W * p.eind;
    const v = m.pieken[Math.min(n - 1, Math.floor(tt / m.duur * n))];
    const h = Math.max(1, v * golfH * 0.9);
    cx.fillRect(x, (golfH - h) / 2, 1.2 * dpr, h);
  }
  for (const s of p.segs) {
    const x0 = s.start / p.eind * W, x1 = s.eind / p.eind * W;
    cx.fillStyle = kleurVan(s.clip);
    cx.fillRect(x0 + 1 * dpr, H - 14 * dpr, Math.max(1, x1 - x0 - 2 * dpr), 12 * dpr);
    if (s.in.type !== 'knip' && s.in.type !== 'begin') {
      cx.fillStyle = '#fff';
      cx.beginPath();
      cx.arc(x0, H - 8 * dpr, 3 * dpr, 0, Math.PI * 2);
      cx.fill();
    }
  }
  const x = t / p.eind * W;
  cx.fillStyle = '#fff';
  cx.fillRect(x - 1 * dpr, 0, 2 * dpr, H);
}

$('maak').addEventListener('click', () => { ac.resume(); bouwFilm(); $('stap-film').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
$('variant').addEventListener('click', () => { speler.stop(); st.seed = (st.seed + 7919) | 0; bouwFilm(); });

async function speelPauze() {
  if (speler.speelt) speler.pauzeer();
  else { $('groot-play').hidden = true; await speler.speel(); }
  werkPlayBij();
}
function werkPlayBij() {
  $('play').textContent = speler.speelt ? '❚❚' : '▶';
  $('play').setAttribute('aria-label', speler.speelt ? 'Pauzeren' : 'Afspelen');
  $('groot-play').hidden = speler.speelt;
}
$('play').addEventListener('click', speelPauze);
$('groot-play').addEventListener('click', speelPauze);
$('film').addEventListener('click', () => { if (!opnemen) speelPauze(); });
speler.bijTijd = (t) => { toonTijd(t); tekenTijdlijn(t); };
speler.bijEinde = () => { werkPlayBij(); };
$('tijdlijn').addEventListener('click', async (e) => {
  if (!st.plan || opnemen) return;
  const r = e.currentTarget.getBoundingClientRect();
  await speler.spring((e.clientX - r.left) / r.width * st.plan.eind);
  werkPlayBij();
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && st.plan && !opnemen && !/INPUT|SELECT|BUTTON|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); speelPauze(); }
});

// ---------- opslaan ----------
let opnemen = false;
let vorigeUrl = null;
$('export').addEventListener('click', async () => {
  if (!st.plan) return;
  opnemen = true;
  $('export').disabled = true; $('variant').disabled = true; $('maak').disabled = true;
  $('export-stop').hidden = false;
  $('download').hidden = true;
  $('groot-play').hidden = true;
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* niet nodig */ }
  try {
    const blob = await speler.neemOp((p) => {
      $('export-status').textContent = `Opnemen... ${Math.round(p * 100)}%`;
    });
    if (blob) {
      if (vorigeUrl) URL.revokeObjectURL(vorigeUrl);
      vorigeUrl = URL.createObjectURL(blob);
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const naam = `${(st.inst.titel.trim() || 'vakantiefilm').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'vakantiefilm'}.${ext}`;
      const a = $('download');
      a.href = vorigeUrl; a.download = naam;
      a.textContent = `Download ${naam} (${(blob.size / 1e6).toFixed(0)} MB)`;
      a.hidden = false;
      a.click();
      $('export-status').textContent = 'Klaar. De video staat in je Downloads.';
    } else $('export-status').textContent = 'Opname gestopt.';
  } catch (e) {
    console.error(e);
    $('export-status').textContent = `Opslaan lukte niet: ${e.message}`;
  } finally {
    lock?.release?.();
    opnemen = false;
    $('export').disabled = false; $('variant').disabled = false;
    $('export-stop').hidden = true;
    werkKnoppenBij();
    werkPlayBij();
  }
});
$('export-stop').addEventListener('click', () => { speler.afbreken = true; });

window.addEventListener('resize', () => { tekenGolf(); tekenTijdlijn(speler.tijd); for (const c of st.clips) if (c.status === 'ok') tekenSpark(c); });

$('nieuw').addEventListener('click', async () => {
  if (opnemen || !confirm('Nieuwe montage beginnen? De bewaarde kopie in deze app wordt gewist. Je eigen bestanden blijven staan.')) return;
  clearTimeout(bewaarTimer);
  bewaarTimer = null;
  st.muziek = null; st.clips = []; // nog wachtende bestanden worden dan overgeslagen
  try { if (magBewaren) await inRij(opslag.wisAlles); } catch { alert('Wissen lukte niet. Probeer het opnieuw.'); }
  await bewaarRij;
  clearTimeout(bewaarTimer);
  location.reload();
});

// vorige montage terugzetten
async function herstel() {
  const main = document.querySelector('main');
  main.inert = true;
  let m = null, muziek = null;
  try {
    if (!await opslag.claimTabblad()) return;
    m = await opslag.leesMontage();
    if (m) {
      Object.assign(st.inst, m.inst, m.versie < 2 ? { formaat: 'staand' } : {});
      st.seed = m.seed; volgendId = m.volgendId; st.herstelFilm = m.film;
      for (const c of m.clips) {
        const file = await opslag.leesBestand(c.id);
        if (file) st.clips.push({ ...c, datum: c.datum ?? file.lastModified, file, url: URL.createObjectURL(file), voortgang: 0 });
      }
      if (m.muziek) muziek = await opslag.leesBestand('muziek');
      zetFormulier();
    }
    magBewaren = true;
  } catch (e) {
    console.warn('herstellen', e); // bijv. privevenster: dan werkt de app zonder bewaren
  } finally {
    main.inert = false;
    scoorClips(st.clips);
    werkKnoppenBij();
    toonBewaard();
  }
  await Promise.all([muziek && laadMuziek(muziek, true), analyseerWachtrij()]);
  if (st.herstelFilm && !st.plan && st.muziek?.analyse && !bezigMetAnalyse) bouwFilm();
}

zetFormulier();
werkKnoppenBij();
herstel();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
