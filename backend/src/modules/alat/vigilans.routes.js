/**
 * VIGILANS ALAT KESEHATAN — LAPORAN KTD ALKES  (/api/v1/alat/vigilans)   (N2-21, migrasi 703)
 *
 * Dasar: Permenkes 5/2026 tentang Perbekalan Kesehatan Ps. 100 ayat (5) huruf d, Ps. 103 ayat (2),
 * Ps. 104 ayat (2)–(3); Juknis Tata Cara Pelaporan KTD Alat Kesehatan (Ditjen Farmalkes 2020):
 *   - KTD wajib lapor bila: terjadi KTD + berhubungan dengan alkes + berakibat ancaman serius berdampak
 *     luas / kematian / cedera serius / berpotensi kematian-cedera serius bila berulang;
 *   - tenggat: berdampak luas ≤ 48 jam, kematian/cedera serius ≤ 10 hari, lainnya ≤ 30 hari;
 *   - isi laporan = Lampiran 3 (informasi umum, pelaku usaha, alat kesehatan, rincian kejadian,
 *     pasien/pengguna, hasil investigasi fasyankes); pelaporan eksternal melalui e-Watch Alkes
 *     (atau ASPAK yang terinterkoneksi e-Watch).
 *
 *   GET  /vigilans?status=&dari=&sampai=&q=&page=   (lapor saja → laporan sendiri)
 *   GET  /vigilans/:id
 *   POST /vigilans                    lapor (vigilans_alkes.lapor)
 *   PATCH /vigilans/:id               lengkapi data alat/pelaku usaha/investigasi (pelapor saat DILAPORKAN; kelola)
 *   POST /vigilans/:id/status { status, no_ewatch?, alasan? }   INVESTIGASI → SIAP_KIRIM → DIKIRIM → SELESAI | BUKAN_KTD
 *   GET  /vigilans/:id/ewatch         data terstruktur format Lampiran 3 (untuk input e-Watch / cetak)
 *   GET  /vigilans/ekspor?dari=&sampai=   baris datar untuk Excel (format kolom Lampiran 3)
 *   GET  /vigilans/implan-opsi?q=     registri implan (operasi_implan) bila tersedia
 *
 * ASUMSI: e-Watch Alkes tidak menyediakan API impor publik — data diekspor sesuai Lampiran 3 Juknis
 * lalu diinput petugas di e-watch-alkes.kemkes.go.id; nomor laporan e-Watch dicatat kembali di sini.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { registerLampiranEntitas } from '../lampiran/module.js';

registerLampiranEntitas('alat_vigilans', { lihat: ['vigilans_alkes.lihat', 'vigilans_alkes.lapor', 'vigilans_alkes.kelola'], tulis: ['vigilans_alkes.lapor', 'vigilans_alkes.kelola'], tipe: ['image', 'pdf'] });

export const vigilansRouter = Router();
const LAPOR = requirePermission('vigilans_alkes.lapor', 'vigilans_alkes.lihat', 'vigilans_alkes.kelola');
const KELOLA = requirePermission('vigilans_alkes.kelola');
const bolehKelola = (req) => hasPermission(req.user.izin, 'vigilans_alkes.kelola');
const bolehLihatSemua = (req) => bolehKelola(req) || hasPermission(req.user.izin, 'vigilans_alkes.lihat');

/** Tenggat lapor eksternal per dampak (Juknis KTD Alkes 2020 bab III.D). */
export const TENGGAT_KTD = {
  BERDAMPAK_LUAS: { jam: 48, label: 'Ancaman serius berdampak luas — ≤ 48 jam' },
  KEMATIAN_CEDERA_SERIUS: { jam: 240, label: 'Kematian / cedera serius — ≤ 10 hari' },
  DAMPAK_LAIN: { jam: 720, label: 'Berpotensi kematian/cedera serius bila berulang — ≤ 30 hari' },
};

const TRANSISI = {
  DILAPORKAN: ['INVESTIGASI', 'BUKAN_KTD'],
  INVESTIGASI: ['SIAP_KIRIM', 'BUKAN_KTD'],
  SIAP_KIRIM: ['DIKIRIM', 'INVESTIGASI'],
  DIKIRIM: ['SELESAI'],
  SELESAI: [],
  BUKAN_KTD: ['INVESTIGASI'],
};

