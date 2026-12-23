/**
 * KEUANGAN BLU/BLUD — LAPORAN BASIS SAP & SP3B (N1-14) — /api/v1/blu
 *
 *   GET  /pengaturan                        bentuk pengelolaan keuangan (SWASTA/BLU/BLUD) + identitas satker
 *   PUT  /pengaturan                        (blu.kelola)
 *   GET  /pos                               bagan pos SAP (kode internal + kode rekening resmi)
 *   POST /pos · PATCH /pos/:id              tambah/ubah pos (kode_resmi untuk SAKTI/SIPD) (blu.kelola)
 *   GET  /pemetaan?q=&tipe=&sumber=         pemetaan efektif akun SAK → pos LRA/LO/Neraca
 *   PUT  /pemetaan                          simpan pemetaan eksplisit { items:[{ akun_id, lra_pos_id, lo_pos_id, neraca_pos_id }] }
 *   DELETE /pemetaan/:akunId                kembali ke pemetaan bawaan
 *   GET  /laporan/:jenis?dari&sampai        lra · lo · neraca(per=sampai) · lpe · lak · sal  (+ banding=1 → tahun lalu)
 *   GET  /laporan/lra/ekspor?dari&sampai&profil=SIPD_BLUD|SAKTI&format=csv|xlsx
 *   GET  /calk/:tahun · PUT /calk/:tahun    CaLK ringkas: narasi (blu.kelola) + angka otomatis
 *   GET  /sp3b · POST /sp3b { dari, sampai } · GET /sp3b/:id
 *   POST /sp3b/:id/hitung-ulang · /ajukan · /sahkan { sp2b_nomor, sp2b_tanggal } · /kembalikan { catatan } · /batal { alasan }
 *   GET  /sp3b/:id/ekspor?profil=&format=
 * Semua laporan memerlukan bentuk BLU/BLUD (selain pengaturan, pos & pemetaan) → 409 SAP_NONAKTIF.
 *
 * ASUMSI EKSPOR (tidak ada API/spesifikasi impor publik SIPD-BLUD maupun SAKTI): berkas CSV/XLSX
 * berisi kode rekening resmi (diisi RS pada pos SAP), uraian, anggaran & realisasi. Kolom disusun
 * agar mudah disalin ke templat unggah masing-masing aplikasi; pos tanpa kode resmi ditolak (422).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { toSen } from '../akuntansi/money.js';
import { BENTUK, BENTUK_DEFAULT, assertSapAktif, getBentuk, muatPos, petaEfektif } from './sap.peta.js';
import { KELOMPOK, LO_PER_TIPE, NERACA_PER_TIPE, pemetaanBawaan } from './sap.pos.js';
import * as S from './sap.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('blu.lihat', 'blu.kelola', 'blu.sp3b');
const KELOLA = requirePermission('blu.kelola');
const SP3B = requirePermission('blu.sp3b');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Rentang laporan: bawaan tahun berjalan s.d. hari ini; maks. 1 tahun anggaran (tidak melintasi tahun). */
function rentang(q) {
  const h = formatDate();
  const sampai = isDate(q.sampai) ? String(q.sampai) : h;
  const dari = isDate(q.dari) ? String(q.dari) : `${sampai.slice(0, 4)}-01-01`;
  if (sampai < dari) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal akhir tidak boleh sebelum tanggal awal', { sampai: 'Sebelum tanggal awal' });
  if (dari.slice(0, 4) !== sampai.slice(0, 4)) throw new AppError(422, 'VALIDATION_ERROR', 'Laporan SAP disusun per tahun anggaran — rentang tidak boleh melintasi tahun', { dari: 'Harus di tahun yang sama' });
  const y = Number(sampai.slice(0, 4));
  if (y < 2000 || y > 2100) throw new AppError(422, 'VALIDATION_ERROR', 'Tahun tidak valid', { sampai: 'Tahun 2000–2100' });
  return { dari, sampai };
}
const tahunLalu = (d) => `${Number(d.slice(0, 4)) - 1}${d.slice(4) === '-02-29' ? '-02-28' : d.slice(4)}`;

