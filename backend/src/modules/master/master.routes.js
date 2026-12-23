/**
 * MASTER DATA — semua dibuat dari pabrik CRUD generik (core/crud.js).
 *
 * Untuk menambah master baru: tambahkan satu entri di MASTER_RESOURCES.
 * Endpoint otomatis tersedia di /api/v1/master/<nama>.
 */
import { Router } from 'express';
import { z } from 'zod';
import { createCrudRouter, zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { keUcum, pisahGelar } from '../../core/standar/index.js';
import { query, queryOne } from '../../db/pool.js';
import { AppError, Conflict, ValidationError } from '../../core/errors.js';
import { ok, likeParam } from '../../core/http.js';
import { requireAuth } from '../../middlewares/auth.js';
import { icdRouter } from './icd.routes.js';
import { prefiksKodeIcd } from './icd.rules.js';
import { cariKelurahan } from '../wilayah/wilayah.cari.js';
import { skemaFormSchema } from '../rme/asesmen.validator.js';
import { beforeSaveFormTemplate } from '../rme/asesmen.versi.js';
import { emitEvent } from '../../core/events.js';
import { KODE_RL_BARIS } from '../pelaporan/rl3-kegiatan.js';
import { hasPermission } from '../../config/permissions.js';
import { bolehLihatPiiPegawai, maskPegawai } from '../../core/mask.js';
import { zGtin } from '../../core/gs1.js';

/**
 * KEAMANAN: data pribadi nakes (NIK, HP) hanya utuh bagi pengelola master/SDM.
 * Daftar & dropdown nakes dipakai semua modul (pilih dokter) — cukup nama & profesi.
 */
function redactNakes(row, req) {
  // Hanya pengelola master & SDM (bukan sdm.lihat / akses.lihat_lengkap pasien) — core/mask.js.
  return bolehLihatPiiPegawai(req.user) ? row : maskPegawai(row);
}

/**
 * KEAMANAN: harga beli & margin barang (rahasia pengadaan) hanya bagi pengelola master,
 * persediaan farmasi/logistik, keuangan & kontrak. Dropdown obat di resep/eMAR cukup nama & harga jual.
 */
const IZIN_HARGA_BELI = ['master.kelola', 'master.lihat', 'farmasi.stok', 'logistik.lihat', 'logistik.beli', 'logistik.terima', 'logistik.gudang', 'logistik.pemasok', 'akuntansi.lihat', 'penjamin.kontrak'];
/** Kategori obat (barang.kategori_generik, migrasi 821). */
export const KATEGORI_GENERIK = ['GENERIK', 'GENERIK_BERMEREK', 'PATEN'];

function redactBarang(row, req) {
  if (IZIN_HARGA_BELI.some((k) => hasPermission(req.user?.izin, k))) return row;
  const { harga_beli: _hb, margin_persen: _mp, ...sisa } = row;
  return sisa;
}

// GUDANG (logistik) & PA/MIKRO/ENDOSKOPI/HD/MCU (penunjang lanjut, migrasi 130) ditambahkan aditif.
const JENIS_UNIT = ['POLI', 'IGD', 'RAWAT_INAP', 'ICU', 'OK', 'LAB', 'RADIOLOGI', 'FARMASI', 'GIZI', 'KASIR', 'ADMISI', 'LAINNYA', 'GUDANG', 'PA', 'MIKRO', 'ENDOSKOPI', 'HD', 'MCU',
  // Unit rawat khusus (migrasi 630, P2-02) — dikecualikan dari KRIS, lihat rawat-inap/jenis-unit.js.
  'HCU', 'ICCU', 'NICU', 'PICU', 'PERINATOLOGI', 'JIWA', 'VK'];
/**
 * Kode BPJS (satu sumber; dipakai juga bpjs/mapping.routes.js):
 *  - poli  : referensi poli VClaim/Antrean (mis. "INT", "ANA") → huruf besar, 2–10 huruf/angka (unit.kode_bpjs VARCHAR(10)).
 *  - DPJP  : kode dokter HFIS → angka (dikirim `kodedokter` numerik ke Antrean RS).
 *  - kelas : hak kelas JKN '1' | '2' | '3' (VIP/VVIP/ICU dikenali dari kode kelas, kode_bpjs dikosongkan).
 */
export const KODE_POLI_BPJS_RE = /^[A-Z0-9]{2,10}$/;
export const KODE_DPJP_BPJS_RE = /^\d{1,10}$/;
export const PESAN_KODE_POLI_BPJS = 'Kode poli BPJS 2–10 huruf/angka (contoh INT, ANA)';
export const PESAN_KODE_DPJP_BPJS = 'Kode dokter DPJP BPJS harus angka (maks 10 digit)';
const kosongNull = (v) => (v === null || (typeof v === 'string' && v.trim() === '') ? null : typeof v === 'number' ? String(v) : v);
const optKodePoliBpjs = () => z.preprocess(kosongNull, z.string().trim().transform((s) => s.toUpperCase()).pipe(z.string().regex(KODE_POLI_BPJS_RE, PESAN_KODE_POLI_BPJS)).nullable().optional());
const optKodeDpjpBpjs = () => z.preprocess(kosongNull, z.string().trim().regex(KODE_DPJP_BPJS_RE, PESAN_KODE_DPJP_BPJS).nullable().optional());
const optKelasBpjs = () => z.preprocess(kosongNull, z.enum(['1', '2', '3'], { error: "Hak kelas BPJS: '1', '2', atau '3' (kosongkan untuk VIP/VVIP/ICU/non kelas)" }).nullable().optional());

const PROFESI = ['DOKTER', 'DOKTER_SPESIALIS', 'DOKTER_GIGI', 'PERAWAT', 'BIDAN', 'APOTEKER', 'TTK', 'ANALIS', 'RADIOGRAFER', 'NUTRISIONIS', 'FISIOTERAPIS', 'LAINNYA'];
const KATEGORI_LAYANAN = ['ADMINISTRASI', 'KONSULTASI', 'TINDAKAN', 'OPERASI', 'LAB', 'RADIOLOGI', 'KAMAR', 'VISITE', 'GIZI', 'LAINNYA', 'PA', 'MIKRO', 'ENDOSKOPI', 'HEMODIALISA', 'MCU'];

/**
 * beforeSave: validasi lintas-field. Saat PATCH, nilai lama digabung dengan perubahan
 * sehingga aturan (mis. jam selesai > jam mulai) tetap berlaku walau hanya satu field dikirim.
 */
const cekLintasField = (table, cek) => async (data, ctx) => {
  const lama = ctx?.id ? ((await queryOne(`SELECT * FROM ${table} WHERE id = ?`, [ctx.id])) ?? {}) : {};
  const errs = cek({ ...lama, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) });
  if (Object.keys(errs).length) throw ValidationError(errs);
  return data;
};
const adaAngka = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
/** Telepon (ponsel / kantor) → disimpan E.164 "+62…" (standar data, core/standar/telepon). */
const optTelepon = () => zs.telepon();