let adaRegistriImplan = null;
async function registriImplanTersedia() {
  if (adaRegistriImplan === null) {
    const r = await queryOne("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operasi_implan'");
    adaRegistriImplan = Number(r.n) > 0;
  }
  return adaRegistriImplan;
}

const SELECT = `SELECT v.*, u.nama AS unit_nama, a.kode AS alat_kode, a.nama AS alat_nama, a.no_seri AS alat_no_seri,
       pl.nama AS pelapor_nama, pi.nama AS investigator_nama, p.no_rm, p.nama AS pasien_nama, p.nik, i.no_laporan AS ikp_no,
       IF(v.status IN ('DILAPORKAN','INVESTIGASI','SIAP_KIRIM'), TIMESTAMPDIFF(MINUTE, NOW(), v.batas_lapor_at), NULL) AS sisa_menit,
       IF(v.dikirim_at IS NOT NULL, v.dikirim_at <= v.batas_lapor_at, NULL) AS tepat_waktu
  FROM alat_vigilans v LEFT JOIN unit u ON u.id = v.unit_id LEFT JOIN alat a ON a.id = v.alat_id
  LEFT JOIN pengguna pl ON pl.id = v.pelapor_id LEFT JOIN pengguna pi ON pi.id = v.investigator_id
  LEFT JOIN pasien p ON p.id = v.pasien_id LEFT JOIN ikp i ON i.id = v.ikp_id`;

async function ambil(req, id) {
  const v = await queryOne(`${SELECT} WHERE v.id = ?`, [id]);
  if (!v) throw NotFound('Laporan KTD alkes');
  if (!bolehLihatSemua(req) && Number(v.pelapor_id) !== Number(req.user.id)) throw Forbidden('Anda hanya dapat melihat laporan KTD alkes yang Anda buat');
  // Identitas pasien terdampak mengikuti aturan akses rekam medis (pasien rahasia → BTG, log akses).
  if (v.pasien_id) await assertAksesPasien(req.user, v.pasien_id, { req, sumber: 'Vigilans alkes (KTD)' });
  if (v.implan_id && (await registriImplanTersedia())) {
    v.implan = await queryOne('SELECT id, nama, gtin, lot, serial, kedaluwarsa, produsen, created_at FROM operasi_implan WHERE id = ?', [v.implan_id]);
  }
  return maskPribadi({ ...v, sisa_menit: v.sisa_menit == null ? null : Number(v.sisa_menit), tenggat_label: TENGGAT_KTD[v.dampak_ktd].label }, req.user);
}

