/**
 * KAMAR OPERASI LANJUT (P2-04, migrasi 642) — dipasang di router /api/v1/kamar-operasi.
 *
 *   GET    /pra-operasi-definisi
 *   GET    /jadwal/:jid/pra-operasi                     data + info otomatis (consent, darah, TTV terakhir, alergi)
 *   PUT    /jadwal/:jid/pra-operasi                     checklist kesiapan pra-operasi (perawat ruangan)
 *   POST   /jadwal/:jid/pra-operasi/terima  { waktu? }  serah terima diterima perawat OK → masuk_ok_at
 *   POST   /jadwal/:jid/keluar-ok           { waktu? }  pasien keluar kamar operasi (wheels out)
 *   GET    /jadwal/:jid/paket-steril                    set/paket CSSD yang dipakai
 *   POST   /jadwal/:jid/paket-steril        { no_paket } pindai label paket (validasi steril)
 *   DELETE /paket-steril/:pakaiId           { alasan }  batalkan pindaian (sebelum operasi selesai)
 *   GET    /paket-steril/telusur?no_paket=|load_id=     pasien yang memakai paket / load (recall)
 *   GET    /utilisasi?dari=&sampai=&ruang_ok=&jam_buka=07:00&jam_tutup=15:00&hari_kerja=1-6&toleransi=15
 *
 * Checklist pra-operasi melengkapi WHO Surgical Safety Checklist (Sign In/Time Out/Sign Out yang
 * sudah ada) — mencakup persiapan di ruangan & serah terima ke OK (STARKES SKP 4; WHO Guidelines
 * for Safe Surgery 2009). Penerima serah terima harus petugas BERBEDA dari penyiap (verifikasi ganda).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { paramDariTabel, assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { alasanTolakDistribusi } from '../cssd/cssd.service.js';

// -----------------------------------------------------------------------------
// Definisi checklist pra-operasi
// -----------------------------------------------------------------------------
export const PRA_OPERASI = [
  { key: 'identitas', label: 'Identitas pasien diverifikasi (2 identitas) & gelang identitas terpasang', wajib: true },
  { key: 'consent_bedah', label: 'Persetujuan tindakan bedah sudah ditandatangani', wajib: true },
  { key: 'consent_anestesi', label: 'Persetujuan anestesi / sedasi sudah ditandatangani', wajib: true },
  { key: 'penandaan', label: 'Penandaan lokasi operasi sudah dilakukan operator (atau tidak relevan)', wajib: true },
  { key: 'asesmen_pra_bedah', label: 'Asesmen pra-bedah DPJP terdokumentasi', wajib: true },
  { key: 'asesmen_pra_anestesi', label: 'Asesmen pra-anestesi / pra-sedasi sudah dilakukan', wajib: true },
  { key: 'puasa', label: 'Puasa sesuai instruksi anestesi', wajib: true },
  { key: 'penunjang', label: 'Hasil penunjang (lab, radiologi, EKG) tersedia & dibawa', wajib: true },
  { key: 'darah', label: 'Darah tersedia / crossmatch sesuai instruksi (atau tidak diperlukan)', wajib: true },
  { key: 'alergi', label: 'Riwayat alergi dikonfirmasi & tercatat', wajib: true },
  { key: 'premedikasi', label: 'Premedikasi / antibiotik profilaksis sesuai instruksi (atau tidak ada)', wajib: true },
  { key: 'perhiasan', label: 'Perhiasan, gigi palsu, lensa kontak, cat kuku & riasan dilepas', wajib: true },
  { key: 'akses_iv', label: 'Akses intravena terpasang & paten', wajib: true },
  { key: 'alat_bantu', label: 'Alat bantu (kacamata, alat dengar, prostesis) dilepas & dicatat', wajib: false },
  { key: 'persiapan_kulit', label: 'Persiapan kulit / area operasi sesuai instruksi', wajib: false },
  { key: 'berkemih', label: 'Kandung kemih dikosongkan / kateter terpasang', wajib: false },
  { key: 'baju_operasi', label: 'Pasien memakai baju operasi', wajib: false },
];

export function praOperasiLengkap(data) {
  if (!data?.selesai) return false;
  return PRA_OPERASI.filter((i) => i.wajib).every((i) => data.items?.[i.key] === true);
}

export function statusPraOperasi(data) {
  if (!data) return 'BELUM';
  if (data.diterima) return 'DITERIMA';
  return praOperasiLengkap(data) ? 'SIAP' : 'PROSES';
}

// -----------------------------------------------------------------------------
// Utilisasi (fungsi murni — diuji di tests/klinis-kritis.test.js)
// -----------------------------------------------------------------------------
const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : null);
const menitAntara = (a, b) => (a !== null && b !== null ? Math.round((b - a) / 60_000) : null);
const median = (arr) => {
  const a = arr.filter((x) => x !== null && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round(((a[m - 1] + a[m]) / 2) * 10) / 10;
};
const rata = (arr) => {
  const a = arr.filter((x) => x !== null && Number.isFinite(x));
  return a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null;
};
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

/** Daftar tanggal YYYY-MM-DD dalam rentang yang hari-nya termasuk `hariKerja` (0=Minggu … 6=Sabtu). */
export function hariOperasional(dari, sampai, hariKerja = [1, 2, 3, 4, 5, 6]) {
  const out = [];
  for (let d = new Date(`${dari}T12:00:00`); formatDate(d) <= sampai; d.setDate(d.getDate() + 1)) {
    if (hariKerja.includes(d.getDay())) out.push(formatDate(d));
  }
  return out;
}

