// Leest downloads van Google Foto's (zip) en de opnamedatum uit mp4/mov. Alles lokaal.
export const isVideo = (f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv|3gp)$/i.test(f.name);
export const isFoto = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|heic|heif)$/i.test(f.name);
export const isZip = (f) => /\.zip$/i.test(f.name) || /^application\/(x-)?zip/.test(f.type);

const kijk = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
const u64 = (d, o) => Number(d.getBigUint64(o, true));

// Geeft de video's en foto's in een zip als bestanden terug. Grote zips worden niet in het geheugen geladen.
export async function beeldUitZip(zip) {
  const staartVan = Math.max(0, zip.size - 65557);
  const s = await kijk(zip, staartVan, zip.size);
  let e = s.byteLength - 22;
  while (e >= 0 && s.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Deze zip is beschadigd of niet volledig gedownload.');
  let grootte = s.getUint32(e + 12, true), begin = s.getUint32(e + 16, true);
  if (e >= 20 && s.getUint32(e - 20, true) === 0x07064b50) { // zip64 (groter dan 4 GB)
    const p = u64(s, e - 12);
    const z = await kijk(zip, p, p + 56);
    if (z.getUint32(0, true) !== 0x06064b50) throw new Error('Deze zip is beschadigd.');
    grootte = u64(z, 40); begin = u64(z, 48);
  }
  const d = await kijk(zip, begin, begin + grootte);
  const uit = [];
  for (let o = 0; o + 46 <= d.byteLength;) {
    if (d.getUint32(o, true) !== 0x02014b50) throw new Error('Deze zip is beschadigd.');
    const vlag = d.getUint16(o + 8, true), methode = d.getUint16(o + 10, true);
    const tijd = d.getUint16(o + 12, true), dag = d.getUint16(o + 14, true);
    let klein = d.getUint32(o + 20, true), groot = d.getUint32(o + 24, true), plek = d.getUint32(o + 42, true);
    const nl = d.getUint16(o + 28, true), xl = d.getUint16(o + 30, true), cl = d.getUint16(o + 32, true);
    const pad = new TextDecoder().decode(new Uint8Array(d.buffer, o + 46, nl));
    for (let x = o + 46 + nl, eind = x + xl; x + 4 <= eind;) {
      const id = d.getUint16(x, true), len = d.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (groot === 0xffffffff) { groot = u64(d, q); q += 8; }
        if (klein === 0xffffffff) { klein = u64(d, q); q += 8; }
        if (plek === 0xffffffff) plek = u64(d, q);
      }
      x += 4 + len;
    }
    o += 46 + nl + xl + cl;
    const naam = pad.split('/').pop();
    const kaal = { type: '', name: naam };
    if (!(isVideo(kaal) || isFoto(kaal)) || pad.startsWith('__MACOSX') || naam.startsWith('._')) continue;
    if (vlag & 1) throw new Error('Deze zip heeft een wachtwoord.');
    if (methode !== 0 && methode !== 8) throw new Error('Dit soort zip kan de app niet lezen. Pak hem eerst uit.');
    const kop = await kijk(zip, plek, plek + 30);
    const start = plek + 30 + kop.getUint16(26, true) + kop.getUint16(28, true);
    if (start + klein > zip.size) throw new Error('Deze zip is niet volledig gedownload.');
    let inhoud = zip.slice(start, start + klein);
    if (methode === 8) inhoud = await new Response(inhoud.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    if (inhoud.size !== groot) throw new Error('Deze zip is beschadigd.');
    const type = isFoto(kaal) ? `image/${naam.split('.').pop().toLowerCase().replace('jpg', 'jpeg')}` : /\.webm$/i.test(naam) ? 'video/webm' : /\.mov$/i.test(naam) ? 'video/quicktime' : 'video/mp4';
    const wanneer = new Date(1980 + (dag >> 9), ((dag >> 5) & 15) - 1, dag & 31, tijd >> 11, (tijd >> 5) & 63, (tijd & 31) * 2).getTime();
    uit.push(new File([inhoud], naam, { type, lastModified: wanneer }));
  }
  return uit;
}

// EXIF-opnamemoment van een jpg (lokale tijd)
async function exifDatum(file) {
  const d = await kijk(file, 0, 262144);
  if (d.byteLength < 4 || d.getUint16(0) !== 0xffd8) return null;
  for (let p = 2; p + 4 <= d.byteLength && d.getUint8(p) === 0xff && d.getUint8(p + 1) !== 0xda; p += 2 + d.getUint16(p + 2)) {
    if (d.getUint8(p + 1) !== 0xe1 || d.getUint32(p + 4) !== 0x45786966) continue;
    const t = p + 10, le = d.getUint16(t) === 0x4949;
    const zoek = (ifd, tag) => {
      for (let i = 0, n = d.getUint16(t + ifd, le); i < n; i++) {
        const e = t + ifd + 2 + 12 * i;
        if (d.getUint16(e, le) === tag) return d.getUint32(e + 8, le);
      }
      return null;
    };
    const sub = zoek(d.getUint32(t + 4, le), 0x8769);
    const plek = sub && zoek(sub, 0x9003);
    if (!plek) return null;
    const m = new TextDecoder().decode(new Uint8Array(d.buffer, t + plek, 19)).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
    return m && new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  }
  return null;
}

// Opnamemoment: uit de video of foto zelf, anders uit de bestandsnaam, anders de bestandsdatum.
export async function opnameDatum(file) {
  const kan = (t) => t > Date.UTC(1995, 0) && t < Date.now() + 864e5;
  if (isFoto(file)) {
    const t = await exifDatum(file).catch(() => null);
    if (t && kan(t)) return t;
  } else try {
    const zoek = async (van, tot, soort) => {
      for (let p = van, n = 0; p + 8 <= tot && n < 500; n++) {
        const h = await kijk(file, p, Math.min(tot, p + 16));
        let len = h.getUint32(0), kop = 8;
        if (len === 1 && h.byteLength === 16) { len = Number(h.getBigUint64(8)); kop = 16; }
        if (len === 0) len = tot - p;
        if (len < kop) return null;
        if (h.getUint32(4) === soort) return [p + kop, Math.min(tot, p + len)];
        p += len;
      }
      return null;
    };
    const moov = await zoek(0, file.size, 0x6d6f6f76);
    const mvhd = moov && await zoek(...moov, 0x6d766864);
    if (mvhd) {
      const h = await kijk(file, mvhd[0], mvhd[0] + 12);
      const sec = h.getUint8(0) === 1 ? Number(h.getBigUint64(4)) : h.getUint32(4);
      const t = Date.UTC(1904, 0) + sec * 1000;
      if (kan(t)) return t;
    }
  } catch { /* geen mp4/mov */ }
  const m = file.name.match(/(?:^|\D)((?:19|20)\d\d)[-_]?(\d\d)[-_]?(\d\d)[-_ T]?(?:(\d\d)[-_.:]?(\d\d)[-_.:]?(\d\d))?/);
  if (m) {
    const t = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)).getTime();
    if (+m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && kan(t)) return t;
  }
  return file.lastModified;
}
