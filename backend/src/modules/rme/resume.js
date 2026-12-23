/**
 * RESUME MEDIS & TIMELINE kunjungan.
 *
 *   GET /rme/kunjungan/:kid/resume     semua data untuk cetak Resume Medis / Ringkasan Pulang
 *   GET /rme/kunjungan/:kid/timeline   kronologi kejadian (untuk tab Ringkasan)
 *
 * Data penunjang (lab/radiologi) & obat dibaca langsung dari tabelnya
 * (read-only) sehingga resume selalu lengkap — keluhan utama v1 adalah obat &
 * hasil penunjang sering tidak ikut tercetak di ringkasan pulang.
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { NotFound } from '../../core/errors.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { hitungUmur } from '../../utils/date.js';
import { decorateTtv, TTV_SELECT } from './ttv.js';
import { parseDbDate } from './rme.common.js';

/** Header kunjungan lengkap (pasien, unit, DPJP, penjamin, bed). */
export async function getKunjunganLengkap(kid) {
  const k = await queryOne(
    `SELECT k.*, p.no_rm, p.nik, p.no_bpjs, p.nama AS pasien_nama, p.jenis_kelamin, p.tempat_lahir, p.tanggal_lahir,
            p.alamat, p.alergi, p.golongan_darah, p.rhesus, p.no_hp,
            u.nama AS unit_nama, u.jenis AS unit_jenis, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
            kl.nama AS kelas_nama, ${NAMA_NAKES_SQL('d')} AS dokter_nama, d.no_sip AS dokter_sip, d.ttd_path AS dokter_ttd,
            CONCAT(km.nama, ' — ', tt.kode) AS bed_nama, ka.no_registrasi AS asal_no_registrasi,
            rcp.nama AS cara_pulang_nama, rkp.nama AS keadaan_pulang_nama, rcm.nama AS cara_masuk_nama
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN kelas kl ON kl.id = k.kelas_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN kunjungan ka ON ka.id = k.kunjungan_asal_id
       LEFT JOIN referensi rcp ON rcp.kategori = 'CARA_PULANG' AND rcp.kode = k.cara_pulang
       LEFT JOIN referensi rkp ON rkp.kategori = 'KEADAAN_PULANG' AND rkp.kode = k.keadaan_pulang
       LEFT JOIN referensi rcm ON rcm.kategori = 'CARA_MASUK' AND rcm.kode = k.cara_masuk
      WHERE k.id = ?`,
    [kid],
  );
  if (!k) throw NotFound('Kunjungan');
  k.umur = hitungUmur(k.tanggal_lahir, parseDbDate(k.waktu_daftar) ?? new Date());
  return k;
}

