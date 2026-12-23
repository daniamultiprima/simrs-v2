/**
 * K3RS — KECELAKAAN KERJA, TERTUSUK JARUM / PAJANAN + PEP, PENYAKIT AKIBAT KERJA  (/api/v1/mfk/k3)
 * Dasar: Permenkes 66/2016 tentang K3RS (Ps. 23 pencatatan & pelaporan bulanan/tahunan; lampiran
 * pelayanan kesehatan kerja: KAK, PAK, penanganan pasca pemajanan).
 *
 *   GET    /k3?jenis=&status=&dari=&sampai=&q=&page=   (lapor saja → hanya laporan sendiri)
 *   GET    /k3/:id                                     detail (+ jadwal PEP bila k3rs.kelola)
 *   POST   /k3                                         lapor insiden (k3rs.lapor)
 *   PATCH  /k3/:id                                     investigasi, pajanan & PEP, PAK, BPJS TK (k3rs.kelola)
 *   POST   /k3/:id/status { status }                   DILAPORKAN → INVESTIGASI → TINDAK_LANJUT → SELESAI
 *   POST   /k3/:id/pep-jadwal                          buat jadwal tindak lanjut pasca pajanan
 *   PATCH  /k3/pep/:jadwalId                           catat realisasi tindak lanjut
 *   GET    /k3/pep-jatuh-tempo?hari=14                 tindak lanjut PEP terlambat / ≤ N hari
 *   GET    /k3/laporan-bulanan?periode=YYYY-MM         Formulir 1 Permenkes 66/2016 (otomatis + isian manual)
 *   PUT    /k3/laporan-bulanan/:periode                simpan butir isian manual
 *   GET    /k3/pegawai-opsi?q=                         pilihan pegawai (k3rs.lihat/kelola)
 *
 * KERAHASIAAN: status HIV/HBV/HCV sumber, data PEP & diagnosis PAK hanya untuk k3rs.kelola.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import { JENIS_PAJANAN, LABEL_JENIS_K3, jadwalPep, jedaPep } from './mfk.rules.js';

export const k3Router = Router();

const boleh = (req, kode) => hasPermission(req.user.izin, kode);
const bolehKelola = (req) => boleh(req, 'k3rs.kelola');
const bolehLihatSemua = (req) => boleh(req, 'k3rs.lihat') || bolehKelola(req);
const LAPOR = requirePermission('k3rs.lapor', 'k3rs.lihat', 'k3rs.kelola');
const KELOLA = requirePermission('k3rs.kelola');

const RAHASIA = ['sumber_pasien_id', 'sumber_pasien_nama', 'sumber_no_rm', 'sumber_hiv', 'sumber_hbv', 'sumber_hcv', 'status_vaksin_hb', 'pep_keputusan', 'pep_mulai_at', 'pep_regimen', 'pep_alasan', 'pak_diagnosis', 'pak_icd10', 'jeda_pep'];
/** Buang data pajanan/PEP/PAK bagi yang bukan tim K3RS. */
function saring(row, req) {
  const out = { ...row, jeda_pep: jedaPep(row.waktu_kejadian, row.pep_mulai_at) };
  if (!bolehKelola(req)) for (const k of RAHASIA) delete out[k];
  return out;
}

const SELECT = `SELECT i.*, u.nama AS unit_nama, pl.nama AS pelapor_nama, pg.nip AS pegawai_nip,
       sp.nama AS sumber_pasien_nama, sp.no_rm AS sumber_no_rm
  FROM k3_insiden i LEFT JOIN unit u ON u.id = i.unit_id LEFT JOIN pengguna pl ON pl.id = i.pelapor_id
  LEFT JOIN sdm_pegawai pg ON pg.id = i.pegawai_id LEFT JOIN pasien sp ON sp.id = i.sumber_pasien_id`;

