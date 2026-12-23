/**
 * DEFINISI JENIS MASTER BERSAMA GRUP RS (N3-04).
 *
 * Setiap jenis mendefinisikan: kunci alami (kode), field yang BOLEH disinkronkan (daftar putih —
 * harga beli/jual, stok minimum, unit layanan, GTIN kemasan, dsb. tetap milik RS lokal), skema
 * validasi item (zod, strict), cara membaca sumber di hub, cara membaca data lokal di anggota,
 * perbedaan per field, prasyarat (galat yang mencegah penerapan), dan penerapan dalam transaksi.
 *
 *   OBAT           barang (OBAT/ALKES/BMHP) + atribut keselamatan (high alert, LASA, tall-man,
 *                  golongan, AWaRe/ATC/DDD, VEN, KFA) + opsional status formularium (formularium_rs)
 *   LAYANAN        layanan + opsional tarif acuan per kelas (tarif berlaku + yang akan berlaku)
 *   ICD10, ICD9CM  nama tampilan (Bahasa Indonesia) & status aktif kode yang SUDAH ada di master lokal
 *                  (kode baru wajib lewat impor berkas resmi — tidak dibuat dari grup)
 *   FORM_TEMPLATE  templat formulir dinamis (skema divalidasi rme/asesmen.validator.js; skema berubah →
 *                  versi lama diarsip ke form_template_versi dan nomor versi naik — asesmen lama utuh)
 */
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { canonicalJson } from '../../core/audit.js';
import { likeParam } from '../../core/http.js';
import { skemaFormSchema } from '../rme/asesmen.validator.js';

export const JENIS_MASTER = ['OBAT', 'LAYANAN', 'ICD10', 'ICD9CM', 'FORM_TEMPLATE'];
export const MAKS_ITEM_PAKET = 500;