/** "1-6" / "1,2,3,4,5" → [1..6]. */
export function parseHariKerja(s) {
  const t = String(s ?? '1-6').trim();
  if (/^\d-\d$/.test(t)) {
    const [a, b] = t.split('-').map(Number);
    return Array.from({ length: b - a + 1 }, (_, i) => a + i).filter((x) => x >= 0 && x <= 6);
  }
  return [...new Set(t.split(',').map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))];
}

/**
 * Hitung utilisasi kamar operasi.
 * @param {object[]} rows  jadwal_operasi (+ ruang_nama)
 * @param {{dari, sampai, jamBuka:'HH:mm', jamTutup:'HH:mm', hariKerja:number[], toleransi:number, ruang:{id,nama}[]}} o
 */
export function hitungUtilisasi(rows, o) {
  const [bh, bm] = o.jamBuka.split(':').map(Number);
  const [th, tm] = o.jamTutup.split(':').map(Number);
  const menitBlok = th * 60 + tm - (bh * 60 + bm);
  if (menitBlok <= 0) throw BadRequest('Jam tutup harus setelah jam buka');
  const hari = hariOperasional(o.dari, o.sampai, o.hariKerja);

  const kasus = rows.map((r) => {
    const masuk = toMs(r.masuk_ok_at ?? r.mulai_at);
    const keluar = toMs(r.keluar_ok_at ?? r.selesai_at);
    const rencana = r.jam_mulai ? toMs(`${String(r.tanggal_operasi).slice(0, 10)} ${String(r.jam_mulai).slice(0, 8)}`) : null;
    // Menit di dalam jam operasional hari itu.
    let dalamJam = 0;
    if (masuk !== null && keluar !== null && keluar > masuk) {
      const tgl = String(r.tanggal_operasi).slice(0, 10);
      const buka = toMs(`${tgl} ${o.jamBuka}:00`);
      const tutup = toMs(`${tgl} ${o.jamTutup}:00`);
      const hariOps = hari.includes(tgl);
      dalamJam = hariOps ? Math.max(0, Math.min(keluar, tutup) - Math.max(masuk, buka)) / 60_000 : 0;
    }
    const durasiRuang = keluar !== null && masuk !== null && keluar > masuk ? menitAntara(masuk, keluar) : null;
    return {
      ...r,
      _masuk: masuk,
      _keluar: keluar,
      _rencana: rencana,
      durasi_rencana: Number(r.durasi_menit) || null,
      durasi_ruang: durasiRuang,
      durasi_operasi: r.mulai_at && r.selesai_at ? menitAntara(toMs(r.mulai_at), toMs(r.selesai_at)) : null,
      menit_dalam_jam: Math.round(dalamJam),
      menit_luar_jam: durasiRuang !== null ? Math.max(0, durasiRuang - Math.round(dalamJam)) : null,
      terlambat_mulai: rencana !== null && masuk !== null ? menitAntara(rencana, masuk) : null,
    };
  });

  const aktual = (k) => k.status === 'SELESAI' || k.status === 'BERLANGSUNG';
  const ringkas = (ks, nRuang) => {
    const selesai = ks.filter((k) => k.status === 'SELESAI');
    const batal = ks.filter((k) => k.status === 'BATAL');
    const tunda = ks.filter((k) => k.status === 'DITUNDA' || Number(k.pernah_ditunda) === 1);
    const tersedia = hari.length * menitBlok * nRuang;
    const terpakai = ks.filter(aktual).reduce((s, k) => s + k.menit_dalam_jam, 0);
    // Kasus pertama per ruang per hari: elektif dengan jam rencana paling awal yang terlaksana.
    const pertama = new Map();
    for (const k of ks.filter((x) => x.prioritas === 'ELEKTIF' && aktual(x) && x._rencana !== null && x._masuk !== null)) {
      const key = `${k.ruang_ok}|${String(k.tanggal_operasi).slice(0, 10)}`;
      if (!pertama.has(key) || k._rencana < pertama.get(key)._rencana) pertama.set(key, k);
    }
    const fc = [...pertama.values()];
    const tepat = fc.filter((k) => k.terlambat_mulai <= o.toleransi);
    // Turnover: jeda keluar kasus sebelumnya → masuk kasus berikutnya (ruang & hari sama, ≤ 180 menit).
    const turnover = [];
    const grup = new Map();
    for (const k of ks.filter((x) => aktual(x) && x._masuk !== null && x._keluar !== null)) {
      const key = `${k.ruang_ok}|${String(k.tanggal_operasi).slice(0, 10)}`;
      if (!grup.has(key)) grup.set(key, []);
      grup.get(key).push(k);
    }
    for (const g of grup.values()) {
      g.sort((a, b) => a._masuk - b._masuk);
      for (let i = 1; i < g.length; i++) {
        const jeda = menitAntara(g[i - 1]._keluar, g[i]._masuk);
        if (jeda !== null && jeda >= 0 && jeda <= 180) turnover.push(jeda);
      }
    }
    return {
      dijadwalkan: ks.length,
      terlaksana: selesai.length,
      berlangsung: ks.filter((k) => k.status === 'BERLANGSUNG').length,
      batal: batal.length,
      persen_batal: pct(batal.length, ks.length),
      ditunda: tunda.length,
      cito: ks.filter((k) => k.prioritas === 'CITO').length,
      menit_tersedia: tersedia,
      menit_terpakai: Math.round(terpakai),
      menit_lembur: ks.filter(aktual).reduce((s, k) => s + (k.menit_luar_jam ?? 0), 0),
      persen_utilisasi: pct(terpakai, tersedia),
      durasi_rencana_rata: rata(selesai.map((k) => k.durasi_rencana)),
      durasi_ruang_rata: rata(selesai.map((k) => k.durasi_ruang)),
      selisih_durasi_rata: rata(selesai.filter((k) => k.durasi_ruang !== null && k.durasi_rencana).map((k) => k.durasi_ruang - k.durasi_rencana)),
      kasus_pertama: fc.length,
      kasus_pertama_tepat: tepat.length,
      persen_kasus_pertama_tepat: pct(tepat.length, fc.length),
      turnover_n: turnover.length,
      turnover_median: median(turnover),
      turnover_rata: rata(turnover),
    };
  };
  const ruang = o.ruang.length ? o.ruang : [...new Map(rows.map((r) => [r.ruang_ok, { id: r.ruang_ok, nama: r.ruang_nama }])).values()];
  return {
    periode: { dari: o.dari, sampai: o.sampai, hari_operasional: hari.length, jam_buka: o.jamBuka, jam_tutup: o.jamTutup, toleransi_menit: o.toleransi },
    ringkasan: ringkas(kasus, ruang.length || 1),
    per_ruang: ruang.map((r) => ({ ruang_ok: r.id, ruang_nama: r.nama, ...ringkas(kasus.filter((k) => Number(k.ruang_ok) === Number(r.id)), 1) })),
    pembatalan: kasus.filter((k) => k.status === 'BATAL' || k.status === 'DITUNDA' || Number(k.pernah_ditunda) === 1).map((k) => ({
      id: k.id, kodebooking: k.kodebooking, tanggal_operasi: k.tanggal_operasi, ruang_nama: k.ruang_nama, jenis_tindakan: k.jenis_tindakan, status: k.status,
      prioritas: k.prioritas, alasan: k.status === 'BATAL' ? k.alasan_batal : k.alasan_tunda,
    })),
    daftar: kasus.map(({ _masuk, _keluar, _rencana, ...k }) => k),
  };
}

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------
export const okLanjutRouter = Router();
okLanjutRouter.param('jid', paramDariTabel('jadwal_operasi', { pasienCol: 'pasien_id' }));
okLanjutRouter.param('pakaiId', async (req, _res, next, value) => {
  try {
    const row = await queryOne('SELECT k.id, k.pasien_id, k.unit_id FROM ok_paket_steril s JOIN jadwal_operasi j ON j.id = s.jadwal_id JOIN kunjungan k ON k.id = j.kunjungan_id WHERE s.id = ?', [Number(value)]);
    if (row) await assertAksesKunjungan(req.user, row, { aksi: req.method === 'GET' ? 'BACA' : 'TULIS', req });
    next();
  } catch (e) {
    next(e);
  }
});

