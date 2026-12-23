/**
 * MASTER AKUNTANSI — bagan akun (COA), pemetaan akun otomatis, pengaturan.
 *
 *   GET    /akuntansi/akun                 daftar akun (pohon datar, urut kode)
 *   GET    /akuntansi/akun/options?q=      akun rinci aktif untuk Combobox
 *   POST   /akuntansi/akun                 tambah akun
 *   PATCH  /akuntansi/akun/:id             ubah akun
 *   DELETE /akuntansi/akun/:id             hapus (hanya jika belum dipakai)
 *   GET    /akuntansi/pemetaan             daftar pemetaan
 *   PUT    /akuntansi/pemetaan             simpan banyak pemetaan sekaligus
 *   DELETE /akuntansi/pemetaan/:id
 *   GET    /akuntansi/pengaturan           CKPN %, termin piutang/hutang
 *   PUT    /akuntansi/pengaturan/:kunci
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate, formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { DEFAULT_COA, DEFAULT_PEMETAAN, DEFAULT_REKENING, PEMETAAN_INFO } from './coa.default.js';

// ---------------------------------------------------------------------------
// Pengaturan default
// ---------------------------------------------------------------------------
export const PENGATURAN_DEFAULT = {
  // Persentase cadangan kerugian kredit per umur piutang (matriks provisi sederhana, SAK EP).
  ckpn: { '0_30': 0.5, '31_60': 2, '61_90': 10, '91_180': 25, gt_180: 50 },
  termin: { piutang_penjamin_hari: 30, hutang_pemasok_hari: 30 },
  // Shift kasir (billing/shift.service.js): wajib_shift = transaksi TUNAI ditolak bila kasir belum membuka shift.
  kasir: { wajib_shift: false },
  // Penyusutan aset tetap otomatis (aset.js → penyusutanOtomatis): posting bulan lalu sekali setelah bulan berganti.
  aset: { penyusutan_otomatis: false, hari_posting: 1 },
  // Penghapusan / potongan piutang (piutang-hapus.js): ≤ batas langsung diposting; > batas wajib disetujui pengguna
  // lain (akuntansi.setujui). 0 = semua wajib persetujuan.
  piutang: { batas_hapus_tanpa_persetujuan: 500000 },
  // Persetujuan berbasis nilai (modules/persetujuan): nominal > batas wajib disetujui pengguna lain. 0 = nonaktif.
  persetujuan: { kas_keluar: 0, bayar_hutang: 0, po_logistik: 0, diskon_kasir: 0 },
  // Verifikasi faktur pemasok (faktur-pemasok.js): toleransi pencocokan 3 arah, wajib cocok sebelum bayar, perlakuan PPN.
  //  ppn_masukan_dikreditkan: false = PPN masuk harga perolehan persediaan (RS non-PKP / tidak punya penyerahan kena pajak).
  pembelian: { toleransi_harga_persen: 0, toleransi_rupiah: 100, wajib_cocok_sebelum_bayar: false, ppn_masukan_dikreditkan: false },
  // Integrasi Accurate Online lewat berkas (accurate.js). Susunan & judul kolom WAJIB disamakan dengan templat
  // "Impor Jurnal Umum" yang diunduh dari Accurate RS (Buku Besar → Jurnal Umum → Impor Data → Impor dari File).
  accurate: {
    pakai_kode_simrs: true, // akun tanpa pemetaan memakai kode SIMRS sebagai No. Akun Accurate
    format_tanggal: 'DD/MM/YYYY',
    awalan_bukti: '',
    maks_baris_berkas: 1000,
    mulai_tanggal: null, // jurnal sebelum tanggal ini dianggap sudah ada di Accurate (saldo awal migrasi)
    kolom: [
      { isi: 'no_bukti', judul: 'Nomor Bukti' },
      { isi: 'tanggal', judul: 'Tanggal' },
      { isi: 'keterangan', judul: 'Keterangan' },
      { isi: 'no_akun', judul: 'No. Akun' },
      { isi: 'debit', judul: 'Debit' },
      { isi: 'kredit', judul: 'Kredit' },
      { isi: 'catatan', judul: 'Catatan' },
    ],
  },
};

/** Isi kolom berkas Accurate yang dikenali (accurate.js → nilaiKolom). `kosong` = kolom templat yang dibiarkan kosong. */
export const ISI_KOLOM_ACCURATE = ['no_bukti', 'tanggal', 'keterangan', 'no_akun', 'nama_akun', 'debit', 'kredit', 'nilai', 'nilai_bertanda', 'tipe', 'tipe_dk', 'catatan', 'departemen', 'no_jurnal_simrs', 'sumber', 'kosong'];
export const FORMAT_TANGGAL_ACCURATE = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY'];