// ---- Skema bantu -------------------------------------------------------------------------------
const nstr = (max) => z.string().trim().max(max).nullable();
const bit = z.union([z.literal(0), z.literal(1)]);
const nnum = (s = z.number()) => s.finite().nullable();
const tgl = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD');
const parseJson = (v) => {
  if (v == null || typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const b01 = (v) => (v == null ? null : Number(v) ? 1 : 0);
const sn = (v) => (v == null || v === '' ? null : String(v));
const nn = (v) => (v == null || v === '' ? null : Number(v));

/** Normalisasi nilai untuk perbandingan. */
function normal(tipe, v) {
  if (tipe === 'num') return nn(v);
  if (tipe === 'bit') return b01(v);
  if (tipe === 'json') return v == null ? null : canonicalJson(parseJson(v));
  return sn(v);
}

/** Bandingkan field daftar putih → [{field, lokal, grup}] yang berbeda. */
function bandingkan(fields, lokal, grup, awalan = '') {
  const out = [];
  for (const [f, tipe] of Object.entries(fields)) {
    if (grup[f] === undefined) continue;
    const a = normal(tipe, lokal?.[f]);
    const b = normal(tipe, grup[f]);
    if (a !== b) out.push({ field: `${awalan}${f}`, lokal: tipe === 'json' ? parseJson(lokal?.[f]) : (lokal?.[f] ?? null), grup: grup[f] });
  }
  return out;
}

/** Nilai kolom untuk INSERT/UPDATE (JSON diserialkan). */
const nilaiKolom = (fields, item) =>
  Object.keys(fields)
    .filter((f) => item[f] !== undefined)
    .map((f) => [f, fields[f] === 'json' ? (item[f] == null ? null : JSON.stringify(item[f])) : item[f]]);

// =============================================================================
// OBAT
// =============================================================================
const OBAT_FIELDS = {
  nama: 'str', nama_generik: 'str', jenis: 'str', kategori_umum: 'str', bentuk: 'str', kekuatan: 'str', satuan: 'str', golongan: 'str',
  is_fornas: 'bit', is_generik: 'bit', kategori_generik: 'str', is_kronis: 'bit', high_alert: 'bit', lasa: 'bit', nama_tallman: 'str', atc_kode: 'str',
  kelas_alergi: 'str', aware: 'str', ddd_nilai: 'num', ddd_satuan: 'str', ddd_rute: 'str', kandungan_ddd: 'num', kelas_terapi: 'str',
  kelas_ven: 'str', kfa_kode: 'str', kode_obat_bpjs: 'str', aktif: 'bit',
};
const FORMULARIUM_FIELDS = {
  status: 'str', restriksi_spesialis: 'json', restriksi_indikasi: 'str', restriksi_icd: 'json', maks_qty_resep: 'num', maks_hari: 'num', hanya_layanan: 'json', catatan: 'str',
};
const formulariumSchema = z
  .object({
    status: z.enum(['FORMULARIUM', 'RESTRIKSI', 'NON_FORMULARIUM']),
    restriksi_spesialis: z.array(z.string().trim().min(1).max(100)).max(30).nullable(),
    restriksi_indikasi: nstr(500),
    restriksi_icd: z.array(z.string().trim().regex(/^[A-Z][0-9]{0,2}(\.[0-9A-Z]{1,4})?$/, 'Awalan ICD-10 tidak valid')).max(50).nullable(),
    maks_qty_resep: nnum(z.number().min(0).max(99_999_999)),
    maks_hari: nnum(z.number().int().min(0).max(65_535)),
    hanya_layanan: z.array(z.enum(['RJ', 'IGD', 'RI'])).max(3).nullable(),
    catatan: nstr(500),
  })
  .strict();
const obatSchema = z
  .object({
    kode: z.string().trim().min(1).max(30),
    nama: z.string().trim().min(1).max(200),
    nama_generik: nstr(200),
    jenis: z.enum(['OBAT', 'ALKES', 'BMHP']),
    kategori_umum: nstr(60),
    bentuk: nstr(40),
    kekuatan: nstr(40),
    satuan: z.string().trim().min(1).max(20),
    golongan: z.enum(['BEBAS', 'BEBAS_TERBATAS', 'KERAS', 'PSIKOTROPIKA', 'NARKOTIKA', 'LAINNYA']),
    is_fornas: bit,
    is_generik: bit.nullable(),
    kategori_generik: z.enum(['GENERIK', 'GENERIK_BERMEREK', 'PATEN']).nullable().optional(),
    is_kronis: bit,
    high_alert: bit,
    lasa: bit,
    nama_tallman: nstr(200),
    atc_kode: nstr(10),
    kelas_alergi: nstr(40),
    aware: z.enum(['ACCESS', 'WATCH', 'RESERVE']).nullable(),
    ddd_nilai: nnum(z.number().min(0).max(999_999)),
    ddd_satuan: z.enum(['g', 'mg', 'mcg', 'MU', 'U', 'TU', 'mmol', 'ml', 'UD']).nullable(),
    ddd_rute: z.enum(['O', 'P', 'R', 'Inhal', 'N', 'SL', 'TD', 'V']).nullable(),
    kandungan_ddd: nnum(z.number().min(0).max(99_999_999)),
    kelas_terapi: nstr(80),
    kelas_ven: z.enum(['V', 'E', 'N']).nullable(),
    kfa_kode: nstr(30),
    kode_obat_bpjs: nstr(20),
    aktif: bit,
    formularium: formulariumSchema.optional(),
  })
  .strict();

const OBAT = {
  label: 'Obat & atribut keselamatan',
  izinLokal: 'master.kelola',
  itemSchema: obatSchema,
  async cariSumber(q) {
    const s = q ? likeParam(q) : null;
    return query(
      `SELECT kode AS kunci, CONCAT(nama, IF(kekuatan IS NULL, '', CONCAT(' ', kekuatan)), ' — ', jenis) AS label
         FROM barang WHERE deleted_at IS NULL AND jenis IN ('OBAT','ALKES','BMHP') ${s ? 'AND (kode LIKE ? OR nama LIKE ? OR nama_generik LIKE ?)' : ''}
        ORDER BY nama LIMIT 50`,
      s ? [s, s, s] : [],
    );
  },
  async ambilSumber(kunci, opsi) {
    const rows = await query(
      `SELECT b.*, f.status AS f_status, f.restriksi_spesialis AS f_restriksi_spesialis, f.restriksi_indikasi AS f_restriksi_indikasi,
              f.restriksi_icd AS f_restriksi_icd, f.maks_qty_resep AS f_maks_qty_resep, f.maks_hari AS f_maks_hari,
              f.hanya_layanan AS f_hanya_layanan, f.catatan AS f_catatan, f.id AS f_id
         FROM barang b LEFT JOIN formularium_rs f ON f.barang_id = b.id
        WHERE b.kode IN (?) AND b.deleted_at IS NULL AND b.jenis IN ('OBAT','ALKES','BMHP')`,
      [kunci],
    );
    return rows.map((r) => {
      const item = { kode: r.kode };
      for (const [f, tipe] of Object.entries(OBAT_FIELDS)) item[f] = tipe === 'bit' ? b01(r[f]) : tipe === 'num' ? nn(r[f]) : sn(r[f]);
      if (opsi?.sertakan_formularium && r.f_id) {
        item.formularium = {
          status: r.f_status,
          restriksi_spesialis: parseJson(r.f_restriksi_spesialis),
          restriksi_indikasi: sn(r.f_restriksi_indikasi),
          restriksi_icd: parseJson(r.f_restriksi_icd),
          maks_qty_resep: nn(r.f_maks_qty_resep),
          maks_hari: nn(r.f_maks_hari),
          hanya_layanan: parseJson(r.f_hanya_layanan),
          catatan: sn(r.f_catatan),
        };
      }
      return item;
    });
  },
  async bacaLokal(kunci, conn, { kunci: kunciBaris = false } = {}) {
    const b = await queryOne(`SELECT * FROM barang WHERE kode = ?${kunciBaris ? ' FOR UPDATE' : ''}`, [kunci], conn);
    if (!b) return null;
    const f = await queryOne('SELECT * FROM formularium_rs WHERE barang_id = ?', [b.id], conn);
    return { ...b, formularium: f };
  },
  prasyarat(item, lokal) {
    if (lokal?.deleted_at) return `Kode ${item.kode} dipakai barang yang sudah dihapus di RS ini`;
    if (lokal && !['OBAT', 'ALKES', 'BMHP'].includes(lokal.jenis)) return `Kode ${item.kode} dipakai barang non-medis (${lokal.jenis}) di RS ini`;
    return null;
  },
  beda(item, lokal) {
    const out = bandingkan(OBAT_FIELDS, lokal, item);
    if (item.formularium) out.push(...bandingkan(FORMULARIUM_FIELDS, lokal?.formularium, item.formularium, 'formularium.'));
    return out;
  },
  async terapkan(item, lokal, conn, { penggunaId }) {
    const kol = nilaiKolom(OBAT_FIELDS, item);
    let id = lokal?.id;
    if (lokal) {
      await query(`UPDATE barang SET ${kol.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kol.map(([, v]) => v), id], conn);
    } else {
      const r = await query(`INSERT INTO barang (kode, ${kol.map(([k]) => k).join(', ')}) VALUES (?, ${kol.map(() => '?').join(', ')})`, [item.kode, ...kol.map(([, v]) => v)], conn);
      id = r.insertId;
    }
    if (item.formularium) {
      const fk = nilaiKolom(FORMULARIUM_FIELDS, item.formularium);
      await query(
        `INSERT INTO formularium_rs (barang_id, ${fk.map(([k]) => k).join(', ')}, updated_by) VALUES (?, ${fk.map(() => '?').join(', ')}, ?)
         ON DUPLICATE KEY UPDATE ${fk.map(([k]) => `${k} = VALUES(${k})`).join(', ')}, updated_by = VALUES(updated_by)`,
        [id, ...fk.map(([, v]) => v), penggunaId],
        conn,
      );
    }
    return id;
  },
};

// =============================================================================
// LAYANAN (+ tarif acuan)
// =============================================================================
export const KATEGORI_LAYANAN = ['ADMINISTRASI', 'KONSULTASI', 'TINDAKAN', 'OPERASI', 'LAB', 'RADIOLOGI', 'KAMAR', 'VISITE', 'GIZI', 'LAINNYA', 'PA', 'MIKRO', 'ENDOSKOPI', 'HEMODIALISA', 'MCU'];
const LAYANAN_FIELDS = { nama: 'str', kategori: 'str', icd9_kode: 'str', rl_baris: 'str', loinc: 'str', kptl_kode: 'str', dicom_modalitas: 'str', aktif: 'bit' };
const rupiah = z.number().finite().min(0).max(999_999_999_999);
const tarifSchema = z
  .object({ kelas_kode: nstr(20), jasa_sarana: rupiah, jasa_pelayanan: rupiah, bahan: rupiah, berlaku_mulai: tgl })
  .strict();
const layananSchema = z
  .object({
    kode: z.string().trim().min(1).max(30),
    nama: z.string().trim().min(1).max(200),
    kategori: z.enum(KATEGORI_LAYANAN),
    icd9_kode: nstr(10),
    rl_baris: nstr(20),
    loinc: nstr(20),
    kptl_kode: nstr(20),
    dicom_modalitas: nstr(4),
    aktif: bit,
    tarif: z.array(tarifSchema).max(30).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const kunci = new Set();
    (v.tarif ?? []).forEach((t, i) => {
      const k = `${t.kelas_kode ?? ''}@${t.berlaku_mulai}`;
      if (kunci.has(k)) ctx.addIssue({ code: 'custom', path: ['tarif', i], message: 'Tarif ganda untuk kelas & tanggal berlaku yang sama' });
      kunci.add(k);
    });
  });
const kunciTarif = (t) => `${t.kelas_kode ?? 'SEMUA'}@${String(t.berlaku_mulai).slice(0, 10)}`;
const totalTarif = (t) => Math.round((Number(t.jasa_sarana) + Number(t.jasa_pelayanan) + Number(t.bahan)) * 100) / 100;

const LAYANAN = {
  label: 'Layanan & tarif acuan',
  izinLokal: 'master.kelola',
  itemSchema: layananSchema,
  async cariSumber(q) {
    const s = q ? likeParam(q) : null;
    return query(
      `SELECT kode AS kunci, CONCAT(kode, ' — ', nama, ' (', kategori, ')') AS label FROM layanan
        WHERE deleted_at IS NULL ${s ? 'AND (kode LIKE ? OR nama LIKE ?)' : ''} ORDER BY nama LIMIT 50`,
      s ? [s, s] : [],
    );
  },
  async ambilSumber(kunci, opsi) {
    const rows = await query('SELECT * FROM layanan WHERE kode IN (?) AND deleted_at IS NULL', [kunci]);
    const tarif = opsi?.sertakan_tarif && rows.length
      ? await query(
          `SELECT t.layanan_id, k.kode AS kelas_kode, t.jasa_sarana, t.jasa_pelayanan, t.bahan, DATE_FORMAT(t.berlaku_mulai, '%Y-%m-%d') AS berlaku_mulai
             FROM tarif_layanan t LEFT JOIN kelas k ON k.id = t.kelas_id
            WHERE t.layanan_id IN (?)
              AND t.berlaku_mulai >= COALESCE((SELECT MAX(t2.berlaku_mulai) FROM tarif_layanan t2
                                                WHERE t2.layanan_id = t.layanan_id AND t2.kelas_id <=> t.kelas_id AND t2.berlaku_mulai <= CURDATE()), '1000-01-01')
            ORDER BY t.layanan_id, k.kode, t.berlaku_mulai`,
          [rows.map((r) => r.id)],
        )
      : [];
    return rows.map((r) => {
      const item = { kode: r.kode };
      for (const [f, tipe] of Object.entries(LAYANAN_FIELDS)) item[f] = tipe === 'bit' ? b01(r[f]) : sn(r[f]);
      if (opsi?.sertakan_tarif) {
        item.tarif = tarif
          .filter((t) => t.layanan_id === r.id)
          .map((t) => ({ kelas_kode: sn(t.kelas_kode), jasa_sarana: Number(t.jasa_sarana), jasa_pelayanan: Number(t.jasa_pelayanan), bahan: Number(t.bahan), berlaku_mulai: t.berlaku_mulai }));
      }
      return item;
    });
  },
  async bacaLokal(kunci, conn, { kunci: kunciBaris = false } = {}) {
    const l = await queryOne(`SELECT * FROM layanan WHERE kode = ?${kunciBaris ? ' FOR UPDATE' : ''}`, [kunci], conn);
    if (!l) return null;
    const tarif = await query(
      `SELECT t.id, k.kode AS kelas_kode, t.jasa_sarana, t.jasa_pelayanan, t.bahan, DATE_FORMAT(t.berlaku_mulai, '%Y-%m-%d') AS berlaku_mulai
         FROM tarif_layanan t LEFT JOIN kelas k ON k.id = t.kelas_id WHERE t.layanan_id = ?`,
      [l.id],
      conn,
    );
    return { ...l, tarif };
  },
  async prasyaratAsync(item, lokal, conn) {
    if (lokal?.deleted_at) return `Kode ${item.kode} dipakai layanan yang sudah dihapus di RS ini`;
    const kelas = [...new Set((item.tarif ?? []).map((t) => t.kelas_kode).filter(Boolean))];
    if (kelas.length) {
      const ada = new Set((await query('SELECT kode FROM kelas WHERE kode IN (?)', [kelas], conn)).map((r) => r.kode));
      const hilang = kelas.filter((k) => !ada.has(k));
      if (hilang.length) return `Kelas tarif tidak dikenal di RS ini: ${hilang.join(', ')}`;
    }
    return null;
  },
  beda(item, lokal) {
    const out = bandingkan(LAYANAN_FIELDS, lokal, item);
    if (item.tarif) {
      const lokalTarif = new Map((lokal?.tarif ?? []).map((t) => [kunciTarif(t), t]));
      for (const t of item.tarif) {
        const l = lokalTarif.get(kunciTarif(t));
        const beda = !l || ['jasa_sarana', 'jasa_pelayanan', 'bahan'].some((k) => Number(l[k]) !== Number(t[k]));
        if (beda) out.push({ field: `tarif[${kunciTarif(t)}]`, lokal: l ? totalTarif(l) : null, grup: totalTarif(t) });
      }
    }
    return out;
  },
  async terapkan(item, lokal, conn) {
    const kol = nilaiKolom(LAYANAN_FIELDS, item);
    let id = lokal?.id;
    if (lokal) {
      await query(`UPDATE layanan SET ${kol.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kol.map(([, v]) => v), id], conn);
    } else {
      const r = await query(`INSERT INTO layanan (kode, ${kol.map(([k]) => k).join(', ')}) VALUES (?, ${kol.map(() => '?').join(', ')})`, [item.kode, ...kol.map(([, v]) => v)], conn);
      id = r.insertId;
    }
    for (const t of item.tarif ?? []) {
      const kelasId = t.kelas_kode ? (await queryOne('SELECT id FROM kelas WHERE kode = ?', [t.kelas_kode], conn))?.id : null;
      // UNIQUE (layanan_id, kelas_id, berlaku_mulai) tidak berlaku untuk kelas NULL → cek manual (<=>).
      const ada = await queryOne('SELECT id FROM tarif_layanan WHERE layanan_id = ? AND kelas_id <=> ? AND berlaku_mulai = ? FOR UPDATE', [id, kelasId ?? null, t.berlaku_mulai], conn);
      if (ada) await query('UPDATE tarif_layanan SET jasa_sarana = ?, jasa_pelayanan = ?, bahan = ? WHERE id = ?', [t.jasa_sarana, t.jasa_pelayanan, t.bahan, ada.id], conn);
      else await query('INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, ?, ?, ?, ?, ?)', [id, kelasId ?? null, t.jasa_sarana, t.jasa_pelayanan, t.bahan, t.berlaku_mulai], conn);
    }
    return id;
  },
};

// =============================================================================
// ICD-10 / ICD-9-CM (nama tampilan & status aktif)
// =============================================================================
function jenisIcd(tabel, pola, label) {
  const fields = { nama: 'str', nama_en: 'str', aktif: 'bit' };
  const schema = z
    .object({ kode: z.string().trim().regex(pola, 'Format kode tidak valid'), nama: z.string().trim().min(1).max(255), nama_en: nstr(255), aktif: bit })
    .strict();
  return {
    label,
    izinLokal: 'master.kelola',
    itemSchema: schema,
    async cariSumber(q) {
      const s = q ? likeParam(q) : null;
      return query(`SELECT kode AS kunci, CONCAT(kode, ' — ', nama) AS label FROM ${tabel} ${s ? 'WHERE kode LIKE ? OR nama LIKE ?' : ''} ORDER BY kode LIMIT 50`, s ? [s, s] : []);
    },
    async ambilSumber(kunci) {
      const rows = await query(`SELECT kode, nama, nama_en, aktif FROM ${tabel} WHERE kode IN (?)`, [kunci]);
      return rows.map((r) => ({ kode: r.kode, nama: r.nama, nama_en: sn(r.nama_en), aktif: b01(r.aktif) }));
    },
    async bacaLokal(kunci, conn, { kunci: kunciBaris = false } = {}) {
      return queryOne(`SELECT kode, nama, nama_en, aktif, nama_manual FROM ${tabel} WHERE kode = ?${kunciBaris ? ' FOR UPDATE' : ''}`, [kunci], conn);
    },
    prasyarat(item, lokal) {
      return lokal ? null : `Kode ${item.kode} belum ada di master ${label} RS ini — impor berkas resmi lebih dulu (kode baru tidak dibuat dari grup)`;
    },
    beda: (item, lokal) => bandingkan(fields, lokal, item),
    async terapkan(item, lokal, conn) {
      // nama_manual = 1 → nama tampilan pilihan grup tidak tertimpa impor berkas resmi berikutnya (icd.import.js).
      await query(`UPDATE ${tabel} SET nama = ?, nama_en = ?, aktif = ?, nama_manual = IF(nama <> ?, 1, nama_manual) WHERE kode = ?`, [item.nama, item.nama_en, item.aktif, item.nama, item.kode], conn);
      return lokal.kode;
    },
  };
}

// =============================================================================
// FORM_TEMPLATE
// =============================================================================
const FORM_FIELDS = { nama: 'str', kategori: 'str', berlaku_untuk: 'json', skema: 'json', aktif: 'bit', urutan: 'num' };
const formSchema = z
  .object({
    kode: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_.-]+$/, 'Kode templat: huruf besar/angka/_.-'),
    nama: z.string().trim().min(1).max(150),
    kategori: z.string().trim().min(1).max(40),
    berlaku_untuk: z.array(z.enum(['RJ', 'IGD', 'RI'])).min(1).max(3),
    skema: skemaFormSchema,
    aktif: bit,
    urutan: z.number().int().min(-1_000_000).max(1_000_000),
  })
  .strict();

