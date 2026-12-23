/**
 * KATALOG DATASET EKSPOR SERVER — /api/v1/ekspor/<kode>?format=xlsx|csv&<filter>
 *
 * Setiap dataset:
 *   nama   : judul (dipakai di judul sheet & nama berkas)
 *   modul  : awalan nama berkas → <modul>-<YYYY-MM-DD>.xlsx
 *   izin   : cukup salah satu (sama dengan izin halaman daftar terkait)
 *   pii    : true → kolom NIK/No. BPJS/HP/email/alamat disamarkan (core/mask.js) bagi
 *            pengguna tanpa izin `akses.lihat_lengkap`
 *   filter : skema Zod parameter filter (sama dengan filter di layar daftar)
 *   kolom  : [{ key, header, format? }] — null = otomatis dari kolom hasil query
 *   build  : (filter, user) → { sql, params }
 *
 * Keamanan: nama tabel/kolom berasal dari kode ini; NILAI filter selalu lewat `?`.
 */
import { z } from 'zod';
import { hasPermission } from '../../config/permissions.js';
import { MASTER_RESOURCES, NAMA_NAKES_SQL } from '../master/master.routes.js';
import { likeParam } from '../../core/http.js';

/** Tanggal YYYY-MM-DD yang benar-benar ada di kalender (mis. 2026-13-01 ditolak). */
const tglValid = (s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const tgl = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD').refine(tglValid, 'Tanggal tidak valid').optional(),
);
const str = (max = 100) => z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(max).optional());
const id = () => z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional());
const base = { q: str(), dari: tgl, sampai: tgl };

/** Tambahkan klausa rentang tanggal (kolom DATE/DATETIME). */
function rentang(where, params, col, f) {
  if (f.dari) {
    where.push(`${col} >= ?`);
    params.push(`${f.dari} 00:00:00`);
  }
  if (f.sampai) {
    where.push(`${col} <= ?`);
    params.push(`${f.sampai} 23:59:59`);
  }
}

/** Pasien rahasia (VIP) hanya ikut diekspor bagi pemilik izin akses.rahasia. */
function rahasia(where, user, alias = 'p') {
  if (!hasPermission(user?.izin, 'akses.rahasia')) where.push(`${alias}.is_rahasia = 0`);
}

const W = (where) => (where.length ? `WHERE ${where.join(' AND ')}` : '');

