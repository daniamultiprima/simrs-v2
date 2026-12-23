/**
 * LAPORAN PROGNAS (Program Nasional STARKES — P1-16) — /api/v1/prognas
 *
 *   GET /?dari=&sampai=                      ringkasan ketiga program pada periode:
 *        sigizi  ← register gizi buruk & stunting anak (gizi_kasus_anak, migrasi 653)
 *        pkbrs   ← pelayanan KB di RS (kia_kb; SIGA BKKBN) — agregat per metode × jenis pelayanan
 *        ppra    ← kuantitas antibiotik DDD/100 hari rawat, AWaRe, persetujuan Reserve, Gyssens
 *   GET /ekspor/:jenis?dari=&sampai=&format=xlsx|csv     (prognas.ekspor)
 *        jenis: sigizi-register | sigizi-rekap | pkbrs | ppra
 *
 * SIGIZI Terpadu & SIGA tidak menyediakan API publik untuk RS → laporan diekspor (XLSX/CSV) untuk
 * dientri/diteruskan ke Dinkes/Puskesmas (tindak lanjut gizi buruk) dan PLKB.
 * Izin: prognas.lihat (lihat) · prognas.ekspor (unduh). Data pribadi tersamar sesuai izin (maskPribadi).
 */
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, ValidationError } from '../../core/errors.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { maskPribadi } from '../../core/mask.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { agregatKB, METODE_KB, KOLOM_KB } from '../pelaporan/rl3-kegiatan.js';
import { laporanPpra } from '../farmasi-klinis/ppra.service.js';
import { SELECT_KASUS, filterKasus } from '../gizi/kasus-anak.js';
import { rekapSigizi, klasifikasiGiziAnak, KELOMPOK_UMUR, KELUARAN } from '../gizi/gizi-anak.rules.js';

const router = Router();
router.use(requireAuth);

const LIHAT = ['prognas.lihat', 'prognas.ekspor'];

/** Periode laporan: bawaan awal bulan berjalan s.d. hari ini; maksimal 1 tahun. */
function periode(q) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const dari = re.test(String(q.dari)) ? String(q.dari) : `${formatDate().slice(0, 7)}-01`;
  const sampai = re.test(String(q.sampai)) ? String(q.sampai) : formatDate();
  // Tanggal yang tidak ada di kalender (2026-02-31) → 422, bukan 500 dari MySQL.
  for (const [k, v] of [['dari', dari], ['sampai', sampai]]) {
    const t = Date.parse(`${v}T00:00:00Z`);
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v) throw ValidationError({ [k]: 'Tanggal tidak ada di kalender' });
  }
  if (sampai < dari) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 366) throw ValidationError({ sampai: 'Rentang maksimal 1 tahun' });
  return { dari, sampai };
}

async function dataSigizi({ dari, sampai }) {
  const f = filterKasus({ dari, sampai });
  return query(`${SELECT_KASUS} WHERE ${f.where} ORDER BY g.tanggal_ukur, g.id`, f.params);
}

async function dataKb({ dari, sampai }) {
  return query(
    `SELECT kb.metode, kb.pelayanan, kb.komplikasi, kb.kegagalan, kb.efek_samping, kb.drop_out
       FROM kia_kb kb JOIN kunjungan k ON k.id = kb.kunjungan_id
      WHERE k.status <> 'BATAL' AND kb.tanggal BETWEEN ? AND ?`,
    [dari, sampai],
  );
}

router.get('/', requirePermission(...LIHAT), async (req, res) => {
  const p = periode(req.query);
  const [kasus, kb, ppra] = await Promise.all([dataSigizi(p), dataKb(p), laporanPpra({ dari: p.dari, sampai: p.sampai })]);
  const pkbrs = agregatKB(kb);
  return ok(res, {
    periode: p,
    dibuat: formatDateTime(),
    sigizi: { ...rekapSigizi(kasus), kelompok_umur: KELOMPOK_UMUR.map(({ key, label }) => ({ key, label })) },
    pkbrs: { rows: pkbrs, kolom: KOLOM_KB, pelayanan_total: pkbrs.at(-1)?.total ?? 0, catatan_kb: kb.length },
    ppra,
  });
});