export async function getPengaturanAkt(kunci, conn) {
  const row = await queryOne('SELECT nilai FROM akuntansi_pengaturan WHERE kunci = ?', [kunci], conn);
  return { ...(PENGATURAN_DEFAULT[kunci] ?? {}), ...(row?.nilai ?? {}) };
}

// ---------------------------------------------------------------------------
// Muat COA standar bila tabel kosong (sekali, saat server start)
// ---------------------------------------------------------------------------
const parentKode = (kode) => {
  if (!kode.includes('-')) return null;
  const [a, b] = kode.split('-');
  if (b.length <= 1) return a; // "1-1" → "1"
  if (b.length === 2) return `${a}-${b[0]}`; // "1-11" → "1-1"
  // "1-1101" → "1-11" jika ada, selain itu "1-1"
  return `${a}-${b.slice(0, 2)}`;
};

export async function ensureDefaultCoa() {
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM akun');
  if (n > 0) return false;
  await transaction(async (conn) => {
    const kodeSet = new Set(DEFAULT_COA.map((r) => r[0]));
    const idByKode = {};
    for (const [kode, nama, tipe, kategori, arusKas, fungsi, normal] of DEFAULT_COA) {
      let induk = parentKode(kode);
      while (induk && !kodeSet.has(induk)) induk = parentKode(induk);
      const isHeader = DEFAULT_COA.some((r) => r[0] !== kode && parentKode(r[0]) === kode) || !/-\d{4}$/.test(kode);
      const saldoNormal = normal ?? (tipe === 'ASET' || tipe === 'BEBAN' ? 'D' : 'K');
      const level = !kode.includes('-') ? 1 : kode.split('-')[1].length <= 1 ? 2 : kode.split('-')[1].length === 2 ? 3 : 4;
      const r = await query(
        'INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [kode, nama, induk ? idByKode[induk] : null, level, tipe, saldoNormal, kategori, fungsi ?? null, arusKas, isHeader ? 1 : 0],
        conn,
      );
      idByKode[kode] = r.insertId;
    }
    for (const [kunci, kode] of Object.entries(DEFAULT_PEMETAAN)) {
      await query('INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id) VALUES (?, 0, ?)', [kunci, idByKode[kode]], conn);
    }
    for (const [kode, nama, jenis, akunKode] of DEFAULT_REKENING) {
      await query('INSERT IGNORE INTO rekening_kas (kode, nama, jenis, akun_id) VALUES (?, ?, ?, ?)', [kode, nama, jenis, idByKode[akunKode]], conn);
    }
  });
  return true;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
export const coaRouter = Router();

const TIPE = ['ASET', 'LIABILITAS', 'EKUITAS', 'PENDAPATAN', 'BEBAN'];
const KATEGORI = ['ASET_LANCAR', 'ASET_TIDAK_LANCAR', 'LIABILITAS_PENDEK', 'LIABILITAS_PANJANG', 'EKUITAS', 'PKL', 'PENDAPATAN_USAHA', 'PENDAPATAN_LAIN', 'BEBAN_POKOK', 'BEBAN_USAHA', 'BEBAN_LAIN'];

export const akunSchema = z.object({
  kode: z.string().trim().regex(/^\d(-\d{1,6})?$/, 'Format kode: 1-1101'),
  nama: zx.str(150),
  induk_id: zx.optId(),
  tipe: z.enum(TIPE),
  saldo_normal: z.enum(['D', 'K']),
  kategori: z.enum(KATEGORI),
  fungsi_beban: z.enum(['POKOK_PELAYANAN', 'ADMINISTRASI_UMUM', 'LAIN']).nullable().optional(),
  arus_kas: z.enum(['KAS', 'OPERASI', 'NONKAS', 'INVESTASI', 'PENDANAAN', 'LABA']).default('OPERASI'),
  is_header: zx.bool().default(false),
  aktif: zx.bool().default(true),
  keterangan: zx.optStr(255),
});

coaRouter.get('/akun', requirePermission('akuntansi.lihat', 'akuntansi.master', 'akuntansi.jurnal'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.tipe) {
    where.push('a.tipe = ?');
    params.push(String(req.query.tipe));
  }
  if (req.query.q) {
    where.push('(a.kode LIKE ? OR a.nama LIKE ?)');
    params.push(likeParam(String(req.query.q)), likeParam(String(req.query.q)));
  }
  const rows = await query(
    `SELECT a.*, i.kode AS induk_kode,
            (SELECT COUNT(*) FROM jurnal_detail d WHERE d.akun_id = a.id) AS dipakai
       FROM akun a LEFT JOIN akun i ON i.id = a.induk_id WHERE ${where.join(' AND ')} ORDER BY a.kode`,
    params,
  );
  return ok(res, rows);
});