// ---- Daftar ------------------------------------------------------------------------
vigilansRouter.get(
  '/',
  LAPOR,
  validate({
    query: z.object({
      status: z.string().regex(/^[A-Z_,]*$/).optional(),
      dari: zx.optDate(),
      sampai: zx.optDate(),
      q: z.string().trim().max(60).optional(),
      alat_id: zx.optId(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    if (!bolehLihatSemua(req)) {
      where.push('v.pelapor_id = ?');
      params.push(req.user.id);
    }
    if (q.status) {
      where.push('v.status IN (?)');
      params.push(q.status.split(',').filter(Boolean));
    }
    if (q.alat_id) {
      where.push('v.alat_id = ?');
      params.push(q.alat_id);
    }
    if (q.dari) {
      where.push('v.tanggal_kejadian >= ?');
      params.push(`${q.dari} 00:00:00`);
    }
    if (q.sampai) {
      where.push('v.tanggal_kejadian <= ?');
      params.push(`${q.sampai} 23:59:59`);
    }
    if (q.q) {
      where.push('(v.no_laporan LIKE ? OR v.nama_produk LIKE ? OR v.merek LIKE ? OR v.no_lot_seri LIKE ?)');
      params.push(likeParam(q.q), likeParam(q.q), likeParam(q.q), likeParam(q.q));
    }
    const w = where.join(' AND ');
    const [rows, total] = await Promise.all([
      query(`${SELECT} WHERE ${w} ORDER BY FIELD(v.status,'DILAPORKAN','INVESTIGASI','SIAP_KIRIM','DIKIRIM','SELESAI','BUKAN_KTD'), v.batas_lapor_at, v.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM alat_vigilans v WHERE ${w}`, params),
    ]);
    // Daftar tidak memuat identitas pasien (hanya penanda ada pasien terdampak) — detail lewat aturan akses RM.
    const aman = rows.map(({ no_rm, pasien_nama, nik, ...r }) => ({ ...r, ada_pasien: Boolean(r.pasien_id), sisa_menit: r.sisa_menit == null ? null : Number(r.sisa_menit) }));
    return ok(res, aman, {
      page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)),
    });
  },
);

vigilansRouter.get('/implan-opsi', LAPOR, async (req, res) => {
  if (!(await registriImplanTersedia())) return ok(res, []);
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  if (q.length < 2) return ok(res, []);
  // Registri implan terhubung data pasien → hanya pencarian per lot/seri/GTIN/nama produk, tanpa identitas pasien.
  const rows = await query(
    `SELECT o.id AS value, CONCAT(o.nama, IF(o.lot IS NULL, '', CONCAT(' · lot ', o.lot)), IF(o.serial IS NULL, '', CONCAT(' · SN ', o.serial)), ' · ', DATE_FORMAT(o.created_at, '%d-%m-%Y')) AS label,
            o.nama, o.gtin, o.lot, o.serial, o.kedaluwarsa, o.produsen, o.kunjungan_id, o.pasien_id
       FROM operasi_implan o WHERE o.deleted_at IS NULL AND (o.nama LIKE ? OR o.lot LIKE ? OR o.serial LIKE ? OR o.gtin LIKE ?) ORDER BY o.created_at DESC LIMIT 30`,
    [likeParam(q), likeParam(q), likeParam(q), likeParam(q)],
  );
  return ok(res, rows);
});

/** Kolom & label sesuai Lampiran 3 Juknis KTD Alkes (urutan bagian 1–6) — dipakai ekspor & cetak. */
const LABEL = {
  DAMPAK: { BERDAMPAK_LUAS: 'Berdampak luas terhadap kesehatan masyarakat', KEMATIAN_CEDERA_SERIUS: 'Kematian / cedera serius', DAMPAK_LAIN: 'Dampak lain yang harus dilaporkan' },
  JENIS: { AWAL: 'Laporan awal', TINDAK_LANJUT: 'Laporan tindak lanjut', AKHIR: 'Laporan akhir', TREN: 'Laporan tren' },
  PAKAI: { BARU: 'Ya / pertama kali', REUSE_SEKALI_PAKAI: 'Tidak / penggunaan ulang pada alat sekali pakai', REUSE_BERULANG: 'Tidak / penggunaan ulang pada alat yang dapat digunakan berulang', LAINNYA: 'Lainnya' },
  OPERATOR: { DOKTER: 'Dokter', PERAWAT: 'Perawat', TEKNISI_LAB: 'Teknisi laboratorium', NAKES_NON_LAB: 'Pekerja kesehatan (non-laboratorium)', LAINNYA: 'Lain-lain' },
  DAMPAK_PASIEN: { KEMATIAN: 'Kematian', CEDERA_SERIUS: 'Cedera serius / permanen', TIDAK_CEDERA_BERPOTENSI: 'Tidak cedera (sangat berpotensi cedera serius/kematian jika terulang)', TIDAK_CEDERA: 'Tidak cedera' },
};
const tgl = (v) => (v ? String(v).slice(0, 10) : '');

function formatEwatch(v, rs) {
  return [
    { bagian: '1. Informasi Umum', isian: [
      ['Nama Fasilitas Pelayanan Kesehatan', rs.nama ?? ''], ['Alamat', rs.alamat ?? ''], ['Telepon', v.kontak_telepon ?? rs.telepon ?? ''], ['Email', v.kontak_email ?? rs.email ?? ''],
      ['Nama Kontak', v.kontak_nama], ['Tanggal Laporan', tgl(v.created_at)], ['Tanggal Kejadian KTD', tgl(v.tanggal_kejadian)], ['Tanggal diketahuinya KTD', tgl(v.tanggal_diketahui)],
      ['Jenis Laporan', LABEL.JENIS[v.jenis_laporan]], ['Dampak KTD', LABEL.DAMPAK[v.dampak_ktd]],
    ] },
    { bagian: '2. Informasi Pelaku Usaha', isian: [
      ['Nama Pelaku Usaha (Pemilik Produk/Distributor)', v.pelaku_usaha_nama ?? ''], ['Alamat', v.pelaku_usaha_alamat ?? ''], ['Nama Kontak', v.pelaku_usaha_kontak ?? ''],
      ['Telepon', v.pelaku_usaha_telepon ?? ''], ['Email', v.pelaku_usaha_email ?? ''],
    ] },
    { bagian: '3. Informasi Alat Kesehatan', isian: [
      ['Nama Produk', [v.nama_produk, v.merek, v.tipe_model].filter(Boolean).join(' / ')], ['Nomor Izin Edar', v.no_izin_edar ?? ''], ['Kode Produk (nomor katalog)', v.kode_produk ?? ''],
      ['Nomor lot/batch/seri', v.no_lot_seri ?? ''], ['Tanggal Kedaluwarsa', tgl(v.tanggal_kedaluwarsa)], ['Perangkat/aksesori terkait', v.aksesori_terkait ?? ''],
      ['Petunjuk penggunaan (nomor versi)', v.versi_ifu ?? ''], ['Apakah Alat Kesehatan Baru?', LABEL.PAKAI[v.status_pakai]],
    ] },
    { bagian: '4. Rincian Kejadian', isian: [
      ['Lokasi KTD Terjadi', [v.unit_nama, v.lokasi_kejadian].filter(Boolean).join(' — ')], ['Tanggal Dilaporkan ke Pelaku Usaha/Distributor', tgl(v.tanggal_lapor_pelaku_usaha)],
      ['Kronologis Kejadian', v.kronologi], ['Jumlah tes (% tes) yang telah dilakukan', v.jumlah_tes ?? ''],
      ['Operator/pengguna pada saat KTD', v.operator ? `${LABEL.OPERATOR[v.operator]}${v.operator_keterangan ? ` — ${v.operator_keterangan}` : ''}` : ''],
      ['Apakah lebih dari satu pengguna mengalami masalah dengan produk?', v.lebih_satu_pengguna == null ? '' : v.lebih_satu_pengguna ? 'Ya' : 'Tidak'],
    ] },
    { bagian: '5. Informasi Pasien/Pengguna', isian: [
      ['Jumlah pasien/pengguna yang terdampak', v.jumlah_terdampak ?? ''], ['Jenis Kelamin', v.terdampak_jenis_kelamin === 'L' ? 'Laki-laki' : v.terdampak_jenis_kelamin === 'P' ? 'Perempuan' : ''],
      ['Umur', v.terdampak_umur ?? ''], ['Tindakan yang dilakukan pada pasien/pengguna', v.tindakan_pada_pasien ?? ''], ['Dampak yang terjadi pada pasien/pengguna', v.dampak_pasien ? LABEL.DAMPAK_PASIEN[v.dampak_pasien] : ''],
    ] },
    { bagian: '6A. Hasil Investigasi dan Tindakan — Fasilitas Pelayanan Kesehatan', isian: [
      ['Penyebab Langsung', v.penyebab_langsung ?? ''], ['Akar Masalah', v.akar_masalah ?? ''], ['Faktor Kontributor', v.faktor_kontributor ?? ''], ['Rekomendasi dan Rencana Tindakan', v.rekomendasi ?? ''],
    ] },
  ];
}

vigilansRouter.get(
  '/ekspor',
  KELOLA,
  validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }),
  async (req, res) => {
    const { dari, sampai } = req.validQuery;
    if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
    const rs = (await getAllSettings()).rumah_sakit ?? {};
    const rows = await query(`${SELECT} WHERE v.tanggal_kejadian BETWEEN ? AND ? AND v.status <> 'BUKAN_KTD' ORDER BY v.tanggal_kejadian`, [`${dari} 00:00:00`, `${sampai} 23:59:59`]);
    // Baris datar: satu laporan = satu baris; kolom = label isian Lampiran 3 (tanpa identitas pasien).
    const out = rows.map((v) => {
      const o = { no_laporan: v.no_laporan, status: v.status, no_ewatch: v.no_ewatch ?? '', batas_lapor: v.batas_lapor_at, dikirim: v.dikirim_at ?? '' };
      for (const b of formatEwatch(v, rs)) for (const [k, val] of b.isian) o[`${b.bagian.split('.')[0]}. ${k}`] = val;
      return o;
    });
    await audit(req, { aksi: 'EXPORT', entitas: 'alat_vigilans', data: { dari, sampai, baris: out.length } });
    return ok(res, out);
  },
);

