/**
 * RUJUK KE RS LAIN dari kunjungan (RJ / IGD / RI) — /api/v1/rujukan/...
 *
 *   GET    /rujukan/draf-klinis/:kid     isian awal rujukan keluar dari RME (anamnesis, pemeriksaan,
 *                                        TTV terakhir, diagnosis, terapi, hasil penunjang) + status JKN
 *   POST   /rujukan/:id/bpjs             terbitkan nomor rujukan keluar VClaim (Rujukan/2.0/insert)
 *   PUT    /rujukan/:id/bpjs             perbarui rujukan di VClaim (Rujukan/2.0/Update) dari data lokal
 *   DELETE /rujukan/:id/bpjs             hapus rujukan di VClaim (Rujukan/delete) — hanya bila belum
 *                                        dipakai menerbitkan SEP di faskes tujuan (Rujukan/JumlahSEP/2)
 *
 * Payload VClaim mengikuti katalog BPJS (semua nilai string, tanggal yyyy-MM-dd) — lihat
 * bpjs.payload.js rujukanKeluarBody & scripts/mock-integrasi/validasi.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { assertAksesKunjungan, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { dataResume } from '../rme/resume.js';
import { vclaim, seg, sekaliJalan } from '../bpjs/bpjs.client.js';
import { simpanDokumen, tandaiDihapus } from '../bpjs/bpjs.dokumen.js';
import * as PL from '../bpjs/bpjs.payload.js';

export const keluarRouter = Router();

const TIPE_BPJS = { PENUH: '0', PARTIAL: '1', RUJUK_BALIK: '2' };

const isi = (v) => (typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v));
const baris = (label, v) => (isi(v) ? `${label}: ${isi(v)}` : null);
const gabung = (arr, sep = '\n') => arr.filter(Boolean).join(sep) || null;
const jam = (w) => (w ? String(w).slice(11, 16) : ''); // dateStrings: 'YYYY-MM-DD HH:mm:ss'

/** TTV ringkas satu baris. */
export function teksTtv(t) {
  if (!t) return null;
  const gcs = t.gcs_e && t.gcs_v && t.gcs_m ? `GCS E${t.gcs_e}V${t.gcs_v}M${t.gcs_m} (${t.gcs_e + t.gcs_v + t.gcs_m})` : null;
  return gabung(
    [
      t.kesadaran && `Kesadaran ${t.kesadaran}`,
      gcs,
      t.sistolik && `TD ${t.sistolik}/${t.diastolik ?? '-'} mmHg`,
      t.nadi != null && `N ${t.nadi} x/mnt`,
      t.respirasi != null && `RR ${t.respirasi} x/mnt`,
      t.suhu != null && `S ${t.suhu} °C`,
      t.spo2 != null && `SpO₂ ${t.spo2}%`,
      t.skala_nyeri != null && `nyeri ${t.skala_nyeri}/10`,
    ],
    ', ',
  );
}

/**
 * Susun isian awal rujukan keluar dari rekam medis kunjungan. Fungsi murni atas hasil dataResume()
 * + CPPT terakhir (diuji terpisah dari DB).
 */
