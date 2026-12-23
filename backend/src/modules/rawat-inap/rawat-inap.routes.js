/**
 * RAWAT INAP — /api/v1/rawat-inap
 *
 *   GET   /bed-board                    peta seluruh bed (ruang → kamar → bed) + penghuni
 *   GET   /bed-tersedia?unit_id=&kelas_id=   bed kosong untuk dialog admisi
 *   GET   /ketersediaan?unit_id=&kelas_id=   ketersediaan real-time per ruang/kamar (hitungan siap/terisi/kotor/dipesan/ditahan)
 *   POST  /bed-tahan                    { tempat_tidur_id|null, token, konteks } tahan bed ± 5 menit saat dipilih di dialog
 *   GET   /pasien?unit_id=&q=           pasien yang sedang dirawat
 *   POST  /admit                        admisi rawat inap (dari IGD/RJ atau langsung)
 *   POST  /:kid/pindah-bed              pindah kamar/bed
 *   POST  /:kid/hitung-kamar            hitung estimasi biaya kamar s.d. sekarang
 *   PATCH /bed/:id/status               ubah status bed (kosong/dibersihkan/rusak/dipesan)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { nextNoRegistrasi } from '../../core/numbering.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getTarif } from '../master/tarif.service.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { addItem } from '../billing/billing.core.js';
import { assertTransition, assertAksesKunjungan, paramKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { emitEvent } from '../../core/events.js';
import { catatWaktu } from '../antrean/taskid.js';
import { broadcast, getAntrean } from '../antrean/antrean.service.js';
import { formatDateTime } from '../../utils/date.js';
import { chargeRoom, cekTahanBed, hitungMalam, lepasTahanBed, notifyBed, notifyTahan, TAHAN_MENIT } from './rawat-inap.service.js';
import { SQL_JENIS_RAWAT } from './jenis-unit.js';
import { tautkanAdmisi } from '../bed/bed.service.js';
import { normalisasiNoKartuJaminan, validasiNoSep } from '../kunjungan/kunjungan.penjamin.js';
import { normalNoSep } from '../kunjungan/kunjungan.schema.js';

const now = () => formatDateTime(new Date());
const AKTIF = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";

export const rawatInapRouter = Router();
rawatInapRouter.use(requireAuth);
// KEAMANAN: pindah bed / hitung kamar per kunjungan → aturan akses unit & pasien rahasia.
rawatInapRouter.param('kid', paramKunjungan());

// -----------------------------------------------------------------------------
// BED BOARD
// -----------------------------------------------------------------------------
rawatInapRouter.get('/bed-board', requirePermission('rawat_inap.lihat', 'pendaftaran.lihat'), async (req, res) => {
  const params = [];
  let unitFilter = '';
  if (req.query.unit_id) {
    unitFilter = 'AND u.id = ?';
    params.push(Number(req.query.unit_id));
  }
  const rows = await query(
    `SELECT u.id AS unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis,
            km.id AS kamar_id, km.kode AS kamar_kode, km.nama AS kamar_nama, km.tarif_harian, km.is_isolasi,
            km.kris_peruntukan, km.kris_status, km.peruntukan_jk, km.jenis_isolasi, tt.alokasi_jkn, bk.status AS kebersihan_status,
            bt.pengguna_id AS tahan_pengguna_id, bt.pengguna_nama AS tahan_nama, TIMESTAMPDIFF(SECOND, NOW(), bt.kedaluwarsa_at) AS tahan_sisa_detik,
            rp.estimasi_pulang, rp.order_pulang_at,
            kl.id AS kelas_id, kl.nama AS kelas_nama,
            tt.id, tt.kode, tt.status, tt.kunjungan_id,
            k.no_registrasi, k.waktu_mulai, k.dokter_id, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            ${NAMA_NAKES_SQL('d')} AS dokter_nama, pj.nama AS penjamin_nama
       FROM tempat_tidur tt
       JOIN kamar km ON km.id = tt.kamar_id AND km.aktif = 1 AND km.deleted_at IS NULL
       JOIN kelas kl ON kl.id = km.kelas_id
       JOIN unit u ON u.id = km.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis IN (${SQL_JENIS_RAWAT})
       LEFT JOIN kunjungan k ON k.id = tt.kunjungan_id
       LEFT JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
       LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN bed_kebersihan bk ON bk.kunci_aktif = tt.id
       LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = tt.kunjungan_id
       LEFT JOIN bed_tahan bt ON bt.tempat_tidur_id = tt.id AND bt.kedaluwarsa_at > NOW()
      WHERE tt.aktif = 1 ${unitFilter}
      ORDER BY u.nama, km.nama, tt.kode`,
    params,
  );

  // Susun bertingkat: unit → kamar → bed.
  const units = new Map();
  const ringkasan = { total: 0, KOSONG: 0, TERISI: 0, DIBERSIHKAN: 0, DIPESAN: 0, RUSAK: 0 };
  for (const r of rows) {
    if (!units.has(r.unit_id)) units.set(r.unit_id, { id: r.unit_id, nama: r.unit_nama, jenis: r.unit_jenis, kamar: new Map() });
    const u = units.get(r.unit_id);
    if (!u.kamar.has(r.kamar_id)) {
      u.kamar.set(r.kamar_id, {
        id: r.kamar_id, kode: r.kamar_kode, nama: r.kamar_nama, kelas_id: r.kelas_id, kelas_nama: r.kelas_nama, tarif_harian: r.tarif_harian, is_isolasi: r.is_isolasi,
        kris_peruntukan: r.kris_peruntukan, kris_status: r.kris_status, peruntukan_jk: r.peruntukan_jk, jenis_isolasi: r.jenis_isolasi, beds: [],
      });
    }
    u.kamar.get(r.kamar_id).beds.push({
      id: r.id,
      kode: r.kode,
      status: r.status,
      alokasi_jkn: r.alokasi_jkn,
      kebersihan: r.status === 'DIBERSIHKAN' ? (r.kebersihan_status ?? 'MENUNGGU') : null,
      estimasi_pulang: r.estimasi_pulang,
      order_pulang_at: r.order_pulang_at,
      kunjungan_id: r.kunjungan_id,
      tahan: r.tahan_pengguna_id ? { pengguna_id: r.tahan_pengguna_id, nama: r.tahan_nama, sisa_detik: Number(r.tahan_sisa_detik) } : null,
      pasien: r.kunjungan_id
        ? { id: r.pasien_id, no_rm: r.no_rm, nama: r.pasien_nama, jenis_kelamin: r.jenis_kelamin, tanggal_lahir: r.tanggal_lahir, alergi: r.alergi }
        : null,
      no_registrasi: r.no_registrasi,
      dokter_nama: r.dokter_nama,
      penjamin_nama: r.penjamin_nama,
      waktu_masuk: r.waktu_mulai,
      los_hari: r.waktu_mulai ? Math.max(1, hitungMalam(r.waktu_mulai, new Date())) : null,
    });
    ringkasan.total += 1;
    ringkasan[r.status] = (ringkasan[r.status] ?? 0) + 1;
  }
  const data = [...units.values()].map((u) => ({ ...u, kamar: [...u.kamar.values()] }));
  return ok(res, { units: data, ringkasan, bor: ringkasan.total ? Math.round((ringkasan.TERISI / ringkasan.total) * 1000) / 10 : 0 });
});

rawatInapRouter.get('/bed-tersedia', requirePermission('rawat_inap.lihat', 'pendaftaran.lihat'), async (req, res) => {
  const where = ["tt.aktif = 1", "tt.status IN ('KOSONG','DIPESAN')", 'tt.kunjungan_id IS NULL', 'km.aktif = 1', 'km.deleted_at IS NULL'];
  const params = [];
  if (req.query.unit_id) {
    where.push('km.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  if (req.query.kelas_id) {
    where.push('km.kelas_id = ?');
    params.push(Number(req.query.kelas_id));
  }
  const rows = await query(
    `SELECT tt.id AS value, CONCAT(km.nama, ' — ', tt.kode, ' (', kl.nama, ')') AS label, tt.status, km.unit_id, u.nama AS unit_nama,
            km.kelas_id, kl.nama AS kelas_nama, km.tarif_harian, km.peruntukan_jk, km.is_isolasi, km.kris_status, tt.alokasi_jkn,
            (SELECT bp.pasien_id FROM bed_permintaan bp WHERE bp.tempat_tidur_id = tt.id AND bp.status = 'DIALOKASIKAN' LIMIT 1) AS dipesan_pasien_id,
            (SELECT bp.no_permintaan FROM bed_permintaan bp WHERE bp.tempat_tidur_id = tt.id AND bp.status = 'DIALOKASIKAN' LIMIT 1) AS dipesan_no,
            bt.pengguna_id AS ditahan_pengguna_id, bt.pengguna_nama AS ditahan_oleh
       FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN kelas kl ON kl.id = km.kelas_id JOIN unit u ON u.id = km.unit_id
       LEFT JOIN bed_tahan bt ON bt.tempat_tidur_id = tt.id AND bt.kedaluwarsa_at > NOW()
      WHERE ${where.join(' AND ')} ORDER BY u.nama, km.nama, tt.kode LIMIT 300`,
    params,
  );
  return ok(res, rows);
});

// -----------------------------------------------------------------------------
// KETERSEDIAAN REAL-TIME (dialog admisi / pindah bed / alokasi) — tanpa identitas pasien
// -----------------------------------------------------------------------------
const KOSONG_HITUNG = () => ({ total: 0, siap: 0, terisi: 0, kotor: 0, dibersihkan: 0, dipesan: 0, rusak: 0, ditahan: 0 });

rawatInapRouter.get(
  '/ketersediaan',
  requirePermission('rawat_inap.lihat', 'pendaftaran.lihat', 'bed.lihat', 'bed.permintaan'),
  validate({ query: z.object({ unit_id: zx.optId(), kelas_id: zx.optId() }) }),
  async (req, res) => {
    const where = ['tt.aktif = 1'];
    const params = [];
    if (req.validQuery.unit_id) {
      where.push('km.unit_id = ?');
      params.push(req.validQuery.unit_id);
    }
    if (req.validQuery.kelas_id) {
      where.push('km.kelas_id = ?');
      params.push(req.validQuery.kelas_id);
    }
    const rows = await query(
      `SELECT u.id AS unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis,
              km.id AS kamar_id, km.kode AS kamar_kode, km.nama AS kamar_nama, km.kelas_id, kl.nama AS kelas_nama, km.tarif_harian,
              km.is_isolasi, km.jenis_isolasi, km.peruntukan_jk, km.peruntukan_usia,
              tt.id, tt.kode, tt.status, tt.kunjungan_id, tt.alokasi_jkn, bk.status AS kebersihan, p.jenis_kelamin AS penghuni_jk,
              bp.pasien_id AS dipesan_pasien_id, bp.no_permintaan AS dipesan_no,
              bt.pengguna_id AS tahan_pengguna_id, bt.pengguna_nama AS tahan_nama, TIMESTAMPDIFF(SECOND, NOW(), bt.kedaluwarsa_at) AS tahan_sisa_detik
         FROM tempat_tidur tt
         JOIN kamar km ON km.id = tt.kamar_id AND km.aktif = 1 AND km.deleted_at IS NULL
         JOIN kelas kl ON kl.id = km.kelas_id
         JOIN unit u ON u.id = km.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis IN (${SQL_JENIS_RAWAT})
         LEFT JOIN bed_kebersihan bk ON bk.kunci_aktif = tt.id
         LEFT JOIN kunjungan k ON k.id = tt.kunjungan_id
         LEFT JOIN pasien p ON p.id = k.pasien_id
         LEFT JOIN bed_permintaan bp ON bp.tempat_tidur_id = tt.id AND bp.status = 'DIALOKASIKAN'
         LEFT JOIN bed_tahan bt ON bt.tempat_tidur_id = tt.id AND bt.kedaluwarsa_at > NOW()
        WHERE ${where.join(' AND ')}
        ORDER BY u.nama, km.nama, tt.kode
        LIMIT 1000`,
      params,
    );
    const units = new Map();
    const total = KOSONG_HITUNG();
    for (const r of rows) {
      if (!units.has(r.unit_id)) units.set(r.unit_id, { id: r.unit_id, nama: r.unit_nama, jenis: r.unit_jenis, ringkasan: KOSONG_HITUNG(), kamar: new Map() });
      const u = units.get(r.unit_id);
      if (!u.kamar.has(r.kamar_id)) {
        u.kamar.set(r.kamar_id, {
          id: r.kamar_id, kode: r.kamar_kode, nama: r.kamar_nama, kelas_id: r.kelas_id, kelas_nama: r.kelas_nama, tarif_harian: Number(r.tarif_harian),
          is_isolasi: Boolean(r.is_isolasi), jenis_isolasi: r.jenis_isolasi, peruntukan_jk: r.peruntukan_jk, peruntukan_usia: r.peruntukan_usia,
          terisi_l: 0, terisi_p: 0, ringkasan: KOSONG_HITUNG(), beds: [],
        });
      }
      const km = u.kamar.get(r.kamar_id);
      const tahan = r.tahan_pengguna_id ? { pengguna_id: Number(r.tahan_pengguna_id), nama: r.tahan_nama, sisa_detik: Math.max(0, Number(r.tahan_sisa_detik)) } : null;
      const terisi = r.status === 'TERISI' || Boolean(r.kunjungan_id);
      // Kategori tampilan: siap | terisi | kotor (menunggu dibersihkan) | dibersihkan (sedang) | dipesan | rusak.
      const kategori = terisi ? 'terisi' : r.status === 'KOSONG' ? 'siap' : r.status === 'DIPESAN' ? 'dipesan' : r.status === 'RUSAK' ? 'rusak' : r.kebersihan === 'PROSES' ? 'dibersihkan' : 'kotor';
      for (const h of [km.ringkasan, u.ringkasan, total]) {
        h.total += 1;
        h[kategori] += 1;
        if (tahan && !terisi) h.ditahan += 1;
      }
      if (terisi && r.penghuni_jk === 'L') km.terisi_l += 1;
      if (terisi && r.penghuni_jk === 'P') km.terisi_p += 1;
      km.beds.push({
        id: r.id, kode: r.kode, status: r.status, kategori, alokasi_jkn: Boolean(r.alokasi_jkn), kebersihan: r.kebersihan ?? null,
        dipesan_pasien_id: r.dipesan_pasien_id ?? null, dipesan_no: r.dipesan_no ?? null, tahan,
      });
    }
    const data = [...units.values()].map((u) => ({ ...u, kamar: [...u.kamar.values()] }));
    return ok(res, { units: data, ringkasan: total, tahan_menit: TAHAN_MENIT });
  },
);

/**
 * Tahan bed selama dipilih di dialog (± TAHAN_MENIT, diperpanjang dialog tiap ± 2 menit).
 * `tempat_tidur_id: null` → lepas tahanan milik token ini (dialog ditutup / ganti bed).
 * Satu token (= satu dialog) hanya menahan satu bed; bed yang ditahan petugas lain → 409.
 */
