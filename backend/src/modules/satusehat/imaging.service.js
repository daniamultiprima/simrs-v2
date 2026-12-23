/**
 * LAYANAN IMAGING SATUSEHAT (N1-04) — ServiceRequest radiologi ber-ACSN SEBELUM pemeriksaan,
 * order ke Modality Worklist (event `imaging.acsn_siap` → gateway HL7 ORM^O01, modules/hl7) dan
 * pemantauan kedatangan ImagingStudy (dibuat DICOM Router) per ACSN.
 *
 * Alur:
 *   order radiologi dibuat ──▶ ACSN + baris imaging_pantau (imaging.acsn.js, dalam transaksi order)
 *   order DITERIMA (penunjang.diterima) ──▶ emit imaging.acsn_siap (HL7 ORM NW ke broker MWL)
 *                                       └─▶ POST ServiceRequest ber-ACSN (cari dulu per identifier → anti ganda)
 *   worker tiap 5 menit:
 *     - ServiceRequest PENDING/DILEWATI jatuh tempo → coba lagi (prasyarat dilengkapi, gangguan jaringan)
 *     - ServiceRequest TERKIRIM & ImagingStudy MENUNGGU → GET ImagingStudy?identifier=acsn|{ACSN}
 *       (15, 30, 60, 120, 240 menit lalu tiap 6 jam; berhenti setelah 14 hari = "tidak datang")
 *     - order BATAL & ServiceRequest pernah terkirim → PUT ServiceRequest status "revoked"
 *   ImagingStudy ditemukan ─▶ DITERIMA + data susulan fase RADIOLOGI (DiagnosticReport.imagingStudy).
 * Pengiriman tidak pernah menggagalkan pelayanan (pendengar event menangkap semua galat).
 */
import { query, queryOne } from '../../db/pool.js';
import { emitEvent } from '../../core/events.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { NotFound } from '../../core/errors.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { SAFE_ID_RE } from './fhir.util.js';
import { fhirRequest, SatusehatError } from './satusehat.client.js';
import { klasifikasiIdentitas } from './builders/identitas.js';
import { buildSrRadiologi, jedaCekMenit, nomorPermintaan, pathCariImagingStudy, pathCariSr, prasyaratSrRadiologi, ringkasImagingStudy } from './builders/imaging.js';
import { siapkanAcsnTx } from './imaging.acsn.js';
import * as ss from './satusehat.service.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

export const MAKS_PERCOBAAN_SR = 8;
const log = (m) => console.log(`[satusehat-imaging] ${m}`);
const sedang = new Set(); // cegah dua proses mengirim baris yang sama (satu instans)

const potong = (s, n) => (s == null ? null : String(s).slice(0, n));

async function simpan(id, patch) {
  const cols = Object.keys(patch);
  if (!cols.length) return;
  await query(
    `UPDATE imaging_pantau SET ${cols.map((c) => (patch[c]?.sql ? `${c} = ${patch[c].sql}` : `${c} = ?`)).join(', ')} WHERE id = ?`,
    [...cols.filter((c) => !patch[c]?.sql).map((c) => patch[c]), id],
  );
}
const menitLagi = (n) => ({ sql: `DATE_ADD(NOW(), INTERVAL ${Math.max(1, Math.round(Number(n)))} MINUTE)` });

async function ingat(entitasId, resourceType, resourceId, kunjunganId, status = null) {
  await query(
    `INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, status_terkirim, kunjungan_id) VALUES ('order_item', ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE resource_id = VALUES(resource_id), status_terkirim = COALESCE(VALUES(status_terkirim), status_terkirim)`,
    [entitasId, resourceType, resourceId, status, kunjunganId],
  );
}