export function susunDrafKlinis(d, cppt = null) {
  const k = d.kunjungan;
  const a = d.asesmen_awal?.data ?? {};
  const r = d.resume?.data ?? {};
  const anamnesis = gabung(
    [
      baris('Keluhan utama', a.keluhan_utama || k.keluhan_utama || d.triase?.keluhan),
      baris('Riwayat penyakit sekarang', a.rps),
      baris('Riwayat penyakit dahulu', [a.rpd, a.rpd_lain].filter((x) => isi(x)).map((x) => (Array.isArray(x) ? x.join(', ') : x)).join('; ')),
      baris('Riwayat obat', a.riwayat_obat),
      baris('Alergi', a.alergi_detail || k.alergi),
    ],
    '\n',
  );
  const fisik = gabung(
    [
      baris('Keadaan umum', a.keadaan_umum),
      baris('Kepala/leher', a.kepala_leher),
      baris('Thorax', a.thorax),
      baris('Abdomen', a.abdomen),
      baris('Ekstremitas', a.ekstremitas),
      baris('Status lokalis', a.status_lokalis),
    ],
    '\n',
  );
  const soap = cppt
    ? gabung([baris('S', cppt.subjective), baris('O', cppt.objective), baris('A', cppt.assessment), baris('P', cppt.plan)], '\n')
    : null;
  const konteks = gabung(
    [
      k.jenis === 'IGD' && d.triase?.level ? `Triase IGD: P${d.triase.level}${d.triase.cara_datang ? ` (datang ${String(d.triase.cara_datang).toLowerCase()})` : ''}` : null,
      k.jenis === 'RI' && d.lama_rawat ? `Dirawat ${d.lama_rawat} hari di ${k.unit_nama ?? 'rawat inap'}${k.bed_nama ? ` (${k.bed_nama})` : ''}` : null,
      d.ttv_awal && d.ttv_akhir && d.ttv_awal.id !== d.ttv_akhir.id ? `TTV awal: ${teksTtv(d.ttv_awal)}` : null,
    ],
    '\n',
  );
  const ringkasan = gabung(
    [
      anamnesis && `ANAMNESIS\n${anamnesis}`,
      fisik && `PEMERIKSAAN FISIK\n${fisik}`,
      soap && `CATATAN TERAKHIR (CPPT)\n${soap}`,
      isi(r.ringkasan_perawatan || r.perjalanan_penyakit) && `PERJALANAN PENYAKIT\n${isi(r.ringkasan_perawatan || r.perjalanan_penyakit)}`,
      konteks,
    ],
    '\n\n',
  );

  const penunjang = gabung(
    d.penunjang.map((p) => {
      if (p.status !== 'SELESAI') return `- ${p.jenis === 'LAB' ? 'Lab' : 'Radiologi'} ${p.layanan_nama}: hasil belum tervalidasi`;
      const lab = (p.hasil_lab ?? []).map((h) => `${h.parameter} ${h.nilai}${h.satuan ? ` ${h.satuan}` : ''}${h.flag && h.flag !== 'N' ? ` (${h.flag})` : ''}`).join('; ');
      return `- ${p.jenis === 'LAB' ? 'Lab' : 'Radiologi'} ${p.layanan_nama}: ${[lab, p.hasil_teks, p.kesan && `kesan: ${p.kesan}`].filter(Boolean).join(' | ') || '-'}`;
    }),
  );

  const obat = [...new Map(d.obat_selama_dirawat.map((o) => [`${o.obat}|${o.signa ?? ''}`, `${o.obat}${o.kekuatan ? ` ${o.kekuatan}` : ''}${o.signa ? ` ${o.signa}` : ''}${o.rute ? ` (${o.rute})` : ''}`])).values()];
  const tindakan = [...new Set(d.tindakan.map((t) => t.layanan_nama))].slice(0, 30);
  const terapi = gabung(
    [
      obat.length ? `Obat: ${obat.slice(0, 40).join('; ')}` : null,
      d.prosedur.length ? `Prosedur: ${d.prosedur.map((p) => `${p.icd9_kode} ${p.icd9_nama}`).join('; ')}` : null,
      tindakan.length ? `Tindakan: ${tindakan.join('; ')}` : null,
    ],
    '\n',
  );

  const t = d.ttv_akhir;
  const kondisi = gabung([t ? `${teksTtv(t)}${t.waktu ? ` (pukul ${jam(t.waktu)})` : ''}` : null, baris('Keadaan umum', a.keadaan_umum)], '\n');
  const primer = d.diagnosa.find((x) => x.tipe === 'PRIMER') ?? d.diagnosa[0] ?? null;
  const lain = d.diagnosa.filter((x) => x !== primer);
  return {
    diagnosa_kode: primer?.icd10_kode ?? null,
    diagnosa_teks: gabung([primer && `${primer.icd10_nama}${primer.keterangan ? ` (${primer.keterangan})` : ''}`, lain.length ? `Diagnosis lain: ${lain.map((x) => `${x.icd10_kode} ${x.icd10_nama}`).join('; ')}` : null], '. ')?.slice(0, 255) ?? null,
    ringkasan_klinis: ringkasan?.slice(0, 5000) ?? null,
    pemeriksaan_penunjang: penunjang?.slice(0, 5000) ?? null,
    terapi: terapi?.slice(0, 5000) ?? null,
    kondisi_saat_dirujuk: kondisi?.slice(0, 2000) ?? null,
    ttv_dirujuk: t
      ? { waktu: t.waktu ?? null, sistolik: t.sistolik ?? null, diastolik: t.diastolik ?? null, nadi: t.nadi ?? null, respirasi: t.respirasi ?? null, suhu: t.suhu ?? null, spo2: t.spo2 ?? null, gcs: t.gcs_total ?? null, kesadaran: t.kesadaran ?? null }
      : null,
  };
}