// ---------------------------------------------------------------------------
// Pengaturan bentuk pengelolaan
// ---------------------------------------------------------------------------
const bentukSchema = z.object({
  bentuk: z.enum(BENTUK),
  nama_satker: zx.optStr(150),
  kode_satker: zx.optStr(40),
  kode_skpd: zx.optStr(40),
  pemimpin_nama: zx.optStr(150),
  pemimpin_nip: zx.optStr(30),
  pejabat_keuangan_nama: zx.optStr(150),
  pejabat_keuangan_nip: zx.optStr(30),
  dasar_penetapan: zx.optStr(255),
}).strict();

router.get('/pengaturan', LIHAT, async (_req, res) => ok(res, { ...(await getBentuk()), pilihan: BENTUK }));

router.put('/pengaturan', KELOLA, validate({ body: bentukSchema }), async (req, res) => {
  const nilai = { ...BENTUK_DEFAULT, ...Object.fromEntries(Object.entries(req.body).map(([k, v]) => [k, v ?? ''])) };
  await query(
    "INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES ('bentuk_pengelolaan', ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(nilai), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: 'bentuk_pengelolaan', data: nilai });
  return ok(res, nilai);
});

// ---------------------------------------------------------------------------
// Pos SAP
// ---------------------------------------------------------------------------
router.get('/pos', LIHAT, async (_req, res) => ok(res, await muatPos()));

const posSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^(LRA|LO|N)\.[A-Z0-9_.]{2,34}$/, 'Format: LRA.xxx / LO.xxx / N.xxx'),
  kode_resmi: zx.optStr(40),
  nama: zx.str(150),
  laporan: z.enum(['LRA', 'LO', 'NERACA']),
  kelompok: z.enum([...KELOMPOK.LRA, ...KELOMPOK.LO, ...KELOMPOK.NERACA]),
  urutan: zx.numOr(0, z.number().int().min(0).max(9999)),
  aktif: zx.bool().default(true),
  keterangan: zx.optStr(255),
}).strict();

function cekKelompok(laporan, kelompok, kode) {
  if (!KELOMPOK[laporan].includes(kelompok)) throw new AppError(422, 'VALIDATION_ERROR', `Kelompok ${kelompok} bukan bagian laporan ${laporan}`, { kelompok: 'Tidak sesuai laporan' });
  const prefix = laporan === 'NERACA' ? 'N.' : `${laporan}.`;
  if (kode && !kode.startsWith(prefix)) throw new AppError(422, 'VALIDATION_ERROR', `Kode pos ${laporan} harus diawali ${prefix}`, { kode: `Awali dengan ${prefix}` });
}

