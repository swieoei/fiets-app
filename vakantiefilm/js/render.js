// Speelt het draaiboek af op een canvas (voorvertoning) en neemt het op (opslaan). Alles lokaal.
import { zoekNaar, laadFoto } from './clips.js';

const POOL = 6;     // video-elementen die om de beurt gebruikt worden
const VOORUIT = 4;  // zoveel segmenten vooruit klaarzetten

const ease = (q) => q < 0.5 ? 2 * q * q : 1 - (-2 * q + 2) ** 2 / 2;
const klem = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

function nieuweVideo() {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v._seg = -1; v._clip = null; v._klaar = null;
  return v;
}

export class Speler {
  constructor(canvas, ac) {
    this.cv = canvas;
    this.cx = canvas.getContext('2d', { alpha: false });
    this.ac = ac;
    this.els = Array.from({ length: POOL }, nieuweVideo);
    this.klein = document.createElement('canvas');
    this.kleinCx = this.klein.getContext('2d');
    this.gain = ac.createGain();
    this.gain.connect(ac.destination);
    this.speelt = false;
    this.pos = 0;
    this.bijTijd = () => {};
    this.bijEinde = () => {};
  }

  laad(plan, muziek, opties) {
    this.stop();
    this.plan = plan; this.muziek = muziek; this.opties = opties;
    const lang = opties.kwaliteit === 720 ? 720 : 1080;
    const kort = Math.round(lang * 16 / 9);
    [this.cv.width, this.cv.height] = opties.formaat === 'staand' ? [lang, kort] : [kort, lang];
    const ka = this.cv.width / this.cv.height;
    this.klein.width = 96; this.klein.height = Math.max(32, Math.round(96 / ka));
    for (const el of this.els) { el._seg = -1; el._klaar = null; }
    this.pos = 0;
    this.teken(0);
  }

  get duur() { return this.plan ? this.plan.eind : 0; }
  get tijd() { return this.speelt ? this.ac.currentTime - this.t0 : this.pos; }

  el(j) { return this.els[j % POOL]; }

  zichtbaar(s) { return [s.start - s.voor, s.eind + s.na]; }

  // zet segment j klaar op het juiste bronmoment voor tijd t
  zetKlaar(j, t = null) {
    const s = this.plan.segs[j];
    if (!s) return Promise.resolve();
    const el = this.el(j);
    if (el._seg === j && t == null) return el._klaar;
    el._seg = j;
    const [vs] = this.zichtbaar(s);
    const doel = s.bron + Math.max(0, (t ?? vs) - vs) * s.snelheid;
    el.pause();
    const tok = {};
    el._tok = tok; el._bezig = true;
    el._klaar = (async () => {
      try {
        if (s.clip.soort === 'foto') {
          if (el._fotoClip === s.clip && el._foto) return;
          el._foto?.close();
          el._foto = null; el._fotoClip = s.clip;
          const b = await laadFoto(s.clip.file);
          if (el._tok === tok) el._foto = b; else b.close();
          return;
        }
        el._foto?.close();
        el._foto = null; el._fotoClip = null;
        if (el._clip !== s.clip) {
          el._clip = s.clip;
          el.src = s.clip.url;
          await new Promise((ok) => { el.addEventListener('loadeddata', ok, { once: true }); el.addEventListener('error', ok, { once: true }); });
        }
        el.playbackRate = s.snelheid;
        await zoekNaar(el, Math.min(doel, s.clip.duur - 0.05));
      } catch { /* toon wat er is */ } finally {
        if (el._tok === tok) el._bezig = false;
      }
    })();
    return el._klaar;
  }

  actief(t) {
    const uit = [];
    const segs = this.plan.segs;
    for (let j = Math.max(0, this.huidig - 2); j < segs.length; j++) {
      const [a, b] = this.zichtbaar(segs[j]);
      if (a > t) break;
      if (t < b) uit.push(j);
    }
    return uit;
  }