rawatInapRouter.post(
  '/bed-tahan',
  requirePermission('rawat_inap.kelola_bed', 'pendaftaran.tambah', 'bed.permintaan'),
  validate({
    body: z.object({
      tempat_tidur_id: zx.optId(),
      token: z.string().trim().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Token tidak valid'),
      konteks: z.enum(['ADMISI', 'PINDAH', 'ALOKASI']).default('ADMISI'),
    }),
  }),
  async (req, res) => {
    const { tempat_tidur_id: bedId, token, konteks } = req.body;
    // Lepas tahanan lain milik dialog ini (ganti pilihan bed / dialog ditutup) — di luar transaksi utama
    // agar urutan penguncian sederhana (tidak menahan dua baris bed sekaligus).
    const lama = await query('SELECT tempat_tidur_id FROM bed_tahan WHERE token = ? AND pengguna_id = ? AND tempat_tidur_id <> ?', [token, req.user.id, bedId ?? 0]);
    if (lama.length) {
      await query('DELETE FROM bed_tahan WHERE token = ? AND pengguna_id = ? AND tempat_tidur_id <> ?', [token, req.user.id, bedId ?? 0]);
      for (const l of lama) notifyTahan({ tempat_tidur_id: l.tempat_tidur_id, ditahan: false });
    }
    // Bersih-bersih tahanan yang sudah lama kedaluwarsa (murah — indeks kedaluwarsa_at).
    await query('DELETE FROM bed_tahan WHERE kedaluwarsa_at < NOW() - INTERVAL 1 HOUR');
    if (!bedId) return ok(res, { tempat_tidur_id: null });

    const hasil = await transaction(async (conn) => {
      // Kunci baris bed DULU (sebelum pembacaan biasa) → serial dengan admisi/pindah/tahan lain.
      const bed = await queryOne(
        `SELECT tt.id, tt.kode, tt.status, tt.kunjungan_id, tt.aktif, km.nama AS kamar_nama, km.unit_id
           FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.id = ? FOR UPDATE`,
        [bedId],
        conn,
      );
      if (!bed || !bed.aktif) throw NotFound('Tempat tidur');
      if (bed.kunjungan_id || !['KOSONG', 'DIPESAN'].includes(bed.status)) {
        throw Conflict(`Bed ${bed.kamar_nama} — ${bed.kode} sudah tidak tersedia (status: ${bed.status}). Pilih bed lain.`);
      }
      await cekTahanBed(conn, bed.id, req.user.id);
      await query(
        `INSERT INTO bed_tahan (tempat_tidur_id, pengguna_id, pengguna_nama, token, konteks, ditahan_at, kedaluwarsa_at)
         VALUES (?, ?, ?, ?, ?, NOW(), NOW() + INTERVAL ${TAHAN_MENIT} MINUTE)
         ON DUPLICATE KEY UPDATE ditahan_at = IF(token = VALUES(token), ditahan_at, NOW()), -- dievaluasi kiri→kanan: sebelum token diganti
           pengguna_id = VALUES(pengguna_id), pengguna_nama = VALUES(pengguna_nama), token = VALUES(token),
           konteks = VALUES(konteks), kedaluwarsa_at = VALUES(kedaluwarsa_at)`,
        [bed.id, req.user.id, req.user.nama ?? null, token, konteks],
        conn,
      );
      const t = await queryOne('SELECT TIMESTAMPDIFF(SECOND, NOW(), kedaluwarsa_at) AS sisa FROM bed_tahan WHERE tempat_tidur_id = ?', [bed.id], conn);
      return { tempat_tidur_id: bed.id, unit_id: bed.unit_id, sisa_detik: Number(t?.sisa ?? TAHAN_MENIT * 60) };
    });
    notifyTahan({ tempat_tidur_id: hasil.tempat_tidur_id, ditahan: true, oleh: req.user.nama ?? null });
    return ok(res, { tempat_tidur_id: hasil.tempat_tidur_id, sisa_detik: hasil.sisa_detik, tahan_menit: TAHAN_MENIT });
  },
);