// KEAMANAN: bagan akun hanya untuk pengguna modul keuangan (bukan sekadar login).
const IZIN_AKUN_OPTIONS = ['akuntansi.lihat', 'akuntansi.jurnal', 'akuntansi.master', 'akuntansi.laporan', 'piutang.lihat', 'piutang.kelola', 'hutang.lihat', 'hutang.kelola', 'kasbank.lihat', 'kasbank.kelola', 'aset.lihat', 'aset.kelola'];
coaRouter.get('/akun/options', requirePermission(...IZIN_AKUN_OPTIONS), async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const params = [];
  let filter = '';
  if (q) {
    filter += ' AND (a.kode LIKE ? OR a.nama LIKE ?)';
    params.push(`${q.replace(/[\\%_]/g, '\\$&')}%`, likeParam(q));
  }
  if (req.query.tipe) {
    const t = String(req.query.tipe).split(',').filter((x) => TIPE.includes(x));
    if (t.length) {
      filter += ' AND a.tipe IN (?)';
      params.push(t);
    }
  }
  if (req.query.kas === 'true') filter += " AND a.arus_kas = 'KAS'";
  const rows = await query(
    `SELECT a.id AS value, CONCAT(a.kode, ' — ', a.nama) AS label, a.kode, a.nama, a.tipe, a.saldo_normal
       FROM akun a WHERE a.aktif = 1 AND a.is_header = 0 ${filter} ORDER BY a.kode LIMIT 50`,
    params,
  );
  return ok(res, rows);
});

/** Validasi relasi induk: induk harus header & tipe sama, tidak membuat siklus. */
async function checkInduk(conn, indukId, tipe, selfId) {
  if (!indukId) return 1;
  let cur = indukId;
  for (let i = 0; i < 10 && cur; i++) {
    if (cur === selfId) throw BadRequest('Induk tidak boleh akun itu sendiri / turunannya');
    const p = await queryOne('SELECT id, induk_id FROM akun WHERE id = ?', [cur], conn);
    cur = p?.induk_id;
  }
  const induk = await queryOne('SELECT tipe, is_header, level FROM akun WHERE id = ?', [indukId], conn);
  if (!induk) throw BadRequest('Akun induk tidak ditemukan');
  if (!induk.is_header) throw BadRequest('Akun induk harus berjenis header');
  if (induk.tipe !== tipe) throw BadRequest('Tipe akun harus sama dengan induknya');
  return Math.min(induk.level + 1, 5);
}

/** Kode akun unik — sebelumnya bentrok hanya muncul sebagai "Data sudah ada (duplikat)" tanpa field. */
async function assertKodeAkunUnik(kode, kecualiId = 0) {
  if (!kode) return;
  const ada = await queryOne('SELECT nama FROM akun WHERE kode = ? AND id <> ?', [kode, kecualiId]);
  if (ada) {
    const msg = `Kode ${kode} sudah dipakai akun "${ada.nama}"`;
    throw new AppError(409, 'DUPLICATE', msg, { kode: msg });
  }
}