  zoekIndex(t) {
    const segs = this.plan.segs;
    let i = 0;
    while (i + 1 < segs.length && segs[i + 1].start - segs[i + 1].voor <= t) i++;
    return i;
  }

  async speel(vanaf = this.pos, { voorStart } = {}) {
    if (!this.plan || this.speelt) return;
    if (vanaf >= this.duur - 0.05) vanaf = 0;
    await this.ac.resume();
    this.huidig = this.zoekIndex(vanaf);
    for (const el of this.els) el._seg = -1;
    const klaar = [];
    for (let j = Math.max(0, this.huidig - 1); j <= this.huidig + VOORUIT && j < this.plan.segs.length; j++) klaar.push(this.zetKlaar(j, vanaf));
    await Promise.all(klaar);
    this.teken(vanaf);
    if (voorStart) await voorStart();

    const bron = this.ac.createBufferSource();
    bron.buffer = this.muziek.buffer;
    bron.connect(this.gain);
    const nu = this.ac.currentTime + 0.08;
    this.t0 = nu - vanaf;
    const g = this.gain.gain;
    g.cancelScheduledValues(0);
    const fadeStart = this.duur - this.plan.uitfade;
    g.setValueAtTime(vanaf > fadeStart ? klem(1 - (vanaf - fadeStart) / this.plan.uitfade) : 1, nu);
    if (vanaf < fadeStart) g.setValueAtTime(1, this.t0 + fadeStart);
    g.linearRampToValueAtTime(0.0001, this.t0 + this.duur);
    bron.start(nu, vanaf, this.duur - vanaf + 0.2);
    this.bron = bron;
    this.speelt = true;
    const lus = () => {
      if (!this.speelt) return;
      const t = this.tijd;
      if (t >= this.duur) { this.pos = this.duur; this.stop(true); this.teken(this.duur); this.bijEinde(); return; }
      this.stuur(t);
      this.teken(t);
      this.bijTijd(t);
      this.volgende(lus);
    };
    this.volgende(lus);
  }

  // op de achtergrond staat requestAnimationFrame stil; dan met een timer verder (tab speelt geluid, dus niet afgeremd)
  volgende(f) {
    if (document.hidden) this.timer = setTimeout(f, 33);
    else this.raf = requestAnimationFrame(f);
  }

  pauzeer() {
    if (!this.speelt) return;
    this.pos = this.tijd;
    this.stop();
  }

  stop(einde = false) {
    if (this.speelt && !einde) this.pos = this.tijd;
    this.speelt = false;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    try { this.bron?.stop(); } catch { /* al gestopt */ }
    this.bron = null;
    for (const el of this.els) el.pause();
  }

  async spring(t) {
    const was = this.speelt;
    this.stop();
    this.pos = klem(t, 0, this.duur);
    if (was) return this.speel(this.pos);
    if (!this.plan) return;
    this.huidig = this.zoekIndex(this.pos);
    for (const el of this.els) el._seg = -1;
    await Promise.all(this.actief(this.pos).map((j) => this.zetKlaar(j, this.pos)));
    this.teken(this.pos);
    this.bijTijd(this.pos);
  }

  // video-elementen laten lopen, bijsturen en vooruit klaarzetten
  stuur(t) {
    const segs = this.plan.segs;
    while (this.huidig + 1 < segs.length && segs[this.huidig + 1].start - segs[this.huidig + 1].voor <= t) this.huidig++;
    for (let j = this.huidig + 1; j <= this.huidig + VOORUIT && j < segs.length; j++) this.zetKlaar(j);
    const actief = new Set(this.actief(t));
    for (const j of actief) {
      const el = this.el(j), s = segs[j];
      if (el._seg !== j) { this.zetKlaar(j, t); continue; }
      if (s.clip.soort === 'foto') continue;
      const [vs] = this.zichtbaar(s);
      const verwacht = s.bron + (t - vs) * s.snelheid;
      if (el.paused && !el._bezig && !el.seeking && verwacht < s.clip.duur - 0.05) el.play().catch(() => {});
      if (!el._bezig && !el.seeking && Math.abs(el.currentTime - verwacht) > 0.3 && verwacht < s.clip.duur - 0.1) el.currentTime = verwacht;
    }
    for (let k = 0; k < POOL; k++) {
      const el = this.els[k];
      if (!el.paused && !actief.has(el._seg)) el.pause();
    }
  }