/** Nama lengkap nakes dengan gelar, dipakai di banyak tempat. */
export const NAMA_NAKES_SQL = (alias = 't') =>
  `TRIM(CONCAT_WS(' ', NULLIF(${alias}.gelar_depan,''), CONCAT(${alias}.nama, IF(${alias}.gelar_belakang IS NULL OR ${alias}.gelar_belakang = '', '', CONCAT(', ', ${alias}.gelar_belakang)))))`;

/** Aturan lintas-field parameter lab (rujukan & nilai kritis). */
const cekLabParameter = cekLintasField('lab_parameter', (v) => {
  const e = {};
  if (adaAngka(v.rujukan_min) && adaAngka(v.rujukan_max) && Number(v.rujukan_min) > Number(v.rujukan_max)) e.rujukan_max = 'Rujukan maks harus ≥ rujukan min';
  if (adaAngka(v.kritis_min) && adaAngka(v.kritis_max) && Number(v.kritis_min) >= Number(v.kritis_max)) e.kritis_max = 'Nilai kritis atas harus > nilai kritis bawah';
  if (adaAngka(v.kritis_min) && adaAngka(v.rujukan_min) && Number(v.kritis_min) > Number(v.rujukan_min)) e.kritis_min = 'Nilai kritis bawah tidak boleh di atas rujukan min';
  if (adaAngka(v.kritis_max) && adaAngka(v.rujukan_max) && Number(v.kritis_max) < Number(v.rujukan_max)) e.kritis_max = 'Nilai kritis atas tidak boleh di bawah rujukan maks';
  return e;
});

/**
 * Integritas bed: status TERISI & kunjungan_id hanya diatur modul rawat inap (admisi/pindah/pulang).
 * Lewat master, bed yang sedang ditempati pasien tidak boleh dikosongkan, dipindah kamar,
 * dinonaktifkan, atau dihapus (aturan yang sama dengan PATCH /rawat-inap/bed/:id/status).
 */