const LABEL = {
  GIZI_BURUK: 'Gizi buruk', GIZI_KURANG: 'Gizi kurang', GIZI_BAIK: 'Gizi baik', RISIKO_GIZI_LEBIH: 'Berisiko gizi lebih', GIZI_LEBIH: 'Gizi lebih', OBESITAS: 'Obesitas',
  SANGAT_PENDEK: 'Sangat pendek', PENDEK: 'Pendek', NORMAL: 'Normal', TINGGI: 'Tinggi', SANGAT_KURANG: 'BB sangat kurang', KURANG: 'BB kurang', RISIKO_LEBIH: 'Risiko BB lebih',
  TERLENTANG: 'PB (terlentang)', BERDIRI: 'TB (berdiri)', RAWAT_INAP: 'Rawat inap', RAWAT_JALAN: 'Rawat jalan',
  DALAM_PERAWATAN: 'Dalam perawatan', SEMBUH: 'Sembuh', PERBAIKAN: 'Perbaikan', DIRUJUK: 'Dirujuk', PULANG_APS: 'Pulang APS', MENINGGAL: 'Meninggal',
};
const lbl = (v) => (v == null ? null : (LABEL[v] ?? v));
const num = (v) => (v == null || v === '' ? null : Number(v));

/** Definisi lembar ekspor per jenis → { judul, columns, rows } */
const EKSPOR = {
  async 'sigizi-register'(p, user) {
    const rows = maskPribadi(await dataSigizi(p), user);
    return {
      judul: 'Register Gizi Buruk & Stunting Anak (SIGIZI)',
      berkas: 'sigizi-register',
      columns: [
        { header: 'No', width: 6, format: 'number' }, { header: 'Tanggal ukur', format: 'date' }, { header: 'No. RM', width: 12 }, { header: 'Nama anak', width: 28 },
        { header: 'JK', width: 5 }, { header: 'Tanggal lahir', format: 'date' }, { header: 'Umur (bulan)', format: 'number' }, { header: 'Nama ibu', width: 24 },
        { header: 'Alamat', width: 36 }, { header: 'No. HP', width: 16 }, { header: 'BB (kg)', format: 'number' }, { header: 'PB/TB (cm)', format: 'number' },
        { header: 'Cara ukur', width: 16 }, { header: 'LiLA (cm)', format: 'number' }, { header: 'Edema', width: 8 },
        { header: 'Z BB/U', format: 'number' }, { header: 'Z TB/U', format: 'number' }, { header: 'Z BB/TB', format: 'number' },
        { header: 'Status BB/TB', width: 18 }, { header: 'Status TB/U', width: 16 }, { header: 'Status BB/U', width: 18 },
        { header: 'Gizi buruk', width: 10 }, { header: 'Kriteria gizi buruk', width: 30 }, { header: 'Stunting', width: 10 }, { header: 'Komplikasi', width: 30 },
        { header: 'Tatalaksana', width: 14 }, { header: 'Keluaran', width: 16 }, { header: 'Tanggal keluar', format: 'date' }, { header: 'Dirujuk ke', width: 24 }, { header: 'No. registrasi', width: 18 },
      ],
      rows: rows.map((r, i) => [
        i + 1, r.tanggal_ukur, r.no_rm, r.pasien_nama, r.jenis_kelamin, r.tanggal_lahir, r.umur_bulan, r.nama_ibu, r.alamat, r.no_hp, num(r.berat_kg), num(r.tinggi_cm),
        lbl(r.cara_ukur), num(r.lila_cm), r.edema, num(r.zs_bb_u), num(r.zs_tb_u), num(r.zs_bb_tb), lbl(r.status_bb_tb), lbl(r.status_tb_u), lbl(r.status_bb_u),
        Number(r.gizi_buruk) ? 'Ya' : 'Tidak', klasifikasiGiziAnak(r).kriteria_gizi_buruk.join('; ') || null, Number(r.stunting) ? 'Ya' : 'Tidak',
        Number(r.komplikasi) ? r.komplikasi_ket || 'Ya' : 'Tidak', lbl(r.tatalaksana), lbl(r.keluaran), r.tanggal_keluar, r.dirujuk_ke, r.no_registrasi,
      ]),
    };
  },
  async 'sigizi-rekap'(p) {
    const rekap = rekapSigizi(await dataSigizi(p));
    const kolom = [['balita', 'Jumlah anak'], ['gizi_buruk', 'Gizi buruk'], ['gizi_buruk_komplikasi', 'Gizi buruk dg komplikasi'], ['gizi_kurang', 'Gizi kurang'],
      ['stunting', 'Stunting (TB/U < −2 SD)'], ['sangat_pendek', 'Sangat pendek'], ['rawat_inap', 'Rawat inap'], ['rawat_jalan', 'Rawat jalan'], ['laki', 'Laki-laki'], ['perempuan', 'Perempuan']];
    return {
      judul: 'Rekap Gizi Buruk & Stunting Anak per Kelompok Umur (SIGIZI)',
      berkas: 'sigizi-rekap',
      columns: [{ header: 'Kelompok umur', width: 18 }, ...kolom.map(([, h]) => ({ header: h, format: 'number', width: Math.max(12, h.length + 2) }))],
      rows: [
        ...rekap.per_umur.map((r) => [r.label, ...kolom.map(([k]) => r[k])]),
        ['TOTAL', ...kolom.map(([k]) => rekap.total[k])],
        [],
        ['Keluaran (pengukuran terakhir per anak)'],
        ...KELUARAN.map((k) => [lbl(k), rekap.keluaran[k]]),
      ],
    };
  },
  async pkbrs(p) {
    const rows = agregatKB(await dataKb(p));
    return {
      judul: 'Pelayanan KB di Rumah Sakit (PKBRS)',
      berkas: 'pkbrs',
      columns: [{ header: 'No', width: 6 }, { header: 'Metode kontrasepsi', width: 48 }, ...KOLOM_KB.map((k) => ({ header: k.label.replace('Pelayanan KB: ', ''), format: 'number', width: 16 }))],
      rows: rows.map((r) => [r.no, r.metode, ...KOLOM_KB.map((k) => r[k.key])]),
      catatan: `Metode: ${METODE_KB.map((m) => m.key).join(', ')}. Sumber: form "KIA & KB → Pelayanan KB" di rekam medis.`,
    };
  },
  async ppra(p) {
    const l = await laporanPpra({ dari: p.dari, sampai: p.sampai });
    return {
      judul: 'Laporan PPRA — Kuantitas Antibiotik (DDD/100 hari rawat) & AWaRe',
      berkas: 'ppra',
      columns: [
        { header: 'Kode', width: 12 }, { header: 'Antibiotik', width: 30 }, { header: 'Kekuatan', width: 12 }, { header: 'ATC', width: 10 }, { header: 'AWaRe', width: 10 },
        { header: 'DDD WHO', width: 14 }, { header: 'Jumlah diserahkan', format: 'number' }, { header: 'Pasien', format: 'number' }, { header: 'Jumlah DDD', format: 'number' }, { header: 'DDD/100 hari rawat', format: 'number' },
      ],
      rows: [
        ...l.items.map((i) => [i.kode, i.nama, i.kekuatan, i.atc_kode, i.aware, i.ddd_who, i.qty, i.pasien, i.jumlah_ddd, i.ddd_per_100]),
        [],
        ['Hari rawat', null, null, null, null, null, l.hari_rawat],
        ['Total DDD', null, null, null, null, null, null, null, l.total_ddd, l.ddd_per_100],
        ...Object.entries(l.aware).map(([k, v]) => [`AWaRe ${k}`, v.persen == null ? null : `${v.persen}%`, null, null, null, null, null, null, v.ddd]),
        ['Permintaan Reserve', `Disetujui ${l.permintaan.DISETUJUI} · Ditolak ${l.permintaan.DITOLAK} · Menunggu ${l.permintaan.MENUNGGU} · Batal ${l.permintaan.DIBATALKAN} · Darurat ${l.permintaan.darurat}`],
        ['Evaluasi Gyssens', `${l.gyssens.total} evaluasi · tepat (kategori 0) ${l.gyssens.persen_tepat ?? '-'}%`],
      ],
    };
  },
};