/** Lama rawat (hari) — dihitung per malam, minimal 1. */
function lamaRawat(mulai, selesai) {
  const a = parseDbDate(mulai);
  const b = parseDbDate(selesai) ?? new Date();
  if (!a) return null;
  const d0 = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const d1 = new Date(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.max(1, Math.round((d1 - d0) / 86_400_000));
}

export const resumeRouter = Router();

resumeRouter.get('/kunjungan/:kid/resume', requirePermission('rme.lihat'), async (req, res) => ok(res, await dataResume(paramId(req, 'kid'))));

/**
 * Data lengkap resume medis / ringkasan pulang — dipakai cetak di browser dan PDF yang
 * dirender server (TTE resume & berkas klaim elektronik, modules/klaim-elektronik).
 */
export async function dataResume(kid) {
  const k = await getKunjunganLengkap(kid);

  const [ttv, diagnosa, prosedur, tindakan, asesmen, triase, orders, labHasil, obat] = await Promise.all([
    query(`${TTV_SELECT} WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu ASC`, [kid]),
    query(
      `SELECT d.icd10_kode, i.nama AS icd10_nama, d.tipe, d.kasus, d.keterangan FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode
        WHERE d.kunjungan_id = ? ORDER BY FIELD(d.tipe, 'PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR'), d.id`,
      [kid],
    ),
    query('SELECT p.icd9_kode, i.nama AS icd9_nama, p.waktu FROM prosedur p JOIN icd9cm i ON i.kode = p.icd9_kode WHERE p.kunjungan_id = ? ORDER BY p.waktu', [kid]),
    query(
      `SELECT t.waktu, t.qty, l.nama AS layanan_nama, l.kategori FROM tindakan t JOIN layanan l ON l.id = t.layanan_id
        WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL AND l.kategori NOT IN ('ADMINISTRASI', 'KAMAR') ORDER BY t.waktu`,
      [kid],
    ),
    query(
      `SELECT a.id, a.waktu, a.data, ft.kode AS template_kode, ft.nama AS template_nama FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
        WHERE a.kunjungan_id = ? AND a.deleted_at IS NULL ORDER BY a.waktu DESC`,
      [kid],
    ),
    queryOne('SELECT level, keluhan, cara_datang, waktu FROM triase WHERE kunjungan_id = ? ORDER BY waktu DESC LIMIT 1', [kid]),
    query(
      `SELECT o.id, o.no_order, o.jenis, o.status, o.waktu_order, o.waktu_selesai, oi.id AS item_id, l.nama AS layanan_nama, oi.hasil_teks, oi.kesan
         FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id JOIN layanan l ON l.id = oi.layanan_id
        WHERE o.kunjungan_id = ? AND o.status <> 'BATAL' AND oi.status <> 'BATAL' ORDER BY o.waktu_order, oi.id`,
      [kid],
    ),
    query(
      `SELECT h.order_item_id, lp.nama AS parameter, h.nilai, h.satuan, h.nilai_rujukan, h.flag
         FROM hasil_lab h JOIN lab_parameter lp ON lp.id = h.parameter_id
         JOIN order_penunjang_item oi ON oi.id = h.order_item_id JOIN order_penunjang o ON o.id = oi.order_id
        WHERE o.kunjungan_id = ? AND o.status = 'SELESAI' ORDER BY lp.urutan, lp.id`,
      [kid],
    ),
    query(
      `SELECT r.jenis AS jenis_resep, r.waktu_serah, b.nama AS obat, b.kekuatan, b.satuan, ri.qty, ri.qty_diberikan, ri.signa, ri.rute,
              ri.racikan_grup, ri.racikan_nama
         FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' ORDER BY r.waktu_serah, ri.id`,
      [kid],
    ),
  ]);

  // Kelompokkan item penunjang per order + tempelkan hasil lab per item.
  const hasilByItem = new Map();
  for (const h of labHasil) {
    if (!hasilByItem.has(h.order_item_id)) hasilByItem.set(h.order_item_id, []);
    hasilByItem.get(h.order_item_id).push(h);
  }
  // Hasil yang BELUM divalidasi dokter PK / radiolog (order belum SELESAI) tidak boleh tercetak
  // di resume/ringkasan pulang sebagai hasil final — tampil sebagai pemeriksaan tanpa hasil.
  const penunjang = orders.map((o) =>
    o.status === 'SELESAI' ? { ...o, hasil_lab: hasilByItem.get(o.item_id) ?? [] } : { ...o, hasil_teks: null, kesan: null, hasil_lab: [] },
  );

  const resumeAsesmen = asesmen.find((a) => a.template_kode === 'RESUME_MEDIS') ?? null;
  const asesmenAwal = asesmen.find((a) => a.template_kode === 'ASESMEN_AWAL_MEDIS') ?? null;

  return {
    kunjungan: k,
    lama_rawat: k.jenis === 'RI' ? lamaRawat(k.waktu_mulai ?? k.waktu_daftar, k.waktu_selesai) : null,
    triase,
    ttv_awal: ttv.length ? decorateTtv(ttv[0]) : null,
    ttv_akhir: ttv.length ? decorateTtv(ttv[ttv.length - 1]) : null,
    diagnosa,
    prosedur,
    tindakan,
    penunjang,
    obat_selama_dirawat: obat.filter((o) => o.jenis_resep !== 'PULANG'),
    obat_pulang: obat.filter((o) => o.jenis_resep === 'PULANG'),
    resume: resumeAsesmen ? { waktu: resumeAsesmen.waktu, data: resumeAsesmen.data } : null,
    asesmen_awal: asesmenAwal ? { waktu: asesmenAwal.waktu, data: asesmenAwal.data } : null,
  };
}

resumeRouter.get('/kunjungan/:kid/timeline', requirePermission('rme.lihat'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const [ttv, cppt, asesmen, diagnosa, tindakan, triase, orders, resep] = await Promise.all([
    query("SELECT id, waktu, skor_ews, sistolik, diastolik, nadi, suhu, spo2 FROM tanda_vital WHERE kunjungan_id = ? AND deleted_at IS NULL", [kid]),
    query(`SELECT c.id, c.waktu, c.profesi, c.assessment, c.is_verified, ${NAMA_NAKES_SQL('n')} AS oleh FROM cppt c JOIN nakes n ON n.id = c.penulis_id WHERE c.kunjungan_id = ? AND c.deleted_at IS NULL`, [kid]),
    query('SELECT a.id, a.waktu, ft.nama FROM asesmen a JOIN form_template ft ON ft.id = a.template_id WHERE a.kunjungan_id = ? AND a.deleted_at IS NULL', [kid]),
    query('SELECT d.id, d.created_at AS waktu, d.icd10_kode, i.nama, d.tipe FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ?', [kid]),
    query('SELECT t.id, t.waktu, l.nama, t.qty FROM tindakan t JOIN layanan l ON l.id = t.layanan_id WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL', [kid]),
    query('SELECT id, waktu, level, keluhan FROM triase WHERE kunjungan_id = ?', [kid]),
    query('SELECT id, waktu_order AS waktu, no_order, jenis, status FROM order_penunjang WHERE kunjungan_id = ?', [kid]),
    query('SELECT id, waktu_resep AS waktu, no_resep, status FROM resep WHERE kunjungan_id = ?', [kid]),
  ]);

  const ev = [
    ...ttv.map((r) => ({ tipe: 'TTV', id: r.id, waktu: r.waktu, judul: 'Tanda vital', detail: [r.sistolik && `TD ${r.sistolik}/${r.diastolik ?? '-'}`, r.nadi && `N ${r.nadi}`, r.suhu && `S ${r.suhu}°C`, r.spo2 && `SpO2 ${r.spo2}%`, r.skor_ews !== null && `NEWS2 ${r.skor_ews}`].filter(Boolean).join(' · ') })),
    ...cppt.map((r) => ({ tipe: 'CPPT', id: r.id, waktu: r.waktu, judul: `CPPT ${r.profesi.toLowerCase()} — ${r.oleh}`, detail: r.assessment ?? '', verified: Boolean(r.is_verified) })),
    ...asesmen.map((r) => ({ tipe: 'ASESMEN', id: r.id, waktu: r.waktu, judul: r.nama, detail: '' })),
    ...diagnosa.map((r) => ({ tipe: 'DIAGNOSA', id: r.id, waktu: r.waktu, judul: `Diagnosis ${r.tipe.toLowerCase()}`, detail: `${r.icd10_kode} ${r.nama}` })),
    ...tindakan.map((r) => ({ tipe: 'TINDAKAN', id: r.id, waktu: r.waktu, judul: 'Tindakan', detail: `${r.nama}${Number(r.qty) !== 1 ? ` ×${r.qty}` : ''}` })),
    ...triase.map((r) => ({ tipe: 'TRIASE', id: r.id, waktu: r.waktu, judul: `Triase P${r.level}`, detail: r.keluhan })),
    ...orders.map((r) => ({ tipe: r.jenis, id: r.id, waktu: r.waktu, judul: `Order ${r.jenis === 'LAB' ? 'laboratorium' : 'radiologi'} ${r.no_order}`, detail: r.status })),
    ...resep.map((r) => ({ tipe: 'RESEP', id: r.id, waktu: r.waktu, judul: `Resep ${r.no_resep}`, detail: r.status })),
  ];
  ev.sort((a, b) => String(b.waktu).localeCompare(String(a.waktu)));
  return ok(res, ev.slice(0, 300));
});