rawatInapRouter.get('/pasien', requirePermission('rawat_inap.lihat'), async (req, res) => {
  const where = ["k.jenis = 'RI'", `k.status IN ${AKTIF}`];
  const params = [];
  if (req.query.unit_id) {
    where.push('k.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  if (req.query.dokter_id) {
    where.push('k.dokter_id = ?');
    params.push(Number(req.query.dokter_id));
  }
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_registrasi LIKE ?)');
    const q = likeParam(req.query.q.trim().slice(0, 60));
    params.push(q, q, q);
  }
  const rows = await query(
    `SELECT k.id, k.no_registrasi, k.status, k.waktu_mulai, k.waktu_daftar, k.unit_id, k.dokter_id, k.kelas_id, k.tempat_tidur_id,
            p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            u.nama AS unit_nama, kl.nama AS kelas_nama, CONCAT(km.nama, ' — ', tt.kode) AS bed_nama,
            ${NAMA_NAKES_SQL('d')} AS dokter_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
            -- Biaya berjalan & saldo deposit / uang muka (billing/deposit.service.js) untuk pemantauan RI.
            (SELECT tg.total - tg.diskon - tg.ditanggung - tg.dibayar FROM tagihan tg WHERE tg.kunjungan_id = k.id) AS tagihan_sisa,
            (SELECT COALESCE(SUM(CASE WHEN dp.jenis = 'TERIMA' AND dp.status = 'SAH' THEN dp.jumlah
                                      WHEN dp.jenis = 'PAKAI' AND dp.status = 'SAH' THEN -dp.jumlah
                                      WHEN dp.jenis = 'REFUND' AND dp.status IN ('SAH','MENUNGGU') THEN -dp.jumlah ELSE 0 END), 0)
               FROM deposit_pasien dp WHERE dp.pasien_id = k.pasien_id) AS deposit_saldo
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN kelas kl ON kl.id = k.kelas_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
      WHERE ${where.join(' AND ')}
      ORDER BY u.nama, km.nama, tt.kode LIMIT 500`,
    params,
  );
  return ok(res, rows.map((r) => ({ ...r, los_hari: Math.max(1, hitungMalam(r.waktu_mulai ?? r.waktu_daftar, new Date())) })));
});