router.get('/ekspor/:jenis', requirePermission('prognas.ekspor'), async (req, res) => {
  const def = EKSPOR[req.params.jenis];
  if (!Object.hasOwn(EKSPOR, req.params.jenis) || typeof def !== 'function') throw BadRequest('Jenis ekspor PROGNAS tidak dikenal');
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const p = periode(req.query);
  const out = await def(p, req.user);
  const rs = await getSetting('rumah_sakit').catch(() => null);
  const subtitle = [
    [rs?.nama, rs?.kode_rs && `Kode RS ${rs.kode_rs}`].filter(Boolean).join(' · ') || null,
    `Periode ${p.dari} s.d. ${p.sampai} · dibuat ${formatDateTime()} oleh ${req.user.nama ?? req.user.username}`,
    out.catatan ?? null,
  ].filter(Boolean);
  const nama = `prognas-${out.berkas}-${p.dari}_${p.sampai}.${format}`;
  await audit(req, { aksi: 'EKSPOR', entitas: 'prognas', data: { jenis: req.params.jenis, format, ...p, baris: out.rows.length } });
  res.setHeader('Content-Disposition', `attachment; filename="${nama}"; filename*=UTF-8''${encodeURIComponent(nama)}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const baris = [out.judul, ...subtitle].map((t) => csvLine([t], ';'));
    baris.push(csvLine(out.columns.map((c) => c.header), ';'));
    for (const r of out.rows) baris.push(csvLine(r, ';'));
    return res.send(`﻿${baris.join('')}`);
  }
  const buf = await xlsxBuffer({ sheetName: out.berkas, title: out.judul.toUpperCase(), subtitle, columns: out.columns }, out.rows);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

export default { prefix: '/prognas', router };