const lihat = requirePermission('ok.lihat');
const layani = requirePermission('ok.layani');

okLanjutRouter.get('/pra-operasi-definisi', (_req, res) => ok(res, PRA_OPERASI));

async function getJadwal(id, conn) {
  const j = await queryOne(
    `SELECT j.*, p.alergi, p.nama AS pasien_nama, p.no_rm FROM jadwal_operasi j JOIN pasien p ON p.id = j.pasien_id WHERE j.id = ?`,
    [id],
    conn,
  );
  if (!j) throw NotFound('Jadwal operasi');
  if (typeof j.pra_operasi === 'string') j.pra_operasi = JSON.parse(j.pra_operasi);
  if (typeof j.checklist === 'string') j.checklist = JSON.parse(j.checklist);
  return j;
}

/**
 * Info pendukung otomatis untuk checklist pra-operasi (tidak mencentang otomatis — verifikasi tetap manual).
 * TTV terakhir mencakup kunjungan asal (IGD → rawat inap); `alergi_dikaji` membedakan "tidak ada alergi (NKA
 * dikaji)" dari "status alergi belum dikaji" — keduanya sama-sama alergi kosong.
 */
async function infoOtomatis(j) {
  const [consent, darah, ttv, kajian] = await Promise.all([
    query(
      "SELECT id, jenis, judul, status, keputusan, ditandatangani_at FROM consent WHERE kunjungan_id = ? AND jenis IN ('INFORMED','ANESTESI','TRANSFUSI','PENOLAKAN') AND status <> 'DIBATALKAN' ORDER BY id DESC LIMIT 20",
      [j.kunjungan_id],
    ),
    query('SELECT id, no_permintaan, urgensi, jumlah_kantong, status FROM darah_permintaan WHERE kunjungan_id = ? AND status <> \'BATAL\' ORDER BY id DESC LIMIT 10', [j.kunjungan_id]).catch(() => []),
    queryOne(
      `SELECT t.waktu, t.sistolik, t.diastolik, t.nadi, t.respirasi, t.suhu, t.spo2, t.skor_ews FROM tanda_vital t
        WHERE t.deleted_at IS NULL AND t.kunjungan_id IN (SELECT k.id FROM kunjungan k WHERE k.id = ? UNION SELECT k.kunjungan_asal_id FROM kunjungan k WHERE k.id = ? AND k.kunjungan_asal_id IS NOT NULL)
        ORDER BY t.waktu DESC LIMIT 1`,
      [j.kunjungan_id, j.kunjungan_id],
    ),
    queryOne('SELECT status FROM pasien_alergi_kajian WHERE pasien_id = ?', [j.pasien_id]),
  ]);
  return { consent, darah, ttv_terakhir: ttv ?? null, alergi: j.alergi ?? null, alergi_dikaji: Boolean(j.alergi || kajian) };
}