// -----------------------------------------------------------------------------
// ADMISI
// -----------------------------------------------------------------------------
const admitSchema = z
  .object({
    pasien_id: zx.optId(),
    kunjungan_asal_id: zx.optId(),
    unit_id: zx.optId(),
    tempat_tidur_id: zx.id('Tempat tidur wajib dipilih'),
    dokter_id: zx.id('DPJP wajib dipilih'),
    penjamin_id: zx.optId(),
    kelas_hak_id: zx.optId(),
    cara_masuk: zx.optStr(40),
    keluhan_utama: zx.optStr(500),
    no_kartu: zx.optStr(30),
    no_sep: z.preprocess(normalNoSep, zx.optStr(30)),
    catatan: zx.optStr(500),
    // Permintaan bed / daftar tunggu yang dipenuhi admisi ini (modul bed, P2-03). Kosong → permintaan aktif pasien dicari otomatis.
    permintaan_bed_id: zx.optId(),
  })
  .refine((d) => d.pasien_id || d.kunjungan_asal_id, { path: ['pasien_id'], message: 'Pilih pasien atau kunjungan asal' })
  // Indikasi rawat inap wajib tercatat sejak admisi (Permenkes 24/2022 — ringkasan pulang memuat alasan/indikasi rawat).
  .refine((d) => d.keluhan_utama, { path: ['keluhan_utama'], message: 'Indikasi rawat inap / diagnosis masuk wajib diisi' });

