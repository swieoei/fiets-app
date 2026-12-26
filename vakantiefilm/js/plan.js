// Maakt het draaiboek: knippen op de beat, overgangen kiezen, beste stukjes per clip zoeken.
import { scoreTussen } from './clips.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function kies(r, gewichten) {
  const tot = Object.values(gewichten).reduce((a, b) => a + b, 0);
  let x = r() * tot;
  for (const [k, w] of Object.entries(gewichten)) { if ((x -= w) <= 0) return k; }
  return Object.keys(gewichten)[0];
}

const LENGTES = { rustig: [8, 8, 4], gebalanceerd: [8, 4, 2], dynamisch: [4, 2, 1] };
const OVERLAP = new Set(['vervaag', 'veeg', 'zoom']);
const RAND = 0.2; // seconden die we aan begin en eind van een clip liever niet gebruiken

export function ordenClips(clips, volgorde, seed) {
  const lijst = clips.slice();
  if (volgorde === 'naam') lijst.sort((a, b) => a.file.name.localeCompare(b.file.name, 'nl', { numeric: true }));
  else if (volgorde === 'mix') {
    const r = rng(seed ^ 0x9e3779b9);
    for (let i = lijst.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [lijst[i], lijst[j]] = [lijst[j], lijst[i]]; }
  } else lijst.sort((a, b) => a.datum - b.datum || a.file.name.localeCompare(b.file.name, 'nl', { numeric: true }));
  return lijst;
}