async function ambil(req, id) {
  const row = await queryOne(`${SELECT} WHERE i.id = ?`, [id]);
  if (!row) throw NotFound('Laporan K3');
  // Pelapor biasa hanya boleh membuka laporannya sendiri.
  if (!bolehLihatSemua(req) && Number(row.pelapor_id) !== Number(req.user.id)) throw Forbidden('Anda hanya dapat melihat laporan K3 yang Anda buat');
  return row;
}

// ---- Daftar ------------------------------------------------------------------------
k3Router.get(
  '/k3',
  LAPOR,
  validate({
    query: z.object({
      jenis: z.enum(Object.keys(LABEL_JENIS_K3)).optional(),
      status: z.enum(['DILAPORKAN', 'INVESTIGASI', 'TINDAK_LANJUT', 'SELESAI']).optional(),
      dari: zx.optDate(),
      sampai: zx.optDate(),
      q: z.string().trim().max(60).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    if (!bolehLihatSemua(req)) {
      where.push('i.pelapor_id = ?');
      params.push(req.user.id);
    }
    if (q.jenis) {
      where.push('i.jenis = ?');
      params.push(q.jenis);
    }
    if (q.status) {
      where.push('i.status = ?');
      params.push(q.status);
    }
    if (q.dari) {
      where.push('i.waktu_kejadian >= ?');
      params.push(`${q.dari} 00:00:00`);
    }
    if (q.sampai) {
      where.push('i.waktu_kejadian <= ?');
      params.push(`${q.sampai} 23:59:59`);
    }
    if (q.q) {
      where.push('(i.no_laporan LIKE ? OR i.korban_nama LIKE ?)');
      params.push(likeParam(q.q), likeParam(q.q));
    }
    const w = where.join(' AND ');
    const [rows, total] = await Promise.all([
      query(`${SELECT} WHERE ${w} ORDER BY i.waktu_kejadian DESC, i.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM k3_insiden i WHERE ${w}`, params),
    ]);
    return ok(res, rows.map((r) => saring(r, req)), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

k3Router.get('/k3/pep-jatuh-tempo', KELOLA, validate({ query: z.object({ hari: z.coerce.number().int().min(0).max(90).default(14) }) }), async (req, res) => {
  const rows = await query(
    `SELECT j.*, i.no_laporan, i.korban_nama, i.jenis AS jenis_insiden, i.waktu_kejadian, DATEDIFF(j.tanggal_rencana, CURDATE()) AS sisa_hari
       FROM k3_pep_jadwal j JOIN k3_insiden i ON i.id = j.insiden_id
      WHERE j.status = 'TERJADWAL' AND j.tanggal_rencana <= CURDATE() + INTERVAL ? DAY
      ORDER BY j.tanggal_rencana, j.id`,
    [req.validQuery.hari],
  );
  return ok(res, rows.map((r) => ({ ...r, sisa_hari: Number(r.sisa_hari) })));
});

k3Router.get('/k3/pegawai-opsi', requirePermission('k3rs.lihat', 'k3rs.kelola'), async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const rows = await query(
    `SELECT p.id AS value, CONCAT(p.nama, ' — ', p.nip) AS label, p.nama, p.nip, p.unit_id
       FROM sdm_pegawai p WHERE p.deleted_at IS NULL AND p.aktif = 1 ${q ? 'AND (p.nama LIKE ? OR p.nip LIKE ?)' : ''} ORDER BY p.nama LIMIT 50`,
    q ? [likeParam(q), likeParam(q)] : [],
  );
  return ok(res, rows);
});

// ---- Laporan bulanan (Formulir 1) -------------------------------------------------
const periodeRe = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Jumlah orang/kasus/hari: bilangan bulat ≥ 0 dengan pesan Indonesia per kolom. */
const cacah = (max, satuan = '') => z.number().int('Harus bilangan bulat').min(0, 'Tidak boleh negatif').max(max, `Maksimal ${max.toLocaleString('id-ID')}${satuan}`);
const isianSchema = z
  .object({
    sdm_sakit: zx.optNum(cacah(100_000)),
    kasus_penyakit_umum: zx.optNum(cacah(100_000)),
    penyakit_umum_terbanyak: z
      .array(z.object({ nama: zx.str(150, 'Nama penyakit wajib diisi'), jumlah: zx.num(z.number().int('Harus bilangan bulat').min(1, 'Jumlah kasus minimal 1').max(100_000), 'Jumlah kasus wajib diisi') }))
      .max(5, 'Maksimal 5 penyakit')
      .default([]),
    sdm_absen_sakit: zx.optNum(cacah(100_000)),
    hari_absen_sakit: zx.optNum(cacah(1_000_000, ' hari')),
    catatan: zx.optStr(1000),
  })
  .superRefine((b, ctx) => {
    // Konsistensi antar-butir Formulir 1 (hanya bila kedua angka diisi).
    const ada = (v) => v !== null && v !== undefined;
    if (ada(b.sdm_absen_sakit) && ada(b.sdm_sakit) && b.sdm_absen_sakit > b.sdm_sakit) ctx.addIssue({ code: 'custom', path: ['sdm_absen_sakit'], message: 'Tidak boleh melebihi jumlah SDM yang sakit (butir 2)' });
    if (ada(b.hari_absen_sakit) && ada(b.sdm_absen_sakit)) {
      if (b.sdm_absen_sakit > 0 && b.hari_absen_sakit < b.sdm_absen_sakit) ctx.addIssue({ code: 'custom', path: ['hari_absen_sakit'], message: 'Minimal 1 hari per SDM yang absen (butir 10)' });
      if (b.sdm_absen_sakit === 0 && b.hari_absen_sakit > 0) ctx.addIssue({ code: 'custom', path: ['hari_absen_sakit'], message: 'Isi dulu jumlah SDM absen karena sakit (butir 10)' });
      if (b.hari_absen_sakit > b.sdm_absen_sakit * 31) ctx.addIssue({ code: 'custom', path: ['hari_absen_sakit'], message: 'Melebihi 31 hari per SDM yang absen dalam sebulan' });
    }
    const namaSama = new Set();
    b.penyakit_umum_terbanyak.forEach((p, i) => {
      const k = p.nama.toLowerCase();
      if (namaSama.has(k)) ctx.addIssue({ code: 'custom', path: ['penyakit_umum_terbanyak', i, 'nama'], message: 'Nama penyakit ganda' });
      namaSama.add(k);
      if (ada(b.kasus_penyakit_umum) && p.jumlah > b.kasus_penyakit_umum) ctx.addIssue({ code: 'custom', path: ['penyakit_umum_terbanyak', i, 'jumlah'], message: 'Melebihi jumlah kasus penyakit umum (butir 3)' });
    });
  });

async function laporanBulanan(periode) {
  const dari = `${periode}-01 00:00:00`;
  const [th, bl] = periode.split('-').map(Number);
  const akhir = new Date(th, bl, 0).getDate();
  const sampai = `${periode}-${String(akhir).padStart(2, '0')} 23:59:59`;
  const [sdm, ins, pakTop, kakTop, isian] = await Promise.all([
    queryOne("SELECT SUM(status_kepegawaian = 'TETAP') AS tetap, SUM(status_kepegawaian <> 'TETAP') AS tidak_tetap FROM sdm_pegawai WHERE deleted_at IS NULL AND aktif = 1"),
    queryOne(
      `SELECT SUM(jenis <> 'PENYAKIT_AKIBAT_KERJA') AS kecelakaan_lingkungan_rs,
              SUM(jenis IN ('TERTUSUK_JARUM','PAJANAN_CAIRAN_TUBUH','KECELAKAAN_KERJA') AND korban_jenis = 'SDM') AS kak_sdm,
              SUM(jenis = 'PENYAKIT_AKIBAT_KERJA' AND korban_jenis = 'SDM') AS pak_sdm,
              SUM(jenis = 'TERTUSUK_JARUM') AS tertusuk_jarum,
              SUM(jenis = 'PAJANAN_CAIRAN_TUBUH') AS pajanan,
              COUNT(DISTINCT IF(hari_hilang > 0 AND korban_jenis = 'SDM', COALESCE(pegawai_id, CONCAT('n:', korban_nama)), NULL)) AS sdm_absen_insiden,
              COALESCE(SUM(IF(korban_jenis = 'SDM', hari_hilang, 0)), 0) AS hari_absen_insiden
         FROM k3_insiden WHERE waktu_kejadian BETWEEN ? AND ?`,
      [dari, sampai],
    ),
    query(
      `SELECT COALESCE(NULLIF(pak_diagnosis, ''), 'Belum didiagnosis') AS nama, COUNT(*) AS jumlah FROM k3_insiden
        WHERE jenis = 'PENYAKIT_AKIBAT_KERJA' AND korban_jenis = 'SDM' AND waktu_kejadian BETWEEN ? AND ? GROUP BY nama ORDER BY jumlah DESC LIMIT 5`,
      [dari, sampai],
    ),
    query(
      `SELECT jenis, COALESCE(NULLIF(sub_jenis, ''), '') AS sub_jenis, COUNT(*) AS jumlah FROM k3_insiden
        WHERE jenis IN ('TERTUSUK_JARUM','PAJANAN_CAIRAN_TUBUH','KECELAKAAN_KERJA') AND korban_jenis = 'SDM' AND waktu_kejadian BETWEEN ? AND ?
        GROUP BY jenis, sub_jenis ORDER BY jumlah DESC LIMIT 5`,
      [dari, sampai],
    ),
    queryOne('SELECT isian, updated_at FROM k3_laporan_bulanan WHERE periode = ?', [periode]),
  ]);
  const n = (v) => Number(v ?? 0);
  return {
    periode,
    otomatis: {
      sdm_tetap: n(sdm.tetap),
      sdm_tidak_tetap: n(sdm.tidak_tetap),
      pak_sdm: n(ins.pak_sdm),
      pak_terbanyak: pakTop.map((r) => ({ nama: r.nama, jumlah: n(r.jumlah) })),
      kecelakaan_lingkungan_rs: n(ins.kecelakaan_lingkungan_rs),
      kak_sdm: n(ins.kak_sdm),
      kak_terbanyak: kakTop.map((r) => ({ nama: `${LABEL_JENIS_K3[r.jenis]}${r.sub_jenis ? ` — ${r.sub_jenis}` : ''}`, jumlah: n(r.jumlah) })),
      tertusuk_jarum: n(ins.tertusuk_jarum),
      pajanan: n(ins.pajanan),
      sdm_absen_insiden: n(ins.sdm_absen_insiden),
      hari_absen_insiden: n(ins.hari_absen_insiden),
    },
    isian: isian?.isian ?? null,
    isian_diperbarui: isian?.updated_at ?? null,
  };
}

k3Router.get('/k3/laporan-bulanan', requirePermission('k3rs.lihat', 'k3rs.kelola'), validate({ query: z.object({ periode: z.string().regex(periodeRe, 'Format periode YYYY-MM') }) }), async (req, res) =>
  ok(res, await laporanBulanan(req.validQuery.periode)),
);

k3Router.put('/k3/laporan-bulanan/:periode', KELOLA, validate({ body: isianSchema }), async (req, res) => {
  const periode = String(req.params.periode);
  if (!periodeRe.test(periode)) throw ValidationError({ periode: 'Format periode YYYY-MM' });
  if (periode > formatDate().slice(0, 7)) throw ValidationError({ periode: 'Bulan pelaporan belum berjalan' });
  await query('INSERT INTO k3_laporan_bulanan (periode, isian, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE isian = VALUES(isian), updated_by = VALUES(updated_by)', [
    periode, JSON.stringify(req.body), req.user.id,
  ]);
  await audit(req, { aksi: 'UPDATE', entitas: 'k3_laporan_bulanan', entitasId: null, data: { periode } });
  return ok(res, await laporanBulanan(periode));
});

// ---- Detail & lapor -----------------------------------------------------------------
k3Router.get('/k3/:id', LAPOR, async (req, res) => {
  const row = await ambil(req, paramId(req));
  const out = saring(row, req);
  if (bolehKelola(req)) out.pep_jadwal = await query('SELECT * FROM k3_pep_jadwal WHERE insiden_id = ? ORDER BY tanggal_rencana, id', [row.id]);
  return ok(res, out);
});

const laporSchema = z
  .object({
    waktu_kejadian: zx.datetimeLalu('Waktu kejadian wajib diisi'),
    jenis: z.enum(Object.keys(LABEL_JENIS_K3), { error: 'Jenis insiden wajib dipilih' }),
    sub_jenis: zx.optStr(60),
    korban_jenis: z.enum(['SDM', 'PASIEN', 'PENGUNJUNG', 'KONTRAKTOR', 'LAINNYA']).default('SDM'),
    korban_diri_sendiri: zx.bool().default(false),
    pegawai_id: zx.optId(),
    korban_nama: zx.optStr(150),
    korban_profesi: zx.optStr(80),
    unit_id: zx.optId(),
    lokasi: zx.optStr(150),
    uraian: z.string({ error: 'Kronologi wajib diisi' }).trim().min(10, 'Kronologi minimal 10 karakter').max(5000),
    bagian_tubuh: zx.optStr(120),
    penyebab: zx.optStr(255),
    tingkat_cedera: z.enum(['TIDAK_ADA', 'RINGAN', 'SEDANG', 'BERAT', 'MENINGGAL']).default('RINGAN'),
    hari_hilang: zx.numOr(0, z.number().int().min(0).max(3650)),
    tindakan_segera: zx.optStr(2000),
  })
  .refine((b) => b.korban_diri_sendiri || b.pegawai_id || b.korban_nama, { path: ['korban_nama'], message: 'Isi nama korban' })
  .refine((b) => b.jenis !== 'KECELAKAAN_LINGKUNGAN' || b.korban_jenis !== 'SDM', { path: ['korban_jenis'], message: 'Kecelakaan pada SDM dicatat sebagai kecelakaan kerja / tertusuk jarum / pajanan' })
  .refine((b) => b.jenis === 'KECELAKAAN_LINGKUNGAN' || b.korban_jenis === 'SDM' || b.korban_jenis === 'KONTRAKTOR', { path: ['korban_jenis'], message: 'KAK, pajanan & PAK hanya untuk SDM RS / pekerja kontraktor' });

k3Router.post('/k3', LAPOR, validate({ body: laporSchema }), async (req, res) => {
  const b = req.body;
  let pegawaiId = b.pegawai_id ?? null;
  let nama = b.korban_nama ?? null;
  if (b.korban_diri_sendiri) {
    const peg = await queryOne('SELECT id, nama FROM sdm_pegawai WHERE pengguna_id = ? AND deleted_at IS NULL', [req.user.id]);
    pegawaiId = peg?.id ?? null;
    nama = peg?.nama ?? req.user.nama;
  } else if (pegawaiId) {
    // Memilih pegawai lain dari daftar hanya untuk tim K3 (pelapor biasa mengetik nama).
    if (!bolehLihatSemua(req)) throw Forbidden('Pilih "saya korban" atau ketik nama korban');
    const peg = await queryOne('SELECT id, nama FROM sdm_pegawai WHERE id = ? AND deleted_at IS NULL', [pegawaiId]);
    if (!peg) throw NotFound('Pegawai');
    nama = nama || peg.nama;
  }
  if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw NotFound('Unit');
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'K3');
    const r = await query(
      `INSERT INTO k3_insiden (no_laporan, waktu_kejadian, jenis, sub_jenis, korban_jenis, pegawai_id, korban_nama, korban_profesi, unit_id, lokasi, uraian,
         bagian_tubuh, penyebab, tingkat_cedera, hari_hilang, tindakan_segera, pelapor_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.waktu_kejadian, b.jenis, b.sub_jenis ?? null, b.korban_jenis, pegawaiId, nama, b.korban_profesi ?? null, b.unit_id ?? null, b.lokasi ?? null, b.uraian,
        b.bagian_tubuh ?? null, b.penyebab ?? null, b.tingkat_cedera, b.hari_hilang, b.tindakan_segera ?? null, req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'k3_insiden', entitasId: r.insertId, data: { no_laporan: no, jenis: b.jenis } }, conn);
    return r.insertId;
  });
  const row = await ambil(req, id);
  return created(res, {
    ...saring(row, req),
    // Arahan segera untuk pajanan (PEP efektif bila dimulai sedini mungkin, maks. 72 jam).
    arahan: JENIS_PAJANAN.includes(b.jenis) ? 'Segera cuci area pajanan dengan air mengalir & sabun, jangan memencet luka, lalu hubungi Tim K3RS/PPI atau IGD untuk penilaian PEP (ideal ≤ 4 jam, maks. 72 jam).' : null,
  });
});

const kelolaSchema = partialUpdate(
  z.object({
    sub_jenis: zx.optStr(60),
    korban_profesi: zx.optStr(80),
    pegawai_id: zx.optId(),
    lokasi: zx.optStr(150),
    bagian_tubuh: zx.optStr(120),
    penyebab: zx.optStr(255),
    tingkat_cedera: z.enum(['TIDAK_ADA', 'RINGAN', 'SEDANG', 'BERAT', 'MENINGGAL']),
    hari_hilang: zx.num(z.number().int().min(0).max(3650)),
    tindakan_segera: zx.optStr(2000),
    sumber_pasien_id: zx.optId(),
    sumber_hiv: z.enum(['POSITIF', 'NEGATIF', 'TIDAK_DIKETAHUI']).nullable(),
    sumber_hbv: z.enum(['POSITIF', 'NEGATIF', 'TIDAK_DIKETAHUI']).nullable(),
    sumber_hcv: z.enum(['POSITIF', 'NEGATIF', 'TIDAK_DIKETAHUI']).nullable(),
    status_vaksin_hb: z.enum(['LENGKAP', 'TIDAK_LENGKAP', 'BELUM', 'TIDAK_DIKETAHUI']).nullable(),
    pep_keputusan: z.enum(['DIBERIKAN', 'TIDAK_DIBERIKAN', 'TIDAK_PERLU']).nullable(),
    pep_mulai_at: zx.datetimeLalu().nullable(),
    pep_regimen: zx.optStr(150),
    pep_alasan: zx.optStr(255),
    pak_diagnosis: zx.optStr(255),
    pak_icd10: zx.optStr(10),
    bpjstk_dilaporkan: zx.bool(),
    bpjstk_no: zx.optStr(60),
    bpjstk_tanggal: zx.optDate(),
    penyebab_dasar: zx.optStr(5000),
    tindakan_korektif: zx.optStr(5000),
  }),
);

k3Router.patch('/k3/:id', KELOLA, validate({ body: kelolaSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM k3_insiden WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan K3');
    if (row.status === 'SELESAI') throw Conflict('Laporan sudah selesai — buka kembali dengan mengubah status');
    const pajanan = JENIS_PAJANAN.includes(row.jenis);
    const fieldPajanan = ['sumber_pasien_id', 'sumber_hiv', 'sumber_hbv', 'sumber_hcv', 'status_vaksin_hb', 'pep_keputusan', 'pep_mulai_at', 'pep_regimen', 'pep_alasan'];
    if (!pajanan && fieldPajanan.some((k) => b[k] !== undefined && b[k] !== null)) throw BadRequest('Data pajanan & PEP hanya untuk insiden tertusuk jarum / pajanan cairan tubuh');
    if (row.jenis !== 'PENYAKIT_AKIBAT_KERJA' && (b.pak_diagnosis || b.pak_icd10)) throw BadRequest('Diagnosis PAK hanya untuk insiden penyakit akibat kerja');
    if (b.pak_icd10 && !(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.pak_icd10], conn))) throw BadRequest('Kode ICD-10 tidak dikenal');
    const pep = b.pep_keputusan !== undefined ? b.pep_keputusan : row.pep_keputusan;
    const mulai = b.pep_mulai_at !== undefined ? b.pep_mulai_at : row.pep_mulai_at;
    if (pep === 'DIBERIKAN' && !mulai) throw BadRequest('Isi waktu mulai PEP');
    if (mulai && new Date(String(mulai).replace(' ', 'T')) < new Date(String(row.waktu_kejadian).replace(' ', 'T'))) throw BadRequest('Waktu mulai PEP sebelum waktu pajanan');
    if (pep && pep !== 'DIBERIKAN' && (b.pep_mulai_at || b.pep_regimen)) throw BadRequest('Waktu mulai & regimen hanya diisi bila PEP diberikan');
    if (b.pegawai_id && !(await queryOne('SELECT id FROM sdm_pegawai WHERE id = ? AND deleted_at IS NULL', [b.pegawai_id], conn))) throw NotFound('Pegawai');
    if (b.sumber_pasien_id) await assertAksesPasien(req.user, b.sumber_pasien_id, { req, sumber: 'K3RS — sumber pajanan' });
    const data = { ...b };
    if (pep && pep !== 'DIBERIKAN') {
      data.pep_mulai_at = null;
      data.pep_regimen = null;
    }
    const entries = Object.entries(data).filter(([, v]) => v !== undefined);
    if (entries.length) {
      await query(`UPDATE k3_insiden SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([k, v]) => (k === 'bpjstk_dilaporkan' ? (v ? 1 : 0) : v)), id], conn);
    }
    // Isi audit: hanya nama field (data pajanan bersifat rahasia).
    await audit(req, { aksi: 'UPDATE', entitas: 'k3_insiden', entitasId: id, data: { field: Object.keys(b) } }, conn);
  });
  return ok(res, saring(await ambil(req, id), req));
});