// Perawat ruangan (rawat_inap.layani + rme.lihat, tanpa ok.lihat) mengisi checklist dari panel Operasi di RME
// → harus bisa MEMBACA checklist yang ia isi (sama dengan GET /jadwal/:id: ok.lihat ATAU rme.lihat).
okLanjutRouter.get('/jadwal/:jid/pra-operasi', requirePermission('ok.lihat', 'rme.lihat'), async (req, res) => {
  const j = await getJadwal(paramId(req, 'jid'));
  ok(res, { jadwal_id: j.id, data: j.pra_operasi, status: statusPraOperasi(j.pra_operasi), lengkap: praOperasiLengkap(j.pra_operasi), masuk_ok_at: j.masuk_ok_at, otomatis: await infoOtomatis(j) });
});

const praSchema = z.object({
  items: z.record(z.string().max(40), z.boolean()),
  puasa_mulai: z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu().nullable().optional()),
  catatan: zx.optStr(500),
  selesai: zx.bool().default(true),
});

okLanjutRouter.put('/jadwal/:jid/pra-operasi', requirePermission('ok.layani', 'rawat_inap.layani'), validate({ body: praSchema }), async (req, res) => {
  const id = paramId(req, 'jid');
  const b = req.body;
  const items = Object.fromEntries(PRA_OPERASI.map((i) => [i.key, b.items[i.key] === true]));
  const kurang = PRA_OPERASI.filter((i) => i.wajib && !items[i.key]);
  if (b.selesai && kurang.length) throw BadRequest(`Belum lengkap: ${kurang.map((i) => i.label).join('; ')}`);
  if (b.selesai && items.puasa && !b.puasa_mulai) throw ValidationError({ puasa_mulai: 'Isi waktu mulai puasa' });
  await transaction(async (conn) => {
    // Kunci baris DULU baru baca: membaca sebelum FOR UPDATE memberi status/checklist basi bila
    // serah terima / Sign In terjadi bersamaan (checklist yang sudah terkunci bisa tertimpa).
    await queryOne('SELECT id FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    const j = await getJadwal(id, conn);
    if (!['DIJADWALKAN', 'PERSIAPAN', 'DITUNDA'].includes(j.status)) throw Conflict(`Operasi berstatus ${j.status} — checklist pra-operasi tidak dapat diubah`);
    if (j.pra_operasi?.diterima) throw Conflict('Serah terima sudah diterima kamar operasi — checklist terkunci');
    if (j.checklist?.sign_in?.selesai) throw Conflict('Sign In sudah dilakukan — checklist pra-operasi terkunci');
    const data = {
      items,
      puasa_mulai: b.puasa_mulai ?? null,
      catatan: b.catatan ?? null,
      selesai: b.selesai,
      disiapkan: { oleh_id: req.user.id, oleh_nama: req.user.nama, waktu: formatDateTime() },
    };
    await query('UPDATE jadwal_operasi SET pra_operasi = ? WHERE id = ?', [JSON.stringify(data), id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: { pra_operasi: true, selesai: b.selesai } });
  const j = await getJadwal(id);
  ok(res, { jadwal_id: id, data: j.pra_operasi, status: statusPraOperasi(j.pra_operasi), lengkap: praOperasiLengkap(j.pra_operasi), masuk_ok_at: j.masuk_ok_at, otomatis: await infoOtomatis(j) });
});

okLanjutRouter.post('/jadwal/:jid/pra-operasi/terima', layani, validate({ body: z.object({ waktu: zx.datetimeLalu().optional(), catatan: zx.optStr(255) }) }), async (req, res) => {
  const id = paramId(req, 'jid');
  const w = req.body.waktu ?? formatDateTime();
  await transaction(async (conn) => {
    await queryOne('SELECT id FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    const j = await getJadwal(id, conn);
    if (!['DIJADWALKAN', 'PERSIAPAN'].includes(j.status)) throw Conflict(`Operasi berstatus ${j.status}`);
    if (!praOperasiLengkap(j.pra_operasi)) throw Conflict('Checklist pra-operasi belum lengkap');
    if (j.pra_operasi.diterima) throw Conflict('Serah terima sudah diterima');
    // Verifikasi ganda: penerima di OK harus petugas berbeda dari penyiap di ruangan.
    if (Number(j.pra_operasi.disiapkan?.oleh_id) === Number(req.user.id)) throw Conflict('Serah terima harus diterima petugas yang berbeda dari penyiap checklist');
    if (w < String(j.pra_operasi.disiapkan?.waktu ?? '')) throw ValidationError({ waktu: 'Waktu terima sebelum checklist disiapkan' });
    const data = { ...j.pra_operasi, diterima: { oleh_id: req.user.id, oleh_nama: req.user.nama, waktu: w, catatan: req.body.catatan ?? null } };
    await query('UPDATE jadwal_operasi SET pra_operasi = ?, masuk_ok_at = COALESCE(masuk_ok_at, ?) WHERE id = ?', [JSON.stringify(data), w, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: { serah_terima_ok: w } });
  const j = await getJadwal(id);
  ok(res, { jadwal_id: id, data: j.pra_operasi, status: statusPraOperasi(j.pra_operasi), lengkap: true, masuk_ok_at: j.masuk_ok_at, otomatis: await infoOtomatis(j) });
});

okLanjutRouter.post('/jadwal/:jid/keluar-ok', layani, validate({ body: z.object({ waktu: zx.datetimeLalu().optional() }) }), async (req, res) => {
  const id = paramId(req, 'jid');
  const w = req.body.waktu ?? formatDateTime();
  await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (j.status !== 'SELESAI') throw Conflict('Pasien keluar kamar operasi dicatat setelah operasi selesai');
    if (j.keluar_ok_at) throw Conflict('Waktu keluar kamar operasi sudah tercatat');
    if (j.selesai_at && w < String(j.selesai_at)) throw ValidationError({ waktu: 'Waktu keluar sebelum operasi selesai' });
    await query('UPDATE jadwal_operasi SET keluar_ok_at = ?, masuk_ok_at = COALESCE(masuk_ok_at, mulai_at) WHERE id = ?', [w, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: { keluar_ok_at: w } });
  ok(res, await getJadwal(id));
});

// -----------------------------------------------------------------------------
// Paket steril CSSD ↔ operasi ↔ pasien
// -----------------------------------------------------------------------------
const PAKAI_SELECT = `
  SELECT s.id, s.jadwal_id, s.paket_id, s.dipindai_at, s.catatan, g.nama AS dipindai_nama,
         p.no_paket, p.status AS paket_status, p.kedaluwarsa, p.tgl_steril, c.kode AS set_kode, c.nama AS set_nama,
         l.id AS load_id, l.no_load, l.status AS load_status, l.indikator_biologis
    FROM ok_paket_steril s
    JOIN cssd_paket p ON p.id = s.paket_id
    JOIN cssd_set c ON c.id = p.set_id
    LEFT JOIN cssd_load l ON l.id = p.load_id
    LEFT JOIN pengguna g ON g.id = s.dipindai_oleh`;

okLanjutRouter.get('/jadwal/:jid/paket-steril', lihat, async (req, res) => {
  ok(res, await query(`${PAKAI_SELECT} WHERE s.jadwal_id = ? ORDER BY s.dipindai_at, s.id`, [paramId(req, 'jid')]));
});

/** Alasan paket TIDAK boleh dipakai untuk operasi (null = boleh). Fungsi murni. */
export function alasanTolakPakai(p, hariIni = formatDate()) {
  if (!p) return 'Paket tidak ditemukan';
  if (p.status === 'DIDISTRIBUSIKAN') {
    // Sama dengan syarat distribusi, kecuali status (sudah di unit).
    const alasan = alasanTolakDistribusi({ ...p, status: 'STERIL' }, hariIni);
    return alasan ? `Paket ${p.no_paket}: ${alasan}` : null;
  }
  const alasan = alasanTolakDistribusi(p, hariIni);
  return alasan ? `Paket ${p.no_paket}: ${alasan}` : null;
}

okLanjutRouter.post(
  '/jadwal/:jid/paket-steril',
  layani,
  validate({ body: z.object({ no_paket: z.string().trim().min(3, 'No. paket wajib diisi').max(30), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const id = paramId(req, 'jid');
    const no = req.body.no_paket.toUpperCase();
    const pakaiId = await transaction(async (conn) => {
      const j = await queryOne('SELECT id, status, kodebooking FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
      if (!j) throw NotFound('Jadwal operasi');
      if (!['DIJADWALKAN', 'PERSIAPAN', 'BERLANGSUNG'].includes(j.status)) throw Conflict(`Operasi berstatus ${j.status}`);
      const p = await queryOne(
        `SELECT p.*, l.no_load, l.status AS load_status, l.indikator_biologis FROM cssd_paket p LEFT JOIN cssd_load l ON l.id = p.load_id WHERE p.no_paket = ? FOR UPDATE`,
        [no],
        conn,
      );
      const tolak = alasanTolakPakai(p);
      if (tolak) throw Conflict(tolak);
      const dipakai = await queryOne('SELECT s.id, j.kodebooking FROM ok_paket_steril s JOIN jadwal_operasi j ON j.id = s.jadwal_id WHERE s.paket_id = ?', [p.id], conn);
      if (dipakai) throw Conflict(`Paket ${no} sudah tercatat dipakai pada operasi ${dipakai.kodebooking} — paket steril hanya untuk satu pasien`);
      const r = await query('INSERT INTO ok_paket_steril (jadwal_id, paket_id, dipindai_at, dipindai_oleh, catatan) VALUES (?, ?, ?, ?, ?)', [id, p.id, formatDateTime(), req.user.id, req.body.catatan ?? null], conn);
      await query('INSERT INTO cssd_paket_riwayat (paket_id, status, keterangan, pengguna_id) VALUES (?, ?, ?, ?)', [p.id, p.status, `Dipakai pada operasi ${j.kodebooking}`, req.user.id], conn);
      return r.insertId;
    });
    await audit(req, { aksi: 'CREATE', entitas: 'ok_paket_steril', entitasId: pakaiId, data: { jadwal_id: id, no_paket: no } });
    created(res, await queryOne(`${PAKAI_SELECT} WHERE s.id = ?`, [pakaiId]));
  },
);

okLanjutRouter.delete('/paket-steril/:pakaiId', layani, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req, 'pakaiId');
  await transaction(async (conn) => {
    const s = await queryOne('SELECT s.*, j.status, j.kodebooking FROM ok_paket_steril s JOIN jadwal_operasi j ON j.id = s.jadwal_id WHERE s.id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Pemakaian paket');
    if (['SELESAI', 'BATAL'].includes(s.status)) throw Conflict('Operasi sudah selesai/batal — catatan pemakaian paket terkunci (dasar ketertelusuran recall)');
    await query('DELETE FROM ok_paket_steril WHERE id = ?', [id], conn);
    await query('INSERT INTO cssd_paket_riwayat (paket_id, status, keterangan, pengguna_id) VALUES (?, (SELECT status FROM cssd_paket WHERE id = ?), ?, ?)', [s.paket_id, s.paket_id, `Pindaian pada operasi ${s.kodebooking} dibatalkan: ${req.body.alasan}`.slice(0, 255), req.user.id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'ok_paket_steril', entitasId: id, data: { alasan: req.body.alasan } });
  ok(res, { id });
});

/** Pasien terdampak untuk sekumpulan paket (dipakai juga oleh recall CSSD). */
export async function pasienPemakaiPaket(paketIds) {
  if (!paketIds?.length) return [];
  return query(
    `SELECT s.paket_id, p.no_paket, s.dipindai_at, j.id AS jadwal_id, j.kodebooking, j.tanggal_operasi, j.jenis_tindakan, j.status AS operasi_status,
            r.nama AS ruang_nama, ps.id AS pasien_id, ps.no_rm, ps.nama AS pasien_nama, k.no_registrasi, k.id AS kunjungan_id
       FROM ok_paket_steril s
       JOIN cssd_paket p ON p.id = s.paket_id
       JOIN jadwal_operasi j ON j.id = s.jadwal_id
       JOIN kunjungan k ON k.id = j.kunjungan_id
       JOIN pasien ps ON ps.id = j.pasien_id
       JOIN unit r ON r.id = j.ruang_ok
      WHERE s.paket_id IN (?)
      ORDER BY j.tanggal_operasi, j.id`,
    [paketIds],
  );
}

okLanjutRouter.get(
  '/paket-steril/telusur',
  requirePermission('ok.lihat', 'cssd.lihat', 'cssd.kelola'),
  validate({ query: z.object({ no_paket: z.string().trim().max(30).optional(), load_id: zx.optId() }).refine((q) => q.no_paket || q.load_id, 'Isi No. paket atau load') }),
  async (req, res) => {
    const q = req.validQuery;
    const paket = q.load_id
      ? await query('SELECT id FROM cssd_paket WHERE load_id = ?', [q.load_id])
      : await query('SELECT id FROM cssd_paket WHERE no_paket = ?', [q.no_paket.toUpperCase()]);
    const rows = await pasienPemakaiPaket(paket.map((p) => p.id));
    await audit(req, { aksi: 'READ', entitas: 'ok_paket_steril', data: { telusur: q, jumlah_pasien: rows.length } });
    ok(res, rows);
  },
);

// -----------------------------------------------------------------------------
// Utilisasi
// -----------------------------------------------------------------------------
const jamRe = /^([01]\d|2[0-3]):[0-5]\d$/;
okLanjutRouter.get(
  '/utilisasi',
  lihat,
  validate({
    query: z
      .object({
        dari: zx.date(),
        sampai: zx.date(),
        ruang_ok: zx.optId(),
        jam_buka: z.string().regex(jamRe, 'Format HH:mm').default('07:00'),
        jam_tutup: z.string().regex(jamRe, 'Format HH:mm').default('15:00'),
        hari_kerja: z.string().regex(/^(\d-\d|\d(,\d){0,6})$/, 'Contoh 1-6 atau 1,2,3,4,5').default('1-6'),
        toleransi: zx.numOr(15, z.number().int().min(0).max(120)),
      })
      .refine((v) => v.sampai >= v.dari, 'Tanggal akhir sebelum tanggal awal')
      .refine((v) => (new Date(v.sampai) - new Date(v.dari)) / 86_400_000 <= 92, 'Rentang maksimal 92 hari'),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const p = [q.dari, q.sampai];
    let f = '';
    if (q.ruang_ok) {
      f = ' AND j.ruang_ok = ?';
      p.push(q.ruang_ok);
    }
    const rows = await query(
      `SELECT j.id, j.kodebooking, j.tanggal_operasi, j.jam_mulai, j.durasi_menit, j.ruang_ok, r.nama AS ruang_nama, j.jenis_tindakan, j.prioritas, j.status,
              j.masuk_ok_at, j.mulai_at, j.selesai_at, j.keluar_ok_at, j.pernah_ditunda, j.alasan_tunda, j.alasan_batal,
              TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS operator_nama
         FROM jadwal_operasi j JOIN unit r ON r.id = j.ruang_ok JOIN nakes n ON n.id = j.dokter_operator_id
        WHERE j.tanggal_operasi BETWEEN ? AND ?${f}
        ORDER BY j.tanggal_operasi, j.ruang_ok, j.jam_mulai`,
      p,
    );
    const ruang = await query(`SELECT id, nama FROM unit WHERE jenis = 'OK' AND aktif = 1 AND deleted_at IS NULL${q.ruang_ok ? ' AND id = ?' : ''} ORDER BY nama`, q.ruang_ok ? [q.ruang_ok] : []);
    ok(res, hitungUtilisasi(rows, { dari: q.dari, sampai: q.sampai, jamBuka: q.jam_buka, jamTutup: q.jam_tutup, hariKerja: parseHariKerja(q.hari_kerja), toleransi: q.toleransi, ruang }));
  },
);