/**
 * Kunci bed & pastikan bisa ditempati. WAJIB jadi penguncian PERTAMA di transaksi admisi/pindah:
 * dua petugas yang memilih bed sama diserialkan di baris ini; yang kedua membaca status terbaru
 * (TERISI) dan ditolak 409. Bed yang sedang DITAHAN petugas lain (dialog terbuka) juga ditolak.
 */
async function lockBedForAdmit(conn, bedId, userId) {
  const bed = await queryOne(
    `SELECT tt.id, tt.status, tt.aktif, tt.kode, tt.kunjungan_id, km.id AS kamar_id, km.unit_id, km.kelas_id, km.tarif_harian, km.nama AS kamar_nama
       FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id
      WHERE tt.id = ? AND km.aktif = 1 AND km.deleted_at IS NULL FOR UPDATE`,
    [bedId],
    conn,
  );
  if (!bed || !bed.aktif) throw NotFound('Tempat tidur');
  if (bed.kunjungan_id || !['KOSONG', 'DIPESAN'].includes(bed.status)) {
    const sebab = bed.kunjungan_id || bed.status === 'TERISI' ? 'baru saja ditempati pasien lain' : `berstatus ${bed.status}`;
    throw Object.assign(Conflict(`Bed ${bed.kamar_nama} — ${bed.kode} tidak tersedia (${sebab}). Pilih bed lain.`), {
      code: 'BED_TIDAK_TERSEDIA',
      details: { tempat_tidur_id: 'Bed sudah tidak tersedia' },
    });
  }
  await cekTahanBed(conn, bed.id, userId);
  return bed;
}

/**
 * Tempati bed secara atomik: UPDATE bersyarat (masih KOSONG/DIPESAN & tanpa penghuni). Jaring pengaman
 * bila suatu jalur lupa mengunci baris — 0 baris berubah = kalah balapan → 409, transaksi dibatalkan.
 */
async function tempatiBed(conn, bed, kunjunganId) {
  const r = await query(
    "UPDATE tempat_tidur SET status = 'TERISI', kunjungan_id = ? WHERE id = ? AND kunjungan_id IS NULL AND status IN ('KOSONG','DIPESAN')",
    [kunjunganId, bed.id],
    conn,
  );
  if (r.affectedRows !== 1) throw Conflict(`Bed ${bed.kamar_nama} — ${bed.kode} baru saja ditempati pasien lain. Muat ulang daftar bed lalu pilih bed lain.`);
  await lepasTahanBed(conn, bed.id);
}