/** Data satu baris pantau + konteks untuk builder ServiceRequest. */
async function muatKonteks(pantauId) {
  const r = await queryOne(
    `SELECT ip.*, o.no_order, o.status AS order_status, o.prioritas, o.diagnosa_klinis, o.waktu_order,
            oi.status AS item_status, l.nama AS layanan_nama, l.loinc,
            k.status AS kunjungan_status, k.no_registrasi,
            p.ihs_number, p.nama AS pasien_nama, p.nik, p.kewarganegaraan, p.jenis_identitas_lain,
            TIMESTAMPDIFF(DAY, p.tanggal_lahir, CURDATE()) AS umur_hari,
            EXISTS (SELECT 1 FROM pasien_kontak pk WHERE pk.pasien_id = p.id AND pk.hubungan = 'IBU' AND pk.nik REGEXP '^[0-9]{16}$') AS ada_nik_ibu,
            dp.ihs_id AS dokter_ihs, ${NAMA_NAKES_SQL('dp')} AS dokter_nama, dj.ihs_id AS dpjp_ihs, ${NAMA_NAKES_SQL('dj')} AS dpjp_nama,
            TIMESTAMPDIFF(MINUTE, COALESCE(ip.sr_terkirim_at, ip.created_at), NOW()) AS umur_menit
       FROM imaging_pantau ip
       JOIN order_penunjang o ON o.id = ip.order_id
       JOIN order_penunjang_item oi ON oi.id = ip.order_item_id
       JOIN layanan l ON l.id = oi.layanan_id
       JOIN kunjungan k ON k.id = ip.kunjungan_id
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN nakes dp ON dp.id = o.dokter_pengirim_id
       LEFT JOIN nakes dj ON dj.id = k.dokter_id
      WHERE ip.id = ?`,
    [pantauId],
  );
  if (!r) return null;
  const pasien = {
    ihs: r.ihs_number,
    nama: r.pasien_nama,
    alasan_tanpa_ihs: r.ihs_number
      ? null
      : klasifikasiIdentitas({ ihs_number: r.ihs_number, nik: r.nik, kewarganegaraan: r.kewarganegaraan, jenis_identitas_lain: r.jenis_identitas_lain, umur_hari: r.umur_hari, ada_nik_ibu: r.ada_nik_ibu }).alasan,
  };
  return {
    row: r,
    d: {
      pasien,
      dpjp: { ihs: r.dpjp_ihs, nama: r.dpjp_nama },
      order: { no_order: r.no_order, prioritas: r.prioritas, waktu_order: r.waktu_order, diagnosa_klinis: r.diagnosa_klinis, dokter: { ihs: r.dokter_ihs, nama: r.dokter_nama } },
      item: { id: r.order_item_id, acsn: r.acsn, loinc: r.loinc, layanan_nama: r.layanan_nama },
    },
  };
}

const encounterId = async (kunjunganId) =>
  (await queryOne("SELECT resource_id FROM satusehat_resource WHERE kunjungan_id = ? AND entitas = 'kunjungan' AND resource_type = 'Encounter' LIMIT 1", [kunjunganId]))?.resource_id ?? null;

/**
 * Kirim ServiceRequest radiologi untuk satu baris pantau. Mengembalikan status akhir
 * (TERKIRIM / PENDING / DILEWATI / GAGAL / BATAL) atau null bila baris sedang diproses.
 */