coaRouter.post('/akun', requirePermission('akuntansi.master'), validate({ body: akunSchema }), async (req, res) => {
  const b = req.body;
  await assertKodeAkunUnik(b.kode);
  const level = await checkInduk(undefined, b.induk_id, b.tipe, 0);
  const r = await query(
    `INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header, aktif, keterangan)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [b.kode, b.nama, b.induk_id ?? null, level, b.tipe, b.saldo_normal, b.kategori, b.fungsi_beban ?? null, b.arus_kas, b.is_header ? 1 : 0, b.aktif ? 1 : 0, b.keterangan ?? null],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'akun', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM akun WHERE id = ?', [r.insertId]));
});

coaRouter.patch('/akun/:id', requirePermission('akuntansi.master'), validate({ body: partialUpdate(akunSchema) }), async (req, res) => {
  const id = paramId(req);
  const a = await queryOne('SELECT * FROM akun WHERE id = ?', [id]);
  if (!a) throw NotFound('Akun');
  const b = req.body;
  await assertKodeAkunUnik(b.kode, id);
  const dipakai = (await queryOne('SELECT COUNT(*) AS n FROM jurnal_detail WHERE akun_id = ?', [id])).n;
  // Akun yang sudah punya transaksi tidak boleh berubah sifat (laporan lama jadi kacau).
  if (dipakai && ((b.tipe && b.tipe !== a.tipe) || (b.saldo_normal && b.saldo_normal !== a.saldo_normal) || b.is_header === true)) {
    throw Conflict('Akun sudah memiliki transaksi: tipe, saldo normal, dan status header tidak bisa diubah');
  }
  const map = { ...b, level: undefined };
  if (b.induk_id !== undefined) map.level = await checkInduk(undefined, b.induk_id, b.tipe ?? a.tipe, id);
  const entries = Object.entries(map).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (entries.length) await query(`UPDATE akun SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'akun', entitasId: id, data: b });
  return ok(res, await queryOne('SELECT * FROM akun WHERE id = ?', [id]));
});

coaRouter.delete('/akun/:id', requirePermission('akuntansi.master'), async (req, res) => {
  const id = paramId(req);
  const used = await queryOne(
    `SELECT (SELECT COUNT(*) FROM jurnal_detail WHERE akun_id = ?) + (SELECT COUNT(*) FROM akun WHERE induk_id = ?)
          + (SELECT COUNT(*) FROM akun_pemetaan WHERE akun_id = ?) + (SELECT COUNT(*) FROM rekening_kas WHERE akun_id = ?) AS n`,
    [id, id, id, id],
  );
  if (used.n > 0) throw Conflict('Akun masih dipakai (transaksi / sub-akun / pemetaan / rekening). Nonaktifkan saja.');
  const r = await query('DELETE FROM akun WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Akun');
  await audit(req, { aksi: 'DELETE', entitas: 'akun', entitasId: id });
  return ok(res, { id });
});

// ---- Pemetaan ---------------------------------------------------------------
coaRouter.get('/pemetaan', requirePermission('akuntansi.lihat', 'akuntansi.master'), async (_req, res) => {
  const rows = await query(
    `SELECT p.id, p.kunci, p.unit_id, u.nama AS unit_nama, p.akun_id, a.kode AS akun_kode, a.nama AS akun_nama, p.keterangan
       FROM akun_pemetaan p JOIN akun a ON a.id = p.akun_id LEFT JOIN unit u ON u.id = p.unit_id ORDER BY p.kunci, p.unit_id`,
  );
  return ok(res, { rows, info: PEMETAAN_INFO, kunci_bawaan: Object.keys(DEFAULT_PEMETAAN) });
});

const pemetaanSchema = z.object({
  items: z
    .array(
      z.object({
        kunci: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]+(\.[A-Z0-9_]+){0,3}$/, 'Format kunci: PENDAPATAN.TINDAKAN.RJ'),
        unit_id: zx.numOr(0, z.number().int().min(0)), // 0 = semua unit
        akun_id: zx.id('Akun wajib dipilih'),
        keterangan: zx.optStr(255),
      }),
    )
    .min(1)
    .max(300),
});

/**
 * Tipe akun yang wajar per keluarga kunci. Sebelumnya kunci apa pun boleh dipetakan ke akun apa pun
 * (mis. PIUTANG.UMUM → akun pendapatan, KAS.TUNAI → beban) dan jurnal otomatis diam-diam salah
 * akun — piutang & kas tidak lagi cocok dengan buku pembantu. Hanya keluarga yang jelas dicek.
 */