const FORM_TEMPLATE = {
  label: 'Templat formulir',
  izinLokal: 'pengaturan.ubah',
  itemSchema: formSchema,
  async cariSumber(q) {
    const s = q ? likeParam(q) : null;
    return query(`SELECT kode AS kunci, CONCAT(kode, ' — ', nama, ' (v', versi, ')') AS label FROM form_template ${s ? 'WHERE kode LIKE ? OR nama LIKE ?' : ''} ORDER BY urutan, kode LIMIT 50`, s ? [s, s] : []);
  },
  async ambilSumber(kunci) {
    const rows = await query('SELECT kode, nama, kategori, berlaku_untuk, skema, aktif, urutan FROM form_template WHERE kode IN (?)', [kunci]);
    return rows.map((r) => ({ kode: r.kode, nama: r.nama, kategori: r.kategori, berlaku_untuk: parseJson(r.berlaku_untuk), skema: parseJson(r.skema), aktif: b01(r.aktif), urutan: Number(r.urutan) }));
  },
  async bacaLokal(kunci, conn, { kunci: kunciBaris = false } = {}) {
    return queryOne(`SELECT * FROM form_template WHERE kode = ?${kunciBaris ? ' FOR UPDATE' : ''}`, [kunci], conn);
  },
  prasyarat: () => null,
  beda: (item, lokal) => bandingkan(FORM_FIELDS, lokal, item),
  async terapkan(item, lokal, conn) {
    const kol = nilaiKolom(FORM_FIELDS, item);
    if (!lokal) {
      const r = await query(`INSERT INTO form_template (kode, ${kol.map(([k]) => k).join(', ')}, versi) VALUES (?, ${kol.map(() => '?').join(', ')}, 1)`, [item.kode, ...kol.map(([, v]) => v)], conn);
      return r.insertId;
    }
    // Skema berubah → arsip versi lama & naikkan versi (pola rme/asesmen.versi.js) agar asesmen lama tetap terbaca.
    const skemaBerubah = normal('json', lokal.skema) !== normal('json', item.skema);
    if (skemaBerubah) {
      await query('INSERT IGNORE INTO form_template_versi (template_id, versi, skema) VALUES (?, ?, ?)', [lokal.id, lokal.versi, JSON.stringify(parseJson(lokal.skema))], conn);
    }
    await query(
      `UPDATE form_template SET ${kol.map(([k]) => `${k} = ?`).join(', ')}${skemaBerubah ? ', versi = versi + 1' : ''} WHERE id = ?`,
      [...kol.map(([, v]) => v), lokal.id],
      conn,
    );
    return lokal.id;
  },
};