vigilansRouter.get('/:id', LAPOR, async (req, res) => ok(res, await ambil(req, paramId(req))));

vigilansRouter.get('/:id/ewatch', LAPOR, async (req, res) => {
  const v = await ambil(req, paramId(req));
  const rs = (await getAllSettings()).rumah_sakit ?? {};
  return ok(res, { no_laporan: v.no_laporan, status: v.status, no_ewatch: v.no_ewatch, batas_lapor_at: v.batas_lapor_at, tenggat_label: v.tenggat_label, bagian: formatEwatch(v, rs) });
});

// ---- Lapor & lengkapi ----------------------------------------------------------------
const dasarSchema = z.object({
  dampak_ktd: z.enum(['BERDAMPAK_LUAS', 'KEMATIAN_CEDERA_SERIUS', 'DAMPAK_LAIN'], { error: 'Pilih dampak KTD' }),
  jenis_laporan: z.enum(['AWAL', 'TINDAK_LANJUT', 'AKHIR', 'TREN']).default('AWAL'),
  tanggal_kejadian: zx.datetimeLalu('Tanggal kejadian wajib diisi'),
  tanggal_diketahui: zx.datetimeLalu('Tanggal KTD diketahui wajib diisi'),
  unit_id: zx.optId(),
  lokasi_kejadian: zx.optStr(150),
  kontak_nama: zx.optStr(150),
  kontak_telepon: zx.telepon(),
  kontak_email: zx.email(),
  kategori_alat: z.enum(['ALKES', 'IMPLAN', 'DIV']).default('ALKES'),
  alat_id: zx.optId(),
  implan_id: zx.optId(),
  nama_produk: zx.str(200, 'Nama produk wajib diisi'),
  merek: zx.optStr(100),
  tipe_model: zx.optStr(100),
  kode_produk: zx.optStr(100),
  no_lot_seri: zx.optStr(100),
  tanggal_kedaluwarsa: zx.optDate(),
  no_izin_edar: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().regex(/^[A-Z0-9 .\-/]{3,60}$/, 'Format nomor izin edar, mis. AKL 20403810123').nullable().optional()),
  aksesori_terkait: zx.optStr(255),
  versi_ifu: zx.optStr(60),
  status_pakai: z.enum(['BARU', 'REUSE_SEKALI_PAKAI', 'REUSE_BERULANG', 'LAINNYA']).default('BARU'),
  tindakan_alat: z.enum(['DIISOLASI', 'DIKEMBALIKAN_PELAKU_USAHA', 'TETAP_DIPAKAI', 'DIMUSNAHKAN', 'LAINNYA']).nullable().optional(),
  pelaku_usaha_nama: zx.optStr(150),
  pelaku_usaha_alamat: zx.optStr(255),
  pelaku_usaha_kontak: zx.optStr(150),
  pelaku_usaha_telepon: zx.telepon(),
  pelaku_usaha_email: zx.email(),
  tanggal_lapor_pelaku_usaha: zx.optDate(),
  kronologi: z.string({ error: 'Kronologi wajib diisi' }).trim().min(20, 'Jelaskan apa yang salah dengan alat & dampaknya (min. 20 karakter)').max(10_000),
  operator: z.enum(['DOKTER', 'PERAWAT', 'TEKNISI_LAB', 'NAKES_NON_LAB', 'LAINNYA']).nullable().optional(),
  operator_keterangan: zx.optStr(100),
  lebih_satu_pengguna: zx.bool().nullable().optional(),
  jumlah_tes: zx.optStr(100),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  jumlah_terdampak: zx.optNum(z.number().int().min(0).max(100_000)),
  terdampak_jenis_kelamin: z.enum(['L', 'P']).nullable().optional(),
  terdampak_umur: zx.optStr(30),
  tindakan_pada_pasien: zx.optStr(500),
  dampak_pasien: z.enum(['KEMATIAN', 'CEDERA_SERIUS', 'TIDAK_CEDERA_BERPOTENSI', 'TIDAK_CEDERA']).nullable().optional(),
  ikp_id: zx.optId(),
});
const investigasiSchema = z.object({
  penyebab_langsung: zx.optStr(5000),
  akar_masalah: zx.optStr(5000),
  faktor_kontributor: zx.optStr(5000),
  rekomendasi: zx.optStr(5000),
});