const cekBed = async (data, ctx) => {
  const lama = ctx?.id ? await queryOne('SELECT status, kamar_id, kunjungan_id FROM tempat_tidur WHERE id = ?', [ctx.id]) : null;
  const terisi = Boolean(lama && (lama.status === 'TERISI' || lama.kunjungan_id));
  if (terisi) {
    const ubah = (k) => data[k] !== undefined && String(data[k]) !== String(lama[k]);
    if (ubah('status') || ubah('kamar_id') || data.aktif === false) {
      throw Conflict('Bed sedang terisi pasien. Pulangkan atau pindahkan pasien terlebih dahulu (modul Rawat Inap).');
    }
  } else if (data.status === 'TERISI') {
    throw ValidationError({ status: 'Status TERISI diatur otomatis oleh modul rawat inap saat pasien masuk' });
  }
  // Kapasitas maksimal kamar (KRIS ≤ 4 TT per ruang — Perpres 59/2024 Ps. 46A; atribut kamar.kapasitas_maks).
  const kamarId = data.kamar_id ?? lama?.kamar_id;
  if (kamarId && data.aktif !== false) {
    const km = await queryOne(
      'SELECT nama, kapasitas_maks, (SELECT COUNT(*) FROM tempat_tidur t WHERE t.kamar_id = k.id AND t.aktif = 1 AND t.id <> ?) AS n FROM kamar k WHERE k.id = ?',
      [ctx?.id ?? 0, kamarId],
    );
    if (km?.kapasitas_maks && Number(km.n) >= Number(km.kapasitas_maks)) {
      throw ValidationError({ kamar_id: `Kamar ${km.nama} sudah berisi ${km.n} TT aktif (kapasitas maksimal ${km.kapasitas_maks})` });
    }
  }
  return data;
};
/** Tolak hapus kamar/bed yang masih ditempati pasien. */
const tolakBedTerisi = async (where, params, pesan) => {
  const r = await queryOne(`SELECT COUNT(*) AS n FROM tempat_tidur tt WHERE ${where} AND (tt.status = 'TERISI' OR tt.kunjungan_id IS NOT NULL)`, params);
  if (Number(r.n) > 0) throw Conflict(pesan);
};