router.post('/pos', KELOLA, validate({ body: posSchema }), async (req, res) => {
  const b = req.body;
  cekKelompok(b.laporan, b.kelompok, b.kode);
  if (await queryOne('SELECT id FROM sap_pos WHERE kode = ?', [b.kode])) throw new AppError(409, 'DUPLICATE', `Kode pos ${b.kode} sudah ada`, { kode: 'Sudah dipakai' });
  const r = await query('INSERT INTO sap_pos (kode, kode_resmi, nama, laporan, kelompok, urutan, aktif, keterangan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [b.kode, b.kode_resmi ?? null, b.nama, b.laporan, b.kelompok, b.urutan, b.aktif ? 1 : 0, b.keterangan ?? null]);
  await audit(req, { aksi: 'CREATE', entitas: 'sap_pos', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM sap_pos WHERE id = ?', [r.insertId]));
});

router.patch('/pos/:id', KELOLA, validate({ body: partialUpdate(posSchema.omit({ kode: true, laporan: true })) }), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne('SELECT * FROM sap_pos WHERE id = ?', [id]);
  if (!p) throw NotFound('Pos SAP');
  const b = req.body;
  if (b.kelompok && b.kelompok !== p.kelompok) {
    if (p.bawaan) throw Conflict('Kelompok pos standar tidak dapat diubah');
    cekKelompok(p.laporan, b.kelompok);
  }
  if (b.aktif === false && p.bawaan) throw Conflict('Pos standar tidak dapat dinonaktifkan');
  const kolom = ['kode_resmi', 'nama', 'kelompok', 'urutan', 'aktif', 'keterangan'].filter((k) => b[k] !== undefined);
  if (kolom.length) await query(`UPDATE sap_pos SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((k) => (typeof b[k] === 'boolean' ? (b[k] ? 1 : 0) : b[k])), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_pos', entitasId: id, data: b });
  return ok(res, await queryOne('SELECT * FROM sap_pos WHERE id = ?', [id]));
});

// ---------------------------------------------------------------------------
// Pemetaan akun SAK → pos SAP
// ---------------------------------------------------------------------------
router.get('/pemetaan', LIHAT, async (req, res) => {
  const P = await petaEfektif();
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 60);
  const tipe = String(req.query.tipe ?? '');
  const sumber = String(req.query.sumber ?? '');
  const ringkas = (p) => (p ? { id: p.id, kode: p.kode, nama: p.nama, kode_resmi: p.kode_resmi } : null);
  const rows = P.akun
    .filter((a) => !a.is_header)
    .filter((a) => (!q || a.kode.toLowerCase().includes(q) || a.nama.toLowerCase().includes(q)) && (!tipe || a.tipe === tipe))
    .map((a) => {
      const m = P.peta.get(a.id);
      const bawaan = pemetaanBawaan(a);
      return {
        akun_id: a.id, kode: a.kode, nama: a.nama, tipe: a.tipe, kategori: a.kategori, aktif: Boolean(a.aktif), kas: a.tipe === 'ASET' && a.arus_kas === 'KAS',
        sumber: m.sumber, lra: ringkas(m.lra), lo: ringkas(m.lo), neraca: ringkas(m.neraca),
        bawaan: { lra: bawaan.lra, lo: bawaan.lo, neraca: bawaan.neraca },
      };
    })
    .filter((r) => !sumber || r.sumber === sumber);
  return ok(res, { rows, eksplisit: [...P.peta.values()].filter((m) => m.sumber === 'EKSPLISIT').length });
});

const pemetaanSchema = z.object({
  items: z.array(z.object({
    akun_id: zx.id('Akun wajib dipilih'),
    lra_pos_id: zx.optId(),
    lo_pos_id: zx.optId(),
    neraca_pos_id: zx.optId(),
    keterangan: zx.optStr(255),
  }).strict()).min(1).max(500),
}).strict();

router.put('/pemetaan', KELOLA, validate({ body: pemetaanSchema }), async (req, res) => {
  const pos = new Map((await muatPos()).map((p) => [p.id, p]));
  await transaction(async (conn) => {
    for (const [i, it] of req.body.items.entries()) {
      const a = await queryOne('SELECT id, kode, tipe, arus_kas, is_header FROM akun WHERE id = ?', [it.akun_id], conn);
      const f = (k) => `items.${i}.${k}`;
      if (!a || a.is_header) throw new AppError(422, 'VALIDATION_ERROR', `Akun #${it.akun_id} tidak ditemukan / akun header`, { [f('akun_id')]: 'Akun rinci wajib' });
      const pl = it.lra_pos_id ? pos.get(it.lra_pos_id) : null;
      const po = it.lo_pos_id ? pos.get(it.lo_pos_id) : null;
      const pn = it.neraca_pos_id ? pos.get(it.neraca_pos_id) : null;
      if (it.lra_pos_id && pl?.laporan !== 'LRA') throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: pos LRA tidak valid`, { [f('lra_pos_id')]: 'Pilih pos LRA' });
      if (it.lo_pos_id && po?.laporan !== 'LO') throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: pos LO tidak valid`, { [f('lo_pos_id')]: 'Pilih pos LO' });
      if (it.neraca_pos_id && pn?.laporan !== 'NERACA') throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: pos Neraca tidak valid`, { [f('neraca_pos_id')]: 'Pilih pos Neraca' });
      const labaRugi = a.tipe === 'PENDAPATAN' || a.tipe === 'BEBAN';
      if (labaRugi) {
        if (!po) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: akun ${a.tipe.toLowerCase()} wajib dipetakan ke pos LO`, { [f('lo_pos_id')]: 'Wajib' });
        if (!LO_PER_TIPE[a.tipe].includes(po.kelompok)) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: pos LO kelompok ${po.kelompok} tidak sesuai akun ${a.tipe}`, { [f('lo_pos_id')]: 'Kelompok tidak sesuai' });
        if (pn) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: akun laba rugi tidak dipetakan ke Neraca (masuk Ekuitas otomatis)`, { [f('neraca_pos_id')]: 'Kosongkan' });
      } else {
        if (!pn) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: akun ${a.tipe.toLowerCase()} wajib dipetakan ke pos Neraca`, { [f('neraca_pos_id')]: 'Wajib' });
        if (!NERACA_PER_TIPE[a.tipe].includes(pn.kelompok)) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: pos Neraca kelompok ${pn.kelompok} tidak sesuai akun ${a.tipe}`, { [f('neraca_pos_id')]: 'Kelompok tidak sesuai' });
        if (po) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: hanya akun pendapatan/beban yang punya pos LO`, { [f('lo_pos_id')]: 'Kosongkan' });
      }
      if (a.tipe === 'ASET' && a.arus_kas === 'KAS' && pl) throw new AppError(422, 'VALIDATION_ERROR', `${a.kode}: akun kas adalah sumber arus kas, tidak punya pos LRA`, { [f('lra_pos_id')]: 'Kosongkan' });
      await query(
        `INSERT INTO sap_pemetaan (akun_id, lra_pos_id, lo_pos_id, neraca_pos_id, keterangan, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE lra_pos_id = VALUES(lra_pos_id), lo_pos_id = VALUES(lo_pos_id), neraca_pos_id = VALUES(neraca_pos_id), keterangan = VALUES(keterangan), updated_by = VALUES(updated_by)`,
        [a.id, pl?.id ?? null, po?.id ?? null, pn?.id ?? null, it.keterangan ?? null, req.user.id],
        conn,
      );
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_pemetaan', data: { items: req.body.items } });
  return ok(res, { disimpan: req.body.items.length });
});

router.delete('/pemetaan/:akunId', KELOLA, async (req, res) => {
  const id = paramId(req, 'akunId');
  const r = await query('DELETE FROM sap_pemetaan WHERE akun_id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Pemetaan eksplisit');
  await audit(req, { aksi: 'DELETE', entitas: 'sap_pemetaan', entitasId: id });
  return ok(res, { akun_id: id });
});

// ---------------------------------------------------------------------------
// Laporan
// ---------------------------------------------------------------------------
const LAPORAN = {
  lra: (d, s, P) => S.laporanRealisasiAnggaran(d, s, P),
  lo: (d, s, P) => S.laporanOperasional(d, s, P),
  neraca: (_d, s, P) => S.neraca(s, P),
  lpe: (d, s, P) => S.perubahanEkuitas(d, s, P),
  lak: (d, s, P) => S.laporanArusKas(d, s, P),
  sal: (d, s, P) => S.perubahanSal(d, s, P),
};

router.get('/laporan/lra/ekspor', LIHAT, async (req, res) => {
  const bentuk = await assertSapAktif();
  const { dari, sampai } = rentang(req.query);
  const lra = await S.laporanRealisasiAnggaran(dari, sampai);
  const baris = lra.sections.filter((s) => s.kelompok !== 'NON_ANGGARAN').flatMap((s) => s.baris.map((b) => ({ ...b, kelompok: s.kelompok })));
  return kirimEkspor(req, res, { bentuk, nama: `LRA-${dari}-${sampai}`, judul: `Laporan Realisasi Anggaran ${dari} s.d. ${sampai}`, baris: baris.map((b) => ({ kode_resmi: b.kode_resmi, nama: b.nama, kelompok: b.kelompok, anggaran: b.anggaran, realisasi: b.realisasi })) });
});

router.get('/laporan/:jenis', LIHAT, async (req, res) => {
  const fn = LAPORAN[req.params.jenis];
  if (!fn) throw NotFound('Jenis laporan');
  await assertSapAktif();
  const { dari, sampai } = rentang(req.query);
  const P = await petaEfektif();
  const kini = await fn(dari, sampai, P);
  const banding = req.query.banding === '1' ? await fn(tahunLalu(dari), tahunLalu(sampai), P) : null;
  return ok(res, { kini, banding });
});

// ---------------------------------------------------------------------------
// Ekspor (SIPD-BLUD / SAKTI)
// ---------------------------------------------------------------------------
const PROFIL = {
  // ASUMSI — lihat kepala berkas. SIPD-BLUD: kode rekening Permendagri 90/2019; SAKTI: akun BAS 6 digit.
  SIPD_BLUD: { sep: ';', kolom: ['kode_rekening', 'uraian', 'anggaran', 'realisasi'], nilai: (b) => [b.kode_resmi, b.nama, b.anggaran ?? 0, b.realisasi] },
  SAKTI: { sep: ',', kolom: ['kode_akun', 'uraian_akun', 'jumlah'], nilai: (b) => [b.kode_resmi, b.nama, b.realisasi] },
};

async function kirimEkspor(req, res, { bentuk, nama, judul, baris }) {
  const profil = String(req.query.profil ?? (bentuk.bentuk === 'BLU' ? 'SAKTI' : 'SIPD_BLUD')).toUpperCase();
  const format = String(req.query.format ?? 'csv').toLowerCase();
  const p = PROFIL[profil];
  if (!p) throw BadRequest('Profil ekspor: SIPD_BLUD atau SAKTI');
  if (!['csv', 'xlsx'].includes(format)) throw BadRequest('Format: csv atau xlsx');
  const isi = baris.filter((b) => toSen(b.realisasi) !== 0 || toSen(b.anggaran ?? 0) !== 0);
  if (!isi.length) throw new AppError(404, 'NOT_FOUND', 'Tidak ada realisasi/anggaran pada periode ini');
  const tanpa = isi.filter((b) => !b.kode_resmi).map((b) => b.nama);
  if (tanpa.length) throw new AppError(422, 'KODE_RESMI_KOSONG', `Kode rekening resmi belum diisi untuk: ${tanpa.join(', ')}. Isi di Laporan SAP → Pemetaan → Pos SAP.`, { kode_resmi: tanpa.join(', ') });
  await audit(req, { aksi: 'PRINT', entitas: 'ekspor_sap', entitasId: nama, data: { profil, format, baris: isi.length } });
  res.setHeader('Cache-Control', 'no-store');
  const file = `${nama}-${profil}`;
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}.csv"`);
    return res.send('﻿' + csvLine(p.kolom, p.sep) + isi.map((b) => csvLine(p.nilai(b), p.sep)).join(''));
  }
  const buf = await xlsxBuffer(
    { sheetName: profil, title: judul, subtitle: [`${bentuk.nama_satker || (await getSetting('rumah_sakit'))?.nama || ''} · ${bentuk.bentuk} · kode ${bentuk.kode_satker || bentuk.kode_skpd || '-'}`, `Profil ${profil} — sesuaikan kolom dengan templat unggah aplikasi.`], columns: p.kolom.map((h, i) => ({ header: h, width: i === 1 ? 50 : 20, format: i >= 2 ? 'rupiah' : 'text' })), autoFilter: false },
    isi.map((b) => p.nilai(b)),
  );
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file}.xlsx"`);
  return res.send(buf);
}