export const DEF_JENIS = {
  OBAT,
  LAYANAN,
  ICD10: jenisIcd('icd10', /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/, 'ICD-10'),
  ICD9CM: jenisIcd('icd9cm', /^[0-9]{2}(\.[0-9]{1,2})?$/, 'ICD-9-CM'),
  FORM_TEMPLATE,
};

/** Prasyarat item (sinkron/asinkron) — string galat atau null. */
export async function cekPrasyarat(jenis, item, lokal, conn) {
  const d = DEF_JENIS[jenis];
  if (d.prasyaratAsync) return d.prasyaratAsync(item, lokal, conn);
  return d.prasyarat(item, lokal);
}

/** Validasi daftar item paket → { items } atau { galat: {indeks, kunci, pesan} }. */
export function validasiItems(jenis, items) {
  const d = DEF_JENIS[jenis];
  if (!d) return { galat: { indeks: -1, pesan: `Jenis master tidak dikenal: ${jenis}` } };
  if (!Array.isArray(items) || !items.length || items.length > MAKS_ITEM_PAKET) return { galat: { indeks: -1, pesan: `Jumlah item harus 1–${MAKS_ITEM_PAKET}` } };
  const out = [];
  const kunci = new Set();
  for (let i = 0; i < items.length; i++) {
    const r = d.itemSchema.safeParse(items[i]);
    if (!r.success) {
      const is = r.error.issues[0];
      return { galat: { indeks: i, kunci: items[i]?.kode ?? null, pesan: `${is.path.join('.') || 'item'}: ${is.message}` } };
    }
    const k = String(r.data.kode).toUpperCase();
    if (kunci.has(k)) return { galat: { indeks: i, kunci: r.data.kode, pesan: 'Kode item ganda dalam paket' } };
    kunci.add(k);
    out.push(r.data);
  }
  return { items: out };
}

/** Hitung jumlah simpul JSON (batas jsonShapeGuard 50.000 node per permintaan). */
export function hitungSimpul(v) {
  let total = 0;
  const tumpuk = [v];
  while (tumpuk.length) {
    const x = tumpuk.pop();
    if (x && typeof x === 'object') {
      for (const c of Object.values(x)) {
        total += 1;
        if (c && typeof c === 'object') tumpuk.push(c);
      }
    }
  }
  return total;
}