  tekenBeeld(el, z, dx, dy, alpha, blur, schuif = 0) {
    if (!el || el.readyState < 2) return;
    const vw = el.videoWidth ?? el.width, vh = el.videoHeight ?? el.height;
    if (!vw) return;
    const { cx, cv } = this;
    const W = cv.width, H = cv.height;
    const va = vw / vh, ca = W / H;
    const filters = [];
    if (this.opties.kleur) filters.push('saturate(1.12) contrast(1.05) brightness(1.02)');
    if (blur > 0.5) filters.push(`blur(${blur.toFixed(1)}px)`);
    cx.save();
    cx.globalAlpha = alpha;
    const passend = (this.opties.formaat === 'staand' && this.opties.vullen && va > ca) || Math.abs(Math.log(va / ca)) < 0.3;
    if (!passend) {
      // achtergrond: zelfde beeld, groot en wazig, iets donkerder
      const k = this.klein, kc = this.kleinCx;
      const ks = Math.max(k.width / vw, k.height / vh);
      kc.filter = 'blur(3px)';
      kc.drawImage(el, (k.width - vw * ks) / 2 - 4, (k.height - vh * ks) / 2 - 4, vw * ks + 8, vh * ks + 8);
      cx.imageSmoothingQuality = 'high';
      cx.filter = 'brightness(0.55) saturate(1.1)';
      cx.drawImage(k, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
    }
    cx.filter = filters.length ? filters.join(' ') : 'none';
    const s = (passend ? Math.max(W / vw, H / vh) : Math.min(W / vw, H / vh) * 0.98) * z;
    const overX = passend ? Math.max(0, vw * s - W) : 0, overY = passend ? Math.max(0, vh * s - H) : 0;
    cx.translate(W / 2 + dx * W + schuif * overX, H / 2 + dy * H + schuif * overY);
    cx.drawImage(el, -vw * s / 2, -vh * s / 2, vw * s, vh * s);
    cx.restore();
  }

  teken(t) {
    const { cx, cv } = this;
    const W = cv.width, H = cv.height;
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, W, H);
    if (!this.plan) return;
    if (this.huidig == null) this.huidig = this.zoekIndex(t);

    // puls op sterke beats
    let puls = 0;
    for (const p of this.plan.pulsen) {
      if (p > t) break;
      if (t - p < 0.18) puls = 0.022 * (1 - (t - p) / 0.18) ** 2;
    }

    for (const j of this.actief(t)) {
      const s = this.plan.segs[j];
      const el = this.el(j);
      if (el._seg !== j) continue;
      const p = klem((t - s.start) / (s.eind - s.start));
      let z = s.kb.z0 + (s.kb.z1 - s.kb.z0) * p;
      let dx = s.kb.dx * (p - 0.5), dy = s.kb.dy * (p - 0.5);
      let alpha = 1, blur = 0;
      if (s.voor > 0 && t < s.start + s.voor) {
        const q = klem((t - (s.start - s.voor)) / (2 * s.voor));
        if (s.in.type === 'vervaag') alpha = q;
        if (s.in.type === 'veeg') { dx += (1 - ease(q)) * 1.05; blur = Math.sin(Math.PI * q) * 14; }
        if (s.in.type === 'zoom') { z *= 1 + 0.28 * (1 - ease(q)); alpha = klem(q * 2); blur = (1 - q) * 6; }
      }
      if (s.na > 0 && t > s.eind - s.na) {
        const q = klem((t - (s.eind - s.na)) / (2 * s.na));
        if (s.uit.type === 'veeg') { dx -= ease(q) * 1.05; blur = Math.sin(Math.PI * q) * 14; }
        if (s.uit.type === 'zoom') { z *= 1 + 0.35 * ease(q); blur = q * 6; }
      }
      this.tekenBeeld(s.clip.soort === 'foto' ? el._foto : el, z * (1 + puls), dx, dy, alpha, blur, (s.kb.schuif || 0) * (p - 0.5));
    }

    // flits en dip rond het knippunt
    for (let j = Math.max(1, this.huidig - 1); j <= this.huidig + 1 && j < this.plan.segs.length; j++) {
      const s = this.plan.segs[j];
      if ((s.in.type === 'flits' || s.in.type === 'dip') && Math.abs(t - s.start) < s.in.d / 2) {
        const a = 1 - Math.abs(t - s.start) / (s.in.d / 2);
        cx.fillStyle = s.in.type === 'flits' ? `rgba(255,250,240,${(a ** 1.5).toFixed(3)})` : `rgba(0,0,0,${a.toFixed(3)})`;
        cx.fillRect(0, 0, W, H);
      }
    }

    // inloop en uitloop
    let zwart = 0;
    if (t < 0.8) zwart = 1 - t / 0.8;
    const uit = Math.min(2, this.plan.uitfade);
    if (t > this.duur - uit) zwart = Math.max(zwart, (t - (this.duur - uit)) / uit);
    if (zwart > 0) { cx.fillStyle = `rgba(0,0,0,${klem(zwart).toFixed(3)})`; cx.fillRect(0, 0, W, H); }

    // titel
    const titel = this.opties.titel?.trim();
    if (titel && t > 0.5 && t < 5) {
      const a = klem(Math.min((t - 0.5) / 0.7, (5 - t) / 0.8));
      const fs = Math.round(Math.min(W, H) * 0.085);
      cx.save();
      cx.globalAlpha = a;
      cx.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.shadowColor = 'rgba(0,0,0,.55)';
      cx.shadowBlur = fs * 0.4;
      cx.fillStyle = '#fff';
      const y = H * 0.5 + (1 - a) * fs * 0.25;
      cx.fillText(titel, W / 2, y, W * 0.9);
      cx.restore();
    }
  }

