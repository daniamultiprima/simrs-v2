/**
 * PARSER BERKAS ICD (fungsi murni — diuji di tests/icd-import.test.js).
 *
 * Format yang dikenali:
 *  - cms     : berkas CMS ICD-9-CM (CMS32_DESC_LONG_SG.txt / _SHORT_SG.txt): "8952 Electrocardiogram"
 *              (kode tanpa titik, spasi, judul). Juga cocok untuk "A000 Cholera ..." (ICD-10 berformat sama).
 *  - eklaim  : ekspor tabel E-Klaim / iDRG (idr_codes, icd10, icd9cm): kolom code/code2/description|str/
 *              system/validcode/accpdx/asterisk/im — CSV/TSV/titik koma, header wajib.
 *  - csv     : CSV/TSV/titik koma/pipa umum (WHO/Kemenkes "code;title", ekspor SIMRS lain).
 *              Header dikenali otomatis; tanpa header → kolom kode & nama ditebak dari isinya.
 *  - auto    : pilih otomatis di antara cms & csv/eklaim.
 *  - rows    : JSON baris [{ kode, nama, ... }] (untuk UI impor generik).
 *  - bpjs    : respons VClaim GET /referensi/diagnosa/{keyword} → { diagnosa:[{ kode, nama }] }.
 */
import { normalisasiKode, tandaDariKode } from './icd.rules.js';

export const MAKS_BARIS = 100_000;

/** Nama kolom (dinormalisasi: huruf kecil, hanya a-z0-9) → field internal. */
export const ALIAS_KOLOM = {
  kode: ['kode', 'code', 'icd', 'icd10', 'icd9', 'icd9cm', 'icdcode', 'kodeicd', 'kodeicd10', 'kodeicd9', 'kdpenyakit', 'kdicd', 'diagnosiscode', 'procedurecode', 'kodediagnosa', 'kodeprosedur', 'codeid', 'coding'],
  kode2: ['code2', 'kode2', 'codenodot', 'kodetanpatitik'],
  nama: ['nama', 'name', 'description', 'deskripsi', 'desc', 'str', 'title', 'judul', 'display', 'keterangan', 'nmpenyakit', 'namapenyakit', 'namadiagnosa', 'namaprosedur', 'longdescription', 'longtitle', 'diagnosis', 'uraian', 'namaindonesia', 'namaid', 'indonesia'],
  nama_en: ['namaen', 'english', 'nameen', 'descriptionen', 'titleen', 'namainggris', 'inggris'],
  validcode: ['validcode', 'valid', 'billable', 'isvalid', 'leaf'],
  accpdx: ['accpdx', 'accpdx1', 'acceptpdx', 'acceptableprimary', 'primary', 'bolehutama'],
  asterisk: ['asterisk', 'asterix', 'isasterisk'],
  dagger: ['dagger', 'isdagger'],
  im: ['im', 'isim', 'icdim'],
  jenis_kelamin: ['jeniskelamin', 'jk', 'sex', 'gender', 'kelamin'],
  sistem: ['system', 'sistem', 'codesystem', 'versi', 'version'],
};

const normHeader = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Buffer → teks (UTF-8; jatuh ke latin1/Windows-1252 bila UTF-8 rusak). Buang BOM. */
export function dekodeTeks(buf) {
  if (typeof buf === 'string') return buf.replace(/^﻿/, '');
  let t = Buffer.from(buf).toString('utf8');
  if (t.includes('�')) t = Buffer.from(buf).toString('latin1');
  return t.replace(/^﻿/, '');
}

/**
 * Pecah teks berpemisah (RFC 4180: kutip ganda, "" di dalam kutip, baris baru di dalam kutip).
 * @returns {string[][]}
 */
export function parseDelimited(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"' && cell.trim() === '') {
      q = true;
      cell = '';
    } else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