const TIPE_PEMETAAN = [
  [/^PENDAPATAN\./, ['PENDAPATAN']],
  // KAS.DEPOSIT = "metode bayar" pemakaian deposit pasien → akun uang muka (liabilitas).
  [/^KAS\.DEPOSIT$/, ['LIABILITAS']],
  // Uang muka pasien = liabilitas (deposit); uang muka ke pemasok = aset.
  [/^UANG_MUKA\.PASIEN$/, ['LIABILITAS']],
  [/^UANG_MUKA\.PEMBELIAN$/, ['ASET']],
  [/^UANG_MUKA\.KLAIM_BPJS$/, ['LIABILITAS']],
  // Selisih kas tutup shift: kurang → beban (atau piutang karyawan bila dibebankan ke kasir); lebih → pendapatan lain
  // (atau utang lain-lain bila dikembalikan). Harus sebelum aturan KAS.* (aset).
  [/^KAS\.SELISIH_KURANG$/, ['BEBAN', 'ASET']],
  [/^KAS\.SELISIH_LEBIH$/, ['PENDAPATAN', 'LIABILITAS']],
  [/^POTONGAN\./, ['PENDAPATAN', 'BEBAN']],
  [/^(PIUTANG|KAS|PERSEDIAAN)\./, ['ASET']],
  [/^HPP\./, ['BEBAN']],
  [/^HUTANG\./, ['LIABILITAS']],
  // Paket F1: utang PPh dipotong & utang jasa mitra = liabilitas; beban penggantian obat / meterai / jasa mitra = beban.
  [/^PAJAK\.PPN_MASUKAN$/, ['ASET']],
  [/^PAJAK\./, ['LIABILITAS']],
  [/^PEMBELIAN\.SELISIH_HARGA$/, ['BEBAN']],
  [/^JASPEL_MITRA\.HUTANG$/, ['LIABILITAS']],
  [/^(JASPEL_MITRA|PENGGANTIAN_OBAT|EMETERAI)\.BEBAN$/, ['BEBAN']],
  [/^EMETERAI\.KREDIT$/, ['LIABILITAS', 'ASET']],
];