keluarRouter.get('/draf-klinis/:kid', requirePermission('rujukan.kelola'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const kb = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [kid]);
  if (!kb) throw NotFound('Kunjungan');
  await assertAksesKunjungan(req.user, kb, { req, sumber: 'Rujukan' });
  const [d, cppt, ada] = await Promise.all([
    dataResume(kid),
    queryOne(
      `SELECT subjective, objective, assessment, plan FROM cppt WHERE kunjungan_id = ? AND deleted_at IS NULL
        ORDER BY profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') DESC, waktu DESC LIMIT 1`,
      [kid],
    ),
    query(
      `SELECT id, no_rujukan, status, faskes_nama, no_rujukan_bpjs, tanggal_rujukan FROM rujukan
        WHERE kunjungan_id = ? AND arah = 'KELUAR' AND deleted_at IS NULL ORDER BY id DESC`,
      [kid],
    ),
  ]);
  const k = d.kunjungan;
  return ok(res, {
    ...susunDrafKlinis(d, cppt),
    kunjungan: {
      id: k.id, jenis: k.jenis, status: k.status, unit_nama: k.unit_nama, dokter_id: k.dokter_id, penjamin_jenis: k.penjamin_jenis,
      no_sep: k.no_sep ?? null, no_bpjs: k.no_bpjs ?? null, jenis_kelamin: k.jenis_kelamin, pasien_id: k.pasien_id,
      jkn: k.penjamin_jenis === 'BPJS' && Boolean(k.no_sep),
      jns_pelayanan_bpjs: k.jenis === 'RI' ? '1' : '2',
    },
    gawat_darurat: k.jenis === 'IGD',
    rujukan_ada: ada,
  });
});

// -----------------------------------------------------------------------------
// BPJS VClaim
// -----------------------------------------------------------------------------
async function muatUntukBpjs(req, aksi = 'TULIS') {
  const id = paramId(req);
  const r = await queryOne(
    `SELECT r.*, k.no_sep, k.jenis AS kunjungan_jenis, pj.jenis AS penjamin_jenis
       FROM rujukan r LEFT JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
      WHERE r.id = ? AND r.deleted_at IS NULL`,
    [id],
  );
  if (!r) throw NotFound('Rujukan');
  await assertAksesPasien(req.user, r.pasien_id, { req, aksi, sumber: 'Rujukan BPJS' });
  return r;
}

