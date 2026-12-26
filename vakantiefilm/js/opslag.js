// Bewaart de montage op dit apparaat (IndexedDB). Er gaat niets naar buiten.
const NAAM = 'vakantiefilm';
let dbBelofte = null;

function open() {
  dbBelofte ||= new Promise((ok, nee) => {
    const r = indexedDB.open(NAAM, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('bestanden'); r.result.createObjectStore('montage'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbBelofte = null; nee(r.error); };
  });
  return dbBelofte;
}

async function doe(winkels, modus, fn) {
  const db = await open();
  return new Promise((ok, nee) => {
    const tx = db.transaction(winkels, modus);
    const verzoek = fn(tx);
    tx.oncomplete = () => ok(verzoek?.result);
    tx.onabort = tx.onerror = () => nee(tx.error || new Error('Bewaren mislukt'));
  });
}

export const bewaarBestand = (sleutel, file) => doe(['bestanden'], 'readwrite', (tx) => { tx.objectStore('bestanden').put(file, sleutel); });
export const wisBestand = (sleutel) => doe(['bestanden'], 'readwrite', (tx) => { tx.objectStore('bestanden').delete(sleutel); });
export const leesBestand = (sleutel) => doe(['bestanden'], 'readonly', (tx) => tx.objectStore('bestanden').get(sleutel));
export const bewaarMontage = (m) => doe(['montage'], 'readwrite', (tx) => { tx.objectStore('montage').put(m, 'huidig'); });
export const leesMontage = () => doe(['montage'], 'readonly', (tx) => tx.objectStore('montage').get('huidig'));
export const wisAlles = () => doe(['bestanden', 'montage'], 'readwrite', (tx) => { tx.objectStore('bestanden').clear(); tx.objectStore('montage').clear(); });

// Maar een tabblad tegelijk mag bewaren, anders overschrijven ze elkaar.
export function claimTabblad() {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((ok) => {
    navigator.locks.request('vakantiefilm-montage', { signal: AbortSignal.timeout(2000) }, () => { ok(true); return new Promise(() => {}); })
      .catch(() => ok(false));
  });
}