coaRouter.put('/pemetaan', requirePermission('akuntansi.master'), validate({ body: pemetaanSchema }), async (req, res) => {
  await transaction(async (conn) => {
    for (const it of req.body.items) {
      const a = await queryOne('SELECT kode, tipe, is_header, aktif FROM akun WHERE id = ?', [it.akun_id], conn);
      if (!a || a.is_header || !a.aktif) throw BadRequest(`Akun untuk ${it.kunci} harus akun rinci yang aktif`);
      const aturan = TIPE_PEMETAAN.find(([re]) => re.test(it.kunci));
      if (aturan && !aturan[1].includes(a.tipe)) throw BadRequest(`Kunci ${it.kunci} harus dipetakan ke akun bertipe ${aturan[1].join('/')} (akun ${a.kode} bertipe ${a.tipe})`);
      await query(
        `INSERT INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE akun_id = VALUES(akun_id), keterangan = VALUES(keterangan)`,
        [it.kunci, it.unit_id, it.akun_id, it.keterangan ?? null],
        conn,
      );
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'akun_pemetaan', data: { jumlah: req.body.items.length } });
  return ok(res, { disimpan: req.body.items.length });
});

coaRouter.delete('/pemetaan/:id', requirePermission('akuntansi.master'), async (req, res) => {
  // Pemetaan UMUM (semua unit) untuk kunci bawaan tidak boleh dihapus — tanpa itu semua jurnal
  // otomatis kunci tersebut gagal (PEMETAAN_KOSONG). Layar hanya menampilkan tombol hapus untuk
  // pemetaan khusus unit; API sebelumnya tetap menerima. Ubah akunnya bila perlu.
  const row = await queryOne('SELECT kunci, unit_id FROM akun_pemetaan WHERE id = ?', [paramId(req)]);
  if (row && !row.unit_id && Object.hasOwn(DEFAULT_PEMETAAN, row.kunci)) throw Conflict(`Pemetaan umum ${row.kunci} wajib ada — ubah akunnya, jangan dihapus`);
  const r = await query('DELETE FROM akun_pemetaan WHERE id = ?', [paramId(req)]);
  if (!r.affectedRows) throw NotFound('Pemetaan');
  await audit(req, { aksi: 'DELETE', entitas: 'akun_pemetaan', entitasId: req.params.id });
  return ok(res, { id: req.params.id });
});

// ---- Pengaturan -------------------------------------------------------------
const pengaturanSchemas = {
  ckpn: z.object({
    '0_30': zx.num(z.number().min(0).max(100)),
    '31_60': zx.num(z.number().min(0).max(100)),
    '61_90': zx.num(z.number().min(0).max(100)),
    '91_180': zx.num(z.number().min(0).max(100)),
    gt_180: zx.num(z.number().min(0).max(100)),
  }),
  termin: z.object({
    piutang_penjamin_hari: zx.num(z.number().int().min(0).max(365)),
    hutang_pemasok_hari: zx.num(z.number().int().min(0).max(365)),
  }),
  kasir: z.object({ wajib_shift: zx.bool() }),
  pembelian: z.object({
    toleransi_harga_persen: zx.num(z.number().min(0).max(20)),
    toleransi_rupiah: zx.num(z.number().min(0).max(1_000_000)),
    wajib_cocok_sebelum_bayar: zx.bool(),
    ppn_masukan_dikreditkan: zx.bool(),
  }),
  aset: z.object({ penyusutan_otomatis: zx.bool(), hari_posting: zx.num(z.number().int().min(1).max(28)) }),
  piutang: z.object({ batas_hapus_tanpa_persetujuan: zx.num(z.number().min(0).max(999_999_999_999)) }),
  persetujuan: z.object({
    kas_keluar: zx.num(z.number().min(0).max(999_999_999_999)),
    bayar_hutang: zx.num(z.number().min(0).max(999_999_999_999)),
    po_logistik: zx.num(z.number().min(0).max(999_999_999_999)),
    diskon_kasir: zx.num(z.number().min(0).max(999_999_999_999)),
  }),
  accurate: z.object({
    pakai_kode_simrs: zx.bool(),
    format_tanggal: z.enum(FORMAT_TANGGAL_ACCURATE),
    awalan_bukti: z.string().trim().max(10).regex(/^[A-Za-z0-9./_-]*$/, 'Hanya huruf, angka, titik, garis miring, minus, garis bawah'),
    maks_baris_berkas: zx.num(z.number().int().min(50).max(10000)),
    mulai_tanggal: z.union([z.null(), z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD')]).transform((v) => v || null),
    kolom: z.array(z.object({ isi: z.enum(ISI_KOLOM_ACCURATE), judul: z.string().trim().min(1).max(60) })).min(3).max(20)
      .superRefine((k, ctx) => {
        const ada = new Set(k.map((x) => x.isi));
        for (const w of ['no_bukti', 'tanggal', 'no_akun']) if (!ada.has(w)) ctx.addIssue({ code: 'custom', message: `Kolom ${w} wajib ada` });
        const nilaiOk = (ada.has('debit') && ada.has('kredit')) || ada.has('nilai_bertanda') || (ada.has('nilai') && (ada.has('tipe') || ada.has('tipe_dk')));
        if (!nilaiOk) ctx.addIssue({ code: 'custom', message: 'Nilai wajib lengkap: Debit + Kredit, atau Nilai bertanda, atau Nilai + Tipe' });
        const ganda = k.filter((x) => x.isi !== 'kosong').map((x) => x.isi).filter((v, i, a) => a.indexOf(v) !== i);
        if (ganda.length) ctx.addIssue({ code: 'custom', message: `Isi kolom ganda: ${[...new Set(ganda)].join(', ')}` });
      }),
  }),
};

coaRouter.get('/pengaturan', requirePermission('akuntansi.lihat', 'akuntansi.master'), async (_req, res) => {
  const out = {};
  for (const k of Object.keys(pengaturanSchemas)) out[k] = await getPengaturanAkt(k);
  return ok(res, out);
});

coaRouter.put('/pengaturan/:kunci', requirePermission('akuntansi.master'), async (req, res) => {
  const schema = pengaturanSchemas[req.params.kunci];
  if (!schema) throw NotFound('Pengaturan');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw ValidationError(formatIssues(parsed.error.issues));
  const data = parsed.data;
  await query(
    'INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)',
    [req.params.kunci, JSON.stringify(data), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: req.params.kunci, data });
  return ok(res, data);
});