export const DATASETS = {
  pasien: {
    nama: 'Data Pasien (MPI)',
    modul: 'pasien',
    izin: ['pasien.lihat'],
    pii: true,
    filter: z.object({ ...base, jenis_kelamin: z.enum(['L', 'P']).optional() }),
    kolom: [
      { key: 'no_rm', header: 'No. RM' },
      { key: 'nik', header: 'NIK' },
      { key: 'no_bpjs', header: 'No. BPJS' },
      { key: 'nama', header: 'Nama', width: 28 },
      { key: 'jenis_kelamin', header: 'JK' },
      { key: 'tempat_lahir', header: 'Tempat lahir' },
      { key: 'tanggal_lahir', header: 'Tanggal lahir', format: 'date' },
      { key: 'golongan_darah', header: 'Gol. darah' },
      { key: 'agama', header: 'Agama' },
      { key: 'pekerjaan', header: 'Pekerjaan' },
      { key: 'status_kawin', header: 'Status kawin' },
      { key: 'no_hp', header: 'No. HP' },
      { key: 'email', header: 'Email' },
      { key: 'alamat', header: 'Alamat', width: 36 },
      { key: 'kelurahan', header: 'Kelurahan/Desa' },
      { key: 'kecamatan', header: 'Kecamatan' },
      { key: 'kabupaten', header: 'Kab/Kota' },
      { key: 'alergi', header: 'Alergi' },
      { key: 'penjamin_nama', header: 'Penjamin' },
      { key: 'is_meninggal', header: 'Meninggal' },
      { key: 'created_at', header: 'Terdaftar', format: 'datetime' },
    ],
    build(f, user) {
      const where = ['p.deleted_at IS NULL'];
      const params = [];
      rahasia(where, user);
      if (f.q) {
        where.push('(p.nama LIKE ? OR p.no_rm = ? OR p.nik = ? OR p.no_bpjs = ?)');
        params.push(likeParam(f.q), f.q, f.q, f.q);
      }
      if (f.jenis_kelamin) {
        where.push('p.jenis_kelamin = ?');
        params.push(f.jenis_kelamin);
      }
      rentang(where, params, 'p.created_at', f);
      return {
        sql: `SELECT p.no_rm, p.nik, p.no_bpjs, p.nama, p.jenis_kelamin, p.tempat_lahir, p.tanggal_lahir, p.golongan_darah, p.agama, p.pekerjaan,
                     p.status_kawin, p.no_hp, p.email, p.alamat, w4.nama AS kelurahan, w3.nama AS kecamatan, w2.nama AS kabupaten, p.alergi,
                     pj.nama AS penjamin_nama, IF(p.is_meninggal = 1, 'Ya', '') AS is_meninggal, p.created_at
                FROM pasien p
                LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
                LEFT JOIN wilayah w4 ON w4.kode = p.kelurahan_kode
                LEFT JOIN wilayah w3 ON w3.kode = LEFT(p.kelurahan_kode, 6)
                LEFT JOIN wilayah w2 ON w2.kode = LEFT(p.kelurahan_kode, 4)
                ${W(where)} ORDER BY p.no_rm`,
        params,
      };
    },
  },

  kunjungan: {
    nama: 'Kunjungan Pasien',
    modul: 'kunjungan',
    izin: ['pendaftaran.lihat', 'laporan.operasional', 'rawat_jalan.lihat', 'igd.lihat', 'rawat_inap.lihat'],
    pii: true,
    filter: z.object({ ...base, jenis: z.enum(['RJ', 'IGD', 'RI']).optional(), unit_id: id(), penjamin_id: id(), dokter_id: id(), status: str(20) }),
    kolom: [
      { key: 'no_registrasi', header: 'No. registrasi' },
      { key: 'waktu_daftar', header: 'Waktu daftar', format: 'datetime' },
      { key: 'jenis', header: 'Jenis' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Nama pasien', width: 28 },
      { key: 'jenis_kelamin', header: 'JK' },
      { key: 'tanggal_lahir', header: 'Tgl lahir', format: 'date' },
      { key: 'unit_nama', header: 'Unit / poli' },
      { key: 'dokter_nama', header: 'DPJP', width: 26 },
      { key: 'penjamin_nama', header: 'Penjamin' },
      { key: 'no_kartu', header: 'No. kartu' },
      { key: 'no_sep', header: 'No. SEP' },
      { key: 'cara_masuk', header: 'Cara masuk' },
      { key: 'is_pasien_baru', header: 'Pasien baru' },
      { key: 'status', header: 'Status' },
      { key: 'diagnosa_utama', header: 'Diagnosis utama (ICD-10)' },
      { key: 'waktu_selesai', header: 'Waktu pulang', format: 'datetime' },
      { key: 'cara_pulang', header: 'Cara pulang' },
      { key: 'keadaan_pulang', header: 'Keadaan pulang' },
    ],
    build(f, user) {
      const where = ['1=1'];
      const params = [];
      rahasia(where, user);
      if (f.q) {
        where.push('(p.nama LIKE ? OR p.no_rm = ? OR k.no_registrasi = ? OR k.no_sep = ?)');
        params.push(likeParam(f.q), f.q, f.q, f.q);
      }
      for (const [key, col] of [['jenis', 'k.jenis'], ['unit_id', 'k.unit_id'], ['penjamin_id', 'k.penjamin_id'], ['dokter_id', 'k.dokter_id'], ['status', 'k.status']]) {
        if (f[key] !== undefined) {
          where.push(`${col} = ?`);
          params.push(f[key]);
        }
      }
      rentang(where, params, 'k.waktu_daftar', f);
      return {
        sql: `SELECT k.no_registrasi, k.waktu_daftar, k.jenis, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, u.nama AS unit_nama,
                     ${NAMA_NAKES_SQL('n')} AS dokter_nama, pj.nama AS penjamin_nama, k.no_kartu, k.no_sep, k.cara_masuk,
                     IF(k.is_pasien_baru = 1, 'Baru', 'Lama') AS is_pasien_baru, k.status,
                     (SELECT CONCAT(d.icd10_kode, ' ', COALESCE(i.nama, '')) FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
                       WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' ORDER BY d.id LIMIT 1) AS diagnosa_utama,
                     k.waktu_selesai, k.cara_pulang, k.keadaan_pulang
                FROM kunjungan k
                JOIN pasien p ON p.id = k.pasien_id
                JOIN unit u ON u.id = k.unit_id
                JOIN penjamin pj ON pj.id = k.penjamin_id
                LEFT JOIN nakes n ON n.id = k.dokter_id
                ${W(where)} ORDER BY k.waktu_daftar, k.id`,
        params,
      };
    },
  },

  tagihan: {
    nama: 'Tagihan Pasien',
    modul: 'tagihan',
    // Laporan per peran: data tagihan = keuangan (bukan sekadar laporan.lihat).
    izin: ['kasir.lihat', 'laporan.keuangan'],
    filter: z.object({ ...base, status: str(20), penjamin_id: id() }),
    kolom: [
      { key: 'no_tagihan', header: 'No. tagihan' },
      { key: 'created_at', header: 'Dibuat', format: 'datetime' },
      { key: 'no_registrasi', header: 'No. registrasi' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Nama pasien', width: 28 },
      { key: 'penjamin_nama', header: 'Penjamin' },
      { key: 'status', header: 'Status' },
      { key: 'total', header: 'Total', format: 'rupiah' },
      { key: 'diskon', header: 'Diskon', format: 'rupiah' },
      { key: 'ditanggung', header: 'Ditanggung penjamin', format: 'rupiah' },
      { key: 'dibayar', header: 'Dibayar', format: 'rupiah' },
      { key: 'sisa', header: 'Sisa', format: 'rupiah' },
      { key: 'difinalkan_at', header: 'Difinalkan', format: 'datetime' },
    ],
    build(f, user) {
      const where = ['1=1'];
      const params = [];
      if (!hasPermission(user?.izin, 'akses.rahasia')) where.push('(p.id IS NULL OR p.is_rahasia = 0)');
      if (f.q) {
        where.push('(t.no_tagihan = ? OR p.no_rm = ? OR p.nama LIKE ?)');
        params.push(f.q, f.q, likeParam(f.q));
      }
      if (f.status) {
        where.push('t.status = ?');
        params.push(f.status);
      }
      if (f.penjamin_id) {
        where.push('t.penjamin_id = ?');
        params.push(f.penjamin_id);
      }
      rentang(where, params, 't.created_at', f);
      return {
        sql: `SELECT t.no_tagihan, t.created_at, k.no_registrasi, p.no_rm, p.nama AS pasien_nama, pj.nama AS penjamin_nama, t.status,
                     t.total, t.diskon, t.ditanggung, t.dibayar, GREATEST(t.total - t.diskon - t.ditanggung - t.dibayar, 0) AS sisa, t.difinalkan_at
                FROM tagihan t
                LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
                LEFT JOIN pasien p ON p.id = k.pasien_id
                LEFT JOIN penjamin pj ON pj.id = t.penjamin_id
                ${W(where)} ORDER BY t.created_at, t.id`,
        params,
      };
    },
  },

  pembayaran: {
    nama: 'Pembayaran Kasir',
    modul: 'pembayaran',
    izin: ['kasir.lihat', 'laporan.kasir', 'laporan.keuangan'],
    filter: z.object({ ...base, metode: str(30) }),
    kolom: [
      { key: 'no_kwitansi', header: 'No. kuitansi' },
      { key: 'waktu', header: 'Waktu', format: 'datetime' },
      { key: 'no_tagihan', header: 'No. tagihan' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Nama pasien', width: 28 },
      { key: 'metode', header: 'Metode' },
      { key: 'jumlah', header: 'Jumlah', format: 'rupiah' },
      { key: 'referensi', header: 'Referensi' },
      { key: 'kasir', header: 'Kasir' },
      { key: 'dibatalkan_at', header: 'Dibatalkan', format: 'datetime' },
      { key: 'alasan_batal', header: 'Alasan batal' },
    ],
    build(f) {
      const where = ['1=1'];
      const params = [];
      if (f.q) {
        where.push('(b.no_kwitansi = ? OR t.no_tagihan = ? OR p.no_rm = ? OR p.nama LIKE ?)');
        params.push(f.q, f.q, f.q, likeParam(f.q));
      }
      if (f.metode) {
        where.push('b.metode = ?');
        params.push(f.metode);
      }
      rentang(where, params, 'b.waktu', f);
      return {
        sql: `SELECT b.no_kwitansi, b.waktu, t.no_tagihan, p.no_rm, p.nama AS pasien_nama, b.metode, b.jumlah, b.referensi, u.nama AS kasir, b.dibatalkan_at, b.alasan_batal
                FROM pembayaran b JOIN tagihan t ON t.id = b.tagihan_id
                LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN pasien p ON p.id = k.pasien_id
                LEFT JOIN pengguna u ON u.id = b.kasir_id
                ${W(where)} ORDER BY b.waktu, b.id`,
        params,
      };
    },
  },

  stok: {
    nama: 'Stok Obat & Alkes per Batch',
    modul: 'stok',
    izin: ['farmasi.stok', 'farmasi.lihat', 'logistik.gudang'],
    batasDepo: true,
    filter: z.object({ q: str(), unit_id: id(), jenis: str(20), kedaluwarsa_hari: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(0).max(3650).optional()) }),
    kolom: [
      { key: 'unit_nama', header: 'Depo / gudang' },
      { key: 'kode', header: 'Kode' },
      { key: 'nama', header: 'Nama barang', width: 34 },
      { key: 'jenis', header: 'Jenis' },
      { key: 'satuan', header: 'Satuan' },
      { key: 'no_batch', header: 'No. batch' },
      { key: 'expired_at', header: 'Kedaluwarsa', format: 'date' },
      { key: 'qty', header: 'Qty', format: 'number' },
      { key: 'harga_beli', header: 'Harga beli', format: 'rupiah' },
      { key: 'nilai', header: 'Nilai persediaan', format: 'rupiah' },
    ],
    build(f, _user, ctx) {
      const where = ['s.qty <> 0'];
      const params = [];
      // KEAMANAN: petugas farmasi hanya stok depo penugasannya (gudang non-farmasi tidak terpengaruh).
      if (Array.isArray(ctx?.depoScope)) {
        where.push(ctx.depoScope.length ? "(u.jenis <> 'FARMASI' OR s.unit_id IN (?))" : "u.jenis <> 'FARMASI'");
        if (ctx.depoScope.length) params.push(ctx.depoScope);
      }
      if (f.q) {
        where.push('(b.kode = ? OR b.nama LIKE ? OR b.nama_generik LIKE ?)');
        params.push(f.q, likeParam(f.q), likeParam(f.q));
      }
      if (f.unit_id) {
        where.push('s.unit_id = ?');
        params.push(f.unit_id);
      }
      if (f.jenis) {
        where.push('b.jenis = ?');
        params.push(f.jenis);
      }
      if (f.kedaluwarsa_hari !== undefined) {
        where.push('s.expired_at IS NOT NULL AND s.expired_at <= DATE_ADD(CURDATE(), INTERVAL ? DAY)');
        params.push(f.kedaluwarsa_hari);
      }
      return {
        sql: `SELECT u.nama AS unit_nama, b.kode, b.nama, b.jenis, b.satuan, s.no_batch, s.expired_at, s.qty, s.harga_beli, ROUND(s.qty * s.harga_beli, 2) AS nilai
                FROM stok s JOIN barang b ON b.id = s.barang_id JOIN unit u ON u.id = s.unit_id
                ${W(where)} ORDER BY u.nama, b.nama, s.expired_at`,
        params,
      };
    },
  },

  resep: {
    nama: 'Resep Elektronik',
    modul: 'resep',
    izin: ['farmasi.lihat'],
    batasDepo: true,
    filter: z.object({ ...base, status: str(20), depo_id: id(), jenis: z.enum(['RAWAT_JALAN', 'RAWAT_INAP', 'IGD', 'PULANG', 'BEBAS']).optional() }),
    kolom: [
      { key: 'no_resep', header: 'No. resep' },
      { key: 'waktu_resep', header: 'Waktu resep', format: 'datetime' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Pasien', width: 26 },
      { key: 'dokter_nama', header: 'Dokter', width: 26 },
      { key: 'depo_nama', header: 'Depo' },
      { key: 'jenis', header: 'Jenis' },
      { key: 'status', header: 'Status' },
      { key: 'jumlah_item', header: 'Jumlah item', format: 'number' },
      { key: 'waktu_telaah', header: 'Telaah', format: 'datetime' },
      { key: 'waktu_serah', header: 'Diserahkan', format: 'datetime' },
      { key: 'respon_menit', header: 'Waktu tunggu (menit)', format: 'number' },
    ],
    build(f, user, ctx) {
      const where = ['1=1'];
      const params = [];
      if (!hasPermission(user?.izin, 'akses.rahasia')) where.push('(p.id IS NULL OR p.is_rahasia = 0)');
      if (f.q) {
        where.push('(r.no_resep = ? OR p.no_rm = ? OR p.nama LIKE ? OR r.nama_pembeli LIKE ?)');
        params.push(f.q, f.q, likeParam(f.q), likeParam(f.q));
      }
      if (f.status) {
        where.push('r.status = ?');
        params.push(f.status);
      }
      if (f.depo_id) {
        where.push('r.depo_id = ?');
        params.push(f.depo_id);
      }
      if (f.jenis) {
        where.push('r.jenis = ?');
        params.push(f.jenis);
      }
      if (Array.isArray(ctx?.depoScope)) {
        where.push(ctx.depoScope.length ? 'r.depo_id IN (?)' : '0 = 1');
        if (ctx.depoScope.length) params.push(ctx.depoScope);
      }
      rentang(where, params, 'r.waktu_resep', f);
      return {
        sql: `SELECT r.no_resep, r.waktu_resep, p.no_rm, COALESCE(p.nama, r.nama_pembeli) AS pasien_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama,
                     u.nama AS depo_nama, r.jenis, r.status, (SELECT COUNT(*) FROM resep_item i WHERE i.resep_id = r.id) AS jumlah_item,
                     r.waktu_telaah, r.waktu_serah, IF(r.waktu_serah IS NULL, NULL, TIMESTAMPDIFF(MINUTE, r.waktu_resep, r.waktu_serah)) AS respon_menit
                FROM resep r LEFT JOIN pasien p ON p.id = r.pasien_id LEFT JOIN nakes n ON n.id = r.dokter_id LEFT JOIN unit u ON u.id = r.depo_id
                ${W(where)} ORDER BY r.waktu_resep, r.id`,
        params,
      };
    },
  },

  'order-penunjang': {
    nama: 'Order Laboratorium & Radiologi',
    modul: 'order-penunjang',
    izin: ['lab.lihat', 'radiologi.lihat'],
    filter: z.object({ ...base, jenis: z.enum(['LAB', 'RADIOLOGI']).optional(), status: str(80), prioritas: z.enum(['RUTIN', 'CITO']).optional() }),
    kolom: [
      { key: 'no_order', header: 'No. order' },
      { key: 'waktu_order', header: 'Waktu order', format: 'datetime' },
      { key: 'jenis', header: 'Jenis' },
      { key: 'prioritas', header: 'Prioritas' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Pasien', width: 26 },
      { key: 'unit_asal', header: 'Unit asal' },
      { key: 'dokter_pengirim', header: 'Dokter pengirim', width: 26 },
      { key: 'pemeriksaan', header: 'Pemeriksaan', width: 40 },
      { key: 'status', header: 'Status' },
      { key: 'waktu_sampel', header: 'Sampel diambil', format: 'datetime' },
      { key: 'waktu_selesai', header: 'Selesai', format: 'datetime' },
      { key: 'tat_menit', header: 'TAT (menit)', format: 'number' },
    ],
    build(f, user) {
      const where = ['1=1'];
      const params = [];
      rahasia(where, user);
      // Petugas yang hanya punya izin lab tidak ikut mengekspor order radiologi (dan sebaliknya).
      const lab = hasPermission(user?.izin, 'lab.lihat');
      const rad = hasPermission(user?.izin, 'radiologi.lihat');
      if (!(lab && rad)) {
        where.push('o.jenis = ?');
        params.push(lab ? 'LAB' : 'RADIOLOGI');
      }
      if (f.q) {
        where.push('(o.no_order = ? OR p.no_rm = ? OR p.nama LIKE ?)');
        params.push(f.q, f.q, likeParam(f.q));
      }
      for (const key of ['jenis', 'prioritas']) {
        if (f[key]) {
          where.push(`o.${key} = ?`);
          params.push(f[key]);
        }
      }
      // Status boleh daftar dipisah koma — sama dengan tab worklist ("Dikerjakan" = DITERIMA,SAMPEL_DIAMBIL,DIPROSES).
      const status = String(f.status ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (status.length) {
        where.push(`o.status IN (${status.map(() => '?').join(',')})`);
        params.push(...status);
      }
      rentang(where, params, 'o.waktu_order', f);
      return {
        sql: `SELECT o.no_order, o.waktu_order, o.jenis, o.prioritas, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_asal, ${NAMA_NAKES_SQL('n')} AS dokter_pengirim,
                     (SELECT GROUP_CONCAT(l.nama ORDER BY l.nama SEPARATOR ', ') FROM order_penunjang_item i JOIN layanan l ON l.id = i.layanan_id WHERE i.order_id = o.id) AS pemeriksaan,
                     o.status, o.waktu_sampel, o.waktu_selesai, IF(o.waktu_selesai IS NULL, NULL, TIMESTAMPDIFF(MINUTE, o.waktu_order, o.waktu_selesai)) AS tat_menit
                FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
                JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = o.dokter_pengirim_id
                ${W(where)} ORDER BY o.waktu_order, o.id`,
        params,
      };
    },
  },

  diagnosa: {
    nama: 'Diagnosis Pasien (ICD-10)',
    modul: 'diagnosa',
    izin: ['laporan.klinis', 'rme.verifikasi'],
    filter: z.object({ ...base, jenis: z.enum(['RJ', 'IGD', 'RI']).optional(), tipe: str(20) }),
    kolom: [
      { key: 'waktu_daftar', header: 'Tanggal kunjungan', format: 'datetime' },
      { key: 'no_registrasi', header: 'No. registrasi' },
      { key: 'jenis', header: 'Jenis' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Pasien', width: 26 },
      { key: 'jenis_kelamin', header: 'JK' },
      { key: 'umur_tahun', header: 'Umur (th)', format: 'number' },
      { key: 'icd10_kode', header: 'ICD-10' },
      { key: 'icd10_nama', header: 'Nama diagnosis', width: 40 },
      { key: 'tipe', header: 'Tipe' },
      { key: 'kasus', header: 'Kasus' },
      { key: 'unit_nama', header: 'Unit' },
    ],
    build(f, user) {
      const where = ['1=1'];
      const params = [];
      rahasia(where, user);
      if (f.q) {
        where.push('(d.icd10_kode LIKE ? OR i.nama LIKE ? OR p.no_rm = ?)');
        params.push(`${f.q.replace(/[\\%_]/g, '\\$&')}%`, likeParam(f.q), f.q);
      }
      if (f.jenis) {
        where.push('k.jenis = ?');
        params.push(f.jenis);
      }
      if (f.tipe) {
        where.push('d.tipe = ?');
        params.push(f.tipe);
      }
      rentang(where, params, 'k.waktu_daftar', f);
      return {
        sql: `SELECT k.waktu_daftar, k.no_registrasi, k.jenis, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin,
                     TIMESTAMPDIFF(YEAR, p.tanggal_lahir, k.waktu_daftar) AS umur_tahun, d.icd10_kode, i.nama AS icd10_nama, d.tipe, d.kasus, u.nama AS unit_nama
                FROM diagnosa d JOIN kunjungan k ON k.id = d.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
                JOIN unit u ON u.id = k.unit_id LEFT JOIN icd10 i ON i.kode = d.icd10_kode
                ${W(where)} ORDER BY k.waktu_daftar, d.id`,
        params,
      };
    },
  },

  surat: {
    nama: 'Surat Keterangan',
    modul: 'surat',
    izin: ['surat.lihat'],
    filter: z.object({ ...base, jenis: str(40) }),
    kolom: [
      { key: 'no_surat', header: 'No. surat' },
      { key: 'tanggal', header: 'Tanggal', format: 'date' },
      { key: 'jenis', header: 'Jenis' },
      { key: 'no_rm', header: 'No. RM' },
      { key: 'pasien_nama', header: 'Pasien', width: 26 },
      { key: 'dokter_nama', header: 'Dokter', width: 26 },
      { key: 'created_at', header: 'Dibuat', format: 'datetime' },
    ],
    build(f, user) {
      const where = ['s.deleted_at IS NULL'];
      const params = [];
      rahasia(where, user);
      if (f.q) {
        where.push('(s.no_surat = ? OR p.no_rm = ? OR p.nama LIKE ?)');
        params.push(f.q, f.q, likeParam(f.q));
      }
      if (f.jenis) {
        where.push('s.jenis = ?');
        params.push(f.jenis);
      }
      if (f.dari) {
        where.push('s.tanggal >= ?');
        params.push(f.dari);
      }
      if (f.sampai) {
        where.push('s.tanggal <= ?');
        params.push(f.sampai);
      }
      return {
        sql: `SELECT s.no_surat, s.tanggal, s.jenis, p.no_rm, p.nama AS pasien_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama, s.created_at
                FROM surat s JOIN pasien p ON p.id = s.pasien_id JOIN nakes n ON n.id = s.dokter_id
                ${W(where)} ORDER BY s.tanggal, s.id`,
        params,
      };
    },
  },

  pegawai: {
    nama: 'Data Pegawai',
    modul: 'pegawai',
    izin: ['sdm.lihat', 'sdm.kelola'],
    pii: true,
    piiIzin: 'sdm.kelola',
    filter: z.object({ q: str(), unit_id: id(), status_kepegawaian: str(20), aktif: z.enum(['true', 'false', 'semua']).optional() }),
    kolom: [
      { key: 'nip', header: 'NIP' },
      { key: 'nik', header: 'NIK' },
      { key: 'nama', header: 'Nama', width: 28 },
      { key: 'jenis_kelamin', header: 'JK' },
      { key: 'tanggal_lahir', header: 'Tgl lahir', format: 'date' },
      { key: 'unit_nama', header: 'Unit' },
      { key: 'jabatan_nama', header: 'Jabatan' },
      { key: 'status_kepegawaian', header: 'Status' },
      { key: 'tanggal_masuk', header: 'Tgl masuk', format: 'date' },
      { key: 'no_hp', header: 'No. HP' },
      { key: 'email', header: 'Email' },
      { key: 'ptkp', header: 'PTKP' },
      { key: 'aktif', header: 'Aktif' },
    ],
    build(f) {
      const where = ['p.deleted_at IS NULL'];
      const params = [];
      if (f.q) {
        where.push('(p.nama LIKE ? OR p.nip LIKE ?)');
        params.push(likeParam(f.q), likeParam(f.q));
      }
      if (f.unit_id) {
        where.push('p.unit_id = ?');
        params.push(f.unit_id);
      }
      if (f.status_kepegawaian) {
        where.push('p.status_kepegawaian = ?');
        params.push(f.status_kepegawaian);
      }
      if (f.aktif !== 'semua') where.push(f.aktif === 'false' ? 'p.aktif = 0' : 'p.aktif = 1');
      // Rekening bank sengaja TIDAK ikut diekspor (data keuangan pribadi).
      return {
        sql: `SELECT p.nip, p.nik, TRIM(CONCAT_WS(' ', NULLIF(p.gelar_depan,''), CONCAT(p.nama, IF(COALESCE(p.gelar_belakang,'') = '', '', CONCAT(', ', p.gelar_belakang))))) AS nama,
                     p.jenis_kelamin, p.tanggal_lahir, u.nama AS unit_nama, j.nama AS jabatan_nama, p.status_kepegawaian, p.tanggal_masuk, p.no_hp, p.email, p.ptkp,
                     IF(p.aktif = 1, 'Ya', 'Tidak') AS aktif
                FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id
                ${W(where)} ORDER BY p.nama`,
        params,
      };
    },
  },

  pemasok: {
    nama: 'Pemasok / PBF',
    modul: 'pemasok',
    izin: ['logistik.pemasok', 'logistik.lihat', 'logistik.beli'],
    filter: z.object({ q: str(), kategori: str(20) }),
    kolom: null,
    build(f) {
      const where = ['t.deleted_at IS NULL'];
      const params = [];
      if (f.q) {
        where.push('(t.kode LIKE ? OR t.nama LIKE ? OR t.kota LIKE ?)');
        params.push(likeParam(f.q), likeParam(f.q), likeParam(f.q));
      }
      if (f.kategori) {
        where.push('t.kategori = ?');
        params.push(f.kategori);
      }
      return {
        sql: `SELECT t.kode, t.nama, t.kategori, t.npwp, t.alamat, t.kota, t.telepon, t.email, t.kontak_nama, t.bank_nama, t.termin_hari, t.no_izin, t.izin_berlaku,
                     IF(t.aktif = 1, 'Ya', 'Tidak') AS aktif
                FROM pemasok t ${W(where)} ORDER BY t.nama`,
        params,
      };
    },
  },

  'akun-coa': {
    nama: 'Bagan Akun (COA)',
    modul: 'coa',
    izin: ['akuntansi.lihat', 'akuntansi.master'],
    filter: z.object({ q: str(), tipe: str(20) }),
    kolom: null,
    build(f) {
      const where = ['1=1'];
      const params = [];
      if (f.q) {
        where.push('(a.kode LIKE ? OR a.nama LIKE ?)');
        params.push(likeParam(f.q), likeParam(f.q));
      }
      if (f.tipe) {
        where.push('a.tipe = ?');
        params.push(f.tipe);
      }
      return {
        sql: `SELECT a.kode, a.nama, i.kode AS induk_kode, a.tipe, a.saldo_normal, a.kategori, a.fungsi_beban, a.arus_kas,
                     IF(a.is_header = 1, 'Ya', 'Tidak') AS is_header, IF(a.aktif = 1, 'Ya', 'Tidak') AS aktif, a.keterangan
                FROM akun a LEFT JOIN akun i ON i.id = a.induk_id ${W(where)} ORDER BY a.kode`,
        params,
      };
    },
  },

  icd10: {
    nama: 'Master ICD-10',
    modul: 'icd10',
    izin: ['master.lihat', 'master.kelola', 'rme.lihat'],
    filter: z.object({ q: str() }),
    kolom: null,
    build(f) {
      const where = [];
      const params = [];
      if (f.q) {
        where.push('(kode LIKE ? OR nama LIKE ?)');
        params.push(`${f.q.replace(/[\\%_]/g, '\\$&')}%`, likeParam(f.q));
      }
      return { sql: `SELECT kode, nama, nama_en, bab, IF(aktif = 1, 'Ya', 'Tidak') AS aktif FROM icd10 ${W(where)} ORDER BY kode`, params };
    },
  },

  icd9cm: {
    nama: 'Master ICD-9-CM',
    modul: 'icd9cm',
    izin: ['master.lihat', 'master.kelola', 'rme.lihat'],
    filter: z.object({ q: str() }),
    kolom: null,
    build(f) {
      const where = [];
      const params = [];
      if (f.q) {
        where.push('(kode LIKE ? OR nama LIKE ?)');
        params.push(`${f.q.replace(/[\\%_]/g, '\\$&')}%`, likeParam(f.q));
      }
      return { sql: `SELECT kode, nama, IF(aktif = 1, 'Ya', 'Tidak') AS aktif FROM icd9cm ${W(where)} ORDER BY kode`, params };
    },
  },

  audit: {
    nama: 'Jejak Audit',
    modul: 'audit',
    izin: ['audit.lihat'],
    filter: z.object({ ...base, aksi: str(20), entitas: str(60), pengguna_id: id() }),
    kolom: [
      { key: 'created_at', header: 'Waktu', format: 'datetime' },
      { key: 'pengguna', header: 'Pengguna' },
      { key: 'aksi', header: 'Aksi' },
      { key: 'entitas', header: 'Entitas' },
      { key: 'entitas_id', header: 'ID' },
      { key: 'ip', header: 'IP' },
      { key: 'data', header: 'Data', width: 60 },
      { key: 'seq', header: 'Seq rantai', format: 'number' },
    ],
    build(f) {
      const where = ['1=1'];
      const params = [];
      if (f.aksi) {
        where.push('a.aksi = ?');
        params.push(f.aksi);
      }
      if (f.entitas) {
        where.push('a.entitas = ?');
        params.push(f.entitas);
      }
      if (f.pengguna_id) {
        where.push('a.pengguna_id = ?');
        params.push(f.pengguna_id);
      }
      if (f.q) {
        where.push('(a.entitas LIKE ? OR a.entitas_id = ? OR u.username LIKE ?)');
        params.push(likeParam(f.q), f.q, likeParam(f.q));
      }
      rentang(where, params, 'a.created_at', f);
      return {
        sql: `SELECT a.created_at, COALESCE(u.username, '-') AS pengguna, a.aksi, a.entitas, a.entitas_id, a.ip, CAST(a.data AS CHAR) AS data, a.seq
                FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id ${W(where)} ORDER BY a.id`,
        params,
      };
    },
  },
};

// ---- Master data generik: satu dataset per entri MASTER_RESOURCES ---------------
const MASTER_HIDE = new Set(['deleted_at', 'skema', 'meta', 'created_by']);
for (const [key, cfg] of Object.entries(MASTER_RESOURCES)) {
  const softDelete = cfg.softDelete !== false;
  DATASETS[`master-${key}`] = {
    nama: `Master ${cfg.label}`,
    modul: `master-${key}`,
    izin: [cfg.permission === 'pengaturan.ubah' ? 'pengaturan.ubah' : 'master.lihat', 'master.kelola'],
    hide: MASTER_HIDE,
    // Master nakes memuat NIK & No. HP pribadi tenaga kesehatan → disamarkan seperti dataset pegawai.
    pii: key === 'nakes',
    filter: z.object({ q: str(), aktif: z.enum(['true', 'false']).optional(), ...Object.fromEntries(Object.keys(cfg.filters ?? {}).filter((k) => k !== 'aktif').map((k) => [k, str(60)])) }),
    kolom: null,
    build(f) {
      const where = [softDelete ? 't.deleted_at IS NULL' : '1=1'];
      const params = [];
      if (f.q && cfg.searchable?.length) {
        where.push(`(${cfg.searchable.map((c) => `${c} LIKE ?`).join(' OR ')})`);
        cfg.searchable.forEach(() => params.push(likeParam(f.q)));
      }
      for (const [param, col] of Object.entries(cfg.filters ?? {})) {
        const v = f[param];
        if (v === undefined) continue;
        where.push(`${col} = ?`);
        params.push(v === 'true' ? 1 : v === 'false' ? 0 : v);
      }
      return { sql: `SELECT ${cfg.columns ?? 't.*'} FROM ${cfg.from ?? `${cfg.table} t`} ${W(where)} ORDER BY ${cfg.defaultSort ?? 't.id'}`, params };
    },
  };
}

/** Singkatan baku yang ditulis kapital di header ekspor ("no_sip" → "No. SIP", bukan "No sip"). */
const SINGKATAN = { id: 'ID', nik: 'NIK', npwp: 'NPWP', bpjs: 'BPJS', sip: 'SIP', str: 'STR', icd9: 'ICD-9', icd10: 'ICD-10', rl: 'RL', kfa: 'KFA', ven: 'VEN', ihs: 'IHS', loinc: 'LOINC', ucum: 'UCUM', jkn: 'JKN', hp: 'HP', rm: 'RM', rt: 'RT', rw: 'RW', ppn: 'PPN', pph: 'PPh', url: 'URL', no: 'No.' };
/** Kolom teknis yang lebih jelas dengan label khusus. */
const LABEL_KOLOM = { created_at: 'Dibuat', updated_at: 'Diubah', nama_en: 'Nama (Inggris)', ttd_path: 'Berkas tanda tangan', is_fornas: 'Fornas', is_generik: 'Generik', kategori_generik: 'Kategori (generik/bermerek/paten)', is_kronis: 'Obat kronis', is_isolasi: 'Ruang isolasi', is_header: 'Akun header' };

/** Header otomatis dari nama kolom: "jasa_pelayanan" → "Jasa pelayanan", "unit_id" → "ID unit", "no_sip" → "No. SIP". */
export function humanize(k) {
  if (LABEL_KOLOM[k]) return LABEL_KOLOM[k];
  const fk = /^(.+)_id$/.exec(k);
  // "unit_nama" → "Nama unit", "kfa_kode" → "Kode KFA" (urutan baku bahasa Indonesia).
  const balik = /^(.+)_(nama|kode)$/.exec(k);
  const kata = (fk ? ['id', ...fk[1].split('_')] : balik ? [balik[2], ...balik[1].split('_')] : k.replace(/^is_/, '').split(/[_-]/)).filter(Boolean).map((w) => SINGKATAN[w.toLowerCase()] ?? w);
  const s = kata.join(' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Tebak format kolom dari nama (untuk kolom otomatis). */
export function guessFormat(k) {
  if (/^(tanggal|tgl|berlaku_mulai|berlaku_sampai|sip_berlaku|izin_berlaku|expired_at)/.test(k)) return 'date';
  if (/(_at|waktu)$/.test(k)) return 'datetime';
  // Hitungan (bukan uang): "jumlah_bed" dulu tercetak "Rp 1".
  if (/^(jumlah_(bed|item|kunjungan|kamar)|bed_kosong|stok|kuota|urutan|lead_time)/.test(k)) return 'number';
  if (/^(harga|tarif|jasa_|bahan|total|nilai|jumlah|saldo)/.test(k)) return 'rupiah';
  // Bendera 0/1 → "Ya"/"Tidak" (dulu tercetak angka 1/0).
  if (/^(is_|aktif$|high_alert$)/.test(k)) return 'bool';
  return undefined;
}