export const MASTER_RESOURCES = {
  unit: {
    table: 'unit',
    label: 'Unit',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(120),
      jenis: z.enum(JENIS_UNIT, { error: 'Jenis unit tidak valid' }),
      kode_bpjs: optKodePoliBpjs(),
      prefix_antrean: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[A-Za-z]{1,3}$/, 'Huruf A–Z, maksimal 3').transform((s) => s.toUpperCase()).nullable().optional()),
      lokasi: zx.optStr(120),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    sortable: { kode: 't.kode', nama: 't.nama', jenis: 't.jenis' },
    defaultSort: 't.nama ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif' },
  },

  nakes: {
    table: 'nakes',
    label: 'Tenaga kesehatan',
    schema: z.object({
      kode: zx.str(20),
      nik: z.preprocess((v) => (v === '' ? null : v), zx.nik().nullable().optional()),
      // Nama TANPA gelar; gelar di kolom terpisah (bila gelar terketik di nama → dipisah otomatis).
      nama: zs.namaOrang({ wajib: true, maks: 150 }),
      gelar_depan: zx.optStr(30),
      gelar_belakang: zx.optStr(60),
      jenis_kelamin: z.enum(['L', 'P']).nullable().optional(),
      profesi: z.enum(PROFESI, { error: 'Profesi tidak valid' }),
      spesialisasi: zx.optStr(100),
      // STR (seumur hidup, KKI — UU 17/2023) & SIP (per tempat praktik, 5 th — PP 28/2024): format bebas penerbit.
      no_str: zs.noDokumen(),
      no_sip: zs.noDokumen(),
      sip_berlaku: zx.optDate(),
      kode_bpjs: optKodeDpjpBpjs(),
      // IHS Practitioner ID SATUSEHAT: angka (produksi, mis. "10009880728"), sandbox lama "N10000001", atau UUID
      // (sandbox/MPI baru, mis. "59da44e8-11ac-4c60-8ab1-a3452b66db34" — huruf kecil dipertahankan, ID dipakai apa adanya di referensi).
      ihs_id: z.preprocess(
        kosongNull,
        z.string().trim().transform((s) => (/^n\d+$/i.test(s) ? s.toUpperCase() : s.toLowerCase()))
          .pipe(z.string().regex(/^(N?\d{1,29}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/, 'IHS ID nakes: angka, N + angka (sandbox), atau UUID')).nullable().optional(),
      ),
      no_hp: optTelepon(),
      aktif: zx.bool().default(true),
    }),
    beforeSave: (data) => {
      if (data.nama && !data.gelar_depan && !data.gelar_belakang) {
        const g = pisahGelar(data.nama);
        if (g.gelar_depan || g.gelar_belakang) Object.assign(data, { nama: g.nama, gelar_depan: g.gelar_depan, gelar_belakang: g.gelar_belakang });
      }
      return data;
    },
    columns: `t.*, ${NAMA_NAKES_SQL('t')} AS nama_lengkap`,
    redact: redactNakes,
    from: `nakes t`,
    optionLabel: NAMA_NAKES_SQL('t'),
    searchable: ['t.kode', 't.nama', 't.spesialisasi'],
    sortable: { kode: 't.kode', nama: 't.nama', profesi: 't.profesi' },
    defaultSort: 't.nama ASC',
    filters: { profesi: 't.profesi', aktif: 't.aktif' },
  },

  penjamin: {
    table: 'penjamin',
    label: 'Penjamin',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(120),
      jenis: z.enum(['UMUM', 'BPJS', 'ASURANSI', 'PERUSAHAAN', 'JAMINAN_LAIN']),
      no_kontrak: zx.optStr(60),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    sortable: { kode: 't.kode', nama: 't.nama' },
    defaultSort: 't.nama ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif' },
  },

  kelas: {
    table: 'kelas',
    label: 'Kelas',
    softDelete: false,
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(60),
      kode_bpjs: optKelasBpjs(),
      urutan: zx.numOr(0, z.number().int()),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.urutan ASC',
    filters: { aktif: 't.aktif' },
  },

  kamar: {
    table: 'kamar',
    label: 'Kamar',
    schema: z.object({
      unit_id: zx.id('Ruang rawat wajib dipilih'),
      kelas_id: zx.id('Kelas wajib dipilih'),
      kode: zx.str(20),
      nama: zx.str(80),
      tarif_harian: zs.rupiah({ wajib: true }),
      is_isolasi: zx.bool().default(false),
      aktif: zx.bool().default(true),
    }),
    columns: `t.*, u.nama AS unit_nama, k.nama AS kelas_nama,
                    (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = t.id AND tt.aktif = 1) AS jumlah_bed,
                    (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = t.id AND tt.aktif = 1 AND tt.status = 'KOSONG') AS bed_kosong`,
    from: `kamar t JOIN unit u ON u.id = t.unit_id JOIN kelas k ON k.id = t.kelas_id`,
    searchable: ['t.kode', 't.nama', 'u.nama'],
    sortable: { kode: 't.kode', nama: 't.nama' },
    defaultSort: 't.nama ASC',
    filters: { unit_id: 't.unit_id', kelas_id: 't.kelas_id', aktif: 't.aktif' },
    beforeDelete: (id) => tolakBedTerisi('tt.kamar_id = ?', [id], 'Kamar masih ditempati pasien — pulangkan/pindahkan pasien sebelum kamar dihapus.'),
    // Kapasitas kamar berubah → layar TV ketersediaan kamar dimuat ulang (modul display).
    afterSave: () => emitEvent('display.berubah', { topik: 'kamar' }),
  },

  'tempat-tidur': {
    table: 'tempat_tidur',
    label: 'Tempat tidur',
    softDelete: false,
    schema: z.object({
      kamar_id: zx.id('Kamar wajib dipilih'),
      kode: zx.str(20),
      status: z.enum(['KOSONG', 'TERISI', 'DIBERSIHKAN', 'DIPESAN', 'RUSAK']).default('KOSONG'),
      aktif: zx.bool().default(true),
    }),
    columns: `t.*, k.nama AS kamar_nama, k.kelas_id, kl.nama AS kelas_nama, u.nama AS unit_nama`,
    from: `tempat_tidur t JOIN kamar k ON k.id = t.kamar_id JOIN kelas kl ON kl.id = k.kelas_id JOIN unit u ON u.id = k.unit_id`,
    optionLabel: `CONCAT(k.nama, ' — ', t.kode)`,
    searchable: ['t.kode', 'k.nama'],
    defaultSort: 'k.nama ASC',
    filters: { kamar_id: 't.kamar_id', status: 't.status', aktif: 't.aktif' },
    beforeSave: cekBed,
    beforeDelete: (id) => tolakBedTerisi('tt.id = ?', [id], 'Bed sedang terisi pasien — tidak bisa dihapus.'),
    afterSave: () => emitEvent('display.berubah', { topik: 'kamar' }),
  },

  layanan: {
    table: 'layanan',
    label: 'Layanan / tindakan',
    schema: z.object({
      kode: zx.str(30),
      nama: zx.str(200),
      kategori: z.enum(KATEGORI_LAYANAN),
      icd9_kode: zs.icd9cm(),
      // Pemetaan baris RL SIRS 6.3 (RL 3.11/3.13/3.14/3.15), mis. "RL3.13:2.1".
      rl_baris: z.preprocess((v) => (v === '' ? null : v), z.enum(KODE_RL_BARIS, { error: 'Baris RL tidak dikenal' }).nullable().optional()),
      unit_id: zx.optId(),
      aktif: zx.bool().default(true),
    }),
    // Tarif berlaku terbaru untuk "semua kelas" ditampilkan langsung di daftar.
    columns: `t.*, u.nama AS unit_nama,
                    (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = t.id AND tl.kelas_id IS NULL AND tl.berlaku_mulai <= CURDATE()
                      ORDER BY tl.berlaku_mulai DESC LIMIT 1) AS tarif`,
    from: `layanan t LEFT JOIN unit u ON u.id = t.unit_id`,
    optionLabel: `CONCAT(t.kode, ' — ', t.nama)`,
    searchable: ['t.kode', 't.nama'],
    sortable: { kode: 't.kode', nama: 't.nama', kategori: 't.kategori' },
    defaultSort: 't.nama ASC',
    filters: { kategori: 't.kategori', unit_id: 't.unit_id', aktif: 't.aktif' },
  },

  tarif: {
    table: 'tarif_layanan',
    label: 'Tarif',
    softDelete: false,
    schema: z.object({
      layanan_id: zx.id('Layanan wajib dipilih'),
      kelas_id: zx.optId(),
      // Tarif = rupiah bulat (ISO 4217 IDR, tanpa sen).
      jasa_sarana: zs.rupiah({ wajib: true }).default(0),
      jasa_pelayanan: zs.rupiah({ wajib: true }).default(0),
      bahan: zs.rupiah({ wajib: true }).default(0),
      berlaku_mulai: zx.date(),
    }),
    columns: `t.*, l.nama AS layanan_nama, k.nama AS kelas_nama`,
    from: `tarif_layanan t
               JOIN layanan l ON l.id = t.layanan_id LEFT JOIN kelas k ON k.id = t.kelas_id`,
    optionLabel: "CONCAT(l.nama, ' — ', COALESCE(k.nama, 'Semua kelas'), ' (', t.berlaku_mulai, ')')",
    searchable: ['l.nama'],
    defaultSort: 't.berlaku_mulai DESC',
    filters: { layanan_id: 't.layanan_id' },
    // UNIQUE (layanan_id, kelas_id, berlaku_mulai) tidak berlaku bila kelas_id NULL (NULL ≠ NULL di MySQL)
    // → tarif "semua kelas" ganda pada tanggal yang sama dicegah di sini (<=> aman-NULL).
    beforeSave: async (data, ctx) => {
      const lama = ctx?.id ? ((await queryOne('SELECT layanan_id, kelas_id, berlaku_mulai FROM tarif_layanan WHERE id = ?', [ctx.id])) ?? {}) : {};
      const v = { ...lama, ...Object.fromEntries(Object.entries(data).filter(([, x]) => x !== undefined)) };
      if (v.layanan_id && v.berlaku_mulai) {
        const dup = await queryOne('SELECT id FROM tarif_layanan WHERE layanan_id = ? AND kelas_id <=> ? AND berlaku_mulai = ? AND id <> ?', [v.layanan_id, v.kelas_id ?? null, v.berlaku_mulai, ctx?.id ?? 0]);
        if (dup) throw new AppError(409, 'DUPLICATE', 'Tarif untuk kelas & tanggal berlaku itu sudah ada');
      }
      return data;
    },
  },

  'lab-parameter': {
    table: 'lab_parameter',
    label: 'Parameter lab',
    softDelete: false,
    schema: z.object({
      layanan_id: zx.id('Pemeriksaan wajib dipilih'),
      kode: zx.str(30),
      nama: zx.str(150),
      satuan: zx.optStr(30),
      // Kode UCUM (untuk SATUSEHAT/LIS); kosong → diturunkan otomatis dari `satuan` bila dikenali.
      satuan_ucum: zx.optStr(30),
      tipe_hasil: z.enum(['ANGKA', 'TEKS', 'PILIHAN']).default('ANGKA'),
      rujukan_min: zx.optNum(),
      rujukan_max: zx.optNum(),
      rujukan_teks: zx.optStr(150),
      kritis_min: zx.optNum(),
      kritis_max: zx.optNum(),
      loinc: zs.loinc(),
      urutan: zx.numOr(0, z.number().int()),
      aktif: zx.bool().default(true),
    }),
    columns: `t.*, l.nama AS layanan_nama`,
    from: `lab_parameter t JOIN layanan l ON l.id = t.layanan_id`,
    searchable: ['t.kode', 't.nama', 'l.nama'],
    defaultSort: 't.urutan ASC',
    filters: { layanan_id: 't.layanan_id', aktif: 't.aktif' },
    beforeSave: async (data, ctx) => {
      if (data.satuan !== undefined && !data.satuan_ucum) data.satuan_ucum = keUcum(data.satuan);
      return cekLabParameter(data, ctx);
    },
  },

  barang: {
    table: 'barang',
    label: 'Obat / barang',
    // Barang yang masih punya stok tidak boleh dihapus (stok "hilang" dari laporan & kartu stok).
    beforeDelete: async (id) => {
      const s = await queryOne('SELECT COALESCE(SUM(qty), 0) AS qty FROM stok WHERE barang_id = ?', [id]);
      if (Number(s?.qty) > 0) throw Conflict(`Barang masih memiliki stok ${Number(s.qty)} — habiskan, retur, atau keluarkan lewat stok opname/rusak-kedaluwarsa dulu; atau nonaktifkan saja (aktif = tidak).`);
    },
    schema: z.object({
      kode: zx.str(30),
      nama: zx.str(200),
      nama_generik: zx.optStr(200),
      jenis: z.enum(['OBAT', 'ALKES', 'BMHP', 'NON_MEDIS', 'LINEN', 'GIZI']).default('OBAT'), // non-medis dikelola juga di Logistik
      bentuk: zx.optStr(40),
      kekuatan: zx.optStr(40),
      satuan: zx.str(20),
      golongan: z.enum(['BEBAS', 'BEBAS_TERBATAS', 'KERAS', 'PSIKOTROPIKA', 'NARKOTIKA', 'LAINNYA']).default('LAINNYA'),
      is_fornas: zx.bool().default(false),
      // Generik / generik bermerek / paten (migrasi 821) — label di pemilih obat resep & dasar obat pengganti.
      // Kosong = belum diklasifikasikan. is_generik (RL 3.17/3.18) diselaraskan di beforeSave.
      kategori_generik: z.preprocess((v) => (v === '' ? null : v), z.enum(KATEGORI_GENERIK).nullable().optional()),
      // RL 3.17/3.18: obat generik; kosong = ditebak dari nama. Masih diterima untuk klien/impor lama.
      is_generik: z.preprocess((v) => (v === '' ? null : v), zx.bool().nullable().optional()),
      is_kronis: zx.bool().default(false),
      // KFA SATUSEHAT: 91 zat aktif, 92 produk virtual, 93 produk aktual, 8x alkes (8 digit).
      kfa_kode: zs.kfa(),
      // GTIN kemasan (barcode GS1, N2-38): EAN-8/UPC-A/EAN-13/GTIN-14 atau hasil pindai GS1 lengkap → GTIN-14; unik.
      gtin: zGtin(),
      harga_beli: zx.money().default(0),
      margin_persen: zx.num(z.number().min(0).max(500)).default(0),
      // Kosong/0 → dihitung otomatis dari harga beli + margin (beforeSave).
      harga_jual: z.preprocess((v) => (v === '' || v === null ? undefined : v), zx.money().optional()),
      stok_minimum: zx.numOr(0, z.number().int().min(0)),
      aktif: zx.bool().default(true),
    }),
    // Harga jual otomatis = harga beli + margin, kecuali diisi manual.
    beforeSave: (data) => {
      if ((data.harga_jual === undefined || data.harga_jual === 0) && data.harga_beli !== undefined && data.margin_persen !== undefined) {
        data.harga_jual = Math.round(data.harga_beli * (1 + data.margin_persen / 100));
      }
      // Kategori generik → is_generik (RL: generik bermerek & paten = non generik). Kategori dikosongkan →
      // is_generik kosong juga (RL kembali menebak dari nama). Klien lama yang hanya mengirim is_generik tetap jalan.
      if (data.kategori_generik !== undefined) data.is_generik = data.kategori_generik == null ? null : data.kategori_generik === 'GENERIK';
      return data;
    },
    columns: `t.*, (SELECT COALESCE(SUM(s.qty),0) FROM stok s WHERE s.barang_id = t.id) AS stok_total`,
    redact: redactBarang,
    from: `barang t`,
    optionLabel: `CONCAT(t.nama, IF(t.kekuatan IS NULL, '', CONCAT(' ', t.kekuatan)))`,
    searchable: ['t.kode', 't.nama', 't.nama_generik', 't.gtin', 't.kekuatan'],
    sortable: { kode: 't.kode', nama: 't.nama', harga: 't.harga_jual' },
    defaultSort: 't.nama ASC',
    filters: { jenis: 't.jenis', golongan: 't.golongan', kategori_generik: 't.kategori_generik', aktif: 't.aktif' },
  },

  referensi: {
    table: 'referensi',
    label: 'Referensi',
    softDelete: false,
    schema: z.object({
      kategori: zx.str(40).transform((s) => s.toUpperCase()),
      kode: zx.str(40),
      nama: zx.str(150),
      urutan: zx.numOr(0, z.number().int()),
      meta: z.record(z.string(), z.any()).nullable().optional(),
      aktif: zx.bool().default(true),
    }),
    optionLabel: 't.nama',
    idColumn: 'id',
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.urutan ASC',
    filters: { kategori: 't.kategori', aktif: 't.aktif' },
  },

  'jadwal-dokter': {
    table: 'jadwal_dokter',
    label: 'Jadwal dokter',
    softDelete: false,
    schema: z.object({
      nakes_id: zx.id('Dokter wajib dipilih'),
      unit_id: zx.id('Poli wajib dipilih'),
      hari: zx.num(z.number().int().min(1).max(7)),
      jam_mulai: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)'),
      jam_selesai: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)'),
      kuota: zx.num(z.number().int().min(0)).default(30),
      kuota_jkn: zx.num(z.number().int().min(0)).default(20),
      aktif: zx.bool().default(true),
    }),
    columns: `t.*, ${NAMA_NAKES_SQL('n')} AS dokter_nama, u.nama AS unit_nama`,
    from: `jadwal_dokter t JOIN nakes n ON n.id = t.nakes_id JOIN unit u ON u.id = t.unit_id`,
    optionLabel: NAMA_NAKES_SQL('n'),
    searchable: ['n.nama', 'u.nama'],
    defaultSort: 't.hari ASC',
    // Layar TV jadwal dokter (modul display) dimuat ulang saat jadwal praktik diubah.
    afterSave: ({ aksi, id }) => emitEvent('jadwal.master', { id, aksi }),
    filters: { unit_id: 't.unit_id', nakes_id: 't.nakes_id', hari: 't.hari', aktif: 't.aktif' },
    beforeSave: async (data, ctx) => {
      await cekLintasField('jadwal_dokter', (v) => {
        const e = {};
        if (v.jam_mulai && v.jam_selesai && String(v.jam_selesai).slice(0, 5) <= String(v.jam_mulai).slice(0, 5)) e.jam_selesai = 'Jam selesai harus setelah jam mulai';
        if (adaAngka(v.kuota) && adaAngka(v.kuota_jkn) && Number(v.kuota_jkn) > Number(v.kuota)) e.kuota_jkn = 'Kuota Mobile JKN tidak boleh melebihi kuota total';
        return e;
      })(data, ctx);
      // Jadwal dipakai pendaftaran (dokter wajib profesi dokter) & antrean: cegah dokter non-dokter,
      // unit nonaktif, dan sesi bentrok (dokter yang sama, hari sama, jam tumpang tindih).
      const lama = ctx?.id ? ((await queryOne('SELECT * FROM jadwal_dokter WHERE id = ?', [ctx.id])) ?? {}) : {};
      const v = { ...lama, ...Object.fromEntries(Object.entries(data).filter(([, x]) => x !== undefined)) };
      if (data.nakes_id !== undefined) {
        const n = await queryOne("SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [v.nakes_id]);
        if (!n) throw ValidationError({ nakes_id: 'Jadwal praktik hanya untuk dokter / dokter gigi' });
      }
      if (data.unit_id !== undefined) {
        const u = await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [v.unit_id]);
        if (!u) throw ValidationError({ unit_id: 'Poli tidak ditemukan' });
      }
      if (Number(v.aktif ?? 1) && v.nakes_id && v.hari && v.jam_mulai && v.jam_selesai) {
        const bentrok = await queryOne(
          `SELECT j.id, u.nama AS unit_nama, TIME_FORMAT(j.jam_mulai, '%H:%i') AS mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS selesai
             FROM jadwal_dokter j JOIN unit u ON u.id = j.unit_id
            WHERE j.nakes_id = ? AND j.hari = ? AND j.aktif = 1 AND j.id <> ? AND j.jam_mulai < ? AND j.jam_selesai > ? LIMIT 1`,
          [v.nakes_id, v.hari, ctx?.id ?? 0, v.jam_selesai, v.jam_mulai],
        );
        if (bentrok) throw ValidationError({ jam_mulai: `Bentrok dengan jadwal dokter ini di ${bentrok.unit_nama} (${bentrok.mulai}–${bentrok.selesai})` });
      }
      return data;
    },
  },

  'form-template': {
    table: 'form_template',
    label: 'Template formulir',
    softDelete: false,
    permission: 'pengaturan.ubah',
    schema: z.object({
      kode: zx.str(60).transform((s) => s.toUpperCase()),
      nama: zx.str(150),
      kategori: zx.str(40),
      berlaku_untuk: z.array(z.enum(['RJ', 'IGD', 'RI'])).min(1, 'Pilih minimal satu jenis kunjungan'),
      // Struktur divalidasi (key unik, tipe dikenal, pilihan, showIf) — lihat rme/asesmen.validator.js.
      skema: skemaFormSchema,
      versi: zx.num(z.number().int().min(1)).default(1),
      aktif: zx.bool().default(true),
      urutan: zx.numOr(0, z.number().int()),
    }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.urutan ASC',
    filters: { kategori: 't.kategori', aktif: 't.aktif' },
    // Nomor versi ditentukan server & skema versi lama diarsip (form_template_versi) agar asesmen lama tetap utuh.
    beforeSave: beforeSaveFormTemplate,
  },

  // Permenkes 6/2026: klasifikasi RS berbasis kompetensi per kelompok layanan
  // (Dasar / Madya / Utama / Paripurna) — dasar rujukan berbasis kompetensi.
  'kompetensi-layanan': {
    table: 'kompetensi_layanan',
    label: 'Kompetensi layanan',
    softDelete: false,
    schema: z.object({
      kelompok: zx.str(120, 'Kelompok layanan wajib diisi'),
      tingkat: z.enum(['DASAR', 'MADYA', 'UTAMA', 'PARIPURNA'], { error: 'Tingkat kompetensi wajib dipilih' }),
      no_penetapan: zx.optStr(80),
      berlaku_sampai: zx.optDate(),
      keterangan: zx.optStr(255),
      aktif: zx.bool().default(true),
    }),
    optionLabel: "CONCAT(t.kelompok, ' (', t.tingkat, ')')",
    searchable: ['t.kelompok', 't.no_penetapan'],
    sortable: { kelompok: 't.kelompok', tingkat: 't.tingkat' },
    defaultSort: 't.kelompok ASC',
    filters: { tingkat: 't.tingkat', aktif: 't.aktif' },
  },
};