/** Data VClaim dari rujukan lokal + validasi aturan rujukan keluar FKRTL. */
export function dataVclaim(r, b = {}) {
  const e = {};
  if (r.arah !== 'KELUAR') throw Conflict('Nomor rujukan BPJS hanya untuk rujukan keluar');
  if (!r.no_sep) e.kunjungan_id = 'Kunjungan belum ber-SEP — rujukan BPJS diterbitkan dari SEP kunjungan asal';
  const tipe = r.tipe_bpjs ?? (r.jenis === 'RUJUK_BALIK' ? 'RUJUK_BALIK' : 'PENUH');
  if (!/^[0-9A-Z]{8}$/i.test(String(r.faskes_kode ?? ''))) e.faskes_kode = 'Kode PPK BPJS faskes tujuan (8 karakter) wajib — pilih dari pencarian faskes VClaim';
  if (!r.diagnosa_kode) e.diagnosa_kode = 'Diagnosis ICD-10 wajib';
  if (tipe === 'RUJUK_BALIK' && r.faskes_tipe !== 'FKTP') e.faskes_tipe = 'Rujuk balik ditujukan ke FKTP';
  if (tipe !== 'RUJUK_BALIK' && !r.poli_tujuan_kode) e.poli_tujuan_kode = 'Pilih spesialistik/poli tujuan (kode BPJS)';
  const tglRujukan = String(r.tanggal_rujukan ?? formatDate()).slice(0, 10);
  const rencana = String(b.tgl_rencana_kunjungan || r.tgl_rencana_kunjungan || tglRujukan).slice(0, 10);
  if (rencana < tglRujukan) e.tgl_rencana_kunjungan = 'Rencana kunjungan tidak boleh sebelum tanggal rujukan';
  if (Object.keys(e).length) throw ValidationError(e);
  return {
    noSep: r.no_sep,
    tglRujukan,
    tglRencanaKunjungan: rencana,
    ppkDirujuk: String(r.faskes_kode).toUpperCase(),
    jnsPelayanan: r.kunjungan_jenis === 'RI' ? '1' : '2',
    catatan: isi(b.catatan ?? [r.gawat_darurat ? 'Rujukan gawat darurat' : '', r.sarana_tujuan ? `Butuh: ${r.sarana_tujuan}` : '', r.diagnosa_teks].filter(Boolean).join('. ')).slice(0, 200),
    diagRujukan: String(r.diagnosa_kode).toUpperCase(),
    tipeRujukan: TIPE_BPJS[tipe],
    poliRujukan: tipe === 'RUJUK_BALIK' ? '' : String(r.poli_tujuan_kode ?? '').toUpperCase(),
  };
}

