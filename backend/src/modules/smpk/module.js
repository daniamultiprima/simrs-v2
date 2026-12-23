/**
 * SERTIFIKAT MEDIS PENYEBAB KEMATIAN (SMPK, N2-10) — /api/v1/smpk
 *
 *   GET  /opsi                          pilihan formulir (cara mati, tempat kejadian, kondisi ibu, satuan interval, …)
 *   GET  /?dari=&sampai=&q=&page=       daftar SMPK (+ status kirim SATUSEHAT)
 *   GET  /prafill?kunjungan_id=&surat_id=  data awal formulir (pasien, kunjungan, diagnosis, DoA triase,
 *                                       surat kematian lama yang akan dilengkapi menjadi SMPK)
 *   GET  /:id                           detail (cetak & ubah) + status SATUSEHAT & kode verifikasi koder
 *   POST /                              terbitkan SMPK (nomor surat SKM baru, atau melengkapi surat lama surat_id)
 *   PUT  /:id                           koreksi — hanya selama Composition SMPK belum terkirim ke SATUSEHAT
 *   POST /:id/kirim                     antrekan & kirim fase SMPK sekarang
 *   POST /:id/sinkron-verifikasi        ambil kode ICD-10 hasil verifikasi Tim Sentral Koder (GET Observation)
 *   POST /:id/nik-sementara             buat NIK sementara jenazah tanpa identitas (format playbook v1.3)
 *   POST /:id/daftar-pasien             daftarkan jenazah tanpa identitas/WNA ke MPI (identifier nik-sementara/paspor)
 *
 * Kompatibilitas: SMPK menulis baris `surat` KET_KEMATIAN (nomor, daftar surat, status meninggal pasien,
 * hapus surat) dengan `data` format lama terisi otomatis; surat kematian lama tanpa SMPK tetap sah.
 * Izin: surat.lihat / surat.tambah (sama dengan surat keterangan); aksi SATUSEHAT: satusehat.kirim.
 * Akses pasien rahasia/VIP lewat assertAksesPasien (log akses RM). Semua perubahan diaudit.
 */
import { Router } from 'express';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { nextNoSurat } from '../../core/numbering.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { getIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { parseRange } from '../billing/billing.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { PROFILE, SAFE_ID_RE, fhirDate, fhirDateTime } from '../satusehat/fhir.util.js';
import {
  CARA_EKSTERNAL, CARA_KEMATIAN, KONDISI_HAMIL, KONDISI_IBU, SATUAN_INTERVAL_LABEL, TEMPAT_KEJADIAN, kodeVerifikasi,
} from '../satusehat/builders/smpk.js';
import { antrekan, statusFase } from '../satusehat-usecase/usecase.service.js';
import { TEMPAT_MENINGGAL, YA_TIDAK_TAHU, aturanKonteks, dataSuratLama, formatNikSementara, idFasyankes10, smpkSchema } from './smpk.schema.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('surat.lihat', 'surat.tambah');
const TULIS = requirePermission('surat.tambah');
const KIRIM = requirePermission('satusehat.kirim');
const SYS_NIK_SEMENTARA = 'https://fhir.kemkes.go.id/id/nik-sementara';
const SYS_PASPOR = 'https://fhir.kemkes.go.id/id/paspor';

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);

/** Composition SMPK sudah terkirim? (data terkunci) */
async function terkirim(id) {
  return queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'smpk' AND entitas_id = ? AND resource_type = 'Composition'", [id]);
}