export const masterRouter = Router();

// Daftar master yang tersedia (untuk halaman master data di frontend).
masterRouter.get('/', requireAuth, (_req, res) =>
  ok(res, Object.entries(MASTER_RESOURCES).map(([key, c]) => ({ key, label: c.label }))),
);

for (const [path, cfg] of Object.entries(MASTER_RESOURCES)) {
  masterRouter.use(`/${path}`, createCrudRouter(cfg));
}

// ICD-10 & ICD-9-CM: daftar, impor berkas resmi, sinkron BPJS (lihat icd.routes.js).
masterRouter.use('/icd', icdRouter);

// -----------------------------------------------------------------------------
// LOOKUP read-only: wilayah, ICD-10, ICD-9-CM (data besar, cari dengan teks)
// -----------------------------------------------------------------------------
export const lookupRouter = Router();
lookupRouter.use(requireAuth);

/**
 * GET /lookup/wilayah/cari?q=melati medan → kelurahan/desa + rantai lengkapnya.
 * Setiap kata harus cocok dengan salah satu nama (kelurahan, kecamatan, kab/kota, provinsi),
 * jadi pengguna cukup mengetik "sunggal medan" tanpa memilih 4 tingkat satu per satu.
 */
lookupRouter.get('/wilayah/cari', async (req, res) => {
  const kata = String(req.query.q ?? '').trim().slice(0, 80).split(/\s+/).filter((k) => k.length >= 2).slice(0, 5);
  if (!kata.length) return ok(res, []);
  // PERFORMA: disaring di memori (modules/wilayah/wilayah.cari.js) — hasil & urutan sama dengan
  // query JOIN 4 level + CONCAT_WS LIKE sebelumnya (±400 ms → ±10 ms per ketikan).
  const rows = await cariKelurahan(kata, 30);
  return ok(res, rows.map((r) => ({ ...r, label: `${r.kelurahan}, ${r.kecamatan}, ${r.kabupaten}, ${r.provinsi}` })));
});