/** Jumlah SEP yang sudah terbit dari rujukan (0 = belum dipakai). Gagal cek → null (BPJS yang memutuskan). */
async function jumlahSep(no, penggunaId) {
  try {
    const { response } = await vclaim('GET', `/Rujukan/JumlahSEP/2/${seg(no)}`, undefined, penggunaId);
    const n = Number(response?.jumlahSEP ?? response);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

const bpjsBody = z.object({ tgl_rencana_kunjungan: zx.optDate(), catatan: zx.optStr(200) });
const SELECT_SINGKAT = 'SELECT id, no_rujukan, status, no_rujukan_bpjs, bpjs_dibuat_at, bpjs_berlaku_sampai, tgl_rencana_kunjungan FROM rujukan WHERE id = ?';

keluarRouter.post('/:id/bpjs', requirePermission('bpjs.rujukan'), validate({ body: bpjsBody }), async (req, res) => {
  const r = await muatUntukBpjs(req);
  if (r.no_rujukan_bpjs) throw Conflict(`Rujukan sudah bernomor BPJS ${r.no_rujukan_bpjs}`);
  if (['BATAL', 'DITOLAK', 'SELESAI'].includes(r.status)) throw Conflict(`Rujukan berstatus ${r.status}`);
  const d = dataVclaim(r, req.body);
  // Klik ganda / dua tab tidak boleh menerbitkan dua nomor rujukan untuk SEP & faskes yang sama.
  const { response } = await sekaliJalan(`rujukan:${d.noSep}:${d.ppkDirujuk}`, () => vclaim('POST', '/Rujukan/2.0/insert', PL.rujukanKeluarBody(d, req.user), req.user.id), 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  const no = response?.rujukan?.noRujukan;
  if (!no) throw BadRequest('BPJS tidak mengembalikan nomor rujukan');
  const berlaku = String(response?.rujukan?.tglBerlakuKunjungan ?? '').slice(0, 10);
  await query(
    `UPDATE rujukan SET no_rujukan_bpjs = ?, bpjs_dibuat_at = NOW(), bpjs_berlaku_sampai = ?, tgl_rencana_kunjungan = ?,
            status = IF(status = 'DIBUAT', 'DIKIRIM', status) WHERE id = ?`,
    [no, /^\d{4}-\d{2}-\d{2}$/.test(berlaku) ? berlaku : null, d.tglRencanaKunjungan, r.id],
  );
  await simpanDokumen({ jenis: 'RUJUKAN_KELUAR', nomor: no, kunjunganId: r.kunjungan_id ?? null, pasienId: r.pasien_id, tanggal: d.tglRujukan, payload: d, respons: response, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'rujukan_bpjs', entitasId: r.id, data: { no_rujukan_bpjs: no, ppk: d.ppkDirujuk, tipe: d.tipeRujukan } });
  return ok(res, { ...(await queryOne(SELECT_SINGKAT, [r.id])), respons: response });
});

keluarRouter.put('/:id/bpjs', requirePermission('bpjs.rujukan'), validate({ body: bpjsBody }), async (req, res) => {
  const r = await muatUntukBpjs(req);
  if (!r.no_rujukan_bpjs) throw Conflict('Rujukan belum bernomor BPJS');
  const n = await jumlahSep(r.no_rujukan_bpjs, req.user.id);
  if (n && n > 0) throw Conflict(`Rujukan ${r.no_rujukan_bpjs} sudah dipakai menerbitkan ${n} SEP di faskes tujuan — tidak bisa diubah`);
  const { noSep: _abaikan, ...d } = dataVclaim(r, req.body);
  const { response } = await vclaim('PUT', '/Rujukan/2.0/Update', PL.rujukanKeluarBody(d, req.user, r.no_rujukan_bpjs), req.user.id);
  await query('UPDATE rujukan SET tgl_rencana_kunjungan = ? WHERE id = ?', [d.tglRencanaKunjungan, r.id]);
  await simpanDokumen({ jenis: 'RUJUKAN_KELUAR', nomor: r.no_rujukan_bpjs, kunjunganId: r.kunjungan_id ?? null, pasienId: r.pasien_id, payload: d, respons: response, userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'rujukan_bpjs', entitasId: r.id, data: { no_rujukan_bpjs: r.no_rujukan_bpjs } });
  return ok(res, await queryOne(SELECT_SINGKAT, [r.id]));
});

keluarRouter.delete('/:id/bpjs', requirePermission('bpjs.rujukan'), async (req, res) => {
  const r = await muatUntukBpjs(req);
  if (!r.no_rujukan_bpjs) throw Conflict('Rujukan belum bernomor BPJS');
  const n = await jumlahSep(r.no_rujukan_bpjs, req.user.id);
  if (n && n > 0) throw Conflict(`Rujukan ${r.no_rujukan_bpjs} sudah dipakai menerbitkan ${n} SEP di faskes tujuan — tidak bisa dihapus`);
  await vclaim('DELETE', '/Rujukan/delete', { request: { t_rujukan: { noRujukan: r.no_rujukan_bpjs, user: PL.userBpjs(req.user) } } }, req.user.id);
  await query('UPDATE rujukan SET no_rujukan_bpjs = NULL, bpjs_dibuat_at = NULL, bpjs_berlaku_sampai = NULL WHERE id = ?', [r.id]);
  await tandaiDihapus('RUJUKAN_KELUAR', r.no_rujukan_bpjs);
  await audit(req, { aksi: 'DELETE', entitas: 'rujukan_bpjs', entitasId: r.id, data: { no_rujukan_bpjs: r.no_rujukan_bpjs } });
  return ok(res, await queryOne(SELECT_SINGKAT, [r.id]));
});