router.get('/opsi', LIHAT, (_req, res) =>
  ok(res, {
    tempat_meninggal: TEMPAT_MENINGGAL,
    cara_kematian: Object.fromEntries(Object.entries(CARA_KEMATIAN).map(([k, v]) => [k, v.label])),
    cara_eksternal: CARA_EKSTERNAL,
    tempat_kejadian: Object.fromEntries(Object.entries(TEMPAT_KEJADIAN).map(([k, v]) => [k, v[0]])),
    kondisi_ibu: Object.fromEntries(Object.entries(KONDISI_IBU).map(([k, v]) => [k, v[0]])),
    kondisi_hamil: Object.fromEntries(Object.entries(KONDISI_HAMIL).map(([k, v]) => [k, v[0]])),
    satuan_interval: SATUAN_INTERVAL_LABEL,
    ya_tidak: YA_TIDAK_TAHU,
  }),
);

router.get('/', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { waktu: 's.waktu_meninggal', nomor: 'su.no_surat' }, defaultSort: 's.id', defaultDir: 'DESC' });
  const where = ['su.deleted_at IS NULL'];
  const params = [];
  if (req.query.dari || !paging.search) {
    const { dari, sampai } = parseRange(req.query.dari, req.query.sampai, { defaultDays: 30 });
    where.push('s.waktu_meninggal >= ? AND s.waktu_meninggal < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(dari, sampai);
  }
  if (paging.search) {
    where.push('(su.no_surat LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search.toUpperCase()), likeParam(paging.search));
  }
  const from = `FROM smpk s JOIN surat su ON su.id = s.surat_id JOIN pasien p ON p.id = s.pasien_id JOIN nakes d ON d.id = s.dokter_id
    LEFT JOIN satusehat_antrian a ON a.kunjungan_id = s.kunjungan_id AND a.resource = 'SMPK'`;
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT s.id, s.surat_id, su.no_surat, s.kunjungan_id, s.waktu_meninggal, s.tempat_meninggal, s.cara_kematian, s.doa, p.no_rm, p.nama AS pasien_nama,
              p.jenis_kelamin, ${NAMA_NAKES_SQL('d')} AS dokter_nama, a.status AS satusehat_status,
              (SELECT CONCAT(sp.icd10_kode, ' ', sp.teks) FROM smpk_penyebab sp WHERE sp.smpk_id = s.id AND sp.baris <> 'II' ORDER BY sp.baris DESC LIMIT 1) AS penyebab_dasar
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  ok(res, rows.map((r) => ({ ...r, cara_label: CARA_KEMATIAN[r.cara_kematian]?.label ?? r.cara_kematian })), pageMeta(paging, count.total));
});