/** GET /lookup/wilayah?induk=12&level=2&q=deli */
lookupRouter.get('/wilayah', async (req, res) => {
  const where = ['aktif = 1'];
  const params = [];
  if (req.query.induk) {
    where.push('induk_kode = ?');
    params.push(String(req.query.induk));
  } else if (req.query.level && /^[1-4]$/.test(String(req.query.level))) {
    where.push('level = ?');
    params.push(Number(req.query.level));
  } else {
    where.push('level = 1');
  }
  if (req.query.q) {
    where.push('nama LIKE ?');
    params.push(likeParam(String(req.query.q).slice(0, 60)));
  }
  const rows = await query(
    `SELECT kode AS value, nama AS label, level, induk_kode FROM wilayah WHERE ${where.join(' AND ')} ORDER BY nama LIMIT 1000`,
    params,
  );
  return ok(res, rows);
});

/** GET /lookup/wilayah/:kode/lengkap → rantai kelurahan → provinsi (untuk alamat lengkap). */
lookupRouter.get('/wilayah/:kode/lengkap', async (req, res) => {
  const chain = [];
  let kode = String(req.params.kode);
  for (let i = 0; i < 4 && kode; i++) {
    const [row] = await query('SELECT kode, nama, level, induk_kode FROM wilayah WHERE kode = ?', [kode]);
    if (!row) break;
    chain.unshift(row);
    kode = row.induk_kode;
  }
  return ok(res, chain);
});