/** Tebak pemisah dari 30 baris pertama: tab, titik koma, pipa, koma. null = tidak berpemisah. */
export function deteksiPemisah(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  if (!lines.length) return null;
  let best = null;
  let bestSkor = 0;
  for (const d of ['\t', ';', '|', ',']) {
    const n = lines.map((l) => l.replace(/"[^"]*"/g, '').split(d).length - 1);
    const ada = n.filter((x) => x > 0).length;
    if (ada < Math.ceil(lines.length * 0.8)) continue;
    // Konsisten: jumlah kolom baris terbanyak sama
    const modus = n.sort((a, b) => n.filter((v) => v === b).length - n.filter((v) => v === a).length)[0];
    const skor = ada * 10 + modus + (d === ',' ? 0 : 1); // koma paling sering muncul di judul → prioritas terakhir
    if (skor > bestSkor) {
      best = d;
      bestSkor = skor;
    }
  }
  return best;
}

/** Baris CMS / "kode spasi judul": kode = token pertama, judul = sisanya. */
const POLA_SPASI = /^\s*([0-9A-Za-z.]{2,8}[†*+]?)\s+(\S.*?)\s*$/;

/** Apakah teks berformat "kode spasi judul" (≥ 90% baris cocok & tanpa pemisah konsisten). */
export function tampakFormatSpasi(text, jenis) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 50);
  if (!lines.length) return false;
  const cocok = lines.filter((l) => {
    const m = POLA_SPASI.exec(l);
    return m && normalisasiKode(jenis, m[1]);
  }).length;
  return cocok >= Math.ceil(lines.length * 0.9);
}

/** Peta header → indeks kolom per field. */
export function petakanHeader(header, kolom = {}) {
  const idx = {};
  const norm = header.map(normHeader);
  for (const [field, aliases] of Object.entries(ALIAS_KOLOM)) {
    // Pemetaan manual: nama kolom atau indeks (0-based).
    const manual = kolom[field];
    if (manual !== undefined && manual !== null && manual !== '') {
      const i = typeof manual === 'number' || /^\d+$/.test(String(manual)) ? Number(manual) : norm.indexOf(normHeader(manual));
      if (i >= 0 && i < header.length) idx[field] = i;
      continue;
    }
    const i = norm.findIndex((h, j) => aliases.includes(h) && !Object.values(idx).includes(j));
    if (i >= 0) idx[field] = i;
  }
  return idx;
}

/** Tanpa header: kolom kode = paling banyak berisi kode ICD; nama = kolom teks terpanjang lainnya. */
function tebakKolom(rows, jenis) {
  const n = Math.max(...rows.slice(0, 50).map((r) => r.length));
  const contoh = rows.slice(0, 200);
  let kode = -1;
  let skorKode = 0;
  for (let i = 0; i < n; i++) {
    const s = contoh.filter((r) => r[i] && normalisasiKode(jenis, r[i])).length;
    // Utamakan kolom yang sudah bertitik (mis. "A00.0") di atas versi tanpa titik.
    const bonus = contoh.filter((r) => r[i]?.includes('.')).length * 0.01;
    if (s + bonus > skorKode) {
      kode = i;
      skorKode = s + bonus;
    }
  }
  let nama = -1;
  let panjang = 0;
  for (let i = 0; i < n; i++) {
    if (i === kode) continue;
    const rata = contoh.reduce((a, r) => a + (r[i] && !/^[\d.,-]*$/.test(r[i]) ? r[i].length : 0), 0) / contoh.length;
    if (rata > panjang) {
      nama = i;
      panjang = rata;
    }
  }
  return skorKode >= contoh.length * 0.6 && nama >= 0 ? { kode, nama } : null;
}

/** Nilai boolean longgar dari berkas: 1/0, Y/N, true/false, ya/tidak, "*". */
export function bool01(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === '') return null;
  if (['1', 'y', 'ya', 'yes', 'true', 't', '*', '†', 'v'].includes(s)) return 1;
  if (['0', 'n', 'no', 'tidak', 'false', 'f', '-'].includes(s)) return 0;
  return null;
}
const yn = (v) => {
  const b = bool01(v);
  return b === null ? null : b ? 'Y' : 'N';
};
const jk = (v) => {
  const s = String(v ?? '').trim().toUpperCase();
  if (['L', 'M', 'MALE', 'LAKI-LAKI', 'LAKI', '1'].includes(s)) return 'L';
  if (['P', 'F', 'FEMALE', 'PEREMPUAN', 'W', '2'].includes(s)) return 'P';
  return null;
};