const TRANSISI = { DILAPORKAN: ['INVESTIGASI'], INVESTIGASI: ['TINDAK_LANJUT', 'SELESAI'], TINDAK_LANJUT: ['SELESAI', 'INVESTIGASI'], SELESAI: ['TINDAK_LANJUT'] };
k3Router.post('/k3/:id/status', KELOLA, validate({ body: z.object({ status: z.enum(['INVESTIGASI', 'TINDAK_LANJUT', 'SELESAI']) }) }), async (req, res) => {
  const id = paramId(req);
  const { status } = req.body;
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM k3_insiden WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan K3');
    if (!TRANSISI[row.status]?.includes(status)) throw Conflict(`Status ${row.status} tidak dapat diubah menjadi ${status}`);
    if (status === 'SELESAI') {
      const kurang = [];
      if (!row.penyebab_dasar) kurang.push('penyebab dasar');
      if (!row.tindakan_korektif) kurang.push('tindakan korektif');
      if (JENIS_PAJANAN.includes(row.jenis) && !row.pep_keputusan) kurang.push('keputusan PEP');
      if (row.jenis === 'PENYAKIT_AKIBAT_KERJA' && !row.pak_diagnosis) kurang.push('diagnosis PAK');
      if (kurang.length) throw BadRequest(`Lengkapi dulu: ${kurang.join(', ')}`);
      const terbuka = await queryOne("SELECT COUNT(*) AS n FROM k3_pep_jadwal WHERE insiden_id = ? AND status = 'TERJADWAL'", [id], conn);
      if (Number(terbuka.n)) throw Conflict(`Masih ada ${terbuka.n} jadwal tindak lanjut pasca pajanan yang belum dicatat`);
    }
    await query('UPDATE k3_insiden SET status = ?, selesai_at = IF(? = \'SELESAI\', NOW(), NULL) WHERE id = ?', [status, status, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'k3_insiden', entitasId: id, data: { status } }, conn);
  });
  return ok(res, saring(await ambil(req, id), req));
});

