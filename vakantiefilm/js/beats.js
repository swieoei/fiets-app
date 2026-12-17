// Muziekanalyse, volledig lokaal: tempo, beats, eerste tel van de maat, energie en secties.
const SR = 22050;
const N = 1024;
const HOP = 256;
const FPS = SR / HOP;

function maakFFT(n) {
  const lv = Math.log2(n);
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < lv; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tre = re[b] * cos[k] + im[b] * sin[k];
          const tim = -re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tre; im[b] = im[a] - tim; re[a] += tre; im[a] += tim;
        }
      }
    }
  };
}

const pauze = () => new Promise((r) => setTimeout(r, 0));

function gemiddeldeFilter(x, w) {
  const out = new Float32Array(x.length);
  let s = 0;
  const h = Math.floor(w / 2);
  for (let i = 0; i < Math.min(x.length, h); i++) s += x[i];
  for (let i = 0; i < x.length; i++) {
    const add = i + h, rem = i - h - 1;
    if (add < x.length) s += x[add];
    if (rem >= 0) s -= x[rem];
    const lo = Math.max(0, i - h), hi = Math.min(x.length - 1, i + h);
    out[i] = s / (hi - lo + 1);
  }
  return out;
}

function percentiel(arr, p) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))] ?? 0;
}

export async function analyseerMuziek(file, ac, voortgang = () => {}) {
  const data = await file.arrayBuffer();
  voortgang(0.05, 'Muziek inlezen');
  const buffer = await ac.decodeAudioData(data);
  voortgang(0.2, 'Ritme zoeken');

  // naar mono 22 kHz voor de analyse
  const off = new OfflineAudioContext(1, Math.ceil(buffer.duration * SR), SR);
  const src = off.createBufferSource();
  src.buffer = buffer;
  src.connect(off.destination);
  src.start();
  const mono = (await off.startRendering()).getChannelData(0);

  const frames = Math.max(1, Math.floor((mono.length - N) / HOP) + 1);
  const fft = maakFFT(N);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const maxBin = Math.floor(8000 / SR * N);
  const lowBin = Math.max(2, Math.floor(160 / SR * N));
  const re = new Float32Array(N), im = new Float32Array(N);
  let prev = new Float32Array(maxBin), cur = new Float32Array(maxBin);
  const flux = new Float32Array(frames), laag = new Float32Array(frames), rms = new Float32Array(frames);

  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let e = 0;
    for (let i = 0; i < N; i++) { const v = mono[o + i] || 0; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    let s = 0, sl = 0;
    for (let k = 1; k < maxBin; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = m;
      const d = m - prev[k];
      if (d > 0) { s += d; if (k <= lowBin) sl += d; }
    }
    flux[f] = s; laag[f] = sl;
    const t = prev; prev = cur; cur = t;
    if ((f & 2047) === 0) { voortgang(0.2 + 0.5 * f / frames, 'Ritme zoeken'); await pauze(); }
  }

  // onset-curve: lokaal gemiddelde eraf, alleen pieken, genormaliseerd
  const gem = gemiddeldeFilter(flux, Math.round(FPS * 0.5));
  const onset = new Float32Array(frames);
  let som = 0, som2 = 0;
  for (let i = 0; i < frames; i++) { const v = Math.max(0, flux[i] - gem[i]); onset[i] = v; som += v; som2 += v * v; }
  const sd = Math.sqrt(Math.max(1e-9, som2 / frames - (som / frames) ** 2));
  for (let i = 0; i < frames; i++) onset[i] /= sd;

  // tempo via autocorrelatie, met voorkeur rond 120 bpm
  voortgang(0.75, 'Tempo bepalen');
  const minLag = Math.floor(FPS * 60 / 200), maxLag = Math.ceil(FPS * 60 / 60);
  const ac2 = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = lag; i < frames; i++) s += onset[i] * onset[i - lag];
    ac2[lag] = s / (frames - lag);
  }
  let besteLag = minLag, beste = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 * FPS / lag;
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const v = ac2[lag] * w;
    if (v > beste) { beste = v; besteLag = lag; }
  }
  const a = ac2[besteLag - 1], b = ac2[besteLag], c = ac2[besteLag + 1];
  const verschuif = (a - 2 * b + c) !== 0 ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
  let periode = besteLag + Math.max(-0.5, Math.min(0.5, verschuif));
  let bpm = 60 * FPS / periode;
  while (bpm < 70) { bpm *= 2; periode /= 2; }
  while (bpm > 180) { bpm /= 2; periode *= 2; }

  // beat tracking met dynamisch programmeren (Ellis 2007)
  voortgang(0.85, 'Beats plaatsen');
  const lokaal = gemiddeldeFilter(onset, Math.max(3, Math.round(periode / 16)));
  const score = new Float32Array(frames), terug = new Int32Array(frames).fill(-1);
  const strak = 100;
  for (let t = 0; t < frames; t++) {
    const lo = Math.max(0, t - Math.round(2 * periode)), hi = t - Math.round(periode / 2);
    let best = -Infinity, bi = -1;
    for (let p = lo; p <= hi; p++) {
      const v = score[p] - strak * Math.log((t - p) / periode) ** 2;
      if (v > best) { best = v; bi = p; }
    }
    score[t] = lokaal[t] + (bi >= 0 ? best : 0);
    terug[t] = bi;
  }
  let t = frames - 1, maxS = -Infinity;
  for (let i = Math.max(0, frames - Math.round(periode)); i < frames; i++) if (score[i] > maxS) { maxS = score[i]; t = i; }
  const beatFrames = [];
  while (t >= 0) { beatFrames.push(t); t = terug[t]; }
  beatFrames.reverse();
  const naarTijd = (f) => (f * HOP + N / 2) / SR;
  const beats = beatFrames.map(naarTijd);

  // eerste tel van de maat: fase (4/4) met de meeste bas-aanslagen
  let fase = 0, faseScore = -Infinity;
  for (let k = 0; k < 4; k++) {
    let s = 0;
    for (let i = k; i < beatFrames.length; i += 4) {
      const f = beatFrames[i];
      for (let d = -2; d <= 2; d++) { const g = f + d; if (g >= 0 && g < frames) s += laag[g] + 0.3 * onset[g]; }
    }
    if (s > faseScore) { faseScore = s; fase = k; }
  }
  const isTel1 = beats.map((_, i) => i >= fase && (i - fase) % 4 === 0);

  // energie per beat (luidheid + drukte), gladgestreken en 0..1
  const ruw = beatFrames.map((f, i) => {
    const eind = i + 1 < beatFrames.length ? beatFrames[i + 1] : Math.min(frames, f + Math.round(periode));
    let s = 0, o = 0, n = 0;
    for (let g = f; g < eind; g++) { s += rms[g]; o += onset[g]; n++; }
    return n ? [s / n, o / n] : [0, 0];
  });
  const luid = gemiddeldeFilter(Float32Array.from(ruw, (r) => r[0]), 7);
  const druk = gemiddeldeFilter(Float32Array.from(ruw, (r) => r[1]), 7);
  const norm = (arr) => {
    const lo = percentiel(arr, 0.05), hi = percentiel(arr, 0.95);
    return Float32Array.from(arr, (v) => Math.max(0, Math.min(1, (v - lo) / Math.max(1e-9, hi - lo))));
  };
  const l = norm(luid), d = norm(druk);
  const energie = Float32Array.from(l, (v, i) => 0.7 * v + 0.3 * d[i]);

  // sectiegrenzen: duidelijke sprong in energie op een eerste tel
  const secties = [];
  let laatste = -99;
  for (let i = 8; i < beats.length - 8; i++) {
    if (!isTel1[i] || i - laatste < 16) continue;
    let voor = 0, na = 0;
    for (let k = 1; k <= 8; k++) { voor += energie[i - k]; na += energie[i + k - 1]; }
    const sprong = (na - voor) / 8;
    if (Math.abs(sprong) > 0.22) { secties.push({ beat: i, op: sprong > 0 }); laatste = i; }
  }

  // golfvorm voor de weergave
  const PIEKEN = 900;
  const pieken = new Float32Array(PIEKEN);
  const per = mono.length / PIEKEN;
  for (let p = 0; p < PIEKEN; p++) {
    let m = 0;
    const s = Math.floor(p * per), e = Math.floor((p + 1) * per);
    for (let i = s; i < e; i += 4) { const v = Math.abs(mono[i]); if (v > m) m = v; }
    pieken[p] = m;
  }

  voortgang(1, 'Klaar');
  return { buffer, duur: buffer.duration, bpm, beats, isTel1, energie, secties, pieken, beatDuur: 60 / bpm };
}