/** Pelanggaran UNIQUE jaring pengaman bed (migrasi 814) → 409 yang jelas, bukan "Data sudah ada". */
function bentrokBed(err) {
  if (err?.code === 'ER_DUP_ENTRY' && /uq_tt_kunjungan|uq_kbed_bed_terbuka/.test(String(err.sqlMessage ?? ''))) {
    return Conflict('Bed baru saja ditempati pasien lain (atau pasien sudah menempati bed). Muat ulang daftar bed lalu coba lagi.');
  }
  return err;
}

rawatInapRouter.post('/admit', requirePermission('rawat_inap.kelola_bed', 'pendaftaran.tambah'), validate({ body: admitSchema }), async (req, res) => {
  const b = req.body;
  // Penjamin BPJS: kolom No. kartu boleh berisi NIK (16 digit) atau No. kartu berpemisah → No. kartu 13 digit.
  // Dikerjakan SEBELUM transaksi karena bisa memanggil VClaim.
  if (b.no_kartu) {
    const asal0 = b.kunjungan_asal_id ? await queryOne('SELECT pasien_id, penjamin_id FROM kunjungan WHERE id = ?', [b.kunjungan_asal_id]) : null;
    const pid0 = asal0?.pasien_id ?? b.pasien_id ?? null;
    const pas0 = pid0 ? await queryOne('SELECT penjamin_id FROM pasien WHERE id = ?', [pid0]) : null;
    await normalisasiNoKartuJaminan(b, { penjaminId: b.penjamin_id ?? asal0?.penjamin_id ?? pas0?.penjamin_id ?? null, pasienId: pid0, penggunaId: req.user.id });
  }

  const result = await transaction(async (conn) => {
    const bed = await lockBedForAdmit(conn, b.tempat_tidur_id, req.user.id);
    if (b.unit_id && Number(b.unit_id) !== Number(bed.unit_id)) throw ValidationError({ tempat_tidur_id: 'Bed tidak berada di ruang yang dipilih' });

    // ---- Kunjungan asal (IGD / RJ) ----
    let asal = null;
    let pasienId = b.pasien_id ?? null;
    if (b.kunjungan_asal_id) {
      asal = await queryOne('SELECT * FROM kunjungan WHERE id = ? FOR UPDATE', [b.kunjungan_asal_id], conn);
      if (!asal) throw NotFound('Kunjungan asal');
      if (asal.jenis === 'RI') throw Conflict('Kunjungan asal sudah rawat inap — gunakan fitur pindah bed');
      if (asal.status === 'BATAL') throw Conflict('Kunjungan asal sudah dibatalkan');
      await assertAksesKunjungan(req.user, asal, { aksi: 'TULIS', req, sumber: 'admisi RI' });
      if (pasienId && Number(pasienId) !== Number(asal.pasien_id)) throw ValidationError({ pasien_id: 'Pasien tidak sesuai kunjungan asal' });
      pasienId = asal.pasien_id;
    }

    const pasien = await queryOne('SELECT id, is_meninggal, penjamin_id, no_bpjs FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasienId], conn);
    if (!pasien) throw NotFound('Pasien');
    if (pasien.is_meninggal) throw Conflict('Pasien tercatat meninggal');
    // FOR SHARE = baca data TERBARU (bukan snapshot transaksi): dua admisi pasien yang sama dari kunjungan
    // asal berbeda (IGD & RJ) yang bersamaan tidak sama-sama lolos.
    const aktifRI = await queryOne(`SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND jenis = 'RI' AND status IN ${AKTIF} LIMIT 1 FOR SHARE`, [pasienId], conn);
    if (aktifRI) throw Conflict(`Pasien masih dirawat inap (${aktifRI.no_registrasi})`);

    const penjaminId = b.penjamin_id ?? asal?.penjamin_id ?? pasien.penjamin_id;
    if (!penjaminId) throw ValidationError({ penjamin_id: 'Penjamin wajib dipilih' });
    const penjamin = await queryOne('SELECT jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [penjaminId], conn);
    if (!penjamin) throw ValidationError({ penjamin_id: 'Penjamin tidak ditemukan / tidak aktif' });

    // No. kartu & SEP: aturan yang sama dengan pendaftaran RJ/IGD dan "Ubah penjamin / SEP".
    let noKartu = b.no_kartu ?? asal?.no_kartu ?? pasien.no_bpjs ?? null;
    if (penjamin.jenis === 'BPJS') {
      noKartu = b.no_kartu ?? (/^\d{13}$/.test(String(asal?.no_kartu ?? '')) ? asal.no_kartu : null) ?? pasien.no_bpjs ?? null;
      if (!noKartu) throw ValidationError({ no_kartu: 'No. kartu BPJS wajib diisi untuk penjamin BPJS (atau isi NIK 16 digit)' });
      if (!/^\d{13}$/.test(String(noKartu))) throw ValidationError({ no_kartu: 'No. kartu BPJS harus 13 digit (atau isi NIK 16 digit untuk dicarikan No. kartunya)' });
    } else if (b.no_sep) {
      throw ValidationError({ no_sep: 'No. SEP hanya untuk penjamin BPJS' });
    }
    if (b.no_sep) await validasiNoSep(conn, { noSep: b.no_sep, kunjunganId: 0, pasienId, noKartu });

    const waktu = now();
    const noReg = await nextNoRegistrasi(conn, 'RI');
    const r = await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, kelas_id, kelas_hak_id, tempat_tidur_id,
                              kunjungan_asal_id, status, cara_masuk, no_kartu, no_sep, keluhan_utama, waktu_daftar, waktu_mulai, catatan, created_by)
       VALUES (?, ?, 'RI', ?, ?, ?, ?, ?, ?, ?, 'DILAYANI', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [noReg, pasienId, bed.unit_id, b.dokter_id, penjaminId, bed.kelas_id, b.kelas_hak_id ?? null, bed.id, asal?.id ?? null,
        b.cara_masuk ?? (asal ? 'RUJUKAN_INTERNAL' : 'DATANG_SENDIRI'), noKartu,
        b.no_sep ?? null, b.keluhan_utama ?? asal?.keluhan_utama ?? null, waktu, waktu, b.catatan ?? null, req.user.id],
      conn,
    );
    const kid = r.insertId;
    // Daftar tunggu bed: bed pesanan pasien lain ditolak; permintaan pasien ini ditandai SELESAI.
    const permintaan = await tautkanAdmisi(conn, { bedId: bed.id, pasienId, kunjunganId: kid, permintaanId: b.permintaan_bed_id ?? null, waktu });

    await query(
      'INSERT INTO kunjungan_bed (kunjungan_id, tempat_tidur_id, kelas_id, tarif_harian, masuk_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [kid, bed.id, bed.kelas_id, bed.tarif_harian, waktu, req.user.id],
      conn,
    );
    await tempatiBed(conn, bed, kid);

    // Tutup kunjungan asal dengan cara pulang "Dirawat Inap".
    let asalDitutup = false;
    let antreanAsal = [];
    if (asal && asal.status !== 'SELESAI') {
      let status = asal.status;
      // Booking yang belum check-in (TERDAFTAR) → MENUNGGU → DILAYANI → SELESAI.
      if (status === 'TERDAFTAR') {
        assertTransition(status, 'MENUNGGU');
        status = 'MENUNGGU';
      }
      if (status !== 'DILAYANI') {
        assertTransition(status, 'DILAYANI');
        status = 'DILAYANI';
      }
      assertTransition(status, 'SELESAI');
      await query(
        "UPDATE kunjungan SET status = 'SELESAI', cara_pulang = 'DIRAWAT', waktu_mulai = COALESCE(waktu_mulai, ?), waktu_selesai = ? WHERE id = ?",
        [waktu, waktu, asal.id],
        conn,
      );
      // Antrean poli kunjungan asal ikut selesai (seperti alur pulang biasa) + TaskID 5 BPJS untuk RJ.
      antreanAsal = (await query("SELECT id FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status NOT IN ('SELESAI','BATAL')", [asal.id], conn)).map((a) => a.id);
      if (antreanAsal.length) await query("UPDATE antrean SET status = 'SELESAI', selesai_at = ? WHERE id IN (?)", [waktu, antreanAsal], conn);
      if (asal.jenis === 'RJ') await catatWaktu(conn, { kunjunganId: asal.id, taskId: 5, waktu: new Date(waktu.replace(' ', 'T')) });
      asalDitutup = true;
    }

    // Biaya administrasi rawat inap (kode layanan dari Pengaturan → Sistem).
    const sistem = await getSetting('sistem');
    if (sistem.layanan_admin_ri) {
      const lay = await queryOne('SELECT id FROM layanan WHERE kode = ? AND aktif = 1 AND deleted_at IS NULL', [sistem.layanan_admin_ri], conn);
      if (lay) {
        const t = await getTarif(lay.id, bed.kelas_id, waktu.slice(0, 10), conn);
        await addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', refTipe: 'admin_kunjungan', refId: kid, deskripsi: t.nama, unitId: bed.unit_id, qty: 1, harga: t.tarif, waktu });
      }
    }
    return { kid, noReg, unitId: bed.unit_id, unitDilepas: permintaan.unitDilepas, asalUnit: asal?.unit_id, asalId: asalDitutup ? asal.id : null, asalJenis: asal?.jenis, antreanAsal };
  }).catch((e) => {
    throw bentrokBed(e);
  });

  notifyBed([result.unitId, result.unitDilepas]);
  // Event SETELAH commit: kunjungan RI baru, dan kunjungan asal (IGD/RJ) selesai → SATUSEHAT
  // Encounter asal ditutup, surveilans & notifikasi berjalan seperti pulang biasa.
  emitEvent('kunjungan.dibuat', { kunjunganId: result.kid, jenis: 'RI' });
  if (result.asalId) emitEvent('kunjungan.selesai', { kunjunganId: result.asalId, jenis: result.asalJenis });
  for (const aid of result.antreanAsal) broadcast(await getAntrean(aid));
  await audit(req, { aksi: 'CREATE', entitas: 'kunjungan', entitasId: result.kid, data: { admisi_ri: true, no_registrasi: result.noReg, ...b } });
  return created(res, await queryOne('SELECT * FROM kunjungan WHERE id = ?', [result.kid]));
});

// -----------------------------------------------------------------------------
// PINDAH BED
// -----------------------------------------------------------------------------
rawatInapRouter.post(
  '/:kid/pindah-bed',
  requirePermission('rawat_inap.kelola_bed'),
  validate({ body: z.object({ tempat_tidur_id: zx.id('Bed tujuan wajib dipilih'), alasan: zx.str(255, 'Alasan pindah wajib diisi') }) }),
  async (req, res) => {
    const kid = paramId(req, 'kid');
    const { tempat_tidur_id, alasan } = req.body;

    const units = await transaction(async (conn) => {
      const k = await queryOne('SELECT * FROM kunjungan WHERE id = ? FOR UPDATE', [kid], conn);
      if (!k) throw NotFound('Kunjungan');
      if (k.jenis !== 'RI' || !['DILAYANI', 'MENUNGGU'].includes(k.status)) throw Conflict('Hanya pasien rawat inap yang masih dirawat yang dapat pindah bed');
      if (Number(k.tempat_tidur_id) === Number(tempat_tidur_id)) throw Conflict('Bed tujuan sama dengan bed saat ini');

      const target = await lockBedForAdmit(conn, tempat_tidur_id, req.user.id);
      const waktu = now();
      // Bed DIPESAN untuk pasien lain tidak boleh dipakai pindah; permintaan "pindah ruang" milik pasien ini → SELESAI.
      const permintaan = await tautkanAdmisi(conn, { bedId: target.id, pasienId: k.pasien_id, kunjunganId: kid, waktu });

      await query('UPDATE kunjungan_bed SET keluar_at = ?, alasan_pindah = ? WHERE kunjungan_id = ? AND keluar_at IS NULL', [waktu, alasan, kid], conn);
      await query(
        'INSERT INTO kunjungan_bed (kunjungan_id, tempat_tidur_id, kelas_id, tarif_harian, masuk_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        [kid, target.id, target.kelas_id, target.tarif_harian, waktu, req.user.id],
        conn,
      );
      await query("UPDATE tempat_tidur SET status = 'DIBERSIHKAN', kunjungan_id = NULL WHERE kunjungan_id = ? AND id <> ?", [kid, target.id], conn);
      await tempatiBed(conn, target, kid);
      await query('UPDATE kunjungan SET tempat_tidur_id = ?, kelas_id = ?, unit_id = ? WHERE id = ?', [target.id, target.kelas_id, target.unit_id, kid], conn);
      // Hitung biaya segmen yang baru ditutup (dan estimasi segmen baru).
      await chargeRoom(conn, kid, waktu);
      return [k.unit_id, target.unit_id, permintaan.unitDilepas];
    }).catch((e) => {
      throw bentrokBed(e);
    });

    notifyBed(units);
    await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: kid, data: { pindah_bed: tempat_tidur_id, alasan } });
    return ok(res, await queryOne('SELECT * FROM kunjungan WHERE id = ?', [kid]));
  },
);