/** Cocokkan kolom "system" E-Klaim/iDRG dengan jenis (ICD_10_2010_IM → icd10, ICD_9CM_2010 → icd9cm). */
export function sistemCocok(jenis, sistem) {
  const s = String(sistem ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return true;
  if (jenis === 'icd9cm') return /ICD9/.test(s) && !/ICDO/.test(s);
  return /ICD10/.test(s) && !/ICDO/.test(s);
}

/**
 * Parse teks berkas → baris ternormalisasi.
 * @param {string} text
 * @param {{ jenis:'icd10'|'icd9cm', format?:string, kolom?:object, sistem?:string|null }} opsi
 * @returns {{ format:string, pemisah:string|null, header:string[]|null, pemetaan:object, sistem:{dipakai:string|null, tersedia:Record<string,number>},
 *             baris: Array<object>, galat: Array<{baris:number, pesan:string}>, dilewati:number, duplikat:number }}
 */
export function parseTeksIcd(text, { jenis, format = 'auto', kolom = {}, sistem = null } = {}) {
  text = dekodeTeks(text);
  let fmt = format;
  const pemisah = fmt === 'cms' ? null : deteksiPemisah(text);
  // "KODE judul" (CMS) dikenali lebih dulu: judul CMS sering memuat koma, jadi koma bukan pemisah.
  if (fmt === 'auto') fmt = (!pemisah || pemisah === ',') && tampakFormatSpasi(text, jenis) ? 'cms' : 'csv';
  const galat = [];
  const mentah = []; // { baris, kodeMentah, nama, ... }

  if (fmt === 'cms') {
    const lines = text.split(/\r?\n/);
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      const m = POLA_SPASI.exec(l);
      if (!m) galat.push({ baris: i + 1, pesan: 'Format baris tidak dikenal (harus "KODE judul")' });
      else mentah.push({ baris: i + 1, kode: m[1], nama: m[2] });
    });
    return selesai({ fmt, pemisah: null, header: null, pemetaan: { kode: 0, nama: 1 } });
  }

  if (!pemisah) {
    return { format: fmt, pemisah: null, header: null, pemetaan: {}, sistem: { dipakai: null, tersedia: {} }, baris: [], galat: [{ baris: 1, pesan: 'Pemisah kolom tidak dikenali (gunakan CSV koma/titik koma/tab, atau format "KODE judul")' }], dilewati: 0, duplikat: 0 };
  }
  const rows = parseDelimited(text, pemisah);
  if (!rows.length) return selesai({ fmt, pemisah, header: null, pemetaan: {} });
  let header = null;
  let map = petakanHeader(rows[0], kolom);
  let mulai = 0;
  if (map.kode !== undefined && map.nama !== undefined && !normalisasiKode(jenis, rows[0][map.kode])) {
    header = rows[0];
    mulai = 1;
  } else if (Object.keys(kolom).length && map.kode !== undefined && map.nama !== undefined) {
    // pemetaan indeks manual tanpa header
  } else {
    map = tebakKolom(rows, jenis) ?? {};
    // Baris pertama bukan kode → anggap header yang namanya tidak dikenal.
    if (map.kode !== undefined && !normalisasiKode(jenis, rows[0][map.kode])) {
      header = rows[0];
      mulai = 1;
    }
  }
  if (map.kode === undefined && map.kode2 !== undefined) map.kode = map.kode2;
  if (map.kode === undefined || map.nama === undefined) {
    return { format: fmt, pemisah, header: rows[0], pemetaan: map, sistem: { dipakai: null, tersedia: {} }, baris: [], galat: [{ baris: 1, pesan: 'Kolom kode dan/atau nama tidak ditemukan — atur pemetaan kolom' }], dilewati: 0, duplikat: 0 };
  }
  if (fmt === 'csv' && (map.validcode !== undefined || map.accpdx !== undefined || map.sistem !== undefined)) fmt = 'eklaim';
  const ambil = (r, f) => (map[f] === undefined ? undefined : r[map[f]]);
  for (let i = mulai; i < rows.length; i++) {
    const r = rows[i];
    mentah.push({
      baris: i + 1,
      kode: ambil(r, 'kode') || ambil(r, 'kode2'),
      nama: ambil(r, 'nama'),
      nama_en: ambil(r, 'nama_en'),
      validcode: map.validcode === undefined ? undefined : bool01(ambil(r, 'validcode')),
      accpdx: map.accpdx === undefined ? undefined : yn(ambil(r, 'accpdx')),
      asterisk: map.asterisk === undefined ? undefined : bool01(ambil(r, 'asterisk')),
      dagger: map.dagger === undefined ? undefined : bool01(ambil(r, 'dagger')),
      im: map.im === undefined ? undefined : bool01(ambil(r, 'im')),
      jenis_kelamin: map.jenis_kelamin === undefined ? undefined : jk(ambil(r, 'jenis_kelamin')),
      sistem: ambil(r, 'sistem'),
    });
  }
  return selesai({ fmt, pemisah, header, pemetaan: map });

  function selesai({ fmt: f, pemisah: p, header: h, pemetaan }) {
    // Filter sistem (berkas E-Klaim memuat ICD-10 & ICD-9-CM, versi WHO & IM sekaligus).
    const tersedia = {};
    for (const m of mentah) if (m.sistem) tersedia[m.sistem] = (tersedia[m.sistem] ?? 0) + 1;
    const cocok = Object.entries(tersedia).filter(([s]) => sistemCocok(jenis, s)).sort((a, b) => b[1] - a[1]);
    const dipakai = cocok.length ? (sistem && tersedia[sistem] ? sistem : cocok[0][0]) : null;
    let dilewati = 0;
    let duplikat = 0;
    const seen = new Set();
    const baris = [];
    if (mentah.length > MAKS_BARIS) galat.push({ baris: 0, pesan: `Berkas berisi ${mentah.length} baris — maksimal ${MAKS_BARIS}` });
    for (const m of mentah.slice(0, MAKS_BARIS)) {
      if (dipakai && m.sistem && m.sistem !== dipakai) {
        dilewati++;
        continue;
      }
      const kode = normalisasiKode(jenis, m.kode);
      if (!kode) {
        // Baris judul bab/blok (mis. "A00-A09") dilewati tanpa galat; selain itu galat.
        if (/^[A-Z]\d{2}-[A-Z]\d{2}$/i.test(String(m.kode ?? '').trim()) || /^\d{2}-\d{2}$/.test(String(m.kode ?? '').trim())) dilewati++;
        else galat.push({ baris: m.baris, pesan: `Kode "${String(m.kode ?? '').slice(0, 20)}" bukan kode ${jenis === 'icd9cm' ? 'ICD-9-CM' : 'ICD-10'}` });
        continue;
      }
      const nama = String(m.nama ?? '').replace(/\s+/g, ' ').trim();
      if (!nama) {
        galat.push({ baris: m.baris, pesan: `Nama untuk kode ${kode} kosong` });
        continue;
      }
      if (seen.has(kode)) {
        duplikat++;
        continue;
      }
      seen.add(kode);
      const tanda = tandaDariKode(m.kode);
      baris.push({
        baris: m.baris,
        kode,
        nama,
        nama_en: m.nama_en ? String(m.nama_en).trim() : undefined,
        validcode: m.validcode,
        accpdx: m.accpdx,
        asterisk: m.asterisk ?? (tanda.asterisk ? 1 : undefined),
        dagger: m.dagger ?? (tanda.dagger ? 1 : undefined),
        im: m.im,
        jenis_kelamin: m.jenis_kelamin,
      });
    }
    return { format: f, pemisah: p, header: h, pemetaan, sistem: { dipakai, tersedia }, baris, galat, dilewati, duplikat };
  }
}