export async function kirimSr(pantauId, { penggunaId = null, paksa = false } = {}) {
  if (sedang.has(`sr:${pantauId}`)) return null;
  sedang.add(`sr:${pantauId}`);
  try {
    const kx = await muatKonteks(pantauId);
    if (!kx) throw NotFound('Pemantauan imaging');
    const { row, d } = kx;
    if (row.order_status === 'BATAL' || row.item_status === 'BATAL') {
      await simpan(pantauId, { sr_status: row.sr_id ? row.sr_status : 'BATAL', is_status: 'BATAL', sr_berikut_at: null });
      return 'BATAL';
    }
    if (row.sr_status === 'TERKIRIM' && !paksa) return 'TERKIRIM';
    const cfg = await getIntegrasi('SATUSEHAT');
    if (!cfg.aktif) {
      await simpan(pantauId, { sr_status: 'PENDING', sr_error: 'Integrasi SATUSEHAT belum aktif', sr_berikut_at: menitLagi(30) });
      return 'PENDING';
    }
    const ctx = { orgId: cfg.konfigurasi.organization_id };

    // Sudah terkirim lewat fase RADIOLOGI (bundle saat pulang) → cukup tautkan.
    const lama = await queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'order_item' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [row.order_item_id]);
    if (lama?.resource_id) {
      await simpan(pantauId, { sr_status: 'TERKIRIM', sr_id: lama.resource_id, sr_error: null, sr_terkirim_at: { sql: 'COALESCE(sr_terkirim_at, NOW())' }, sr_berikut_at: null, cek_berikut_at: { sql: 'COALESCE(cek_berikut_at, NOW())' } });
      return 'TERKIRIM';
    }

    ctx.encounterId = await encounterId(row.kunjungan_id);
    if (!ctx.encounterId && !['SELESAI', 'BATAL'].includes(row.kunjungan_status)) {
      // Data pendaftaran mungkin sudah dilengkapi sejak kunjungan dibuat → coba sinkron Encounter dulu.
      await ss.enqueueEncounter(row.kunjungan_id);
      await ss.prosesKunjungan(row.kunjungan_id, { penggunaId }).catch(() => null);
      ctx.encounterId = await encounterId(row.kunjungan_id);
    }
    const missing = prasyaratSrRadiologi(d, ctx);
    if (missing.length) {
      await simpan(pantauId, { sr_status: 'DILEWATI', sr_error: potong(missing.join('; '), 1000), sr_berikut_at: menitLagi(30) });
      return 'DILEWATI';
    }

    const nomor = nomorPermintaan(row.no_order, row.order_item_id);
    let srId = null;
    try {
      const cari = await fhirRequest('GET', pathCariSr(ctx.orgId, nomor), undefined, { cfg, penggunaId });
      srId = (cari?.entry ?? []).find((e) => e?.resource?.resourceType === 'ServiceRequest' && SAFE_ID_RE.test(String(e.resource.id ?? '')))?.resource?.id ?? null;
    } catch {
      srId = null; // pencarian gagal bukan alasan menunda pengiriman
    }
    if (!srId) {
      const res = await fhirRequest('POST', '/ServiceRequest', buildSrRadiologi(d, ctx), { cfg, penggunaId });
      srId = res?.id;
      if (!srId || !SAFE_ID_RE.test(String(srId))) throw new SatusehatError(502, 'SATUSEHAT tidak mengembalikan ID ServiceRequest');
    }
    await ingat(row.order_item_id, 'ServiceRequest', srId, row.kunjungan_id, 'active');
    await simpan(pantauId, {
      sr_status: 'TERKIRIM',
      sr_id: srId,
      sr_error: null,
      sr_attempts: row.sr_attempts + 1,
      sr_terkirim_at: { sql: 'NOW()' },
      sr_berikut_at: null,
      cek_berikut_at: menitLagi(15),
    });
    return 'TERKIRIM';
  } catch (err) {
    const row = await queryOne('SELECT sr_attempts FROM imaging_pantau WHERE id = ?', [pantauId]);
    if (!row) throw err;
    const attempts = row.sr_attempts + 1;
    const retry = err instanceof SatusehatError ? err.retryable : !(err.status >= 400 && err.status < 500);
    const final = !retry || attempts >= MAKS_PERCOBAAN_SR;
    await simpan(pantauId, {
      sr_status: final ? 'GAGAL' : 'PENDING',
      sr_attempts: attempts,
      sr_error: potong(err.message, 1000),
      sr_berikut_at: final ? null : menitLagi(Math.min(360, 2 ** attempts)),
    });
    return final ? 'GAGAL' : 'PENDING';
  } finally {
    sedang.delete(`sr:${pantauId}`);
  }
}