router.get('/prafill', TULIS, async (req, res) => {
  const kid = Number(req.query.kunjungan_id);
  const suratId = req.query.surat_id ? Number(req.query.surat_id) : null;
  if (!Number.isSafeInteger(kid) || kid <= 0) throw ValidationError({ kunjungan_id: 'Kunjungan wajib dipilih' });
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, k.cara_pulang, k.dokter_id, u.nama AS unit_nama,
            p.id AS pasien_id, p.no_rm, p.nama, p.nik, p.jenis_kelamin, p.tanggal_lahir, p.jam_lahir, p.is_meninggal, p.tanggal_meninggal,
            p.kewarganegaraan, p.jenis_identitas_lain, p.no_identitas_lain, p.ihs_number, p.ibu_pasien_id
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id WHERE k.id = ?`,
    [kid],
  );
  if (!k) throw NotFound('Kunjungan');
  await assertAksesPasien(req.user, k.pasien_id, { req, sumber: 'SMPK' });
  const [diagnosa, triase, ada, lama] = await Promise.all([
    query('SELECT d.icd10_kode AS kode, i.nama, d.tipe FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? ORDER BY d.tipe = \'PRIMER\' DESC, d.id', [kid]),
    query('SELECT data FROM triase WHERE kunjungan_id = ?', [kid]),
    queryOne('SELECT s.id FROM smpk s JOIN surat su ON su.id = s.surat_id AND su.deleted_at IS NULL WHERE s.pasien_id = ? LIMIT 1', [k.pasien_id]),
    suratId ? queryOne("SELECT id, no_surat, tanggal, data, dokter_id FROM surat WHERE id = ? AND pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL", [suratId, k.pasien_id]) : null,
  ]);
  if (suratId && !lama) throw NotFound('Surat keterangan kematian');
  const doa = triase.some((t) => {
    const d = json(t.data) ?? {};
    return d.doa === true || d.doa === 'true';
  });
  ok(res, { kunjungan: k, diagnosa, doa_triase: doa, smpk_ada: ada?.id ?? null, surat_lama: lama ? { ...lama, data: json(lama.data) } : null });
});

async function muatDetail(id, req) {
  const s = await queryOne(
    `SELECT s.*, su.no_surat, su.tanggal, su.deleted_at AS surat_dihapus, p.no_rm, p.nik, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.jam_lahir,
            p.tempat_lahir, p.alamat, p.agama, p.kewarganegaraan, p.jenis_identitas_lain, p.ihs_number, k.no_registrasi, k.waktu_daftar, u.nama AS unit_nama,
            ${NAMA_NAKES_SQL('d')} AS dokter_nama, d.no_sip, d.ttd_path, ${NAMA_NAKES_SQL('pj')} AS pemeriksa_nama
       FROM smpk s JOIN surat su ON su.id = s.surat_id JOIN pasien p ON p.id = s.pasien_id JOIN kunjungan k ON k.id = s.kunjungan_id
       JOIN unit u ON u.id = k.unit_id JOIN nakes d ON d.id = s.dokter_id LEFT JOIN nakes pj ON pj.id = s.pemeriksa_jenazah_id
      WHERE s.id = ?`,
    [id],
  );
  if (!s || s.surat_dihapus) throw NotFound('SMPK');
  await assertAksesPasien(req.user, s.pasien_id, { req, sumber: 'SMPK' });
  const [penyebab, kirim, status] = await Promise.all([
    query("SELECT * FROM smpk_penyebab WHERE smpk_id = ? ORDER BY FIELD(baris,'a','b','c','d','II'), urutan", [id]),
    terkirim(id),
    statusFase(s.kunjungan_id, 'SMPK'),
  ]);
  return {
    ...s,
    eksternal: json(s.eksternal),
    janin: json(s.janin),
    perempuan: json(s.perempuan),
    lain: json(s.lain),
    penyebab,
    satusehat: { composition_id: kirim?.resource_id ?? null, antrean: status, terkunci: Boolean(kirim) },
  };
}

router.get('/:id', LIHAT, async (req, res) => ok(res, await muatDetail(paramId(req), req)));

/** Validasi kontekstual + referensi (pasien, kunjungan, dokter, ICD-10). */
async function validasiKonteks(b, { smpkId = null } = {}) {
  const k = await queryOne('SELECT k.id, k.pasien_id, k.status FROM kunjungan k WHERE k.id = ?', [b.kunjungan_id]);
  if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
  if (k.status === 'BATAL') throw ValidationError({ kunjungan_id: 'Kunjungan berstatus batal' });
  const pasien = await queryOne('SELECT id, jenis_kelamin, tanggal_lahir, jam_lahir FROM pasien WHERE id = ? AND deleted_at IS NULL', [k.pasien_id]);
  if (!pasien) throw NotFound('Pasien');
  const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [b.dokter_id]);
  if (!dokter) throw ValidationError({ dokter_id: 'Penanda tangan harus dokter yang terdaftar & aktif' });
  if (b.pemeriksa_jenazah_id && !(await queryOne('SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.pemeriksa_jenazah_id]))) {
    throw ValidationError({ pemeriksa_jenazah_id: 'Petugas pemeriksa jenazah tidak ditemukan' });
  }
  const kodes = [...new Set(b.penyebab.map((p) => p.icd10_kode).filter(Boolean))];
  if (kodes.length) {
    const ada = new Set((await query('SELECT kode FROM icd10 WHERE kode IN (?)', [kodes])).map((r) => r.kode));
    const errors = {};
    b.penyebab.forEach((p, i) => {
      if (p.icd10_kode && !ada.has(p.icd10_kode)) errors[`penyebab.${i}.icd10_kode`] = `Kode ICD-10 ${p.icd10_kode} tidak ada di master ICD-10`;
    });
    if (Object.keys(errors).length) throw ValidationError(errors);
  }
  const { errors, data } = aturanKonteks(b, pasien);
  if (Object.keys(errors).length) throw ValidationError(errors);
  const lain = await queryOne(
    'SELECT s.id, su.no_surat FROM smpk s JOIN surat su ON su.id = s.surat_id AND su.deleted_at IS NULL WHERE s.pasien_id = ? AND s.id <> ? LIMIT 1',
    [k.pasien_id, smpkId ?? 0],
  );
  if (lain) throw Conflict(`SMPK pasien ini sudah diterbitkan (${lain.no_surat})`);
  return { k, pasien, data };
}

const KOLOM = ['waktu_meninggal', 'tempat_meninggal', 'tempat_alamat', 'tempat_kelurahan_kode', 'doa', 'pemeriksa_jenazah_id', 'cara_kematian', 'cara_kematian_lain', 'eksternal', 'janin', 'perempuan', 'lain'];
const nilaiKolom = (d) =>
  KOLOM.map((c) => {
    if (c === 'doa') return d.doa ? 1 : 0;
    if (['eksternal', 'janin', 'perempuan', 'lain'].includes(c)) return d[c] ? JSON.stringify(d[c]) : null;
    if (c === 'cara_kematian_lain') return d.cara_kematian === 'LAINNYA' ? d.cara_kematian_lain : null;
    if (c === 'pemeriksa_jenazah_id') return d.doa ? d.pemeriksa_jenazah_id : null;
    return d[c] ?? null;
  });

async function simpanPenyebab(conn, smpkId, penyebab) {
  await query('DELETE FROM smpk_penyebab WHERE smpk_id = ?', [smpkId], conn);
  let ii = 0;
  for (const p of penyebab) {
    const urutan = p.baris === 'II' ? (ii += 1) : 1;
    const nilai = p.interval_nilai != null ? p.interval_nilai : null;
    await query(
      `INSERT INTO smpk_penyebab (smpk_id, baris, urutan, teks, icd10_kode, interval_nilai, interval_satuan, interval_teks, interval_tidak_diketahui)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [smpkId, p.baris, urutan, p.teks, p.icd10_kode ?? null, nilai, nilai != null ? p.interval_satuan : null, nilai == null && p.interval_teks ? p.interval_teks : null, nilai == null && !p.interval_teks && p.interval_tidak_diketahui ? 1 : 0],
      conn,
    );
  }
}