// ---------------------------------------------------------------------------
// CaLK ringkas
// ---------------------------------------------------------------------------
const CALK_BAGIAN = ['informasi_umum', 'kebijakan_keuangan', 'kebijakan_akuntansi', 'penjelasan_pos', 'pengungkapan_lain'];

function calkBawaan(bentuk, rs, tahun) {
  const nama = bentuk.nama_satker || rs?.nama || 'Rumah Sakit';
  const dasar = bentuk.bentuk === 'BLUD' ? 'Permendagri 79 Tahun 2018 tentang Badan Layanan Umum Daerah' : 'PP 23 Tahun 2005 jo. PP 74 Tahun 2012 dan PMK 220/PMK.05/2016';
  return {
    informasi_umum: `${nama} menerapkan Pola Pengelolaan Keuangan ${bentuk.bentuk}${bentuk.dasar_penetapan ? ` berdasarkan ${bentuk.dasar_penetapan}` : ''}. Laporan keuangan tahun ${tahun} disusun sesuai ${dasar}.`,
    kebijakan_keuangan: `Anggaran tahun ${tahun} disusun dalam Rencana Bisnis dan Anggaran (RBA) dengan pola anggaran fleksibel dalam ambang batas yang ditetapkan. Ikhtisar pencapaian pendapatan dan belanja disajikan pada tabel di bawah.`,
    kebijakan_akuntansi: 'Laporan keuangan disusun berdasarkan Standar Akuntansi Pemerintahan berbasis akrual (PP 71 Tahun 2010): pendapatan-LO dan beban diakui saat hak/kewajiban timbul; pendapatan-LRA dan belanja diakui saat kas diterima/dikeluarkan dari rekening kas BLU/BLUD. Persediaan dinilai berdasarkan harga perolehan per batch. Aset tetap dicatat sebesar harga perolehan dan disusutkan dengan metode garis lurus. Piutang disajikan sebesar nilai bersih yang dapat direalisasikan setelah penyisihan berdasarkan umur piutang. Pembukuan harian menggunakan SAK; laporan SAP diturunkan dari jurnal yang sama melalui pemetaan akun.',
    penjelasan_pos: 'Rincian per pos LRA, LO dan Neraca disajikan pada tabel. Penjelasan atas selisih signifikan antara anggaran dan realisasi:',
    pengungkapan_lain: '',
  };
}