export function maakPlan(muziek, alleClips, inst) {
  const r = rng(inst.seed);
  const clips = ordenClips(alleClips.filter((c) => c.ok && c.gebruik && c.duur >= 0.8), inst.volgorde, inst.seed);
  if (!clips.length) throw new Error("Geen bruikbare video's of foto's");
  const foto = (c) => c.soort === 'foto';
  const fotoDuur = Math.min(4, Math.max(0.6, LENGTES[inst.stijl][1] * muziek.beatDuur));
  const bruikbaar = (c) => foto(c) ? fotoDuur : Math.max(0.5, c.duur - 2 * RAND);
  const materiaal = clips.reduce((s, c) => s + bruikbaar(c), 0);
  const notities = [];

  // 1. lengte en einde
  let doel = Math.min(inst.lengte, muziek.duur);
  if (materiaal < doel * 0.95) {
    doel = Math.max(Math.min(15, muziek.duur), materiaal * 0.95);
    notities.push(`er is ${tijd(materiaal)} aan beeld, daarom wordt de film ${tijd(doel)}`);
  } else if (inst.lengte > muziek.duur + 1) notities.push(`het nummer duurt ${tijd(muziek.duur)}, dus de film ook`);
  const { beats, isTel1, energie, beatDuur } = muziek;
  let eind, uitfade;
  if (muziek.duur - doel < 4) { eind = muziek.duur; uitfade = 1.5; }
  else {
    let beste = doel, afst = Infinity;
    beats.forEach((t, i) => { if (isTel1[i] && Math.abs(t - doel) < afst && t > 10) { afst = Math.abs(t - doel); beste = t; } });
    eind = beste + Math.min(1.5, beatDuur * 2);
    uitfade = 3;
  }

  // 2. knippunten op de beat
  const grenzen = [0];
  let cur = isTel1.findIndex((d, i) => d && beats[i] >= 1.2);
  if (cur < 0) cur = 0;
  if (beats[cur] > 0.6) grenzen.push(beats[cur]);
  const energieRond = (i) => { let s = 0, n = 0; for (let k = i; k < Math.min(i + 4, energie.length); k++) { s += energie[k]; n++; } return n ? s / n : 0.5; };
  while (cur < beats.length && beats[cur] < eind - 0.8) {
    const e = energieRond(cur);
    const band = e > 0.68 ? 2 : e > 0.4 ? 1 : 0;
    let L = LENGTES[inst.stijl][band];
    if (L >= 4 && r() < 0.25) L /= 2;
    else if (L <= 4 && band < 2 && r() < 0.1) L *= 2;
    while (L * beatDuur < 0.55) L *= 2;
    while (L * beatDuur > 7 && L > 1) L /= 2;
    let volgende = cur + L;
    if (L >= 4) { // liefst op een eerste tel uitkomen
      for (const dd of [0, 1, -1, 2, -2]) { const k = volgende + dd; if (k > cur && isTel1[k]) { volgende = k; break; } }
    }
    if (volgende >= beats.length || beats[volgende] > eind - 0.8) break;
    grenzen.push(beats[volgende]);
    cur = volgende;
  }
  if (eind - grenzen[grenzen.length - 1] < 1.2 && grenzen.length > 1) grenzen.pop();
  grenzen.push(eind);

  const beatIndex = (t) => { let lo = 0, hi = beats.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (beats[m] <= t + 1e-3) lo = m; else hi = m - 1; } return lo; };
  const sectieSet = new Map(muziek.secties.map((s) => [s.beat, s]));

  const segs = [];
  for (let j = 0; j + 1 < grenzen.length; j++) {
    const bi = beatIndex(grenzen[j]);
    segs.push({ j, start: grenzen[j], eind: grenzen[j + 1], energie: energieRond(bi), bi });
  }

  // 3. overgangen
  let vorigeType = 'knip';
  for (let j = 1; j < segs.length; j++) {
    const s = segs[j], e = s.energie;
    const tel1 = isTel1[s.bi] && Math.abs(beats[s.bi] - s.start) < 0.01;
    let sectie = null;
    for (let k = s.bi - 2; k <= s.bi + 2; k++) if (sectieSet.has(k)) sectie = sectieSet.get(k);
    let type;
    const st = inst.stijl;
    if (sectie) type = sectie.op ? (st === 'rustig' ? 'dip' : 'flits') : 'dip';
    else if (e < 0.38) type = kies(r, st === 'rustig' ? { vervaag: 7, knip: 3 } : st === 'gebalanceerd' ? { vervaag: 6, knip: 4 } : { vervaag: 4, knip: 6 });
    else if (e < 0.68 || !tel1) type = kies(r, st === 'rustig' ? { knip: 5, vervaag: 5 } : st === 'gebalanceerd' ? { knip: 7, vervaag: 2, zoom: 1 } : { knip: 55, zoom: 20, veeg: 20, flits: 5 });
    else type = kies(r, st === 'rustig' ? { knip: 6, vervaag: 4 } : st === 'gebalanceerd' ? { knip: 50, zoom: 20, veeg: 15, flits: 15 } : { knip: 35, zoom: 25, veeg: 25, flits: 15 });
    if (type !== 'knip' && type === vorigeType && type !== 'vervaag') type = 'knip';
    let d = 0;
    if (type === 'vervaag') d = Math.min(st === 'rustig' ? 1.2 : 0.8, Math.max(0.3, beatDuur * (st === 'rustig' ? 1 : e < 0.38 ? 1 : 0.5)));
    if (type === 'veeg') d = 0.36;
    if (type === 'zoom') d = 0.32;
    if (type === 'flits') d = 0.3;
    if (type === 'dip') d = Math.min(0.9, beatDuur * 1.5);
    if (OVERLAP.has(type)) {
      const max = 0.8 * Math.min(segs[j - 1].eind - segs[j - 1].start, s.eind - s.start);
      if (d > max) d = max;
      if (d < 0.15) { type = 'knip'; d = 0; }
    }
    s.in = { type, d };
    segs[j - 1].uit = { type, d };
    vorigeType = type;
  }
  for (const s of segs) {
    s.in = s.in || { type: 'begin', d: 0 };
    s.uit = s.uit || { type: 'einde', d: 0 };
    s.voor = OVERLAP.has(s.in.type) ? s.in.d / 2 : 0;
    s.na = OVERLAP.has(s.uit.type) ? s.uit.d / 2 : 0;
    s.snelheid = 1;
    if (inst.stijl !== 'dynamisch' && s.energie < 0.3 && r() < 0.45) s.snelheid = 0.7;
    s.nodig = (s.eind - s.start + s.voor + s.na) * s.snelheid;
  }

  // 4. segmenten verdelen over de clips
  const N = segs.length;
  const mediaan = segs.map((s) => s.nodig).sort((a, b) => a - b)[Math.floor(N / 2)];
  const gewicht = (c) => (c.topScore || 0.3) * Math.sqrt(Math.max(1, bruikbaar(c))) * (c.favoriet ? 1.8 : 1);
  const cap = (c) => foto(c) ? 1 : Math.max(1, Math.floor(bruikbaar(c) / (mediaan + 0.4)));
  let gekozen = clips;
  if (N < clips.length) {
    const rang = clips.slice().sort((a, b) => (b.favoriet - a.favoriet) || (gewicht(b) - gewicht(a))).slice(0, N);
    const set = new Set(rang);
    gekozen = clips.filter((c) => set.has(c));
    notities.push(`${clips.length - N} beeld${clips.length - N === 1 ? '' : 'en'} niet gebruikt (te weinig ruimte in de muziek)`);
  }
  const aantal = new Map(gekozen.map((c) => [c, 1]));
  let rest = N - gekozen.length;
  while (rest > 0) {
    let best = null, bw = -1;
    for (const c of gekozen) {
      const n = aantal.get(c);
      const w = gewicht(c) / (n + 0.5) * (n < cap(c) ? 1 : 0.05);
      if (w > bw) { bw = w; best = c; }
    }
    aantal.set(best, aantal.get(best) + 1);
    rest--;
  }

  // 5. per clip de beste stukjes (chronologisch binnen de clip)
  let si = 0;
  for (const c of gekozen) {
    const k = aantal.get(c);
    const mijn = segs.slice(si, si + k);
    si += k;
    if (foto(c)) { // elke foto een keer: extra stukken worden een langer shot
      const s = mijn[0], z = mijn[k - 1];
      s.eind = z.eind; s.uit = z.uit; s.na = z.na;
      s.snelheid = 1; s.bron = 0; s.clip = c;
      s.nodig = s.eind - s.start + s.voor + s.na;
      for (const x of mijn.slice(1)) x.weg = true;
      continue;
    }
    const L = Math.min(bruikbaar(c), mijn.map((s) => s.nodig).sort((a, b) => a - b)[Math.floor(k / 2)]);
    const bezet = [];
    const starts = [];
    for (let i = 0; i < k; i++) {
      let bs = null, bsc = -1;
      for (let overlapOk = 0; overlapOk < 2 && bs == null; overlapOk++) {
        for (let a = RAND; a + L <= c.duur - RAND + 1e-6; a += 0.1) {
          if (!overlapOk && bezet.some(([x, y]) => a < y + 0.25 && a + L > x - 0.25)) continue;
          const sc = scoreTussen(c, a, a + L) * (0.92 + 0.08 * r());
          if (sc > bsc) { bsc = sc; bs = a; }
        }
      }
      if (bs == null) bs = Math.max(0, (c.duur - L) / 2);
      bezet.push([bs, bs + L]);
      starts.push(bs + L / 2);
    }
    starts.sort((a, b) => a - b);
    let vorigEind = 0;
    mijn.forEach((s, i) => {
      if (s.nodig > c.duur - 0.05) { // clip te kort: iets vertragen
        s.snelheid = Math.max(0.5, s.snelheid * (c.duur - 0.05) / s.nodig);
        s.nodig = (s.eind - s.start + s.voor + s.na) * s.snelheid;
      }
      let a = starts[i] - s.nodig / 2;
      a = Math.max(a, vorigEind + 0.1);
      a = Math.min(a, c.duur - s.nodig - 0.02);
      a = Math.max(0, a);
      s.clip = c;
      s.bron = a;
      vorigEind = a + s.nodig;
    });
  }

  // 6. beeldeffecten: langzaam in- of uitzoomen, puls op sterke beats
  const shots = segs.filter((s) => !s.weg);
  for (const s of shots) {
    const z0 = 1.02 + r() * 0.04;
    const z1 = r() < 0.55 ? z0 + 0.05 + r() * 0.03 : Math.max(1, z0 - 0.04);
    const ang = r() * Math.PI * 2;
    s.kb = { z0, z1, dx: Math.cos(ang) * 0.015, dy: Math.sin(ang) * 0.012 };
    // foto: over het bijgesneden deel schuiven, niet sneller dan prettig kijkt
    if (foto(s.clip)) s.kb.schuif = (ang < Math.PI ? 1 : -1) * Math.min(0.6, 0.13 * (s.eind - s.start));
  }
  const pulsen = inst.stijl === 'rustig' ? [] : beats.filter((t, i) => t < eind - 2 && energie[i] > (inst.stijl === 'dynamisch' ? 0.6 : 0.78) && (inst.stijl === 'dynamisch' || isTel1[i]));

  return { segs: shots, eind, uitfade, pulsen, notities, aantalClips: gekozen.length };
}

export function tijd(s) {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