router.post('/', TULIS, validate({ body: smpkSchema }), async (req, res) => {
  const b = req.body;
  const { k, data } = await validasiKonteks(b);
  await assertAksesPasien(req.user, k.pasien_id, { req, aksi: 'TULIS', sumber: 'Terbitkan SMPK' });
  const settings = await getAllSettings();
  const hasil = await transaction(async (conn) => {
    let suratId = b.surat_id ?? null;
    let noSurat;
    const suratData = JSON.stringify(dataSuratLama(data));
    if (suratId) {
      const s = await queryOne("SELECT id, no_surat FROM surat WHERE id = ? AND pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL FOR UPDATE", [suratId, k.pasien_id], conn);
      if (!s) throw ValidationError({ surat_id: 'Surat keterangan kematian lama tidak ditemukan untuk pasien ini' });
      if (await queryOne('SELECT id FROM smpk WHERE surat_id = ?', [suratId], conn)) throw Conflict('Surat ini sudah dilengkapi menjadi SMPK');
      await query('UPDATE surat SET data = ?, dokter_id = ?, kunjungan_id = ?, tanggal = ? WHERE id = ?', [suratData, b.dokter_id, b.kunjungan_id, b.tanggal, suratId], conn);
      noSurat = s.no_surat;
    } else {
      const lama = await queryOne("SELECT no_surat FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL LIMIT 1", [k.pasien_id], conn);
      if (lama) throw Conflict(`Surat keterangan kematian pasien ini sudah ada (${lama.no_surat}) — lengkapi surat tersebut menjadi SMPK`);
      noSurat = await nextNoSurat(conn, 'SKM', settings.rumah_sakit.kode_rs || 'RS', new Date(`${b.tanggal}T00:00:00`));
      const r = await query(
        "INSERT INTO surat (no_surat, jenis, pasien_id, kunjungan_id, dokter_id, tanggal, data, created_by) VALUES (?, 'KET_KEMATIAN', ?, ?, ?, ?, ?, ?)",
        [noSurat, k.pasien_id, b.kunjungan_id, b.dokter_id, b.tanggal, suratData, req.user.id],
        conn,
      );
      suratId = r.insertId;
    }
    const r = await query(
      `INSERT INTO smpk (surat_id, pasien_id, kunjungan_id, dokter_id, ${KOLOM.join(', ')}, created_by, updated_by) VALUES (?, ?, ?, ?, ${KOLOM.map(() => '?').join(', ')}, ?, ?)`,
      [suratId, k.pasien_id, b.kunjungan_id, b.dokter_id, ...nilaiKolom(data), req.user.id, req.user.id],
      conn,
    );
    await simpanPenyebab(conn, r.insertId, data.penyebab);
    await query('UPDATE pasien SET is_meninggal = 1, tanggal_meninggal = ? WHERE id = ?', [data.waktu_meninggal, k.pasien_id], conn);
    return { id: r.insertId, surat_id: suratId, no_surat: noSurat };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'smpk', entitasId: hasil.id, data: { no_surat: hasil.no_surat, surat_id: hasil.surat_id, kunjungan_id: b.kunjungan_id } });
  await antrekan(b.kunjungan_id, ['SMPK']);
  created(res, hasil);
});