  // opnemen in echte tijd; geeft een Blob terug
  async neemOp(voortgang = () => {}) {
    const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const type = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    if (!type) throw new Error('Deze browser kan niet opnemen');
    this.stop();
    const beeld = this.cv.captureStream(30);
    const dest = this.ac.createMediaStreamDestination();
    this.gain.connect(dest);
    const stroom = new MediaStream([...beeld.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stroom, { mimeType: type, videoBitsPerSecond: this.cv.height >= 1080 || this.cv.width >= 1080 ? 14e6 : 7e6, audioBitsPerSecond: 192000 });
    const stukken = [];
    rec.ondataavailable = (e) => { if (e.data.size) stukken.push(e.data); };
    const klaar = new Promise((ok) => { rec.onstop = ok; });
    const oudTijd = this.bijTijd, oudEinde = this.bijEinde;
    this.afbreken = false;
    try {
      await new Promise((ok) => {
        this.bijTijd = (t) => { oudTijd(t); voortgang(t / this.duur); if (this.afbreken) { this.stop(); ok(); } };
        this.bijEinde = () => { oudEinde(); ok(); };
        this.pos = 0;
        this.speel(0, { voorStart: async () => { rec.start(1000); } });
      });
      await new Promise((ok) => setTimeout(ok, 250));
      rec.stop();
      await klaar;
    } finally {
      this.bijTijd = oudTijd; this.bijEinde = oudEinde;
      this.gain.disconnect(dest);
      beeld.getTracks().forEach((t) => t.stop());
    }
    if (this.afbreken) return null;
    return new Blob(stukken, { type: type.split(';')[0] });
  }
}
