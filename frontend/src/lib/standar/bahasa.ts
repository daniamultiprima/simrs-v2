/**
 * STANDAR BAHASA — BCP 47 (RFC 5646): ISO 639-1 (2 huruf) bila ada, selain itu ISO 639-3.
 *
 * KMK 1423/2022 menyebut "bahasa yang dikuasai" sebagai teks bebas. SIMRS menyimpan:
 *   bahasa       : nama (Bahasa Indonesia), dipisah koma — kompatibel data lama
 *   bahasa_kode  : tag BCP 47 dipisah koma, mis. "id,bbc" — untuk FHIR Patient.communication
 *                  (system urn:ietf:bcp:47; SATUSEHAT memakai "id-ID" untuk Bahasa Indonesia).
 * Bahasa yang tidak ada di daftar tetap boleh ditulis (nama disimpan, kodenya kosong).
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */

export type Bahasa = { kode: string; nama: string; daerah?: boolean };

// kode|nama — bahasa daerah Indonesia (ISO 639-3 / 639-1) diberi tanda * di depan.
const DATA =
  "id|Indonesia;*jv|Jawa;*su|Sunda;*mad|Madura;*min|Minangkabau;*bug|Bugis;*ban|Bali;*ace|Aceh;*bjn|Banjar;*bbc|Batak Toba;" +
  "*btx|Batak Karo;*btm|Batak Mandailing;*bts|Batak Simalungun;*akb|Batak Angkola;*mak|Makassar;*sas|Sasak;*bew|Betawi;" +
  "*ms|Melayu;*mui|Musi (Palembang);*rej|Rejang;*ljp|Lampung Api;*abl|Lampung Nyo;*gor|Gorontalo;*mdr|Mandar;" +
  "*tom|Tombulu (Minahasa);*tdt|Tetun Dili;*bhp|Bima;*kge|Komering;*nij|Ngaju (Dayak);*kvr|Kerinci;*nia|Nias;" +
  "*tet|Tetun;*abs|Melayu Ambon;*pmy|Melayu Papua;*mkn|Melayu Kupang;*xmm|Melayu Manado;*osi|Osing;*dni|Dani;" +
  "en|Inggris;ar|Arab;zh|Tionghoa (Mandarin);yue|Kanton;nan|Hokkien;hak|Hakka;ja|Jepang;ko|Korea;nl|Belanda;de|Jerman;" +
  "fr|Prancis;es|Spanyol;pt|Portugis;it|Italia;ru|Rusia;uk|Ukraina;pl|Polandia;cs|Ceko;sk|Slowakia;hu|Hungaria;ro|Rumania;" +
  "bg|Bulgaria;el|Yunani;tr|Turki;fa|Persia;ur|Urdu;hi|Hindi;bn|Bengali;pa|Punjabi;gu|Gujarat;mr|Marathi;ta|Tamil;te|Telugu;" +
  "kn|Kannada;ml|Malayalam;si|Sinhala;ne|Nepali;th|Thai;vi|Vietnam;km|Khmer;lo|Laos;my|Myanmar (Burma);tl|Tagalog;" +
  "fil|Filipino;he|Ibrani;sw|Swahili;am|Amharik;so|Somali;ha|Hausa;yo|Yoruba;zu|Zulu;af|Afrikaans;sv|Swedia;no|Norwegia;" +
  "da|Denmark;fi|Finlandia;is|Islandia;et|Estonia;lv|Latvia;lt|Lituania;sl|Slovenia;hr|Kroasia;sr|Serbia;bs|Bosnia;" +
  "mk|Makedonia;sq|Albania;hy|Armenia;ka|Georgia;az|Azerbaijan;kk|Kazakh;uz|Uzbek;mn|Mongolia;ps|Pashto;ku|Kurdi;" +
  "mi|Maori;sm|Samoa;to|Tonga;fj|Fiji;tpi|Tok Pisin;la|Latin;eo|Esperanto;sgn|Bahasa Isyarat;inl|Bahasa Isyarat Indonesia (BISINDO)";

export const BAHASA: Bahasa[] = DATA.split(";").map((r) => {
    const daerah = r.startsWith("*");
    const [kode, nama] = (daerah ? r.slice(1) : r).split("|");
    return daerah ? { kode, nama, daerah } : { kode, nama };
  });

/** Alias nama yang sering diketik → kode. */
const ALIAS: Record<string, string> = {
  "bahasa indonesia": "id", indonesian: "id", indo: "id", jawa: "jv", javanese: "jv", sunda: "su", english: "en", inggris: "en",
  batak: "bbc", toba: "bbc", karo: "btx", mandailing: "btm", simalungun: "bts", angkola: "akb", palembang: "mui", melayu: "ms",
  minang: "min", padang: "min", banjar: "bjn", bugis: "bug", makassar: "mak", madura: "mad", bali: "ban", aceh: "ace",
  sasak: "sas", betawi: "bew", mandarin: "zh", chinese: "zh", tionghoa: "zh", hokkien: "nan", kanton: "yue", arab: "ar",
  arabic: "ar", jepang: "ja", korea: "ko", belanda: "nl", isyarat: "sgn", bisindo: "inl", tagalog: "tl",
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^bahasa\s+/, "").replace(/\s+/g, " ").trim();

/** Cari bahasa dari tag BCP 47 ("id", "id-ID", "jv") atau nama/alias. */
export function cariBahasa(v: unknown): Bahasa | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  // Tag BCP 47: bahasa (2–3 huruf) + subtag opsional (wilayah/aksara) → cocokkan subtag bahasa.
  const tag = /^([A-Za-z]{2,3})(-[A-Za-z0-9]{2,8})*$/.exec(s);
  if (tag) {
    const b = BAHASA.find((x) => x.kode === tag[1].toLowerCase());
    if (b) return b;
  }
  const k = norm(s);
  const a = ALIAS[k] ?? ALIAS[norm(`bahasa ${s}`)];
  if (a) return BAHASA.find((x) => x.kode === a) ?? null;
  return BAHASA.find((x) => norm(x.nama) === k || norm(x.nama.replace(/\s*\(.*\)$/, "")) === k) ?? null;
}

/** Tag BCP 47 valid secara sintaks (subset RFC 5646: bahasa[-aksara][-wilayah]). */
export function validTagBahasa(v: unknown): boolean {
  return /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/.test(String(v ?? ""));
}

/**
 * Normalisasi isian "bahasa yang dikuasai" (teks bebas, dipisah koma/;/"dan"/"&")
 * → { nama: "Indonesia, Batak Toba", kode: "id,bbc" }. Bahasa tak dikenal: nama tetap, tanpa kode.
 */
export function normalBahasa(v: unknown): { nama: string | null; kode: string | null } {
  const bagian = String(v ?? "")
    .split(/\s*(?:,|;|\/|&|\bdan\b)\s*/i)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const nama: string[] = [];
  const kode: string[] = [];
  for (const b of bagian) {
    const hit = cariBahasa(b);
    const n = hit?.nama ?? b.replace(/^bahasa\s+/i, "");
    if (!nama.some((x) => x.toLowerCase() === n.toLowerCase())) nama.push(n);
    if (hit && !kode.includes(hit.kode)) kode.push(hit.kode);
  }
  return { nama: nama.length ? nama.join(", ") : null, kode: kode.length ? kode.join(",") : null };
}