/** Validasi rujukan (alat, implan, pasien/kunjungan, IKP) + konsistensi tanggal. */
async function validasiRujukan(req, b, lama = {}) {
  const v = { ...lama, ...Object.fromEntries(Object.entries(b).filter(([, x]) => x !== undefined)) };
  if (v.tanggal_diketahui && v.tanggal_kejadian && String(v.tanggal_diketahui) < String(v.tanggal_kejadian)) throw BadRequest('Tanggal diketahui tidak boleh sebelum tanggal kejadian');
  if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw NotFound('Unit');
  if (b.alat_id && !(await queryOne("SELECT id FROM alat WHERE id = ? AND deleted_at IS NULL", [b.alat_id]))) throw NotFound('Alat');
  if (b.implan_id) {
    if (!(await registriImplanTersedia())) throw BadRequest('Registri implan belum tersedia');
    if (!(await queryOne('SELECT id FROM operasi_implan WHERE id = ? AND deleted_at IS NULL', [b.implan_id]))) throw NotFound('Data implan');
  }
  if (b.ikp_id && !(await queryOne('SELECT id FROM ikp WHERE id = ? AND deleted_at IS NULL', [b.ikp_id]))) throw NotFound('Laporan IKP');
  if (v.kunjungan_id && !v.pasien_id) throw BadRequest('Pilih pasien untuk kunjungan tersebut');
  if (b.pasien_id || b.kunjungan_id) {
    // Data pasien terikat aturan akses rekam medis (pasien rahasia, log akses).
    if (v.pasien_id) await assertAksesPasien(req.user, v.pasien_id, { req, sumber: 'Vigilans alkes (KTD)' });
    if (v.kunjungan_id) {
      const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [v.kunjungan_id]);
      if (!k || Number(k.pasien_id) !== Number(v.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien tersebut');
    }
  }
}

vigilansRouter.post('/', requirePermission('vigilans_alkes.lapor', 'vigilans_alkes.kelola'), validate({ body: dasarSchema.extend(investigasiSchema.shape) }), async (req, res) => {
  const b = req.body;
  if (!bolehKelola(req) && Object.keys(investigasiSchema.shape).some((k) => b[k] != null)) throw Forbidden('Hasil investigasi diisi tim IPSRS/komite');
  await validasiRujukan(req, b);
  const tenggat = TENGGAT_KTD[b.dampak_ktd];
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'KTDA');
    const data = { ...b, kontak_nama: b.kontak_nama ?? req.user.nama };
    const cols = Object.keys(data).filter((k) => data[k] !== undefined);
    const r = await query(
      `INSERT INTO alat_vigilans (no_laporan, batas_lapor_at, pelapor_id, ${cols.map((c) => `\`${c}\``).join(', ')})
       VALUES (?, ? + INTERVAL ? HOUR, ?, ${cols.map(() => '?').join(', ')})`,
      [no, b.tanggal_diketahui, tenggat.jam, req.user.id, ...cols.map((c) => (c === 'lebih_satu_pengguna' && data[c] != null ? (data[c] ? 1 : 0) : data[c]))],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'alat_vigilans', entitasId: r.insertId, data: { no_laporan: no, dampak_ktd: b.dampak_ktd, alat_id: b.alat_id ?? null } }, conn);
    return r.insertId;
  });
  return created(res, await ambil(req, id));
});

vigilansRouter.patch('/:id', LAPOR, validate({ body: partialUpdate(dasarSchema.extend(investigasiSchema.shape)) }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const v = await queryOne('SELECT * FROM alat_vigilans WHERE id = ? FOR UPDATE', [id], conn);
    if (!v) throw NotFound('Laporan KTD alkes');
    const kelola = bolehKelola(req);
    if (!kelola) {
      if (Number(v.pelapor_id) !== Number(req.user.id)) throw Forbidden('Hanya pelapor atau tim IPSRS/komite yang dapat mengubah laporan');
      if (v.status !== 'DILAPORKAN') throw Conflict('Laporan sedang diinvestigasi — perubahan oleh tim IPSRS/komite');
      if (Object.keys(investigasiSchema.shape).some((k) => b[k] !== undefined)) throw Forbidden('Hasil investigasi diisi tim IPSRS/komite');
    }
    if (['DIKIRIM', 'SELESAI'].includes(v.status)) throw Conflict('Laporan sudah dikirim ke e-Watch — buat laporan tindak lanjut/akhir sebagai laporan baru');
    await validasiRujukan(req, b, v);
    const data = { ...b };
    // Dampak / tanggal diketahui berubah → tenggat dihitung ulang.
    if (b.dampak_ktd !== undefined || b.tanggal_diketahui !== undefined) {
      const dampak = b.dampak_ktd ?? v.dampak_ktd;
      const diketahui = b.tanggal_diketahui ?? String(v.tanggal_diketahui);
      const t = await queryOne('SELECT ? + INTERVAL ? HOUR AS batas', [diketahui, TENGGAT_KTD[dampak].jam], conn);
      data.batas_lapor_at = t.batas;
    }
    if (kelola && Object.keys(investigasiSchema.shape).some((k) => b[k] !== undefined)) data.investigator_id = req.user.id;
    const entries = Object.entries(data).filter(([, x]) => x !== undefined);
    if (entries.length) {
      await query(`UPDATE alat_vigilans SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([k, x]) => (k === 'lebih_satu_pengguna' && x != null ? (x ? 1 : 0) : x)), id], conn);
    }
    await audit(req, { aksi: 'UPDATE', entitas: 'alat_vigilans', entitasId: id, data: { field: Object.keys(b) } }, conn);
  });
  return ok(res, await ambil(req, id));
});