k3Router.post('/k3/:id/pep-jadwal', KELOLA, async (req, res) => {
  const id = paramId(req);
  const dibuat = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM k3_insiden WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan K3');
    if (!JENIS_PAJANAN.includes(row.jenis)) throw BadRequest('Jadwal tindak lanjut PEP hanya untuk insiden pajanan');
    if (row.status === 'SELESAI') throw Conflict('Laporan sudah selesai — buka kembali bila perlu tindak lanjut tambahan');
    if (!row.pep_keputusan) throw BadRequest('Isi keputusan PEP & status vaksin hepatitis B terlebih dahulu');
    let n = 0;
    for (const j of jadwalPep(row)) {
      const r = await query('INSERT IGNORE INTO k3_pep_jadwal (insiden_id, jenis, tanggal_rencana, updated_by) VALUES (?, ?, ?, ?)', [id, j.jenis, j.tanggal_rencana, req.user.id], conn);
      n += r.affectedRows;
    }
    if (['DILAPORKAN', 'INVESTIGASI'].includes(row.status)) await query("UPDATE k3_insiden SET status = 'TINDAK_LANJUT' WHERE id = ?", [id], conn);
    await audit(req, { aksi: 'CREATE', entitas: 'k3_pep_jadwal', entitasId: id, data: { dibuat: n } }, conn);
    return n;
  });
  return created(res, { dibuat, jadwal: await query('SELECT * FROM k3_pep_jadwal WHERE insiden_id = ? ORDER BY tanggal_rencana, id', [id]) });
});

