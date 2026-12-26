// Leest downloads van Google Foto's (zip) en de opnamedatum uit mp4/mov. Alles lokaal.
export const isVideo = (f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv|3gp)$/i.test(f.name);
export const isZip = (f) => /\.zip$/i.test(f.name) || /^application\/(x-)?zip/.test(f.type);

const kijk = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
const u64 = (d, o) => Number(d.getBigUint64(o, true));

// Geeft de video's in een zip als bestanden terug. Grote zips worden niet in het geheugen geladen.
export async function videosUitZip(zip) {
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
    if (!isVideo({ type: '', name: naam }) || pad.startsWith('__MACOSX') || naam.startsWith('._')) continue;
    if (vlag & 1) throw new Error('Deze zip heeft een wachtwoord.');
    if (methode !== 0 && methode !== 8) throw new Error('Dit soort zip kan de app niet lezen. Pak hem eerst uit.');
    const kop = await kijk(zip, plek, plek + 30);
    const start = plek + 30 + kop.getUint16(26, true) + kop.getUint16(28, true);
    if (start + klein > zip.size) throw new Error('Deze zip is niet volledig gedownload.');
    let inhoud = zip.slice(start, start + klein);
    if (methode === 8) inhoud = await new Response(inhoud.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    if (inhoud.size !== groot) throw new Error('Deze zip is beschadigd.');
    const type = /\.webm$/i.test(naam) ? 'video/webm' : /\.mov$/i.test(naam) ? 'video/quicktime' : 'video/mp4';
    const wanneer = new Date(1980 + (dag >> 9), ((dag >> 5) & 15) - 1, dag & 31, tijd >> 11, (tijd >> 5) & 63, (tijd & 31) * 2).getTime();
    uit.push(new File([inhoud], naam, { type, lastModified: wanneer }));
  }
  return uit;
}

// Opnamemoment: uit de video zelf, anders uit de bestandsnaam, anders de bestandsdatum.
export async function opnameDatum(file) {
  const kan = (t) => t > Date.UTC(1995, 0) && t < Date.now() + 864e5;
  try {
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