/**
 * Baris JSON dari UI impor generik: [{ kode, nama, nama_en?, validcode?, accpdx?, asterisk?, ... }].
 * Kunci boleh memakai alias (code, description, str, ...).
 */
export function parseRowsIcd(rows, { jenis }) {
  if (!Array.isArray(rows) || !rows.length) return parseTeksIcd('', { jenis, format: 'csv' });
  const kunci = [...new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r ?? {})))];
  const csv = [kunci, ...rows.map((r) => kunci.map((k) => (r?.[k] === null || r?.[k] === undefined ? '' : String(r[k]))))]
    .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join('\t'))
    .join('\n');
  const hasil = parseTeksIcd(csv, { jenis, format: 'csv' });
  return { ...hasil, format: 'rows', pemisah: null };
}

/**
 * Petakan respons VClaim referensi diagnosa → baris ICD-10.
 * Bentuk respons: { diagnosa: [{ kode: "A00.0", nama: "A00.0 - Cholera due to Vibrio cholerae 01, biovar cholerae" }] }
 * (nama BPJS diawali "KODE - " → dibuang).
 */
export function petakanDiagnosaBpjs(response) {
  const list = Array.isArray(response?.diagnosa) ? response.diagnosa : Array.isArray(response?.list) ? response.list : Array.isArray(response) ? response : [];
  const out = [];
  for (const d of list) {
    const kode = normalisasiKode('icd10', d?.kode ?? d?.kodeDiagnosa ?? d?.code);
    if (!kode) continue;
    const nama = String(d?.nama ?? d?.namaDiagnosa ?? '').replace(/^\s*[A-Z]\d{2}(\.\d{1,4})?\s*[-–:]\s*/i, '').trim();
    if (nama) out.push({ kode, nama });
  }
  return out;
}