k3Router.patch(
  '/k3/pep/:jadwalId',
  KELOLA,
  validate({
    body: z
      .object({ status: z.enum(['TERJADWAL', 'SELESAI', 'TIDAK_HADIR', 'BATAL']), tanggal_realisasi: zx.optDate(), hasil: zx.optStr(255), catatan: zx.optStr(255), tanggal_rencana: zx.optDate() })
      .refine((b) => b.status !== 'SELESAI' || b.tanggal_realisasi, { path: ['tanggal_realisasi'], message: 'Isi tanggal pelaksanaan' })
      .refine((b) => !b.tanggal_realisasi || b.tanggal_realisasi <= formatDate(), { path: ['tanggal_realisasi'], message: 'Tanggal tidak boleh melebihi hari ini' }),
  }),
  async (req, res) => {
    const jid = paramId(req, 'jadwalId');
    const b = req.body;
    const j = await queryOne('SELECT j.*, i.status AS status_insiden FROM k3_pep_jadwal j JOIN k3_insiden i ON i.id = j.insiden_id WHERE j.id = ?', [jid]);
    if (!j) throw NotFound('Jadwal tindak lanjut');
    if (j.status_insiden === 'SELESAI') throw Conflict('Laporan K3 sudah selesai');
    await query('UPDATE k3_pep_jadwal SET status = ?, tanggal_realisasi = ?, hasil = ?, catatan = ?, tanggal_rencana = COALESCE(?, tanggal_rencana), updated_by = ? WHERE id = ?', [
      b.status, b.status === 'SELESAI' ? b.tanggal_realisasi : null, b.hasil ?? null, b.catatan ?? null, b.tanggal_rencana ?? null, req.user.id, jid,
    ]);
    await audit(req, { aksi: 'UPDATE', entitas: 'k3_pep_jadwal', entitasId: jid, data: { status: b.status } });
    return ok(res, await queryOne('SELECT * FROM k3_pep_jadwal WHERE id = ?', [jid]));
  },
);