/** Cari ImagingStudy untuk satu baris pantau (ServiceRequest sudah terkirim). */
export async function cekImagingStudy(pantauId, { penggunaId = null } = {}) {
  if (sedang.has(`is:${pantauId}`)) return null;
  sedang.add(`is:${pantauId}`);
  try {
    const kx = await muatKonteks(pantauId);
    if (!kx) throw NotFound('Pemantauan imaging');
    const { row } = kx;
    if (row.is_status !== 'MENUNGGU') return row.is_status;
    const cfg = await getIntegrasi('SATUSEHAT');
    if (!cfg.aktif) {
      await simpan(pantauId, { is_error: 'Integrasi SATUSEHAT belum aktif', cek_berikut_at: menitLagi(60) });
      return 'MENUNGGU';
    }
    let hasil;
    try {
      hasil = ringkasImagingStudy(await fhirRequest('GET', pathCariImagingStudy(cfg.konfigurasi.organization_id, row.acsn), undefined, { cfg, penggunaId }));
    } catch (err) {
      await simpan(pantauId, { is_error: potong(err.message, 500), cek_terakhir_at: { sql: 'NOW()' }, cek_berikut_at: menitLagi(30) });
      return 'MENUNGGU';
    }
    if (hasil && SAFE_ID_RE.test(hasil.id)) {
      await simpan(pantauId, {
        is_status: 'DITERIMA',
        imagingstudy_id: hasil.id,
        is_ditemukan_at: { sql: 'NOW()' },
        is_error: null,
        is_ringkas: JSON.stringify(hasil),
        jumlah_cek: row.jumlah_cek + 1,
        cek_terakhir_at: { sql: 'NOW()' },
        cek_berikut_at: null,
      });
      await ingat(row.order_item_id, 'ImagingStudy', hasil.id, row.kunjungan_id);
      // DiagnosticReport radiologi yang belum terkirim kini menaut ImagingStudy (fase RADIOLOGI susulan).
      if (row.order_status === 'SELESAI' && row.kunjungan_status === 'SELESAI') {
        if (await ss.antrekanSusulan(row.kunjungan_id, ['RADIOLOGI'])) await ss.prosesKunjungan(row.kunjungan_id, { penggunaId }).catch(() => null);
      }
      return 'DITERIMA';
    }
    const jeda = jedaCekMenit(row.jumlah_cek + 1, Number(row.umur_menit ?? 0));
    await simpan(pantauId, { jumlah_cek: row.jumlah_cek + 1, cek_terakhir_at: { sql: 'NOW()' }, is_error: null, cek_berikut_at: jeda == null ? null : menitLagi(jeda) });
    return 'MENUNGGU';
  } finally {
    sedang.delete(`is:${pantauId}`);
  }
}

/** Order batal → ServiceRequest yang sudah terkirim dicabut (PUT status revoked). */
export async function cabutSr(pantauId, { penggunaId = null } = {}) {
  const kx = await muatKonteks(pantauId);
  if (!kx?.row.sr_id || kx.row.sr_dicabut) return false;
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg.aktif) return false;
  const ctx = { orgId: cfg.konfigurasi.organization_id, encounterId: await encounterId(kx.row.kunjungan_id) };
  if (!ctx.encounterId || !SAFE_ID_RE.test(String(kx.row.sr_id))) return false;
  try {
    await fhirRequest('PUT', `/ServiceRequest/${kx.row.sr_id}`, { ...buildSrRadiologi(kx.d, ctx, { status: 'revoked' }), id: kx.row.sr_id }, { cfg, penggunaId });
    await simpan(pantauId, { sr_dicabut: 1, sr_error: null });
    await query("UPDATE satusehat_resource SET status_terkirim = 'revoked' WHERE entitas = 'order_item' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [kx.row.order_item_id]);
    return true;
  } catch (err) {
    await simpan(pantauId, { sr_error: potong(`Gagal mencabut ServiceRequest: ${err.message}`, 1000) });
    return false;
  }
}

// =============================================================================
// PENDENGAR SIKLUS ORDER
// =============================================================================
/** Order radiologi diterima unit → MWL (HL7) + ServiceRequest sebelum pemeriksaan. */
export async function saatDiterima(orderId, kunjunganId) {
  await siapkanAcsnTx(null, orderId); // order lama (sebelum migrasi 680) belum punya baris pantau
  emitEvent('imaging.acsn_siap', { orderId, kunjunganId });
  const rows = await query("SELECT id FROM imaging_pantau WHERE order_id = ? AND sr_status IN ('PENDING','DILEWATI','GAGAL') ORDER BY id", [orderId]);
  for (const r of rows) await kirimSr(r.id);
}

/** Order radiologi batal → pemantauan berhenti & ServiceRequest dicabut. */
export async function saatBatal(orderId) {
  await query("UPDATE imaging_pantau SET is_status = IF(is_status = 'DITERIMA', is_status, 'BATAL'), sr_status = IF(sr_status = 'TERKIRIM', sr_status, 'BATAL'), sr_berikut_at = NULL, cek_berikut_at = NULL WHERE order_id = ?", [orderId]);
  const rows = await query("SELECT id FROM imaging_pantau WHERE order_id = ? AND sr_status = 'TERKIRIM' AND sr_dicabut = 0", [orderId]);
  for (const r of rows) await cabutSr(r.id);
}

