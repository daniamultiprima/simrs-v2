/**
 * LAYANAN IMPOR & SINKRON MASTER ICD-10 / ICD-9-CM (akses database).
 *
 * Alur (sama untuk UI khusus maupun UI impor generik):
 *   1. mode=preview → parse + hitung baru/diperbarui/galat, TIDAK menulis apa pun
 *   2. mode=commit  → payload SAMA, upsert per batch 1.000 baris dalam SATU transaksi
 *
 * Aturan upsert (diputuskan, lihat docs/BPJS.md § Master ICD):
 *  - Kode baru → disisipkan, nama = judul dari berkas.
 *  - Kode sudah ada → nama TIDAK diubah kecuali `timpa_nama=true`; dan walau `timpa_nama=true`,
 *    nama yang pernah diubah RS (nama_manual=1, mis. nama Indonesia) TETAP dipertahankan.
 *  - Judul berbahasa Inggris (CMS/WHO/E-Klaim/BPJS) selalu disimpan juga di `nama_en`.
 *  - Flag yang ADA di berkas (validcode/accpdx/asterisk/im/...) menimpa nilai lama;
 *    flag hasil hitung (icd.rules.js) hanya mengisi yang masih NULL.
 *  - Kode tidak pernah dihapus/dinonaktifkan oleh impor (FK diagnosa/prosedur/layanan tetap aman).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest } from '../../core/errors.js';
import { hitungFlagIcd10, hitungValidCode } from './icd.rules.js';
import { parseTeksIcd, parseRowsIcd, petakanDiagnosaBpjs } from './icd.parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BERKAS_BAWAAN_ICD9 = path.resolve(__dirname, '../../../database/data/icd9cm-cms-v32.txt.gz');
export const VERSI_BAWAAN_ICD9 = 'CMS v32 (FY2015)';

const BATCH = 1000;
const TABEL = { icd10: 'icd10', icd9cm: 'icd9cm' };
const potong = (s, n = 255) => (s == null ? null : String(s).slice(0, n));

/** Sumber default per format (bisa ditimpa parameter `sumber`). */
const SUMBER_FORMAT = { cms: 'CMS', bawaan: 'CMS', eklaim: 'EKLAIM', bpjs: 'BPJS', rows: 'FILE', csv: 'FILE' };

/** Baca berkas bawaan ICD-9-CM (domain publik, lihat database/data/ICD9CM-LISENSI.txt). */
export async function bacaBawaanIcd9() {
  const gz = await fs.readFile(BERKAS_BAWAAN_ICD9).catch(() => null);
  if (!gz) throw new AppError(404, 'NOT_FOUND', 'Berkas bawaan ICD-9-CM tidak ditemukan di database/data');
  return zlib.gunzipSync(gz).toString('latin1');
}