rawatInapRouter.post('/:kid/hitung-kamar', requirePermission('rawat_inap.lihat', 'kasir.lihat'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const biaya = await transaction(async (conn) => {
    const k = await queryOne('SELECT jenis, status FROM kunjungan WHERE id = ? FOR UPDATE', [kid], conn);
    if (!k) throw NotFound('Kunjungan');
    if (k.jenis !== 'RI') throw Conflict('Bukan kunjungan rawat inap');
    if (k.status === 'SELESAI' || k.status === 'BATAL') throw Conflict('Kunjungan sudah selesai; biaya kamar sudah final');
    return chargeRoom(conn, kid, now());
  });
  return ok(res, biaya);
});

// -----------------------------------------------------------------------------
// STATUS BED
// -----------------------------------------------------------------------------
rawatInapRouter.patch(
  '/bed/:id/status',
  requirePermission('rawat_inap.kelola_bed'),
  validate({ body: z.object({ status: z.enum(['KOSONG', 'DIBERSIHKAN', 'RUSAK', 'DIPESAN'], { error: 'Status tidak valid' }) }) }),
  async (req, res) => {
    const id = paramId(req);
    const unitId = await transaction(async (conn) => {
      const bed = await queryOne('SELECT tt.*, km.unit_id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.id = ? FOR UPDATE', [id], conn);
      if (!bed) throw NotFound('Tempat tidur');
      if (bed.status === 'TERISI' || bed.kunjungan_id) throw Conflict('Bed sedang terisi pasien. Pulangkan atau pindahkan pasien terlebih dahulu.');
      await query('UPDATE tempat_tidur SET status = ? WHERE id = ?', [req.body.status, id], conn);
      return bed.unit_id;
    });
    notifyBed([unitId]);
    await audit(req, { aksi: 'UPDATE', entitas: 'tempat_tidur', entitasId: id, data: req.body });
    return ok(res, { id, status: req.body.status });
  },
);