/** Order radiologi tervalidasi → periksa kedatangan ImagingStudy segera (citra biasanya sudah dikirim). */
export async function saatSelesai(orderId) {
  await query("UPDATE imaging_pantau SET cek_berikut_at = NOW() WHERE order_id = ? AND is_status = 'MENUNGGU' AND sr_status = 'TERKIRIM'", [orderId]);
  const rows = await query("SELECT id FROM imaging_pantau WHERE order_id = ? AND sr_status IN ('PENDING','DILEWATI') ORDER BY id", [orderId]);
  for (const r of rows) await kirimSr(r.id);
}

// =============================================================================
// WORKER
// =============================================================================
let berjalan = false;
export async function jalankanWorkerImaging(limit = 20) {
  if (berjalan) return { sr: 0, cek: 0, cabut: 0 };
  berjalan = true;
  try {
    const cfg = await getIntegrasi('SATUSEHAT');
    if (!cfg.aktif) return { sr: 0, cek: 0, cabut: 0 };
    const sr = await query(
      `SELECT ip.id FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id
        WHERE ip.sr_status IN ('PENDING','DILEWATI') AND (ip.sr_berikut_at IS NULL OR ip.sr_berikut_at <= NOW())
          AND o.status <> 'BATAL' AND ip.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        ORDER BY ip.sr_berikut_at, ip.id LIMIT ?`,
      [limit],
    );
    for (const r of sr) await kirimSr(r.id);
    const cek = await query(
      `SELECT id FROM imaging_pantau WHERE sr_status = 'TERKIRIM' AND is_status = 'MENUNGGU' AND cek_berikut_at IS NOT NULL AND cek_berikut_at <= NOW()
        ORDER BY cek_berikut_at LIMIT ?`,
      [limit],
    );
    for (const r of cek) await cekImagingStudy(r.id);
    const cabut = await query(
      `SELECT ip.id FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id
        WHERE o.status = 'BATAL' AND ip.sr_status = 'TERKIRIM' AND ip.sr_dicabut = 0 AND ip.updated_at <= DATE_SUB(NOW(), INTERVAL 10 MINUTE)
          AND ip.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) LIMIT ?`,
      [limit],
    );
    for (const r of cabut) await cabutSr(r.id);
    return { sr: sr.length, cek: cek.length, cabut: cabut.length };
  } catch (e) {
    log(`worker: ${e.message}`);
    return { sr: 0, cek: 0, cabut: 0 };
  } finally {
    berjalan = false;
  }
}

let timer = null;
export function startWorkerImaging(intervalMs = 5 * 60_000) {
  if (timer) return;
  // Ber-kunci lintas instans (core/pekerja.js, N2-32) — ServiceRequest tidak terkirim ganda.
  timer = jadwalkanPekerja('satusehat-imaging', intervalMs, () => jalankanWorkerImaging());
}

// =============================================================================
// BACA (halaman SATUSEHAT → Imaging & detail order radiologi)
// =============================================================================
export const KOLOM_PANTAU = `ip.id, ip.order_item_id, ip.order_id, ip.kunjungan_id, ip.acsn, ip.modalitas, ip.sr_status, ip.sr_id, ip.sr_error, ip.sr_attempts,
  ip.sr_terkirim_at, ip.sr_berikut_at, ip.sr_dicabut, ip.mwl_status, ip.mwl_error, ip.mwl_terkirim_at, ip.is_status, ip.imagingstudy_id, ip.is_ditemukan_at,
  ip.is_error, ip.is_ringkas, ip.jumlah_cek, ip.cek_terakhir_at, ip.cek_berikut_at, ip.created_at, ip.updated_at`;

export async function pantauOrder(orderId) {
  return query(
    `SELECT ${KOLOM_PANTAU}, l.nama AS layanan_nama FROM imaging_pantau ip
       JOIN order_penunjang_item oi ON oi.id = ip.order_item_id JOIN layanan l ON l.id = oi.layanan_id
      WHERE ip.order_id = ? ORDER BY ip.id`,
    [orderId],
  );
}