vigilansRouter.post(
  '/:id/status',
  KELOLA,
  validate({
    body: z
      .object({
        status: z.enum(['INVESTIGASI', 'SIAP_KIRIM', 'DIKIRIM', 'SELESAI', 'BUKAN_KTD']),
        no_ewatch: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(60).nullable().optional()),
        dikirim_at: zx.datetimeLalu().optional(),
        alasan: zx.optStr(255),
      })
      .refine((b) => b.status !== 'DIKIRIM' || b.no_ewatch, { path: ['no_ewatch'], message: 'Isi nomor laporan e-Watch Alkes' })
      .refine((b) => b.status !== 'BUKAN_KTD' || (b.alasan && b.alasan.length >= 5), { path: ['alasan'], message: 'Isi alasan bukan KTD wajib lapor (min. 5 karakter)' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const v = await queryOne('SELECT * FROM alat_vigilans WHERE id = ? FOR UPDATE', [id], conn);
      if (!v) throw NotFound('Laporan KTD alkes');
      if (!TRANSISI[v.status].includes(b.status)) throw Conflict(`Status ${v.status} tidak dapat diubah menjadi ${b.status}`);
      if (b.status === 'SIAP_KIRIM') {
        const kurang = [];
        if (!v.pelaku_usaha_nama) kurang.push('nama pelaku usaha');
        if (!v.penyebab_langsung) kurang.push('penyebab langsung');
        if (!v.rekomendasi) kurang.push('rekomendasi & rencana tindakan');
        if (!v.no_lot_seri && !v.no_izin_edar) kurang.push('nomor lot/seri atau nomor izin edar');
        if (kurang.length) throw BadRequest(`Lengkapi dulu: ${kurang.join(', ')}`);
      }
      if (b.status === 'DIKIRIM' && b.dikirim_at && b.dikirim_at < String(v.tanggal_diketahui)) throw BadRequest('Waktu kirim sebelum tanggal KTD diketahui');
      await query(
        `UPDATE alat_vigilans SET status = ?, no_ewatch = COALESCE(?, no_ewatch), dikirim_at = IF(? = 'DIKIRIM', COALESCE(?, NOW()), dikirim_at),
           alasan_bukan_ktd = IF(? = 'BUKAN_KTD', ?, alasan_bukan_ktd), investigator_id = COALESCE(investigator_id, ?) WHERE id = ?`,
        [b.status, b.no_ewatch ?? null, b.status, b.dikirim_at ?? null, b.status, b.alasan ?? null, req.user.id, id],
        conn,
      );
      await audit(req, { aksi: 'UPDATE', entitas: 'alat_vigilans', entitasId: id, data: { status: b.status, no_ewatch: b.no_ewatch ?? null } }, conn);
    });
    return ok(res, await ambil(req, id));
  },
);