/** Buffer unggahan → teks (gzip dikenali dari magic byte 1F 8B). */
export function bukaBuffer(buf) {
  if (buf?.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return zlib.gunzipSync(buf, { maxOutputLength: 64 * 1024 * 1024 });
  return buf;
}

/**
 * Parse payload impor → hasil parse (tanpa database).
 * @param {{ jenis, format?, teks?, rows?, buffer?, kolom?, sistem? }} p
 */
export async function parsePayload(p) {
  const jenis = p.jenis;
  if (p.format === 'bawaan') {
    if (jenis !== 'icd9cm') throw BadRequest('Data bawaan hanya tersedia untuk ICD-9-CM (ICD-10 WHO berhak cipta — impor dari berkas resmi RS)');
    return { ...parseTeksIcd(await bacaBawaanIcd9(), { jenis, format: 'cms' }), format: 'bawaan' };
  }
  if (p.rows) return parseRowsIcd(p.rows, { jenis });
  const teks = p.buffer ? bukaBuffer(p.buffer) : p.teks;
  if (!teks || !teks.length) throw BadRequest('Isi berkas kosong — unggah file atau kirim `teks`/`rows`');
  return parseTeksIcd(teks, { jenis, format: p.format ?? 'auto', kolom: p.kolom ?? {}, sistem: p.sistem ?? null });
}

/** Lengkapi baris dengan flag hitung & validcode leaf (bila berkas tidak memuatnya). */
function lengkapiFlag(jenis, baris, { hitungValid }) {
  const valid = hitungValid ? hitungValidCode(baris.map((b) => b.kode)) : null;
  return baris.map((b) => {
    const out = { ...b, _hitung: {} };
    // "Punya subkode" (0) selalu pasti; "leaf" (1) hanya dipercaya untuk berkas yang tampak lengkap (≥ 1.000 kode).
    if (valid && (b.validcode === undefined || b.validcode === null)) {
      const v = valid.get(b.kode);
      if (v === 0 || baris.length >= 1000) out._hitung.validcode = v;
    }
    if (jenis === 'icd10') {
      const f = hitungFlagIcd10(b.kode, { asterisk: b.asterisk === 1, dagger: b.dagger === 1 });
      // Nilai baris (kolom berkas / tanda †* pada kode) diutamakan, sisanya hasil hitung.
      for (const k of ['asterisk', 'dagger', 'accpdx', 'jenis_kelamin', 'penyebab_luar', 'umur_min_tahun', 'umur_maks_tahun']) out._hitung[k] = b[k] ?? f[k];
      out.bab = f.bab;
    }
    return out;
  });
}

/** Kode yang sudah ada (untuk hitung baru vs diperbarui & nama yang dipertahankan). */
async function kodeAda(tabel, kodes, conn) {
  const ada = new Map();
  for (let i = 0; i < kodes.length; i += 5000) {
    const part = kodes.slice(i, i + 5000);
    if (!part.length) continue;
    const rows = await query(`SELECT kode, nama, nama_manual FROM ${tabel} WHERE kode IN (?)`, [part], conn);
    for (const r of rows) ada.set(r.kode, r);
  }
  return ada;
}

/**
 * Preview atau commit impor.
 * @param {{ jenis:'icd10'|'icd9cm', mode:'preview'|'commit', format?:string, teks?:string, rows?:any[], buffer?:Buffer,
 *           kolom?:object, sistem?:string, bahasa?:'id'|'en', timpa_nama?:boolean, sumber?:string, versi?:string, nama_file?:string }} p
 * @param {{ penggunaId?:number }} ctx
 */
export async function imporIcd(p, { penggunaId = null } = {}) {
  const jenis = p.jenis;
  const tabel = TABEL[jenis];
  if (!tabel) throw BadRequest('jenis harus icd10 atau icd9cm');
  const hasil = p.parsed ?? (await parsePayload(p));
  const format = hasil.format;
  // Bahasa judul: CMS/WHO/E-Klaim/BPJS = Inggris; berkas lain default Indonesia kecuali dinyatakan.
  const bahasa = p.bahasa ?? (['cms', 'bawaan', 'eklaim', 'bpjs'].includes(format) ? 'en' : 'id');
  const timpaNama = p.timpa_nama === true || p.timpa_nama === 'true' || p.timpa_nama === '1';
  const sumber = potong(p.sumber ?? SUMBER_FORMAT[format] ?? 'FILE', 20);
  const versi = potong(p.versi ?? (format === 'bawaan' ? VERSI_BAWAAN_ICD9 : hasil.sistem?.dipakai) ?? null, 40);
  // validcode dihitung dari himpunan kode dalam berkas (bukan untuk sinkron BPJS per kata kunci).
  const baris = lengkapiFlag(jenis, hasil.baris, { hitungValid: format !== 'bpjs' });

  const ringkas = (ada) => {
    let baru = 0;
    let diperbarui = 0;
    let namaDipertahankan = 0;
    let dipotong = 0;
    for (const b of baris) {
      if (b.nama.length > 255) dipotong++;
      const lama = ada.get(b.kode);
      if (!lama) baru++;
      else {
        diperbarui++;
        if ((!timpaNama || Number(lama.nama_manual)) && lama.nama !== b.nama) namaDipertahankan++;
      }
    }
    return {
      jenis,
      format,
      pemisah: hasil.pemisah === '\t' ? 'TAB' : hasil.pemisah,
      header: hasil.header,
      pemetaan: hasil.pemetaan,
      sistem: hasil.sistem,
      bahasa,
      timpa_nama: timpaNama,
      sumber,
      versi,
      jumlah_baris: baris.length + hasil.galat.length + hasil.dilewati + hasil.duplikat,
      valid: baris.length,
      baru,
      diperbarui,
      nama_dipertahankan: namaDipertahankan,
      nama_dipotong: dipotong,
      dilewati: hasil.dilewati,
      duplikat: hasil.duplikat,
      galat: hasil.galat.length,
      daftar_galat: hasil.galat.slice(0, 100),
      contoh: baris.slice(0, 20).map(({ _hitung, baris: _b, ...r }) => ({ ...r, ..._hitung, ada: ada.has(r.kode) })),
    };
  };

  if (p.mode !== 'commit') {
    const ada = await kodeAda(tabel, baris.map((b) => b.kode));
    return { mode: 'preview', ...ringkas(ada) };
  }
  if (!baris.length) throw BadRequest(hasil.galat[0]?.pesan ?? 'Tidak ada baris valid untuk diimpor');

  return transaction(async (conn) => {
    const ada = await kodeAda(tabel, baris.map((b) => b.kode), conn);
    const r = ringkas(ada);
    // Kolom flag: dari berkas → timpa; hasil hitung → hanya isi NULL.
    const FLAG = jenis === 'icd10' ? ['validcode', 'accpdx', 'asterisk', 'dagger', 'im', 'jenis_kelamin', 'penyebab_luar', 'umur_min_tahun', 'umur_maks_tahun'] : ['validcode', 'im'];
    // Hanya kolom yang benar-benar ada di berkas yang boleh menimpa flag lama.
    const dariBerkas = new Set(FLAG.filter((f) => hasil.pemetaan?.[f] !== undefined));
    const kolom = ['kode', 'nama', 'nama_en', ...(jenis === 'icd10' ? ['bab'] : []), ...FLAG, 'sumber', 'versi'];
    const update = [
      `nama = IF(? AND nama_manual = 0, VALUES(nama), nama)`,
      `nama_en = COALESCE(VALUES(nama_en), nama_en)`,
      ...FLAG.map((f) => (dariBerkas.has(f) ? `${f} = COALESCE(VALUES(${f}), ${f})` : `${f} = COALESCE(${f}, VALUES(${f}))`)),
      `sumber = VALUES(sumber)`,
      `versi = COALESCE(VALUES(versi), versi)`,
    ];
    for (let i = 0; i < baris.length; i += BATCH) {
      const part = baris.slice(i, i + BATCH);
      const values = [];
      for (const b of part) {
        const nilai = { ...b._hitung };
        for (const f of dariBerkas) if (b[f] !== undefined && b[f] !== null) nilai[f] = b[f];
        values.push(
          b.kode,
          potong(b.nama),
          potong(b.nama_en ?? (bahasa === 'en' ? b.nama : null)),
          ...(jenis === 'icd10' ? [b.bab] : []),
          ...FLAG.map((f) => nilai[f] ?? null),
          sumber,
          versi,
        );
      }
      const marks = part.map(() => `(${kolom.map(() => '?').join(', ')})`).join(', ');
      await query(`INSERT INTO ${tabel} (${kolom.join(', ')}) VALUES ${marks} ON DUPLICATE KEY UPDATE ${update.join(', ')}`, [...values, timpaNama ? 1 : 0], conn);
    }
    const log = await query(
      `INSERT INTO icd_impor (jenis, format, nama_file, sumber, versi, jumlah_baris, baru, diperbarui, dilewati, galat, ringkasan, pengguna_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [jenis, format, potong(p.nama_file, 200), sumber, versi, r.jumlah_baris, r.baru, r.diperbarui, r.dilewati + r.duplikat, r.galat,
        JSON.stringify({ sistem: r.sistem, bahasa, timpa_nama: timpaNama, nama_dipertahankan: r.nama_dipertahankan, daftar_galat: r.daftar_galat.slice(0, 20) }), penggunaId],
      conn,
    );
    return { mode: 'commit', impor_id: log.insertId, ...r };
  });
}

// ---- Sinkron BPJS VClaim -------------------------------------------------------

/**
 * Ambil referensi diagnosa VClaim untuk sejumlah kata kunci.
 * Kata kunci yang "tidak ditemukan" (metaData 201 → BPJS_ERROR) dilewati; error lain (503 INTEGRASI_NONAKTIF,
 * 504 timeout, dekripsi) dihentikan & diteruskan apa adanya.
 * @param {string[]} kataKunci
 * @param {{ panggil: (keyword:string) => Promise<any> }} dep  panggil = respons VClaim (sudah didekripsi)
 */
export async function ambilDiagnosaBpjs(kataKunci, { panggil }) {
  const semua = new Map();
  const perKata = [];
  for (const k of kataKunci) {
    try {
      const resp = await panggil(k);
      const list = petakanDiagnosaBpjs(resp);
      for (const d of list) if (!semua.has(d.kode)) semua.set(d.kode, d);
      perKata.push({ kata_kunci: k, jumlah: list.length });
    } catch (err) {
      if (err?.code === 'BPJS_ERROR') perKata.push({ kata_kunci: k, jumlah: 0, pesan: err.message });
      else throw err;
    }
  }
  return { baris: [...semua.values()], perKata };
}

/** Bentuk hasil parse dari baris BPJS (agar bisa lewat imporIcd yang sama). */
export function hasilParseBpjs(baris) {
  return {
    format: 'bpjs',
    pemisah: null,
    header: null,
    pemetaan: {},
    sistem: { dipakai: null, tersedia: {} },
    baris: baris.map((b, i) => ({ baris: i + 1, ...b })),
    galat: [],
    dilewati: 0,
    duplikat: 0,
  };
}

// ---- Status ----------------------------------------------------------------------

export async function statusIcd() {
  const hitung = async (tabel, extra) =>
    queryOne(
      `SELECT COUNT(*) AS total, SUM(aktif = 1) AS aktif, SUM(validcode IS NOT NULL) AS berflag, SUM(nama_manual = 1) AS nama_manual ${extra} FROM ${tabel}`,
    );
  const [i10, i9, sumber10, sumber9, riwayat] = await Promise.all([
    hitung('icd10', ', SUM(asterisk = 1) AS asterisk, SUM(accpdx = \'N\') AS bukan_utama, SUM(im = 1) AS im'),
    hitung('icd9cm', ''),
    query("SELECT COALESCE(sumber, 'SEED') AS sumber, COUNT(*) AS jumlah FROM icd10 GROUP BY COALESCE(sumber, 'SEED') ORDER BY jumlah DESC"),
    query("SELECT COALESCE(sumber, 'SEED') AS sumber, COUNT(*) AS jumlah FROM icd9cm GROUP BY COALESCE(sumber, 'SEED') ORDER BY jumlah DESC"),
    query(
      `SELECT i.id, i.jenis, i.format, i.nama_file, i.sumber, i.versi, i.jumlah_baris, i.baru, i.diperbarui, i.dilewati, i.galat, i.created_at, u.nama AS pengguna_nama
         FROM icd_impor i LEFT JOIN pengguna u ON u.id = i.pengguna_id ORDER BY i.id DESC LIMIT 10`,
    ),
  ]);
  const angka = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, Number(v ?? 0)]));
  const bawaan = await fs.stat(BERKAS_BAWAAN_ICD9).then(() => true).catch(() => false);
  const vclaim = await queryOne("SELECT aktif FROM integrasi WHERE kode = 'BPJS_VCLAIM'").catch(() => null);
  return {
    icd10: { ...angka(i10), per_sumber: sumber10.map((s) => ({ sumber: s.sumber, jumlah: Number(s.jumlah) })) },
    icd9cm: { ...angka(i9), per_sumber: sumber9.map((s) => ({ sumber: s.sumber, jumlah: Number(s.jumlah) })) },
    impor_terakhir: riwayat,
    bawaan: { icd9cm: bawaan ? { versi: VERSI_BAWAAN_ICD9, jumlah: 3882, lisensi: 'Domain publik (CMS/NCHS, AS)' } : null, icd10: null },
    bpjs_aktif: Boolean(Number(vclaim?.aktif ?? 0)),
  };
}