router.get('/calk/:tahun', LIHAT, async (req, res) => {
  const bentuk = await assertSapAktif();
  const tahun = Number(req.params.tahun);
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) throw BadRequest('Tahun tidak valid');
  const h = formatDate();
  const sampai = Number(h.slice(0, 4)) === tahun ? h : `${tahun}-12-31`;
  const [row, rs, paket] = await Promise.all([queryOne('SELECT isi, updated_at FROM sap_calk WHERE tahun = ?', [tahun]), getSetting('rumah_sakit'), S.paketLaporan(`${tahun}-01-01`, sampai)]);
  const isi = { ...calkBawaan(bentuk, rs, tahun), ...(row?.isi ?? {}) };
  return ok(res, {
    tahun, sampai, bentuk, rs: { nama: rs?.nama ?? '', alamat: rs?.alamat ?? '', kota: rs?.kota ?? '' }, isi, tersimpan: Boolean(row), updated_at: row?.updated_at ?? null,
    angka: {
      pendapatan: paket.lra.total_pendapatan, belanja: paket.lra.total_belanja, surplus_lra: paket.lra.surplus_defisit, pembiayaan: paket.lra.pembiayaan, silpa: paket.lra.silpa,
      surplus_lo: paket.lo.surplus_lo, total_aset: paket.neraca.total_aset, total_kewajiban: paket.neraca.total_kewajiban, total_ekuitas: paket.neraca.total_ekuitas,
      kas_awal: paket.lra.kas_awal, kas_akhir: paket.lra.kas_akhir,
    },
    lra: paket.lra.sections, lo: paket.lo.sections, neraca: paket.neraca.sections,
    kecocokan: { lra: paket.lra.cocok, lo: paket.lo.cocok, neraca: paket.neraca.cocok_sak, lpe: paket.lpe.cocok, lak: paket.lak.cocok, sal: paket.sal.cocok },
  });
});