router.put('/:id', TULIS, validate({ body: smpkSchema }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT s.*, su.deleted_at AS surat_dihapus FROM smpk s JOIN surat su ON su.id = s.surat_id WHERE s.id = ?', [id]);
  if (!lama || lama.surat_dihapus) throw NotFound('SMPK');
  if (await terkirim(id)) throw Conflict('SMPK sudah terkirim ke SATUSEHAT — data terkunci (koreksi kode dilakukan Tim Sentral Koder Kemenkes)');
  const b = { ...req.body, kunjungan_id: lama.kunjungan_id, surat_id: lama.surat_id };
  const { data } = await validasiKonteks(b, { smpkId: id });
  await assertAksesPasien(req.user, lama.pasien_id, { req, aksi: 'TULIS', sumber: 'Ubah SMPK' });
  await transaction(async (conn) => {
    const kunci = await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'SMPK' FOR UPDATE", [lama.kunjungan_id], conn);
    if (kunci?.status === 'PROSES') throw Conflict('SMPK sedang dikirim ke SATUSEHAT — tunggu sebentar lalu muat ulang');
    await query(`UPDATE smpk SET dokter_id = ?, ${KOLOM.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [b.dokter_id, ...nilaiKolom(data), req.user.id, id], conn);
    await simpanPenyebab(conn, id, data.penyebab);
    await query('UPDATE surat SET data = ?, dokter_id = ?, tanggal = ? WHERE id = ?', [JSON.stringify(dataSuratLama(data)), b.dokter_id, b.tanggal, lama.surat_id], conn);
    await query('UPDATE pasien SET is_meninggal = 1, tanggal_meninggal = ? WHERE id = ?', [data.waktu_meninggal, lama.pasien_id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'smpk', entitasId: id, data: { waktu_meninggal: data.waktu_meninggal, cara_kematian: data.cara_kematian, penyebab: data.penyebab.map((p) => `${p.baris}:${p.icd10_kode ?? '-'}`) } });
  await antrekan(lama.kunjungan_id, ['SMPK']);
  ok(res, { id });
});

router.post('/:id/kirim', KIRIM, async (req, res) => {
  const id = paramId(req);
  const s = await muatDetail(id, req);
  await requireIntegrasi('SATUSEHAT');
  await antrekan(s.kunjungan_id, ['SMPK']);
  await audit(req, { aksi: 'SEND', entitas: 'smpk', entitasId: id });
  ok(res, { id, pesan: 'SMPK diantrekan — Encounter kunjungan harus sudah terkirim (fase INTI) sebelum SMPK dikirim' });
});

router.post('/:id/sinkron-verifikasi', KIRIM, async (req, res) => {
  const id = paramId(req);
  const s = await muatDetail(id, req);
  const cfg = await requireIntegrasi('SATUSEHAT');
  const rows = await query("SELECT r.entitas_id, r.resource_id FROM satusehat_resource r WHERE r.entitas = 'smpk_penyebab' AND r.resource_type = 'Observation' AND r.entitas_id IN (?)", [s.penyebab.map((p) => p.id).concat(0)]);
  if (!rows.length) throw BadRequest('Penyebab kematian belum terkirim ke SATUSEHAT');
  let diperbarui = 0;
  for (const r of rows) {
    if (!SAFE_ID_RE.test(String(r.resource_id))) continue;
    const obs = await fhirRequest('GET', `/Observation/${r.resource_id}`, undefined, { cfg, penggunaId: req.user.id });
    const v = kodeVerifikasi(obs);
    if (!v) continue;
    await query('UPDATE smpk_penyebab SET verifikasi_kode = ?, verifikasi_display = ?, verifikasi_at = NOW() WHERE id = ?', [v.kode, v.display, r.entitas_id]);
    diperbarui += 1;
  }
  await audit(req, { aksi: 'SYNC', entitas: 'smpk', entitasId: id, data: { diperbarui } });
  ok(res, { diperbarui, pesan: diperbarui ? `${diperbarui} baris penyebab sudah diverifikasi Tim Sentral Koder` : 'Belum ada hasil verifikasi kode dari Tim Sentral Koder' });
});

/** Jenazah tanpa identitas: pasien tanpa NIK & bukan WNA ber-paspor. */
async function identitasJenazah(s) {
  const p = await queryOne('SELECT id, nik, nama, jenis_kelamin, tanggal_lahir, jenis_identitas_lain, no_identitas_lain, ihs_number FROM pasien WHERE id = ?', [s.pasien_id]);
  if (/^\d{16}$/.test(String(p.nik ?? ''))) return { p, jenis: 'NIK' };
  if (p.jenis_identitas_lain === 'PASPOR' && p.no_identitas_lain) return { p, jenis: 'PASPOR' };
  return { p, jenis: 'TANPA_IDENTITAS' };
}

router.post('/:id/nik-sementara', TULIS, async (req, res) => {
  const id = paramId(req);
  const s = await muatDetail(id, req);
  if (s.nik_sementara) return ok(res, { nik_sementara: s.nik_sementara });
  const { jenis } = await identitasJenazah(s);
  if (jenis !== 'TANPA_IDENTITAS') throw BadRequest(jenis === 'NIK' ? 'Pasien memiliki NIK — NIK sementara tidak diperlukan' : 'Pasien WNA ber-paspor — gunakan identifier paspor');
  const cfg = await getIntegrasi('SATUSEHAT');
  const org = cfg?.konfigurasi?.organization_id;
  if (!idFasyankes10(org)) throw BadRequest('ID SATUSEHAT fasyankes (Organization ID 9/10 digit) belum diisi di Konsol Sistem → Integrasi → SATUSEHAT');
  const tahun = String(s.waktu_meninggal).slice(0, 4);
  const nik = await transaction(async (conn) => {
    await queryOne('SELECT id FROM smpk WHERE id = ? FOR UPDATE', [id], conn);
    const awalan = formatNikSementara(org, tahun, 0).slice(0, -3);
    const terakhir = await queryOne('SELECT MAX(CAST(RIGHT(nik_sementara, 3) AS UNSIGNED)) AS n FROM smpk WHERE nik_sementara LIKE ? FOR UPDATE', [`${awalan}%`], conn);
    const urut = Number(terakhir?.n ?? 0) + 1;
    if (urut > 999) throw Conflict('Nomor urut NIK sementara tahun ini habis (maks 999)');
    const n = formatNikSementara(org, tahun, urut);
    await query('UPDATE smpk SET nik_sementara = ? WHERE id = ? AND nik_sementara IS NULL', [n, id], conn);
    return n;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'smpk', entitasId: id, data: { nik_sementara: nik } });
  ok(res, { nik_sementara: nik });
});

router.post('/:id/daftar-pasien', KIRIM, async (req, res) => {
  const id = paramId(req);
  const s = await muatDetail(id, req);
  const cfg = await requireIntegrasi('SATUSEHAT');
  const { p, jenis } = await identitasJenazah(s);
  if (p.ihs_number) throw Conflict('Pasien sudah memiliki IHS Number');
  if (jenis === 'NIK') throw BadRequest('Pasien ber-NIK — cari IHS dari NIK (menu Pasien → SATUSEHAT)');
  const [system, value] = jenis === 'PASPOR' ? [SYS_PASPOR, String(p.no_identitas_lain).trim()] : [SYS_NIK_SEMENTARA, s.nik_sementara];
  if (!value) throw BadRequest('Buat NIK sementara jenazah tanpa identitas terlebih dahulu');
  const cari = await fhirRequest('GET', `/Patient?identifier=${encodeURIComponent(`${system}|${value}`)}`, undefined, { cfg, penggunaId: req.user.id });
  let ihs = (cari?.entry ?? []).map((e) => e?.resource?.id).find((x) => x && SAFE_ID_RE.test(x)) ?? null;
  if (!ihs) {
    const resource = {
      resourceType: 'Patient',
      meta: { profile: [PROFILE.patient] },
      identifier: [{ use: 'official', system, value }],
      active: true,
      name: [{ use: 'official', text: p.nama }],
      gender: p.jenis_kelamin === 'P' ? 'female' : p.jenis_kelamin === 'L' ? 'male' : 'unknown',
      ...(fhirDate(p.tanggal_lahir) ? { birthDate: fhirDate(p.tanggal_lahir) } : {}),
      deceasedDateTime: fhirDateTime(s.waktu_meninggal),
    };
    const r = await fhirRequest('POST', '/Patient', resource, { cfg, penggunaId: req.user.id });
    ihs = r?.data?.patient_id ?? r?.id ?? null;
    if (!ihs || !SAFE_ID_RE.test(String(ihs))) throw BadRequest('SATUSEHAT tidak mengembalikan IHS Number');
  }
  await query('UPDATE pasien SET ihs_number = ? WHERE id = ? AND ihs_number IS NULL', [String(ihs), p.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien', entitasId: p.id, data: { ihs_number: String(ihs), sumber: `SMPK ${jenis === 'PASPOR' ? 'paspor' : 'nik-sementara'}` } });
  // Encounter & data klinis yang tertahan karena IHS kosong ikut dikirim ulang.
  await query("UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL WHERE kunjungan_id = ? AND status IN ('GAGAL','DILEWATI')", [s.kunjungan_id]);
  await antrekan(s.kunjungan_id, ['SMPK']);
  ok(res, { ihs_number: String(ihs), pesan: 'Jenazah terdaftar di SATUSEHAT — Encounter & SMPK diantrekan ulang' });
});

export default { prefix: '/smpk', router };