const escLike = (s) => String(s).replace(/[\\%_]/g, '\\$&');

/**
 * Pencarian ICD: kode (prefiks, dengan/tanpa titik, tanpa beda huruf besar/kecil) ATAU nama (setiap kata harus
 * cocok, Indonesia/Inggris). Urutan: kode persis → prefiks kode → nama diawali teks → nama mengandung teks.
 */
function icdSearch(table) {
  return async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 60);
    if (q.length < 2) return ok(res, []);
    const kode = prefiksKodeIcd(table, q);
    const kata = q.split(/\s+/).filter(Boolean).slice(0, 5);
    // nama_en ada di kedua tabel (ICD-10 sejak 001, ICD-9-CM sejak migrasi 235).
    const namaCocok = kata.map(() => '(nama LIKE ? OR nama_en LIKE ?)').join(' AND ');
    const namaParams = kata.flatMap((k) => [likeParam(k), likeParam(k)]);
    const where = kode ? `(kode LIKE ? OR (${namaCocok}))` : `(${namaCocok})`;
    const params = kode ? [`${escLike(kode)}%`, ...namaParams] : namaParams;
    const rows = await query(
      `SELECT kode AS value, CONCAT(kode, ' — ', nama) AS label, kode, nama FROM ${table}
        WHERE aktif = 1 AND ${where}
        ORDER BY CASE ${kode ? 'WHEN kode = ? THEN 0 WHEN kode LIKE ? THEN 1 ' : ''}WHEN nama LIKE ? THEN 2 ELSE 3 END, kode ASC LIMIT 30`,
      [...params, ...(kode ? [kode, `${escLike(kode)}%`] : []), `${escLike(q)}%`],
    );
    return ok(res, rows);
  };
}
lookupRouter.get('/icd10', icdSearch('icd10'));
lookupRouter.get('/icd9', icdSearch('icd9cm'));

/** GET /lookup/referensi/:kategori → isi dropdown (agama, pendidikan, ...). */
lookupRouter.get('/referensi/:kategori', async (req, res) => {
  const rows = await query(
    'SELECT kode AS value, nama AS label FROM referensi WHERE kategori = ? AND aktif = 1 ORDER BY urutan, nama',
    [String(req.params.kategori).toUpperCase()],
  );
  return ok(res, rows);
});