router.put('/calk/:tahun', KELOLA, validate({ body: z.object(Object.fromEntries(CALK_BAGIAN.map((k) => [k, z.string().max(10_000, 'Maksimal 10.000 karakter').optional()]))).strict() }), async (req, res) => {
  const bentuk = await assertSapAktif();
  const tahun = Number(req.params.tahun);
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) throw BadRequest('Tahun tidak valid');
  // Bagian yang tidak dikirim tetap (tersimpan atau templat bawaan) — tidak terhapus diam-diam.
  const [lama, rs] = await Promise.all([queryOne('SELECT isi FROM sap_calk WHERE tahun = ?', [tahun]), getSetting('rumah_sakit')]);
  const isi = { ...calkBawaan(bentuk, rs, tahun), ...(lama?.isi ?? {}), ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
  await query('INSERT INTO sap_calk (tahun, isi, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE isi = VALUES(isi), updated_by = VALUES(updated_by)', [tahun, JSON.stringify(isi), req.user.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_calk', entitasId: tahun, data: { bagian: Object.keys(req.body) } });
  return ok(res, { tahun, isi });
});

// ---------------------------------------------------------------------------
// SP3B
// ---------------------------------------------------------------------------
const SP3B_SELECT = `SELECT s.*, u1.nama AS dibuat_nama, u2.nama AS diajukan_nama, u3.nama AS diputus_nama
  FROM sap_sp3b s LEFT JOIN pengguna u1 ON u1.id = s.dibuat_oleh LEFT JOIN pengguna u2 ON u2.id = s.diajukan_oleh LEFT JOIN pengguna u3 ON u3.id = s.diputus_oleh`;

async function detailSp3b(id) {
  const s = await queryOne(`${SP3B_SELECT} WHERE s.id = ?`, [id]);
  if (!s) throw NotFound('SP3B');
  return s;
}

router.get('/sp3b', LIHAT, async (req, res) => {
  await assertSapAktif();
  const tahun = Number(req.query.tahun);
  const rows = await query(`${SP3B_SELECT} ${Number.isInteger(tahun) && tahun > 1999 ? 'WHERE YEAR(s.dari) = ?' : ''} ORDER BY s.dari DESC, s.id DESC LIMIT 200`, Number.isInteger(tahun) && tahun > 1999 ? [tahun] : []);
  return ok(res, rows.map(({ ringkasan, ...r }) => (void ringkasan, r)));
});

router.get('/sp3b/:id', LIHAT, async (req, res) => {
  await assertSapAktif();
  const s = await detailSp3b(paramId(req));
  // Bandingkan snapshot dengan buku besar terkini (jurnal susulan/pembalik setelah diajukan).
  const kini = await S.hitungSp3b(String(s.dari), String(s.sampai));
  const berubah = ['total_pendapatan', 'total_belanja', 'pembiayaan_neto', 'saldo_akhir'].filter((k) => toSen(kini[k]) !== toSen(s[k]));
  return ok(res, { ...s, berubah_sejak_dihitung: berubah, terkini: berubah.length ? { total_pendapatan: kini.total_pendapatan, total_belanja: kini.total_belanja, pembiayaan_neto: kini.pembiayaan_neto, saldo_akhir: kini.saldo_akhir } : null });
});

const periodeSchema = z.object({ dari: zx.date(), sampai: zx.date(), catatan: zx.optStr(500) }).strict();

async function simpanHitung(conn, id, h) {
  await query(
    `UPDATE sap_sp3b SET ringkasan = ?, saldo_awal = ?, total_pendapatan = ?, total_belanja = ?, pembiayaan_neto = ?, non_anggaran_neto = ?, saldo_akhir = ?, dihitung_at = NOW() WHERE id = ?`,
    [JSON.stringify({ rows: h.rows, tanpa_kode_resmi: h.tanpa_kode_resmi, cocok: h.cocok }), h.saldo_awal, h.total_pendapatan, h.total_belanja, h.pembiayaan_neto, h.non_anggaran_neto, h.saldo_akhir, id],
    conn,
  );
}

router.post('/sp3b', SP3B, validate({ body: periodeSchema }), async (req, res) => {
  const bentuk = await assertSapAktif();
  const b = req.body;
  if (b.sampai < b.dari) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal akhir sebelum tanggal awal', { sampai: 'Sebelum tanggal awal' });
  if (b.dari.slice(0, 4) !== b.sampai.slice(0, 4)) throw new AppError(422, 'VALIDATION_ERROR', 'Periode SP3B tidak boleh melintasi tahun anggaran', { sampai: 'Harus tahun yang sama' });
  if (b.sampai > formatDate()) throw new AppError(422, 'VALIDATION_ERROR', 'Periode SP3B belum berakhir', { sampai: 'Tidak boleh melewati hari ini' });
  const h = await S.hitungSp3b(b.dari, b.sampai);
  const id = await transaction(async (conn) => {
    // Serialkan pembuatan per bentuk lalu tolak periode yang tumpang tindih dengan SP3B aktif.
    await query('SELECT id FROM sap_sp3b WHERE bentuk = ? FOR UPDATE', [bentuk.bentuk], conn);
    const tumpang = await queryOne("SELECT nomor FROM sap_sp3b WHERE bentuk = ? AND status IN ('DRAFT','DIAJUKAN','DISAHKAN','DIKEMBALIKAN') AND dari <= ? AND sampai >= ? LIMIT 1", [bentuk.bentuk, b.sampai, b.dari], conn);
    if (tumpang) throw new AppError(409, 'CONFLICT', `Periode tumpang tindih dengan ${tumpang.nomor}`, { dari: 'Periode sudah tercakup SP3B lain' });
    const nomor = await nextDailyNo(conn, 'SP3B', new Date(`${b.sampai}T00:00:00`));
    const r = await query('INSERT INTO sap_sp3b (nomor, bentuk, dari, sampai, ringkasan, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)', [nomor, bentuk.bentuk, b.dari, b.sampai, '{}', b.catatan ?? null, req.user.id], conn);
    await simpanHitung(conn, r.insertId, h);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sap_sp3b', entitasId: id, data: b });
  return created(res, await detailSp3b(id));
});

/** Kunci SP3B & pastikan statusnya termasuk `boleh`. */
async function kunciSp3b(conn, id, boleh) {
  const s = await queryOne('SELECT * FROM sap_sp3b WHERE id = ? FOR UPDATE', [id], conn);
  if (!s) throw NotFound('SP3B');
  if (!boleh.includes(s.status)) throw Conflict(`SP3B berstatus ${s.status}`);
  return s;
}

router.post('/sp3b/:id/hitung-ulang', SP3B, async (req, res) => {
  await assertSapAktif();
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await kunciSp3b(conn, id, ['DRAFT', 'DIKEMBALIKAN']);
    await simpanHitung(conn, id, await S.hitungSp3b(String(s.dari), String(s.sampai)));
    if (s.status === 'DIKEMBALIKAN') await query("UPDATE sap_sp3b SET status = 'DRAFT' WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_sp3b', entitasId: id, data: { hitung_ulang: true } });
  return ok(res, await detailSp3b(id));
});

router.post('/sp3b/:id/ajukan', SP3B, async (req, res) => {
  await assertSapAktif();
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await kunciSp3b(conn, id, ['DRAFT']);
    const h = await S.hitungSp3b(String(s.dari), String(s.sampai));
    if (h.tanpa_kode_resmi.length) throw new AppError(422, 'KODE_RESMI_KOSONG', `Isi kode rekening resmi pos: ${h.tanpa_kode_resmi.join(', ')}`, { kode_resmi: h.tanpa_kode_resmi.join(', ') });
    if (!h.cocok) throw Conflict('Rekonsiliasi kas tidak cocok — periksa jurnal kas periode ini');
    await simpanHitung(conn, id, h);
    await query("UPDATE sap_sp3b SET status = 'DIAJUKAN', diajukan_oleh = ?, diajukan_at = NOW() WHERE id = ?", [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_sp3b', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, await detailSp3b(id));
});

router.post('/sp3b/:id/sahkan', SP3B, validate({ body: z.object({ sp2b_nomor: zx.str(60, 'Nomor SP2B wajib diisi'), sp2b_tanggal: zx.date(), catatan: zx.optStr(500) }).strict() }), async (req, res) => {
  await assertSapAktif();
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await kunciSp3b(conn, id, ['DIAJUKAN']);
    if (req.body.sp2b_tanggal < String(s.sampai)) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal SP2B tidak boleh sebelum akhir periode', { sp2b_tanggal: 'Sebelum akhir periode' });
    await query("UPDATE sap_sp3b SET status = 'DISAHKAN', sp2b_nomor = ?, sp2b_tanggal = ?, catatan = COALESCE(?, catatan), diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.sp2b_nomor, req.body.sp2b_tanggal, req.body.catatan ?? null, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_sp3b', entitasId: id, data: { status: 'DISAHKAN', ...req.body } });
  return ok(res, await detailSp3b(id));
});

router.post('/sp3b/:id/kembalikan', SP3B, validate({ body: z.object({ catatan: zx.str(500, 'Alasan pengembalian wajib diisi') }).strict() }), async (req, res) => {
  await assertSapAktif();
  const id = paramId(req);
  await transaction(async (conn) => {
    await kunciSp3b(conn, id, ['DIAJUKAN']);
    await query("UPDATE sap_sp3b SET status = 'DIKEMBALIKAN', catatan = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.catatan, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sap_sp3b', entitasId: id, data: { status: 'DIKEMBALIKAN', catatan: req.body.catatan } });
  return ok(res, await detailSp3b(id));
});

router.post('/sp3b/:id/batal', SP3B, validate({ body: z.object({ alasan: zx.str(500, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  await assertSapAktif();
  const id = paramId(req);
  await transaction(async (conn) => {
    await kunciSp3b(conn, id, ['DRAFT', 'DIKEMBALIKAN']);
    await query("UPDATE sap_sp3b SET status = 'BATAL', catatan = ? WHERE id = ?", [req.body.alasan, id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'sap_sp3b', entitasId: id, data: req.body });
  return ok(res, await detailSp3b(id));
});

router.get('/sp3b/:id/ekspor', LIHAT, async (req, res) => {
  const bentuk = await assertSapAktif();
  const s = await detailSp3b(paramId(req));
  const rows = (s.ringkasan?.rows ?? []).filter((r) => r.kelompok !== 'NON_ANGGARAN');
  return kirimEkspor(req, res, { bentuk, nama: s.nomor, judul: `SP3B ${s.nomor} — ${s.dari} s.d. ${s.sampai}`, baris: rows.map((r) => ({ kode_resmi: r.kode_resmi, nama: r.nama, anggaran: null, realisasi: r.jumlah })) });
});

export default { prefix: '/blu', router };
